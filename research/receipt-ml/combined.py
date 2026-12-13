"""Joint coarse search across role hypotheses, scores, printed evidence and references.

Train once per reference-context radius, never per reconstruction configuration.
Keep name/footer classification argmax to isolate numeric-role recovery.
One OCR token may fill at most one numeric field. No fabricated numeric values.
"""
from collections import Counter
from itertools import product
import numpy as np
from enhance import context_pair,assign_unique
from evidence import reliable_conflict,explicit_expected_amounts,boost_observed_amounts
from reconstruct import printed_integer,ROLE_MIN,LINK_MIN,LINK_MARGIN
from sweep import metric_counts,metrics,METRICS,COLUMNS

RADII=(2.1,4.2,8.4)
TOP_K=(1,2,3)
# Include the previous operating point, zero, and representative loose/tight combinations.
THRESHOLDS=((.50,.65,.10),(0.,0.,0.),(0.,.35,.03),(.25,.35,.05),
            (.25,.50,.03),(.50,.35,.05),(.50,.50,0.),(.65,.80,.10))
BOOSTS=((0.,.40),(.25,.20),(.25,.40),(.25,.60),(.50,.40))
# Prior-row inferred reference mismatch: hard exclusion, soft penalty, no penalty.
# A conflict between explicit same-row references is ALWAYS a veto.
PENALTIES=("hard","soft","none")
GRID=tuple((k,*threshold,*boost,penalty)
           for k,threshold,boost,penalty in product(TOP_K,THRESHOLDS,BOOSTS,PENALTIES))
CONFIG_COLUMNS=("topK","roleMin","linkMin","margin","amountBoost","boostMinimum","referencePenalty")
RESULT_COLUMNS=COLUMNS[4:]
FIELDS=("quantity","line_amount")
PROTECTED={"total","printed_count","payment","subtotal","tax","individual_discount","group_discount"}

def prepare_joint(features,texts,context,role_model,link_model):
    ids=list(features)
    if len(ids)>1500:
        raise ValueError("too many OCR observations")
    probs=role_model.predict_proba(np.asarray([features[i] for i in ids])) if ids else []
    classes=list(role_model.classes_)
    rankings={}
    scores={}
    for i,p in zip(ids,probs):
        order=np.argsort(-p,kind="stable")
        rankings[i]=[str(classes[j]) for j in order]
        scores[i]={str(c):float(q) for c,q in zip(classes,p)}
    role={i:r[0] for i,r in rankings.items()}
    anchors=sorted((i for i in ids if role[i]=="item_name"),key=lambda i:(features[i][5],features[i][4],i))
    numeric=[i for i in ids if role[i]!="item_name" and
             not (role[i] in PROTECTED and scores[i][role[i]]>=.80)
             and role[i] not in ("total","printed_count")
             and any(r in rankings[i][:3] and printed_integer(texts[i],r) is not None
                     for r in (*FIELDS,"unit_price"))]
    matrix=np.zeros((len(anchors),len(numeric)))
    conflicts=np.zeros_like(matrix,dtype=bool)
    explicit=np.zeros_like(matrix,dtype=bool)
    for b,j in enumerate(numeric):
        if anchors:
            x=np.asarray([context_pair(features,context,i,j) for i in anchors])
            matrix[:,b]=link_model.predict_proba(x)[:,list(link_model.classes_).index(1)]
        for a,i in enumerate(anchors):
            ka,kb=context[i][0],context[j][0]
            conflicts[a,b]=ka is not None and kb is not None and ka!=kb
            explicit[a,b]=reliable_conflict(context,i,j)
    return {"features":features,"texts":texts,"context":context,"rankings":rankings,
            "scores":scores,"role":role,"anchors":anchors,"numeric":numeric,
            "matrix":matrix,"conflicts":conflicts,"explicit":explicit}

def select_joint(cache,k,role_min,penalty):
    scores,role=cache["scores"],cache["role"]
    texts=cache["texts"];rankings=cache["rankings"]
    anchors=[i for i in cache["anchors"] if scores[i][role[i]]>=role_min]
    a=[j for j,i in enumerate(cache["anchors"]) if i in anchors]
    def allowed(i,r):
        return (r in rankings[i][:k] and scores[i][r]>=role_min and
                printed_integer(texts[i],r) is not None)
    fields=[i for i in cache["numeric"] if any(allowed(i,r) for r in FIELDS)]
    cols=[j for j,i in enumerate(cache["numeric"]) if i in fields]
    # Unit prices used as evidence must be separate from ALL quantity/amount
    # candidates. Only top-1 unit hypotheses are eligible for this support.
    units=[i for i in cache["numeric"] if i not in fields and role[i]=="unit_price" and allowed(i,"unit_price")]
    uc=[j for j,i in enumerate(cache["numeric"]) if i in units]
    def matrix(c):
        ix=np.ix_(a,c)
        m=cache["matrix"][ix].copy()
        if penalty=="hard":
            m[cache["conflicts"][ix]]=-1.
        elif penalty=="soft":
            m=np.where(cache["conflicts"][ix],np.maximum(0.,m-.20),m)
        m[cache["explicit"][ix]]=-1.
        return m
    base=matrix(cols)
    role_matrices=[]
    for r in FIELDS:
        m=base.copy()
        for j,i in enumerate(fields):
            if not allowed(i,r):
                m[:,j]=-1.
            else:
                # Alternate roles must compete on both role and relation evidence.
                # Top-1 relation score is unchanged; alternate scores are discounted
                # by the square root of their ratio to the top role score.
                ratio=scores[i][r]/max(scores[i][role[i]],1e-12)
                m[:,j]=np.where(m[:,j]>=0,m[:,j]*np.sqrt(ratio),-1.)
        role_matrices.append(m)
    return {"anchors":anchors,"fields":fields,"units":units,"unitScores":matrix(uc),
            "quantityScores":role_matrices[0],"amountScores":role_matrices[1],
            "accepted":{i for i in role if scores[i][role[i]]>=role_min}}

def reconstruct_joint(cache,selected,link_min,margin,boost,boost_min):
    anchors=selected["anchors"];fields=selected["fields"];texts=cache["texts"]
    n=len(anchors)
    qmat=selected["quantityScores"];amat=selected["amountScores"]
    def solve(amounts):
        # Joint bipartite assignment over quantity slots AND amount slots.
        # A numeric OCR observation cannot be used twice, even for different roles.
        assigned=assign_unique(np.concatenate([qmat,amounts],axis=0),minimum=link_min,margin=margin)
        return ({i:j for i,j in assigned.items() if i<n},
                {i-n:j for i,j in assigned.items() if i>=n})
    q,a=solve(amat)
    if boost>0 and q:
        # Keep each quantity candidate in the original index space. Non-quantity
        # candidates must not obstruct the adjacency evidence checks.
        qcols=[j for j in range(len(fields)) if np.any(qmat[:,j]>=0)]
        qfields=[fields[j] for j in qcols]
        qpos={j:i for i,j in enumerate(qcols)}
        expected=explicit_expected_amounts(anchors,{i:qpos[j] for i,j in q.items()},qfields,
            selected["units"],selected["unitScores"],cache["features"],cache["context"],texts,
            minimum=link_min,margin=margin)
        # Unqualified quantity-only strings cannot compete as amounts.
        acols=[j for j in range(len(fields)) if np.any(amat[:,j]>=0)]
        if acols:
            updated,_=boost_observed_amounts(amat[:,acols],expected,[fields[j] for j in acols],
                                              texts,minimum=boost_min,bonus=boost)
            modified=amat.copy();modified[:,acols]=updated
            q2,a2=solve(modified)
            # Never validate an amount using a quantity displaced by its own boost.
            if q2==q:
                q,a=q2,a2
    assert len(set(q.values())|set(a.values()))==len(q)+len(a)
    def val(i,r,assigned):
        return printed_integer(texts[fields[assigned[i]]],r) if i in assigned else None
    items=[{"rawName":texts[i],"quantity":val(j,"quantity",q),"grossAmount":val(j,"line_amount",a)}
           for j,i in enumerate(anchors)]
    def footer(r):
        ids=[i for i in selected["accepted"] if cache["role"][i]==r]
        return printed_integer(texts[ids[0]],r) if len(ids)==1 else None
    return {"items":items,"printedCount":footer("printed_count"),"receiptTotal":footer("total"),
            "abstainedFields":sum(x[key] is None for x in items for key in ("quantity","grossAmount"))}

class CombinedSweep:
    def __init__(self,radius):
        self.radius=radius
        self.counts={s:{c:Counter() for c in GRID} for s in ("validation","test")}
        self.families={s:{} for s in self.counts}
        self.images=Counter()
    def observe(self,split,family,truth,cache):
        self.images[split]+=1
        fam=self.families[split].setdefault(family,{cfg:Counter() for cfg in GRID})
        # Role/geometry scoring is cached; role subsets and mismatch matrices
        # are reused across all link/margin and arithmetic variants.
        subsets={}
        for cfg in GRID:
            k,rm,lm,margin,boost,bm,penalty=cfg
            key=(k,rm,penalty)
            if key not in subsets:
                subsets[key]=select_joint(cache,k,rm,penalty)
            candidate=reconstruct_joint(cache,subsets[key],lm,margin,boost,bm)
            counts=metric_counts(truth,candidate)
            self.counts[split][cfg].update(counts)
            fam[cfg].update(counts)
    def report(self):
        if not all(self.images[s] for s in self.counts):
            raise ValueError("missing combined sweep split")
        ds={s:{cfg:metrics(c) for cfg,c in rows.items()} for s,rows in self.counts.items()}
        for s,rows in ds.items():
            if any(m["images"]!=self.images[s] for m in rows.values()):
                raise AssertionError("incomplete combined sweep")
        return {"radius":self.radius,"configColumns":list(CONFIG_COLUMNS),"resultColumns":list(RESULT_COLUMNS),
                "gridCount":len(GRID),"images":dict(self.images),
                "validationRows":[[*cfg,*[ds["validation"][cfg][k] for k in RESULT_COLUMNS]] for cfg in GRID],
                "testRows":[[*cfg,*[ds["test"][cfg][k] for k in RESULT_COLUMNS]] for cfg in GRID],
                "familyMetrics":{s:{f:[[ *cfg,*[metrics(c)[k] for k in RESULT_COLUMNS]] for cfg,c in rows.items()]
                                 for f,rows in fam.items()} for s,fam in self.families.items()}}

def self_test():
    assert len(GRID)==360
    class Role:
        classes_=np.array(["item_name","quantity","unit_price","line_amount","subtotal","total"])
        calls=0
        def predict_proba(self,x):
            self.calls+=1
            rows=[[1.,0.,0.,0.,0.,0.],[0.,.90,0.,.10,0.,0.],
                  [0.,0.,1.,0.,0.,0.],[0.,0.,0.,.35,.65,0.],
                  [0.,0.,0.,0.,0.,1.]]
            return np.asarray([rows[int(z[0])] for z in x])
    class Link:
        classes_=np.array([0,1])
        calls=0
        def predict_proba(self,x):
            self.calls+=1
            return np.asarray([[.01,.99] for _ in x])
    f={i:np.array([i,0,0,0,0,i*.04,0,.02],dtype=float) for i in range(5)}
    c={i:(None,False,.02) for i in f}
    t=["牛乳","2個","@150","¥300","¥300"]
    rm,lm=Role(),Link()
    cache=prepare_joint(f,t,c,rm,lm)
    strict=reconstruct_joint(cache,select_joint(cache,1,0.,"none"),.35,0.,0.,.4)
    promoted=reconstruct_joint(cache,select_joint(cache,2,0.,"none"),.35,0.,0.,.4)
    assert strict["items"][0]["grossAmount"] is None
    assert promoted["items"][0]=={"rawName":"牛乳","quantity":2,"grossAmount":300}
    truth={"items":[{"name":"牛乳","quantity":2,"printedAmount":300}],"printedCount":2,"printedTotal":300}
    experiment=CombinedSweep(4.2)
    for s in ("validation","test"):
        experiment.observe(s,"mock",truth,cache)
    report=experiment.report()
    assert len(report["validationRows"])==len(report["testRows"])==360
    assert rm.calls==1 and lm.calls==3
    c[0]=("a",True,.02);c[3]=("b",True,.02)
    cache=prepare_joint(f,t,c,rm,lm)
    assert reconstruct_joint(cache,select_joint(cache,3,0.,"none"),0.,0.,.5,.2)["items"][0]["grossAmount"] is None
