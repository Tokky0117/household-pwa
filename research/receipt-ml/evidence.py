"""Research-only candidate selection using independent printed evidence.
Never create a missing quantity/amount from arithmetic. Keep the original
context-v1 method as a comparison, including its stricter reference veto.
"""
from collections import Counter
import numpy as np
from enhance import context_pair,assign_unique
from reconstruct import printed_integer,norm,ROLE_MIN,LINK_MIN,LINK_MARGIN

def same_row(features,context,i,j):
    return abs(features[i][5]-features[j][5])<=.65*context[i][2]

def reliable_conflict(context,i,j):
    a,sa,_=context[i];b,sb,_=context[j]
    return bool(sa and sb and a is not None and b is not None and a!=b)

def link_scores(features,context,anchors,fields,link_model):
    scores=np.zeros((len(anchors),len(fields)))
    for j,field in enumerate(fields):
        x=np.asarray([context_pair(features,context,i,field) for i in anchors])
        if len(x):
            scores[:,j]=link_model.predict_proba(x)[:,list(link_model.classes_).index(1)]
    for a,i in enumerate(anchors):
        for b,j in enumerate(fields):
            if reliable_conflict(context,i,j):
                scores[a,b]=-1.
    return scores

def explicit_expected_amounts(anchors,assigned,quantity_fields,unit_fields,unit_scores,features,context,texts,
                              minimum=LINK_MIN,margin=LINK_MARGIN):
    """Only an independently linked quantity and a unique adjacent/linked printed unit.
    Use arithmetic as a consistency signal, never as an output field."""
    out={}
    if not unit_fields:
        return out
    unit_assignment=assign_unique(unit_scores,minimum=minimum,margin=margin)
    for a,b in assigned.items():
        q=quantity_fields[b]
        adjacent=[u for u in unit_fields if same_row(features,context,q,u)]
        # Do not use an adjacent unit if multiple quantities or units share its row.
        if len(adjacent)==1 and sum(same_row(features,context,qq,adjacent[0]) for qq in quantity_fields)==1:
            u=adjacent[0]
            if reliable_conflict(context,anchors[a],u) or reliable_conflict(context,q,u):
                continue
            if u in (unit_fields[j] for i,j in unit_assignment.items() if i!=a):
                continue
            if a in unit_assignment and unit_fields[unit_assignment[a]]!=u:
                continue
        elif not adjacent and a in unit_assignment:
            u=unit_fields[unit_assignment[a]]
            if reliable_conflict(context,q,u):
                continue
        else:
            continue
        vq=printed_integer(texts[q],"quantity")
        vu=printed_integer(texts[u],"unit_price")
        if vq is not None and vu is not None and 0<vq*vu<=100000000:
            out[a]=vq*vu
    return out

def boost_observed_amounts(scores,expected,amount_fields,texts,minimum=.40,bonus=.25):
    """Boost only unique exact printed matches with an independent link score.
    A missing or duplicate printed value supplies no extra evidence.
    No contradiction veto: actual receipts can print net/discounted amounts."""
    out=scores.copy()
    values=[printed_integer(texts[j],"line_amount") for j in amount_fields]
    counts=Counter(values); expected_counts=Counter(expected.values())
    boosts=0
    for a,want in expected.items():
        if counts[want]!=1 or expected_counts[want]!=1:
            continue
        j=values.index(want)
        # Require the learned link to support the candidate; never turn a
        # reference conflict or arbitrary match into an accepted amount.
        if out[a,j]>=minimum and out[a,j]>=0:
            out[a,j]=min(1.,out[a,j]+bonus)
            boosts+=1
    return out,boosts

def reconstruct_evidence(features,texts,context,role_model,link_model):
    ids=list(features)
    if len(ids)>1500:
        raise ValueError("too many OCR observations")
    probs=role_model.predict_proba(np.asarray([features[i] for i in ids])) if ids else []
    classes=list(role_model.classes_)
    roles={i:str(classes[int(np.argmax(p))]) for i,p in zip(ids,probs) if float(np.max(p))>=ROLE_MIN}
    anchors=sorted((i for i in ids if roles.get(i)=="item_name"),key=lambda i:(features[i][5],features[i][4],i))
    fields={r:[i for i in ids if roles.get(i)==r and printed_integer(texts[i],r) is not None]
            for r in ("quantity","unit_price","line_amount")}
    matrices={r:link_scores(features,context,anchors,fs,link_model) for r,fs in fields.items()}
    q_assignment=assign_unique(matrices["quantity"])
    expected=explicit_expected_amounts(anchors,q_assignment,fields["quantity"],fields["unit_price"],
                    matrices["unit_price"],features,context,texts)
    amount_scores,boosts=boost_observed_amounts(matrices["line_amount"],expected,fields["line_amount"],texts)
    a_assignment=assign_unique(amount_scores)
    def field(a,r,assignment):
        return printed_integer(texts[fields[r][assignment[a]]],r) if a in assignment else None
    items=[{"rawName":texts[i],"quantity":field(a,"quantity",q_assignment),
            "grossAmount":field(a,"line_amount",a_assignment)} for a,i in enumerate(anchors)]
    def footer(role):
        candidates=[i for i in ids if roles.get(i)==role]
        return printed_integer(texts[candidates[0]],role) if len(candidates)==1 else None
    return {"items":items,"printedCount":footer("printed_count"),"receiptTotal":footer("total"),
            "abstainedFields":sum(x[k] is None for x in items for k in ("quantity","grossAmount")),
            "diagnostics":{"nameCandidates":len(anchors),"quantityCandidates":len(fields["quantity"]),
                 "amountCandidates":len(fields["line_amount"]),"unitCandidates":len(fields["unit_price"]),
                 "quantityAssigned":len(q_assignment),"amountAssigned":len(a_assignment),
                 "independentAmountChecks":len(expected),"amountScoreBoosts":boosts}}

def field_score(truth,parsed):
    """Evaluation only: use name+field multisets to handle repeated product names."""
    gold=truth["items"];pred=parsed.get("items") or []
    def name(x):return norm(x.get("rawName",x.get("name")))
    def keys(xs,k):
        return Counter((name(x),x[k]) for x in xs if x.get(k) is not None)
    complete=sum(x.get("quantity") is not None and x.get("grossAmount") is not None for x in pred)
    return {"goldItems":len(gold),"predictedItems":len(pred),"completeCandidates":complete,
            "quantityCandidates":sum(x.get("quantity") is not None for x in pred),
            "amountCandidates":sum(x.get("grossAmount") is not None for x in pred),
            "quantityMatches":sum((keys(gold,"quantity")&keys(pred,"quantity")).values()),
            "amountMatches":sum((keys(gold,"printedAmount")&keys(pred,"grossAmount")).values()),
            "abstainedFields":sum(x.get(k) is None for x in pred for k in ("quantity","grossAmount"))}

def field_aggregate(rows,tuple_matches):
    counts={k:sum(r[k] for r in rows) for k in ("goldItems","predictedItems","completeCandidates","quantityCandidates",
               "amountCandidates","quantityMatches","amountMatches","abstainedFields")}
    counts["wrongCompleteCandidates"]=counts["completeCandidates"]-tuple_matches
    counts["completePrecision"]=tuple_matches/counts["completeCandidates"] if counts["completeCandidates"] else None
    return counts

def self_test():
    # Missing, duplicate, low-score or explicitly conflicting amount cannot be boosted.
    texts=["¥300","¥200","¥300"]
    scores=np.array([[.51,.10,.52]])
    assert boost_observed_amounts(scores,{0:300},[0,1,2],texts)[1]==0
    assert boost_observed_amounts(np.array([[-1.,.2]]),{0:300},[0,1],texts)[1]==0
    result,n=boost_observed_amounts(np.array([[.51,.1]]),{0:300},[0,1],texts)
    assert n==1 and abs(result[0,0]-.76)<1e-8
    assert boost_observed_amounts(scores,{0:999},[0,1,2],texts)[1]==0
    assert boost_observed_amounts(np.array([[.6],[.7]]),{0:300,1:300},[0],texts)[1]==0
    assert reliable_conflict({0:("a",True,.02),1:("b",True,.02)},0,1)
    assert not reliable_conflict({0:("a",True,.02),1:("b",False,.02)},0,1)
    truth={"items":[{"name":"牛乳","quantity":2,"printedAmount":300},{"name":"牛乳","quantity":1,"printedAmount":150}]}
    pred={"items":[{"rawName":"牛乳","quantity":2,"grossAmount":150},{"rawName":"牛乳","quantity":1,"grossAmount":300}]}
    f=field_score(truth,pred)
    assert f["quantityMatches"]==2 and f["amountMatches"]==2 and field_aggregate([f],0)["wrongCompleteCandidates"]==2
