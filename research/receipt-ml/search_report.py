"""Compare all original and joint search settings; choose on validation only."""
import json
def compare_combined(runs,original,original_grid):
    def emit(tag,obj):
        print(tag+" "+json.dumps(obj,ensure_ascii=False,allow_nan=False),flush=True)
    # Original threshold grid retained in full. For the combined search,
    # choose one operating point across all three feature/train variants.
    floor=original["validationPrecisionFloor"]
    candidates=[]
    for v,t in zip(original_grid["validation"],original_grid["test"]):
        keys=original["columns"];vd=dict(zip(keys,v));td=dict(zip(keys,t))
        candidates.append({"mode":"original","radius":4.2,"config":v[:4],
             "validation":{k:vd[k] for k in keys[4:]},"test":{k:td[k] for k in keys[4:]}})
    for run in runs:
        keys=run["resultColumns"];n=len(run["configColumns"])
        meta={k:run[k] for k in ("radius","configColumns","resultColumns","gridCount","images")}
        emit("STRUCTURE_ML_COMBINED_META",meta)
        for s in ("validation","test"):
            rows=run[s+"Rows"]
            for start in range(0,len(rows),25):
                emit("STRUCTURE_ML_COMBINED_GRID",{"radius":run["radius"],"split":s,"offset":start,"rows":rows[start:start+25]})
        for v,t in zip(run["validationRows"],run["testRows"]):
            assert v[:n]==t[:n]
            candidates.append({"mode":"joint","radius":run["radius"],"config":v[:n],
                 "validation":dict(zip(keys,v[n:])),"test":dict(zip(keys,t[n:]))})
    def eligible(m):
        return m["completeCandidates"]>0 and m["completePrecision"] is not None and (floor is None or m["completePrecision"]>=floor)
    def rank(c):
        m=c["validation"]
        return (m["tupleF1"] or 0.,m["tupleMatches"],m["completePrecision"] or 0.,-m["wrongComplete"])
    pool=[c for c in candidates if eligible(c["validation"])]
    selected=max(pool,key=rank) if pool else candidates[0]
    maximum=max(candidates,key=lambda c:(c["validation"]["tupleRecall"] or 0.,c["validation"]["completePrecision"] or 0.))
    # Include selected joint setting's structural-family diagnostics.
    def point(c):
        if c["mode"]=="joint":
            run=next(r for r in runs if r["radius"]==c["radius"])
            n=len(run["configColumns"]);keys=run["resultColumns"]
            return {**c,"byFamily":{s:{f:dict(zip(keys,next(r[n:] for r in rows if r[:n]==c["config"])))
                       for f,rows in fam.items()} for s,fam in run["familyMetrics"].items()}}
        return c
    emit("STRUCTURE_ML_COMBINED_SUMMARY",{"originalGridCount":len(original_grid["validation"]),
        "jointGridCount":sum(r["gridCount"] for r in runs),"totalGridCount":len(candidates),
        "validationPrecisionFloor":floor,"eligibleCount":len(pool),
        "selected":point(selected),"maxRecallOnValidation":point(maximum),
        "bestOriginal":original["selected"],
        "bestJointByRadius":[point(max([c for c in candidates if c["mode"]=="joint" and c["radius"]==r["radius"]],
                   key=lambda c:(eligible(c["validation"]),*rank(c)))) for r in runs],
        "deploymentApproved":False,
        "limitations":"Coarse crossed grid, not exhaustive cross product of all 350 thresholds. Test split is exploratory; no threshold/model selection uses test metrics."})
