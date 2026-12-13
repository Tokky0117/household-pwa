"""Evaluate a grid of reconstruction thresholds without refitting or rerunning OCR.
Per receipt, classify each observation once and score each candidate pair once.
The grid consumes only these cached scores plus observed strings/geometry.
Gold is passed only to the metrics accumulator, never to reconstruction.
"""
from collections import Counter
from itertools import product
import numpy as np
from enhance import assign_unique
from evidence import (link_scores,explicit_expected_amounts,boost_observed_amounts,
                      field_score)
from reconstruct import ROLE_MIN,LINK_MIN,LINK_MARGIN,printed_integer,receipt_score

ROLE_LEVELS=(0.,.25,.50,.65,.80)
LINK_LEVELS=(0.,.20,.35,.50,.65,.80,.90)
MARGIN_LEVELS=(0.,.03,.05,.10,.20)
METHODS=("strict","evidence")
GRID=tuple(product(METHODS,ROLE_LEVELS,LINK_LEVELS,MARGIN_LEVELS))
DEFAULT=("strict",ROLE_MIN,LINK_MIN,LINK_MARGIN)
EVIDENCE_DEFAULT=("evidence",ROLE_MIN,LINK_MIN,LINK_MARGIN)
FIELDS=("quantity","unit_price","line_amount")
METRICS=("images","goldItems","predictedItems","nameMatches","quantityCandidates",
         "quantityMatches","amountCandidates","amountMatches","completeCandidates",
         "tupleMatches","tupleExact","totalExact","countExact","abstainedFields")
COLUMNS=("method","roleMin","linkMin","margin",*METRICS,
         "wrongComplete","completePrecision","tupleRecall","tupleF1","amountPrecision","amountRecall")

def prepare_scores(features,texts,context,role_model,link_model):
    ids=list(features)
    if len(ids)>1500:
        raise ValueError("too many OCR observations")
    probs=role_model.predict_proba(np.asarray([features[i] for i in ids])) if ids else []
    classes=list(role_model.classes_)
    role={i:str(classes[int(np.argmax(p))]) for i,p in zip(ids,probs)}
    confidence={i:float(np.max(p)) for i,p in zip(ids,probs)}
    anchors=sorted((i for i in ids if role[i]=="item_name"),key=lambda i:(features[i][5],features[i][4],i))
    fields={r:[i for i in ids if role[i]==r and printed_integer(texts[i],r) is not None] for r in FIELDS}
    # All argmax candidates irrespective of the role cutoff. The evidence link
    # scorer already vetoes conflicting explicit references on the same row.
    weak={r:link_scores(features,context,anchors,fields[r],link_model) for r in FIELDS}
    strong={r:m.copy() for r,m in weak.items()}
    for r,m in strong.items():
        for a,i in enumerate(anchors):
            for b,j in enumerate(fields[r]):
                ka,kb=context[i][0],context[j][0]
                if ka is not None and kb is not None and ka!=kb:
                    m[a,b]=-1.
    return {"features":features,"texts":texts,"context":context,"role":role,
            "confidence":confidence,"anchors":anchors,"fields":fields,"weak":weak,"strong":strong}

def select_roles(cache,role_min):
    accepted={i for i,c in cache["confidence"].items() if c>=role_min}
    anchors=[i for i in cache["anchors"] if i in accepted]
    a=[j for j,i in enumerate(cache["anchors"]) if i in accepted]
    fields={r:[i for i in cache["fields"][r] if i in accepted] for r in FIELDS}
    positions={r:[j for j,i in enumerate(cache["fields"][r]) if i in accepted] for r in FIELDS}
    weak={r:cache["weak"][r][np.ix_(a,positions[r])] for r in FIELDS}
    strong={r:cache["strong"][r][np.ix_(a,positions[r])] for r in FIELDS}
    return {"anchors":anchors,"fields":fields,"weak":weak,"strong":strong,"accepted":accepted}

def reconstruct_cached(cache,selected,method,link_min,margin):
    anchors,fields=selected["anchors"],selected["fields"]
    texts=cache["texts"]
    matrices=selected["weak"] if method=="evidence" else selected["strong"]
    q=assign_unique(matrices["quantity"],minimum=link_min,margin=margin)
    amounts=matrices["line_amount"]
    if method=="evidence":
        expected=explicit_expected_amounts(anchors,q,fields["quantity"],fields["unit_price"],
                   matrices["unit_price"],cache["features"],cache["context"],texts,
                   minimum=link_min,margin=margin)
        amounts,_=boost_observed_amounts(amounts,expected,fields["line_amount"],texts)
    a=assign_unique(amounts,minimum=link_min,margin=margin)
    def field(i,r,assigned):
        return printed_integer(texts[fields[r][assigned[i]]],r) if i in assigned else None
    items=[{"rawName":texts[i],"quantity":field(k,"quantity",q),"grossAmount":field(k,"line_amount",a)}
           for k,i in enumerate(anchors)]
    def footer(role):
        ids=[i for i in selected["accepted"] if cache["role"][i]==role]
        return printed_integer(texts[ids[0]],role) if len(ids)==1 else None
    return {"items":items,"printedCount":footer("printed_count"),"receiptTotal":footer("total"),
            "abstainedFields":sum(x[k] is None for x in items for k in ("quantity","grossAmount"))}

def metric_counts(truth,candidate):
    r=receipt_score(truth,candidate);f=field_score(truth,candidate)
    values={**r,**f,"images":1}
    return Counter({k:int(values[k]) for k in METRICS})

def metrics(counts):
    d={k:int(counts[k]) for k in METRICS}
    def ratio(a,b):return a/b if b else None
    g=d["goldItems"];p=d["predictedItems"];t=d["tupleMatches"]
    c=d["completeCandidates"];a=d["amountCandidates"];am=d["amountMatches"]
    d.update(wrongComplete=c-t,completePrecision=ratio(t,c),tupleRecall=ratio(t,g),
             tupleF1=ratio(2*t,g+p),amountPrecision=ratio(am,a),amountRecall=ratio(am,g))
    return d

class ThresholdSweep:
    def __init__(self):
        self.counts={s:{cfg:Counter() for cfg in GRID} for s in ("validation","test")}
        self.family_counts={s:{} for s in self.counts}
        self.receipts=Counter()
    def observe(self,split,family,truth,cache,strict_default,evidence_default):
        if split not in self.counts:
            raise ValueError("sweep must not tune on training rows")
        self.receipts[split]+=1
        family_rows=self.family_counts[split].setdefault(family,{cfg:Counter() for cfg in GRID})
        for role_min in ROLE_LEVELS:
            selected=select_roles(cache,role_min)
            for method,link_min,margin in product(METHODS,LINK_LEVELS,MARGIN_LEVELS):
                cfg=(method,role_min,link_min,margin)
                candidate=reconstruct_cached(cache,selected,method,link_min,margin)
                expected=strict_default if cfg==DEFAULT else evidence_default if cfg==EVIDENCE_DEFAULT else None
                # Anchor/field order, values, abstention and totals must exactly
                # reproduce the existing methods at their original thresholds.
                if expected is not None and any(candidate[k]!=expected[k] for k in candidate):
                    raise AssertionError("threshold sweep does not reproduce original reconstruction: "+str(cfg))
                counts=metric_counts(truth,candidate)
                self.counts[split][cfg].update(counts)
                family_rows[cfg].update(counts)
    def report(self):
        if not all(self.receipts[s] for s in self.counts):
            raise ValueError("missing validation or test sweep data")
        v={cfg:metrics(c) for cfg,c in self.counts["validation"].items()}
        test={cfg:metrics(c) for cfg,c in self.counts["test"].items()}
        for cfg in GRID:
            for s,ds in (("validation",v),("test",test)):
                if ds[cfg]["images"]!=self.receipts[s]:
                    raise AssertionError("incomplete threshold comparison")
        base=v[DEFAULT]
        # Threshold choice is validation-only. Keep precision among actually
        # complete rows at least as high as the original strict candidate.
        # Show alternative operating points even if they do not meet this guard.
        floor=base["completePrecision"]
        def eligible(m):
            return m["completeCandidates"]>0 and m["completePrecision"] is not None and (floor is None or m["completePrecision"]>=floor)
        def rank(cfg):
            m=v[cfg]
            return (m["tupleF1"] or 0.,m["tupleMatches"],m["completePrecision"] or 0.,
                    -m["wrongComplete"],cfg==DEFAULT)
        eligible_cfg=[cfg for cfg in GRID if eligible(v[cfg])]
        selected=max(eligible_cfg,key=rank) if eligible_cfg else DEFAULT
        max_recall=max(GRID,key=lambda cfg:(v[cfg]["tupleRecall"] or 0.,v[cfg]["completePrecision"] or 0.))
        # Compact flat rows allow every combination to be retained in CI logs.
        def rows(ds):
            return [[*cfg,*[ds[cfg][k] for k in COLUMNS[4:]]] for cfg in GRID]
        def point(cfg):
            return {"config":list(cfg),"validation":v[cfg],"test":test[cfg],
                    "byFamily":{s:{f:metrics(cs[cfg]) for f,cs in self.family_counts[s].items()} for s in self.counts}}
        # Precision/recall frontier on validation: useful for choosing coverage vs errors.
        frontier=[]
        for cfg,m in v.items():
            if m["completePrecision"] is None:continue
            x,y=m["tupleRecall"],m["completePrecision"]
            if not any(n["completePrecision"] is not None and n["tupleRecall"]>=x and n["completePrecision"]>=y
                       and (n["tupleRecall"]>x or n["completePrecision"]>y) for n in v.values()):
                frontier.append(cfg)
        # Deduplicate points on the same frontier coordinate; prefer current config.
        unique={}
        for cfg in frontier:
            key=(v[cfg]["tupleRecall"],v[cfg]["completePrecision"])
            if key not in unique or cfg==DEFAULT:
                unique[key]=cfg
        return {"scope":"development synthetic splits; score cutoffs are not calibrated probabilities",
                "gridCount":len(GRID),"images":dict(self.receipts),"columns":list(COLUMNS),
                "validationPrecisionFloor":floor,
                "selectionRule":"highest validation tuple F1 at no lower complete-candidate precision",
                "default":point(DEFAULT),"evidenceDefault":point(EVIDENCE_DEFAULT),
                "selected":point(selected),"maxRecallOnValidation":point(max_recall),
                "frontier":[{"config":list(cfg),"recall":k[0],"precision":k[1]} for k,cfg in sorted(unique.items())],
                "validationRows":rows(v),"testRows":rows(test),"deploymentApproved":False,
                "limitations":"argmax roles only; no OCR recovery or alternate role promotion; full test grid is exploratory, not used for threshold selection"}

def self_test():
    assert len(GRID)==350 and DEFAULT in GRID and EVIDENCE_DEFAULT in GRID
    class Role:
        classes_=np.array(["item_name","quantity","unit_price","line_amount","total"])
        calls=0
        def predict_proba(self,x):
            self.calls+=1
            return np.asarray([np.eye(5)[int(z[0])] for z in x])
    class Link:
        classes_=np.array([0,1])
        calls=0
        def predict_proba(self,x):
            self.calls+=1
            return np.asarray([[.1,.9] for _ in x])
    f={i:np.array([i,0,0,0,0,i,0,.02],dtype=float) for i in range(5)}
    ctx={i:(None,False,.02) for i in f}
    texts=["牛乳","2個","@150","¥300","¥300"]
    rm,lm=Role(),Link()
    cache=prepare_scores(f,texts,ctx,rm,lm)
    candidate=reconstruct_cached(cache,select_roles(cache,.5),"strict",.65,.1)
    assert candidate["items"]==[{"rawName":"牛乳","quantity":2,"grossAmount":300}]
    assert rm.calls==1 and lm.calls==3
    truth={"items":[{"name":"牛乳","quantity":2,"printedAmount":300}],"printedCount":2,"printedTotal":300}
    sweep=ThresholdSweep()
    for s in ("validation","test"):
        sweep.observe(s,"mock",truth,cache,candidate,candidate)
    report=sweep.report()
    assert report["selected"]["validation"]["tupleMatches"]==1
    assert len(report["validationRows"])==len(report["testRows"])==350
    assert rm.calls==1 and lm.calls==3 # no model calls in the grid
    assert report["default"]["validation"]["wrongComplete"]==0
    # Wrong references remain forbidden even at zero score and zero margin.
    ctx[0]=("A",True,.02);ctx[3]=("B",True,.02)
    cache2=prepare_scores(f,texts,ctx,rm,lm)
    for method in METHODS:
        assert reconstruct_cached(cache2,select_roles(cache2,0.),method,0.,0.)["items"][0]["grossAmount"] is None
