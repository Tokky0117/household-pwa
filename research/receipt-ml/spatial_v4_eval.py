"""Replay both existing synthetic corpora once per fit. No OCR or product-name
auto-correction. Candidate normalization is evaluated separately from raw text."""
import argparse,json
from collections import Counter,defaultdict
from pathlib import Path
from train import load,prepare,check_partition,Reservoir,pairs,true_links,model
from enhance import context_pair
from sweep import prepare_scores,select_roles,reconstruct_cached
from structure_v2 import reconstruct_explicit,norm
from spatial_v3 import reconstruct_spatial as spatial_v3
from spatial_v4 import reconstruct_spatial as spatial_v4,explicit_footers,correction_candidate,self_test
from holdout_eval import field_metrics

def assess(truth,candidate):
    # Original corpus printed all gross, item tax markers; retain raw name.
    truth={**truth,"items":[{"grossPrinted":True,"taxMarkerPrinted":True,**i} for i in truth["items"]]}
    c=field_metrics(truth,candidate.get("items") or [])
    c.update(totalExact=int(candidate.get("receiptTotal")==truth["printedTotal"]),
             countExact=int(candidate.get("printedCount")==truth["printedCount"]),
             footerTotalCandidates=int(candidate.get("receiptTotal") is not None),
             footerCountCandidates=int(candidate.get("printedCount") is not None))
    # Candidate correction is diagnostic, not committed into rawName.
    proposed={**candidate,"items":[{**i,"rawName":correction_candidate(i.get("rawName",i.get("name",""))) or i.get("rawName",i.get("name",""))} for i in candidate.get("items") or []]}
    p=field_metrics(truth,proposed["items"])
    c.update(candidateNameMatches=p["nameMatches"],candidateGrossMatches=p["grossMatches"],
             candidateTupleMatches=p["tupleMatches"],
             nameCorrectionCandidates=sum(correction_candidate(i.get("rawName",i.get("name",""))) is not None for i in candidate.get("items") or []))
    return c

def main(training,holdout):
    self_test()
    tr=json.loads((Path(training)/"summary.json").read_text())["summary"]
    ho=json.loads((Path(holdout)/"summary.json").read_text())["summary"]
    if tr["all"]["completed"]!=1000 or tr["all"]["errors"] or ho["all"]["completed"]!=128 or ho["all"]["errors"] or tr["engineSha256"]!=ho["engineSha256"] or tr["modelHashes"]!=ho["modelHashes"]:
        raise ValueError("unexpected corpus/engine")
    roles=Reservoir(5000,42);links=Reservoir(50000,43);parts=[];training_ids=set()
    for doc in load(training):
        g,m=doc["gold"],doc["metrics"]
        if g["source"]["seed"]==318240517:raise ValueError("holdout leak")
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
    counts=defaultdict(Counter);routing=defaultdict(Counter)
    for corpus,directory in (("original",training),("additional",holdout)):
        for n,doc in enumerate(load(directory),1):
            g=doc["gold"];obs=doc["ocr"]["observations"];src=g["source"]
            if corpus=="additional" and (src["seed"]!=318240517 or g["sampleId"] in training_ids or g["split"]!="test"):
                raise ValueError("holdout mismatch")
            d=prepare(doc,True)
            cache=prepare_scores(d["features"],[o["text"] for o in obs],d["context"],rm,lm)
            old=reconstruct_cached(cache,select_roles(cache,.8),"evidence",0.,0.)
            exp=reconstruct_explicit(obs)
            base={**old,"items":exp["items"]} if exp["completeReferenceCoverage"] else old
            v3=spatial_v3(obs);v4=spatial_v4(obs)
            prev={**base,"items":v3["items"]} if v3["eligible"] else base
            new={**prev,"items":v4["items"]} if v4["eligible"] else prev
            footer=explicit_footers(obs)
            # Missing/ambiguous labelled values remain unknown. If no known
            # label is present, retain the previous learned footer hypothesis.
            for field,flag in (("printedCount","countLabelSeen"),("receiptTotal","totalLabelSeen")):
                if footer[flag]:new[field]=footer[field]
            family=str(src.get("holdoutFamily",src["structuralFamily"]))
            for group in ("all","split:"+g["split"],"family:"+family,"variant:"+doc["metrics"]["variant"]):
                key=(corpus,group)
                routing[key].update(images=1,spatialV3=int(v3["eligible"]),spatialV4=int(v4["eligible"]),
                    explicitCount=int(footer["printedCount"] is not None),explicitTotal=int(footer["receiptTotal"] is not None),
                    equalValueLinks=v4["diagnostics"].get("equalValueLinks",0) if v4["eligible"] else 0)
                for which,c in (("previous",prev),("new",new)):
                    counts[(*key,which)].update(assess(g["truth"],c))
            if n%100==0:print("STRUCTURE_V4_PROGRESS "+json.dumps({"corpus":corpus,"images":n}),flush=True)
    results={}
    for (corpus,group,which),c in counts.items():results.setdefault(corpus,{}).setdefault(group,{})[which]=dict(c)
    for (corpus,group),c in routing.items():results[corpus][group]["routing"]=dict(c)
    print("STRUCTURE_V4_SUMMARY "+json.dumps({"results":results,"scope":"development replay; product name suggestions not applied; equal-value provenance set retained; independent real receipt validation still required","deploymentApproved":False},ensure_ascii=False,allow_nan=False),flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("training",nargs="?");p.add_argument("holdout",nargs="?");p.add_argument("--self-test",action="store_true");a=p.parse_args()
    if a.self_test:self_test()
    elif a.training and a.holdout:main(a.training,a.holdout)
    else:p.error("training and holdout required")
