"""Replay original 1000 synthetic observations, without new OCR or deployment."""
import argparse,json
from collections import Counter,defaultdict
from pathlib import Path
from train import load,prepare,check_partition,Reservoir,pairs,true_links,model
from enhance import context_pair
from sweep import prepare_scores,select_roles,reconstruct_cached,metric_counts,metrics
from structure_v2 import reconstruct_explicit,norm,self_test
from spatial_v3 import reconstruct_spatial,self_test as spatial_self_test

def extra_counts(truth,candidate):
    def score(pred_keys,gold_keys,eligible):
        def tup(i,keys):return tuple(norm(i.get(k)) if j==0 else i.get(k) for j,k in enumerate(keys))
        p=Counter(tup(i,pred_keys) for i in candidate["items"] if all(i.get(k) is not None for k in pred_keys[1:]))
        g=Counter(tup(i,gold_keys) for i in truth["items"] if eligible(i))
        return sum(g.values()),sum(p.values()),sum((p&g).values())
    out={}
    for field,p,g,eligible in (
       ("tax",("rawName","taxBasis","taxRate"),("name","taxBasis","taxRate"),lambda i:i.get("taxRate") is not None),
       ("discount",("rawName","individualDiscount"),("name","individualDiscount"),lambda i:bool(i.get("individualDiscount"))),
       ("unit",("rawName","unitPrice"),("name","unitPrice"),lambda i:i.get("unitPrice") is not None)):
        n,c,m=score(p,g,eligible)
        out.update({field+"Gold":n,field+"Candidates":c,field+"Matches":m})
    return Counter(out)

def main(directory):
    self_test()
    spatial_self_test()
    summary=json.loads((Path(directory)/"summary.json").read_text())["summary"]
    if summary["all"]["completed"]!=1000 or summary["all"]["errors"] or summary["storage"]["pngBytesStored"] or summary["templates"]!=60 or not summary["structural"]:
        raise ValueError("expected successful 1000 synthetic structural OCR artifact")
    roles=Reservoir(5000,42);links=Reservoir(50000,43);parts=[]
    for doc in load(directory):
        g,m=doc["gold"],doc["metrics"]
        parts.append({"gold":{k:g[k] for k in ("source","split","layoutGroup","sampleId")},
                      "metrics":{k:m[k] for k in ("split","layoutGroup","sampleId","variant")}})
        if g["split"]!="train":continue
        d=prepare(doc,True);f=d["features"];labels=d["labels"]
        for i,(r,_) in labels.items():roles.add(r,f[i])
        pos=true_links(d)
        for i,j in pairs(d):links.add(int((i,j) in pos),context_pair(f,d["context"],i,j))
    check_partition(parts)
    print("STRUCTURE_V2_TRAIN "+json.dumps({"role":dict(roles.seen),"link":dict(links.seen)}),flush=True)
    rm=model("gbdt").fit(*roles.arrays());lm=model("gbdt").fit(*links.arrays())
    counts=defaultdict(Counter);extra=defaultdict(Counter);routing=defaultdict(Counter)
    for n,doc in enumerate(load(directory),1):
        g=doc["gold"];d=prepare(doc,True);obs=doc["ocr"]["observations"]
        cache=prepare_scores(d["features"],[o["text"] for o in obs],d["context"],rm,lm)
        old=reconstruct_cached(cache,select_roles(cache,.8),"evidence",0.,0.)
        explicit=reconstruct_explicit(obs)
        use=explicit["completeReferenceCoverage"]
        new={**old,"items":explicit["items"]} if use else old
        new={**new,"abstainedFields":sum(i.get(k) is None for i in new["items"] for k in ("quantity","grossAmount"))}
        spatial=reconstruct_spatial(obs)
        use_spatial=spatial["eligible"]
        candidate_v3={**new,"items":spatial["items"]} if use_spatial else new
        split=g["split"];family=str(g["source"]["structuralFamily"]);variant=doc["metrics"]["variant"]
        for key in ((split,"all"),(split,"family:"+family),(split,"variant:"+variant)):
            routing[key].update(images=1,explicit=int(use),fallback=int(not use),spatial=int(use_spatial))
            for name,candidate in (("old",old),("hybrid",new),("hybridV3",candidate_v3)):
                counts[(*key,name)].update(metric_counts(g["truth"],candidate))
                extra[(*key,name)].update(extra_counts(g["truth"],candidate))
        if n%100==0:print("STRUCTURE_V2_PROGRESS "+str(n),flush=True)
    out={}
    for (split,group,name),c in counts.items():
        out.setdefault(split,{}).setdefault(group,{})[name]={**metrics(c),**dict(extra[split,group,name])}
    for (split,group),c in routing.items():out[split][group]["routing"]=dict(c)
    print("STRUCTURE_SPATIAL_REGRESSION_SUMMARY "+json.dumps({"results":out,"scope":"synthetic development replay; validation/test formats were inspected during design, not independent confirmation","deploymentApproved":False},ensure_ascii=False,allow_nan=False),flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("directory",nargs="?");p.add_argument("--self-test",action="store_true");a=p.parse_args()
    if a.self_test:self_test()
    elif a.directory:main(a.directory)
    else:p.error("directory or --self-test required")
