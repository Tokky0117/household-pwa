"""Research-only reconstruction from predicted roles and links.
No teacher alignment, gold text, or calculated price is used in inference.
"""
from collections import Counter
import re
import unicodedata
import numpy as np

ROLE_MIN = .50
LINK_MIN = .65
LINK_MARGIN = .10

def norm(s):
    return re.sub(r"\s+", "", unicodedata.normalize("NFKC", str(s or "")))

def printed_integer(text, role):
    s=norm(text).replace("−","-")
    if role=="quantity":
        pat=r"([0-9]+)(?:個|点|コ)?"
    elif role=="printed_count":
        pat=r"([0-9]+)(?:点|個)?"
    elif role=="unit_price":
        pat=r"(?:@|単価|単)?([0-9]+(?:,[0-9]{3})*)(?:円)?"
    else:
        pat=r"¥?([0-9]+(?:,[0-9]{3})*)(?:円)?"
    m=re.fullmatch(pat,s)
    if not m:
        return None
    # Reject malformed thousands separators and unreasonably large values.
    raw=m.group(1)
    if "," in raw and not re.fullmatch(r"[0-9]{1,3}(?:,[0-9]{3})+",raw):
        return None
    v=int(raw.replace(",",""))
    if v>100000000 or (role=="quantity" and v<1):
        return None
    return v

def reconstruct(features, texts, role_model, link_model, pair_features):
    """Return only printed-name/quantity/gross-amount candidates and footer evidence."""
    ids=list(features)
    if not ids:
        return {"items":[],"printedCount":None,"receiptTotal":None,"abstainedFields":0}
    if len(ids)>1500:
        raise ValueError("too many OCR observations for research reconstruction")
    probs=role_model.predict_proba(np.asarray([features[i] for i in ids]))
    roles={i:str(role_model.classes_[int(np.argmax(p))]) for i,p in zip(ids,probs) if float(np.max(p))>=ROLE_MIN}
    anchors=sorted((i for i in ids if roles.get(i)=="item_name"),key=lambda i:(features[i][5],features[i][4],i))
    # Each numeric field can belong to only one anchor. Conflicting alternatives
    # are left unknown; never fill a missing amount from quantity or unit price.
    assigned={}
    for role in ("quantity","line_amount"):
        fields=[i for i in ids if roles.get(i)==role]
        if not anchors or not fields:
            continue
        # Score one field at a time to bound memory.
        for j in fields:
            candidates=[i for i in anchors if i!=j]
            if not candidates:
                continue
            x=np.asarray([pair_features(features[i],features[j]) for i in candidates])
            p=link_model.predict_proba(x)[:,list(link_model.classes_).index(1)]
            ranking=sorted(zip(candidates,map(float,p)),key=lambda z:(-z[1],z[0]))
            i,score=ranking[0]
            if score<LINK_MIN or (len(ranking)>1 and score-ranking[1][1]<LINK_MARGIN):
                continue
            assigned.setdefault((i,role),[]).append(j)
    def field(i,role):
        js=assigned.get((i,role),[])
        return printed_integer(texts[js[0]],role) if len(js)==1 else None
    items=[{"rawName":texts[i],"quantity":field(i,"quantity"),"grossAmount":field(i,"line_amount")} for i in anchors]
    def footer(role):
        candidates=[i for i in ids if roles.get(i)==role]
        return printed_integer(texts[candidates[0]],role) if len(candidates)==1 else None
    return {"items":items,"printedCount":footer("printed_count"),"receiptTotal":footer("total"),
            "abstainedFields":sum(x[k] is None for x in items for k in ("quantity","grossAmount"))}

def receipt_score(truth, parsed):
    gold=truth["items"]
    pred=parsed.get("items") or []
    def names(xs):
        return [norm(x.get("rawName",x.get("name"))) for x in xs]
    def tuples(xs,amount):
        return [(n,x.get("quantity"),x.get(amount)) for n,x in zip(names(xs),xs)]
    g=tuples(gold,"printedAmount")
    p=tuples(pred,"grossAmount")
    return {"goldItems":len(g),"predictedItems":len(p),
            "nameMatches":sum((Counter(names(gold)) & Counter(names(pred))).values()),
            "tupleMatches":sum((Counter(g)&Counter(p)).values()),
            "tupleExact":int(g==p),
            "countExact":int(parsed.get("printedCount")==truth["printedCount"]),
            "totalExact":int(parsed.get("receiptTotal")==truth["printedTotal"])}

def aggregate(scores):
    result={k:sum(s[k] for s in scores) for k in ("goldItems","predictedItems","nameMatches","tupleMatches","tupleExact","countExact","totalExact")}
    result["images"]=len(scores)
    for prefix,match in (("name","nameMatches"),("tuple","tupleMatches")):
        tp=result[match];g=result["goldItems"];p=result["predictedItems"]
        result[prefix+"Precision"]=tp/p if p else None
        result[prefix+"Recall"]=tp/g if g else None
        result[prefix+"F1"]=2*tp/(g+p) if g+p else None
    return result

def self_test():
    assert printed_integer("￥1,234","line_amount")==1234
    assert printed_integer("３個","quantity")==3
    assert printed_integer("1,23","line_amount") is None
    assert printed_integer("-100","line_amount") is None
    assert printed_integer("1O0円","line_amount") is None
    assert printed_integer("0個","quantity") is None
    truth={"items":[{"name":"牛乳","quantity":2,"printedAmount":300}],"printedCount":2,"printedTotal":300}
    class Role:
        classes_=np.array(["item_name","quantity","line_amount","printed_count","total"])
        def predict_proba(self,x):
            return np.asarray([np.eye(5)[int(z[0])] for z in x])
    class Link:
        classes_=np.array([0,1])
        def predict_proba(self,x):
            return np.asarray([[.01,.99] for _ in x])
    features={i:np.array([i,0,0,0,0,i,0,0],dtype=float) for i in range(5)}
    texts=["牛乳","２個","￥300","２点","300円"]
    candidate=reconstruct(features,texts,Role(),Link(),lambda a,b:np.concatenate([a,b]))
    score=receipt_score(truth,candidate)
    assert score["tupleMatches"]==score["tupleExact"]==score["totalExact"]==score["countExact"]==1
    features[5]=np.array([2,0,0,0,0,5,0,0],dtype=float)
    candidate=reconstruct(features,texts+["￥400"],Role(),Link(),lambda a,b:np.concatenate([a,b]))
    assert candidate["items"][0]["grossAmount"] is None
    assert receipt_score(truth,candidate)["tupleMatches"]==0
    # No anchor -> no fabricated item.
    assert not reconstruct({1:features[1]},texts,Role(),Link(),lambda a,b:np.concatenate([a,b]))["items"]
