"""Frozen v13.1 evaluation on a new synthetic holdout; no threshold tuning."""
import argparse,json,hashlib
from collections import Counter,defaultdict
from pathlib import Path
from train import load,prepare,check_partition,Reservoir,pairs,true_links,model
from enhance import context_pair
from sweep import prepare_scores,select_roles,reconstruct_cached
from structure_v2 import reconstruct_explicit,norm,self_test
from spatial_v3 import reconstruct_spatial,self_test as spatial_self_test

SEED=318240517
FIELDS=(
 ("name","rawName","name",lambda i:True),
 ("quantity","quantity","quantity",lambda i:True),
 ("gross","grossAmount","printedAmount",lambda i:i["grossPrinted"]),
 ("net","printedNetAmount","printedNetAmount",lambda i:not i["grossPrinted"]),
 ("unit","unitPrice","unitPrice",lambda i:True),
 ("tax",("taxBasis","taxRate"),("taxBasis","taxRate"),lambda i:i["taxMarkerPrinted"]),
 ("discount","individualDiscount","individualDiscount",lambda i:bool(i["individualDiscount"]))
)
def field_metrics(truth,items):
    out=Counter(images=1,goldItems=len(truth["items"]),predictedItems=len(items))
    for label,pk,gk,eligible in FIELDS:
        def value(i,k):
            if isinstance(k,tuple):
                v=tuple(i.get(x) for x in k)
                return v if all(x is not None for x in v) else None
            return i.get(k)
        def pair(i,k):
            name=norm(i.get("rawName",i.get("name")))
            v=value(i,k)
            if label=="name":v=name
            return (name,v) if v is not None else None
        p=Counter(x for i in items if (x:=pair(i,pk)) is not None)
        g=Counter(pair(i,gk) for i in truth["items"] if eligible(i))
        n,m,c=sum(g.values()),sum((p&g).values()),sum(p.values())
        out.update({label+"Expected":n,label+"Matches":m,label+"Candidates":c,label+"WrongOrUnsupported":c-m,label+"MissingOrWrong":n-m})
    # Complete gross tuple only for receipts/lines where gross was printed.
    g=Counter((norm(i["name"]),i["quantity"],i["printedAmount"]) for i in truth["items"] if i["grossPrinted"])
    p=Counter((norm(i.get("rawName",i.get("name"))),i["quantity"],i["grossAmount"]) for i in items if i.get("quantity") is not None and i.get("grossAmount") is not None)
    out.update(tupleExpected=sum(g.values()),tupleCandidates=sum(p.values()),tupleMatches=sum((p&g).values()),wrongComplete=sum(p.values())-sum((p&g).values()))
    return out

def normalized_money(s):
    import re
    m=re.fullmatch(r"¥?([0-9]+(?:,[0-9]{3})*)円?",norm(s))
    return int(m[1].replace(",","")) if m else None

def main(training,holdout):
    self_test()
    spatial_self_test()
    tr=json.loads((Path(training)/"summary.json").read_text())["summary"]
    ho=json.loads((Path(holdout)/"summary.json").read_text())["summary"]
    if tr["all"]["completed"]!=1000 or tr["all"]["errors"] or tr["templates"]!=60 or not tr["structural"] or ho["all"]["completed"]!=128 or ho["all"]["errors"] or ho["templates"]!=8:
        raise ValueError("unexpected corpus size or error")
    if tr["engineSha256"]!=ho["engineSha256"] or tr["modelHashes"]!=ho["modelHashes"]:
        raise ValueError("OCR engine/model mismatch")
    roles=Reservoir(5000,42);links=Reservoir(50000,43);parts=[];training_ids=set()
    for doc in load(training):
        g,m=doc["gold"],doc["metrics"]
        if g["source"]["seed"]==SEED:raise ValueError("holdout leaked")
        training_ids.add(g["sampleId"])
        parts.append({"gold":{k:g[k] for k in ("source","split","layoutGroup","sampleId")},
                      "metrics":{k:m[k] for k in ("split","layoutGroup","sampleId","variant")}})
        if g["split"]!="train":continue
        d=prepare(doc,True);f=d["features"];labels=d["labels"]
        for i,(r,_) in labels.items():roles.add(r,f[i])
        pos=true_links(d)
        for i,j in pairs(d):links.add(int((i,j) in pos),context_pair(f,d["context"],i,j))
    check_partition(parts)
    rm=model("gbdt").fit(*roles.arrays());lm=model("gbdt").fit(*links.arrays())
    counts=defaultdict(Counter);routes=defaultdict(Counter);raw=defaultdict(Counter)
    for doc in load(holdout):
        g=doc["gold"];source=g["source"];obs=doc["ocr"]["observations"]
        if source["seed"]!=SEED or source["generatorVersion"]!=4 or g["split"]!="test" or g["sampleId"] in training_ids:
            raise ValueError("invalid new holdout")
        d=prepare(doc,True)
        cache=prepare_scores(d["features"],[o["text"] for o in obs],d["context"],rm,lm)
        old=reconstruct_cached(cache,select_roles(cache,.8),"evidence",0.,0.)
        explicit=reconstruct_explicit(obs)
        use=explicit["completeReferenceCoverage"]
        new={**old,"items":explicit["items"]} if use else old
        spatial=reconstruct_spatial(obs)
        use_spatial=spatial["eligible"]
        candidate_v3={**old,"items":spatial["items"]} if use_spatial else new
        # Current app parser fields, mapped only where explicitly exposed.
        baseline=doc["ocr"].get("parsed") or {}
        aligned={a["goldTokenId"]:obs[a["observationIndex"]]["text"] for a in doc["alignment"] if a["status"]=="aligned"}
        raw_doc=Counter()
        for t in g["tokens"]:
            if t["role"] in ("line_amount","net_amount"):
                raw_doc.update(expected=1,aligned=int(t["id"] in aligned),numericMatches=int(t["id"] in aligned and normalized_money(aligned[t["id"]])==t["value"]))
        for group in ("all","family:"+source["holdoutFamily"],"variant:"+doc["metrics"]["variant"]):
            routes[group].update(images=1,explicit=int(use),fallback=int(not use),spatial=int(use_spatial),v2Fallback=int(not use_spatial and use),mlFallback=int(not use_spatial and not use))
            raw[group].update(raw_doc)
            for which,candidate in (("existingParser",baseline),("oldML",old),("frozenHybrid",new),("spatialOnly",{"items":spatial["items"]}),("hybridV3",candidate_v3)):
                c=field_metrics(g["truth"],candidate.get("items") or [])
                c.update(totalExact=int(candidate.get("receiptTotal")==g["truth"]["printedTotal"]),countExact=int(candidate.get("printedCount")==g["truth"]["printedCount"]))
                counts[group,which].update(c)
    out={}
    for (group,which),c in counts.items():out.setdefault(group,{})[which]=dict(c)
    for group,c in routes.items():out[group]["routing"]=dict(c);out[group]["ocrAmounts"]=dict(raw[group])
    print("STRUCTURE_SPATIAL_HOLDOUT_SUMMARY "+json.dumps({"results":out,"frozenSettings":{"roleMin":.8,"linkMin":0,"margin":0,"referenceRadius":4.2,"hybrid":"v15 spatial + v13.1 fallback"},"scope":"development replay of inspected synthetic holdout; independent evaluation still required","deploymentApproved":False},ensure_ascii=False,allow_nan=False),flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("training");p.add_argument("holdout");a=p.parse_args();main(a.training,a.holdout)
