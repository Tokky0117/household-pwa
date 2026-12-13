"""Research-only supervised experiment on aligned synthetic OCR observations.
No household data, no model deployment. Scores are conditional on gold alignment.
"""
import argparse
import gzip
import random
import resource
import json
import math
import re
import unicodedata
from pathlib import Path
from collections import Counter
from reconstruct import reconstruct,receipt_score,aggregate,self_test as reconstruction_self_test
from enhance import enrich,context_pair,reconstruct_context,self_test as context_self_test
from evidence import reconstruct_evidence,field_score,field_aggregate,self_test as evidence_self_test
from sweep import ThresholdSweep,prepare_scores,self_test as sweep_self_test
from combined import CombinedSweep,prepare_joint,RADII,self_test as combined_self_test
import numpy as np
from sklearn.ensemble import HistGradientBoostingClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import precision_recall_fscore_support, accuracy_score

SPLITS = ("train", "validation", "test")
FIELDS = {"product_code", "quantity", "unit_price", "line_amount", "tax_marker",
          "individual_discount", "group_discount"}
PATTERNS = (r"\d", r"[¥￥円]", r"^[-−]", r"[@×]", r"個|点|コ",
            r"税|対象|%|軽減", r"割引|値引|クーポン", r"合計|小計|総額",
            r"預り|釣り|現金|支払|カード|ポイント", r"領収|店舗|レシート",
            r"^\d{4}[/.-]", r"^[0-9,.\-¥円]+$", r"^[0-9]{6,13}$",
            r"明細|商品", r"^[A-Za-z0-9]+$", r"税込|内税", r"税抜|外税")

def text_features(text):
    s = unicodedata.normalize("NFKC", str(text)).strip()
    n = max(1, len(s))
    return [min(n, 120)/120, sum(c.isdigit() for c in s)/n,
            sum("\u3040" <= c <= "\u30ff" or "\u4e00" <= c <= "\u9fff" for c in s)/n,
            sum(c.isspace() for c in s)/n] + [float(bool(re.search(p, s))) for p in PATTERNS]

def observation_features(observations, metadata):
    """Features come only from the actual OCR stream and image dimensions."""
    w, h = float(metadata["width"]), float(metadata["height"])
    if not (math.isfinite(w) and math.isfinite(h) and w > 0 and h > 0):
        raise ValueError("invalid OCR frame")
    base = {}
    for i, o in enumerate(observations):
        poly = o.get("poly")
        if not isinstance(poly, list) or len(poly) != 4:
            continue
        try:
            coords = np.asarray(poly, dtype=float)
        except (ValueError, TypeError):
            continue
        if coords.shape != (4, 2) or not np.isfinite(coords).all():
            continue
        x, y = coords.min(axis=0)
        X, Y = coords.max(axis=0)
        if X <= x or Y <= y:
            continue
        confidence = o.get("confidence")
        confidence = float(confidence) if isinstance(confidence, (float, int)) and math.isfinite(confidence) else -1.
        g = np.array([x/w, y/h, X/w, Y/h, (x+X)/(2*w), (y+Y)/(2*h), (X-x)/w, (Y-y)/h])
        base[i] = (g, np.array(text_features(o["text"])), confidence)
    result = {}
    for i, (g, t, c) in base.items():
        near = sorted((abs(g[5]-a[0][5])+0.3*abs(g[4]-a[0][4]), j)
                      for j, a in base.items() if j != i)
        context = []
        for _, j in near[:2]:
            other, tt, _ = base[j]
            context.extend([other[4]-g[4], other[5]-g[5], *tt])
        context.extend([0.] * ((2-min(len(near), 2))*(2+len(t))))
        result[i] = np.array([*g, *t, c, *context])
    return result

def pair_features(anchor, field):
    return np.concatenate([anchor, field, field[:8]-anchor[:8], np.abs(field[:8]-anchor[:8])])

def check_partition(docs):
    groups, samples = {}, {}
    variants = set()
    for d in docs:
        m, g = d["metrics"], d["gold"]
        split, group, sample = m["split"], m["layoutGroup"], m["sampleId"]
        if split not in SPLITS or g["source"]["kind"] != "synthetic":
            raise ValueError("only partitioned synthetic data allowed")
        if (split, group, sample) != (g["split"], g["layoutGroup"], g["sampleId"]):
            raise ValueError("manifest mismatch")
        if groups.setdefault(group, split) != split or samples.setdefault(sample, (group, split)) != (group, split):
            raise ValueError("layout/sample leakage")
        v = (sample, m["variant"])
        if v in variants:
            raise ValueError("duplicate variant")
        variants.add(v)
    if set(groups.values()) != set(SPLITS):
        raise ValueError("missing partition")

def prepare(d,enhanced=False,reference_radius=4.2):
    o = d["ocr"]
    feats = observation_features(o["observations"], o["metadata"])
    context=None
    if enhanced:
        feats,context=enrich(feats,[v["text"] for v in o["observations"]],text_features,reference_radius=reference_radius)
    labels = {}
    token_ids = set()
    tokens = {t["id"]: t for t in d["gold"]["tokens"]}
    for a in d["alignment"]:
        i = a["observationIndex"]
        if a["status"] != "aligned" or i not in feats:
            continue
        t = tokens.get(a["goldTokenId"])
        if i in labels or a["goldTokenId"] in token_ids or not t or t["role"] != a["role"] or t["itemKeys"] != a["itemKeys"]:
            raise ValueError("invalid gold alignment")
        token_ids.add(t["id"])
        labels[i] = (t["role"], set(t["itemKeys"]))
    return {"features": feats, "context":context, "labels": labels, "split": d["metrics"]["split"],
            "observations": len(o["observations"]), "goldTokens": len(tokens)}

def pairs(d, roles=None):
    """Candidate anchors/fields, including non-matching pairs.
    Gold-role evaluation and predicted-role evaluation are reported separately."""
    labels = d["labels"]
    if roles is None:
        roles = {i: v[0] for i, v in labels.items()}
    return [(i,j) for i in labels if roles.get(i) == "item_name"
            for j in labels if j != i and roles.get(j) in FIELDS]

def true_links(d):
    return {(i,j) for i,j in pairs(d) if d["labels"][i][1] & d["labels"][j][1]}

def model(kind):
    if kind == "gbdt":
        return HistGradientBoostingClassifier(max_iter=60, max_leaf_nodes=15,
                min_samples_leaf=5, l2_regularization=1., class_weight="balanced",
                early_stopping=False, random_state=42)
    return make_pipeline(StandardScaler(), LogisticRegression(max_iter=1000,
                         class_weight="balanced", random_state=42))

class Reservoir:
    """Bound retained rows per label; deterministic uniform reservoir within each label."""
    def __init__(self, limit, seed):
        self.limit = limit
        self.random = random.Random(seed)
        self.seen = Counter()
        self.rows = {}

    def add(self, label, features):
        self.seen[label] += 1
        rows = self.rows.setdefault(label, [])
        if len(rows) < self.limit:
            rows.append(np.asarray(features,dtype=np.float32))
        else:
            slot = self.random.randrange(self.seen[label])
            if slot < self.limit:
                rows[slot] = np.asarray(features,dtype=np.float32)

    def arrays(self):
        return (np.asarray([x for rows in self.rows.values() for x in rows],dtype=np.float32),
                [label for label, rows in self.rows.items() for _ in rows])

def train_and_compare(docs,enhanced=False,sweep_thresholds=False,combined_search=False,reference_radius=4.2):
    # Consume one compressed document at a time; keep only compact split metadata,
    # bounded training reservoirs, and held-out features (no images/raw parsed docs).
    partition_docs, data = [], []
    roles = Reservoir(5000,42)
    links = Reservoir(50000,43)
    parts = {s:{"images":0,"aligned":0,"observations":0,"goldTokens":0} for s in SPLITS}
    for doc in docs:
        g,m=doc["gold"],doc["metrics"]
        partition_docs.append({"gold":{k:g[k] for k in ("source","split","layoutGroup","sampleId")},
                               "metrics":{k:m[k] for k in ("split","layoutGroup","sampleId","variant")}})
        d=prepare(doc,enhanced,reference_radius)
        s=d["split"]
        if s not in parts:
            raise ValueError("invalid split")
        part=parts[s]
        part["images"]+=1
        part["aligned"]+=len(d["labels"])
        part["observations"]+=d["observations"]
        part["goldTokens"]+=d["goldTokens"]
        if s!="train":
            # Keep only OCR text, held-out truth and existing baseline counters.
            # The reconstruction function receives features/text only.
            if "truth" in g:
                d["receiptTruth"]=g["truth"]
                d["family"]=str(g["source"].get("structuralFamily",g["layoutGroup"]))
                d["ocrTexts"]=[o["text"] for o in doc["ocr"]["observations"]]
                d["baseline"]={k:m[k] for k in ("goldItems","predictedItems","nameMatches","tupleMatches","tupleExact","countExact","totalExact")}
            data.append(d)
            continue
        f, labels=d["features"],d["labels"]
        for i,(role,_) in labels.items():
            roles.add(role,f[i])
        pos=true_links(d)
        for i,j in pairs(d):
            links.add(int((i,j) in pos),context_pair(f,d['context'],i,j) if enhanced else pair_features(f[i],f[j]))
    check_partition(partition_docs)
    rx,ry=roles.arrays()
    px,py=links.arrays()
    if len(set(ry)) < 2 or set(py) != {0,1}:
        raise ValueError("insufficient aligned training labels or links")
    report={"scope":"aligned synthetic OCR observations only; not receipt accuracy",
            "trainRoleLabels":dict(Counter(ry)),"trainPairLabels":dict(Counter(py)),
            "trainRoleSeen":dict(roles.seen),"trainPairSeen":dict(links.seen),
            "reservoirLimits":{"perRole":roles.limit,"perLinkClass":links.limit},
            "partitions":parts,"models":{},"featureVersion":"context-v1" if enhanced else "baseline-v1",
            "referenceRadius":reference_radius if enhanced else None}
    for s in SPLITS:
        if not parts[s]["images"] or not parts[s]["aligned"]:
            raise ValueError("empty aligned partition: "+s)
    def links_metrics(tp, fp, fn):
        precision = tp/(tp+fp) if tp+fp else None
        recall = tp/(tp+fn) if tp+fn else None
        f1 = 2*tp/(2*tp+fp+fn) if 2*tp+fp+fn else None
        return {"tp":tp,"fp":fp,"fn":fn,"precision":precision,"recall":recall,"f1":f1}
    for kind in (("gbdt",) if enhanced else ("logistic", "gbdt")):
        role_model = model(kind).fit(np.asarray(rx), ry)
        link_model = model(kind).fit(np.asarray(px), py)
        results = {}
        sweep=ThresholdSweep() if enhanced and sweep_thresholds else None
        joint=CombinedSweep(reference_radius) if enhanced and combined_search else None
        # Neither validation nor test labels influence model fitting.
        for s in ("validation", "test"):
            actual, predicted = [], []
            oracle_counts = np.zeros(3,dtype=int)
            cascade_counts = np.zeros(3,dtype=int)
            receipt_scores,baseline_scores=[],[]
            abstained_fields=0
            variants={"strict":[],"evidence":[]} if enhanced else {"baseline":[]}
            for d in [d for d in data if d["split"] == s]:
                f, labels = d["features"], d["labels"]
                if "receiptTruth" in d:
                    candidate=(reconstruct_context(f,d["ocrTexts"],d["context"],role_model,link_model)
                               if enhanced else reconstruct(f,d["ocrTexts"],role_model,link_model,pair_features))
                    receipt_scores.append(receipt_score(d["receiptTruth"],candidate))
                    baseline_scores.append(d["baseline"])
                    abstained_fields+=candidate["abstainedFields"]
                    def record(which,c):
                        variants[which].append({"family":d["family"],"receipt":receipt_score(d["receiptTruth"],c),
                            "fields":field_score(d["receiptTruth"],c),"diagnostics":c.get("diagnostics",{})})
                    record("strict" if enhanced else "baseline",candidate)
                    if enhanced:
                        alternative=reconstruct_evidence(f,d["ocrTexts"],d["context"],role_model,link_model)
                        record("evidence",alternative)
                        if sweep is not None:
                            cached=prepare_scores(f,d["ocrTexts"],d["context"],role_model,link_model)
                            sweep.observe(s,d["family"],d["receiptTruth"],cached,candidate,alternative)
                        if joint is not None:
                            cached_joint=prepare_joint(f,d["ocrTexts"],d["context"],role_model,link_model)
                            joint.observe(s,d["family"],d["receiptTruth"],cached_joint)
                if not labels:
                    continue
                ids = list(labels)
                pred = dict(zip(ids, role_model.predict(np.asarray([f[i] for i in ids]))))
                actual.extend(labels[i][0] for i in ids)
                predicted.extend(pred[i] for i in ids)
                true = true_links(d)
                for candidates, counts in ((pairs(d),oracle_counts),(pairs(d,pred),cascade_counts)):
                    selected = set()
                    if candidates:
                        x = np.asarray([context_pair(f,d["context"],i,j) if enhanced else pair_features(f[i],f[j]) for i,j in candidates])
                        prob = link_model.predict_proba(x)[:,list(link_model.classes_).index(1)]
                        selected = {p for p,q in zip(candidates,prob) if q >= .5}
                    counts += [len(selected & true),len(selected-true),len(true-selected)]
            p,r,f,_ = precision_recall_fscore_support(actual,predicted,average="macro",zero_division=0)
            classes = sorted(set(actual)|set(predicted))
            _,_,per_f,support = precision_recall_fscore_support(actual,predicted,labels=classes,zero_division=0)
            results[s] = {"roleAccuracy":accuracy_score(actual,predicted),
                "roleMacroF1":f,"roleMacroPrecision":p,"roleMacroRecall":r,
                "roleSupport":dict(zip(classes,map(int,support))),
                "roleF1":dict(zip(classes,map(float,per_f))),
                "unseenRoles":sorted(set(actual)-set(ry)),
                "linkOracleRoles":links_metrics(*map(int,oracle_counts)),
                "linkPredictedRoles":links_metrics(*map(int,cascade_counts))}
            if receipt_scores:
                results[s]["receiptComparison"]={"scope":"all observations, printed name/quantity/gross amount and footer only",
                    "baseline":aggregate(baseline_scores),"ml":aggregate(receipt_scores),"abstainedFields":abstained_fields}
            if receipt_scores:
                def summarize(rows):
                    a=aggregate([x["receipt"] for x in rows])
                    return {"receipt":a,"fields":field_aggregate([x["fields"] for x in rows],a["tupleMatches"]),
                            "diagnostics":dict(sum((Counter(x["diagnostics"]) for x in rows),Counter()))}
                results[s]["reconstructionVariants"]={k:{"overall":summarize(rows),
                    "byFamily":{family:summarize([x for x in rows if x["family"]==family])
                                for family in sorted({x["family"] for x in rows})}}
                    for k,rows in variants.items() if rows}
        # Development comparison only. Choose using validation only and require
        # no decline in precision among complete candidates; never select by test.
        if enhanced and "reconstructionVariants" in results["validation"]:
            v=results["validation"]["reconstructionVariants"]
            a,b=v["strict"]["overall"],v["evidence"]["overall"]
            ap=a["fields"]["completePrecision"];bp=b["fields"]["completePrecision"]
            af=a["receipt"]["tupleF1"] or 0.;bf=b["receipt"]["tupleF1"] or 0.
            selected="evidence" if bf>af and bp is not None and (ap is None or bp>=ap) else "strict"
            results["validationSelection"]={"variant":selected,"rule":"higher validation tuple F1 with no loss in complete-candidate precision",
                "testForSelected":results["test"]["reconstructionVariants"][selected]["overall"],
                "deploymentApproved":False}
        if sweep is not None:
            results["thresholdSweep"]=sweep.report()
        if joint is not None:
            results["combinedSweep"]=joint.report()
        report["models"][kind] = results
    report["peakProcessRssKiB"]=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
    return report

def load(directory):
    path = Path(directory).resolve()
    summary = json.loads((path/"summary.json").read_text())
    count = 0
    for row in summary["results"]:
        if row["status"] != "ok":
            raise ValueError("OCR errors must be resolved before training")
        key = row["key"]
        if not re.fullmatch(r"synthetic-\d+-\d+-\d+-(clean|degraded)",key):
            raise ValueError("invalid sample key")
        compressed=path/(key+".json.gz")
        if compressed.exists():
            with gzip.open(compressed,"rt",encoding="utf-8") as stream:
                d=json.load(stream)
        else:
            d=json.loads((path/(key+".json")).read_text(encoding="utf-8"))
        if d["metrics"] != row:
            raise ValueError("summary mismatch")
        count+=1
        yield d
    if count != summary["summary"]["all"]["attempted"]:
        raise ValueError("missing observations")

def self_test():
    # Artificial observations, NOT PaddleOCR, just test feature/fit/evaluation contracts.
    docs = []
    for k in range(6):
        split = SPLITS[0 if k<4 else k-3]
        sample = "mock-"+str(k)
        roles = ["item_name","line_amount","item_name","line_amount","payment"]
        texts = ["牛乳","¥120","食パン","¥200","現金"]
        keys = [["i1"],["i1"],["i2"],["i2"],[]]
        tokens = [{"id":str(i),"role":r,"itemKeys":keys[i]} for i,r in enumerate(roles)]
        obs = [{"text":t,"poly":[[10+(i%2)*60,10+(i//2)*30],[35+(i%2)*60,10+(i//2)*30],
                 [35+(i%2)*60,20+(i//2)*30],[10+(i%2)*60,20+(i//2)*30]]} for i,t in enumerate(texts)]
        align = [{"observationIndex":i,"goldTokenId":str(i),"role":r,"itemKeys":keys[i],"status":"aligned"} for i,r in enumerate(roles)]
        docs.append({"gold":{"source":{"kind":"synthetic"},"split":split,"layoutGroup":sample,"sampleId":sample,"tokens":tokens},
                     "metrics":{"split":split,"layoutGroup":sample,"sampleId":sample,"variant":"clean"},
                     "ocr":{"observations":obs,"metadata":{"width":120,"height":120}},"alignment":align})
    report = train_and_compare(docs)
    assert report["partitions"]["train"]["images"] == 4
    assert report["trainPairLabels"] == {1:8,0:8}
    assert set(report["models"]) == {"gbdt","logistic"}
    bad = json.loads(json.dumps(docs))
    bad[-1]["gold"]["layoutGroup"] = bad[-1]["metrics"]["layoutGroup"] = "mock-0"
    try:
        check_partition(bad)
    except ValueError:
        pass
    else:
        raise AssertionError("leak accepted")
    a,b=Reservoir(3,42),Reservoir(3,42)
    for i in range(100):
        a.add("label",[i])
        b.add("label",[i])
    assert a.seen["label"]==100 and len(a.rows["label"])==3
    assert np.array_equal(a.arrays()[0],b.arrays()[0])
    reconstruction_self_test()
    context_self_test()
    evidence_self_test()
    sweep_self_test()
    combined_self_test()
    improved=train_and_compare(docs,enhanced=True)
    assert set(improved["models"])=={"gbdt"}
    assert improved["trainPairLabels"]==report["trainPairLabels"]
    print("TRAINING_CONTRACT_SELF_TEST passed")

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("directory", nargs="?")
    parser.add_argument("--self-test", action="store_true")
    parser.add_argument("--compare-context", action="store_true")
    parser.add_argument("--sweep-thresholds", action="store_true")
    parser.add_argument("--combined-search", action="store_true")
    args = parser.parse_args()
    if args.self_test:
        self_test()
    elif args.directory:
        print("STRUCTURE_ML_EXPERIMENT "+json.dumps(train_and_compare(load(args.directory)),ensure_ascii=False,allow_nan=False),flush=True)
        if args.combined_search and not (args.compare_context and args.sweep_thresholds):
            parser.error("--combined-search requires --compare-context --sweep-thresholds")
        if args.compare_context:
            context=train_and_compare(load(args.directory),enhanced=True,sweep_thresholds=args.sweep_thresholds,
                                      combined_search=args.combined_search,reference_radius=4.2)
            # Keep each log line compact. The entire grid is split into batches;
            # no model re-fitting or new OCR is done for any of these rows.
            sweep=context["models"]["gbdt"].pop("thresholdSweep",None)
            joint=context["models"]["gbdt"].pop("combinedSweep",None)
            print("STRUCTURE_ML_CONTEXT_EXPERIMENT "+json.dumps(context,ensure_ascii=False,allow_nan=False),flush=True)
            if sweep is not None:
                grid={s:sweep.pop(s+"Rows") for s in ("validation","test")}
                print("STRUCTURE_ML_THRESHOLD_SUMMARY "+json.dumps(sweep,ensure_ascii=False,allow_nan=False),flush=True)
                for s,rows in grid.items():
                    for start in range(0,len(rows),25):
                        print("STRUCTURE_ML_THRESHOLD_GRID "+json.dumps({"split":s,"offset":start,"rows":rows[start:start+25]},ensure_ascii=False,allow_nan=False),flush=True)
            if args.combined_search:
                from search_report import compare_combined
                runs=[joint]
                for radius in RADII:
                    if radius==4.2:
                        continue
                    print("STRUCTURE_ML_REFERENCE_RADIUS_START "+str(radius),flush=True)
                    extra=train_and_compare(load(args.directory),enhanced=True,combined_search=True,reference_radius=radius)
                    runs.append(extra["models"]["gbdt"]["combinedSweep"])
                compare_combined(runs,sweep,grid)
        elif args.sweep_thresholds:
            parser.error("--sweep-thresholds requires --compare-context")
    else:
        parser.error("directory or --self-test required")
