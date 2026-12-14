"""Frozen synthetic-trained parsers evaluated on real BizDocVQA.
Gold is partial QA, not complete item tuples. Never fit to this dataset.
No per-image content is printed. Only aggregated results are returned."""
import argparse,json,re
from pathlib import Path
from collections import Counter,defaultdict
from train import load,prepare,check_partition,Reservoir,pairs,true_links,model,observation_features,text_features
from enhance import context_pair,enrich
from sweep import prepare_scores,select_roles,reconstruct_cached
from structure_v2 import reconstruct_explicit,norm,deskew_rows,money
from spatial_v4 import reconstruct_spatial,explicit_footers,correction_candidate

def names(candidate,corrected=False):
    values=[str(i.get("rawName",i.get("name",""))) for i in candidate.get("items",[]) or []]
    return [norm((correction_candidate(s) or s) if corrected else s) for s in values if norm(s)]

def numeric(s):
    return money(norm(s).replace("$","¥"))

def tax_targets(obs):
    vals=defaultdict(list)
    # Only explicit printed target/subtotal labels qualify, not a computed sum.
    for row in deskew_rows(obs):
        ts=[norm(obs[i]["text"]) for i in row]
        for rate in (8,10):
            labels=[s for s in ts if re.search(rf"{rate}%.*(?:対象|对象|対像|小計)",s)
                    and not re.search(r"(?:税額|消費税|内税|外税)",s)]
            if len(labels)!=1:continue
            label=labels[0]
            numbers=[numeric(s) for s in ts if s!=label and numeric(s) is not None]
            m=re.search(r"[¥￥]([0-9,]+)(?:円)?$",label)
            if m:numbers.append(int(m[1].replace(",","")))
            if len(numbers)==1:vals[rate].append(numbers[0])
    return {r:v[0] for r,v in vals.items() if len(v)==1}

def main(training,data,out):
    manifest=json.loads((Path(data)/"manifest.json").read_text())
    meta=json.loads((Path(out)/"summary.json").read_text())
    tr=json.loads((Path(training)/"summary.json").read_text())["summary"]
    if tr["all"]["completed"]!=1000 or tr["all"]["errors"] or tr["engineSha256"]!=meta["engineSha256"] or tr["modelHashes"]!=meta["modelHashes"]:
        raise ValueError("unexpected training/OCR identity")
    roles=Reservoir(5000,42);links=Reservoir(50000,43);parts=[]
    for doc in load(training):
        g,m=doc["gold"],doc["metrics"]
        parts.append({"gold":{k:g[k] for k in ("source","split","layoutGroup","sampleId")},
                      "metrics":{k:m[k] for k in ("split","layoutGroup","sampleId","variant")}})
        if g["split"]!="train":continue
        d=prepare(doc,True);f=d["features"];labels=d["labels"]
        for i,(r,_) in labels.items():roles.add(r,f[i])
        pos=true_links(d)
        for i,j in pairs(d):links.add(int((i,j) in pos),context_pair(f,d["context"],i,j))
    check_partition(parts)
    rm=model("gbdt").fit(*roles.arrays());lm=model("gbdt").fit(*links.arrays())
    metrics=defaultdict(Counter);routes=Counter();question_types=Counter()
    for index,row in enumerate(manifest["records"]):
        p=Path(out)/(str(index)+".json")
        routes["images"]+=1
        raw_rows=[];targets={};methods={k:{"items":[]} for k in ("existingParser","oldML","frozenHybrid")}
        if p.exists():
            o=json.loads(p.read_text())["ocr"];obs=o["observations"]
            raw_rows=["".join(norm(obs[i]["text"]) for i in r) for r in deskew_rows(obs)]
            targets=tax_targets(obs)
            methods["existingParser"]=o.get("parsed") or {}
            try:
                f=observation_features(obs,o["metadata"])
                f,ctx=enrich(f,[v["text"] for v in obs],text_features,reference_radius=4.2)
                cache=prepare_scores(f,[v["text"] for v in obs],ctx,rm,lm)
                old=reconstruct_cached(cache,select_roles(cache,.8),"evidence",0.,0.)
                e=reconstruct_explicit(obs);s=reconstruct_spatial(obs)
                new={**old,"items":s["items"]} if s["eligible"] else {**old,"items":e["items"]} if e["completeReferenceCoverage"] else old
                footer=explicit_footers(obs)
                for field,flag in (("printedCount","countLabelSeen"),("receiptTotal","totalLabelSeen")):
                    if footer[flag]:new[field]=footer[field]
                methods.update(oldML=old,frozenHybrid=new)
                routes.update(spatial=int(s["eligible"]),explicit=int(not s["eligible"] and e["completeReferenceCoverage"]),ml=int(not s["eligible"] and not e["completeReferenceCoverage"]))
            except Exception:
                routes["reconstructionErrors"]+=1
        else:routes["ocrErrors"]+=1
        for qa in row["qa"]:
            q=norm(qa["question"]);a=[norm(x) for x in qa["answers"] if norm(x)]
            if "購入品目" in q:
                question_types["itemQA"]+=1
                if not a:continue
                # Annotations may contain discount rows or amounts in item strings.
                # Report exact annotated text recall, not complete product accuracy.
                g=Counter(a)
                for method,c in methods.items():
                    n=Counter(names(c))
                    normalized=Counter(names(c,True))
                    metrics[method].update(itemExpected=len(a),itemMatches=sum((g&n).values()),itemMatchesWithCorrection=sum((g&normalized).values()),itemOutputCount=sum(n.values()),itemQA=1)
                metrics["rawOCR"].update(itemExpected=len(a),itemSubstringPresent=sum(any(x in r for r in raw_rows) for x in a),itemQA=1)
            elif "合計金額" in q:
                m=re.search(r"(8|10)%",q)
                if m:
                    rate=int(m[1]);question_types[f"taxTarget{rate}QA"]+=1
                    v=numeric(a[0]) if len(a)==1 else None
                    if v is None:continue
                    pred=targets.get(rate)
                    metrics["explicitTaxTarget"].update(expected=1,matched=int(pred==v),candidate=int(pred is not None),wrong=int(pred is not None and pred!=v))
                    continue
                # Only an explicit unqualified overall total question counts.
                if q not in ("合計金額は?","合計金額は？"):continue
                v=numeric(a[0]) if len(a)==1 else None
                if v is None:continue
                for method,c in methods.items():
                    pred=c.get("receiptTotal")
                    metrics[method].update(totalExpected=1,totalMatched=int(pred==v),totalCandidate=int(pred is not None))
    print("REAL_RECEIPT_SUMMARY "+json.dumps({"source":manifest["dataset"],"revision":manifest["revision"],"license":manifest["license"],"routes":dict(routes),"questionTypes":dict(question_types),"metrics":{k:dict(v) for k,v in metrics.items()},"scope":"partial annotated item-name recall and explicitly labelled tax target values; not complete receipt line accuracy; no real training; no product identity inference","deploymentApproved":False},ensure_ascii=False),flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("training");p.add_argument("data");p.add_argument("observations");a=p.parse_args();main(a.training,a.data,a.observations)
