"""Real receipt failure audit. Diagnostic only: gold is used exclusively for
evaluation, never for constructing or selecting parser output.
No receipt text, image, annotation, or individual record is emitted."""
import argparse,json,re,unicodedata,math
from collections import Counter,defaultdict
from pathlib import Path
from structure_v2 import norm,deskew_rows,money,FOOTER
from spatial_v4 import reconstruct_spatial,role,correction_candidate

JP=re.compile(r'[\u3040-\u30ff\u3400-\u9fff]')
NUM=r'[0-9]+(?:,[0-9]{3})*'
# The currency-marker requirement avoids interpreting product sizes as prices.
PRICE=re.compile(r'(?<![0-9,.])(?:¥\s*('+NUM+r')\s*円?|('+NUM+r')\s*円)(?![0-9,.%])')
BARE_END=re.compile(r'^(.*?)\s+('+NUM+r')\s*$')
EXPLICIT_END=re.compile(r'^(.*?)(?:¥\s*('+NUM+r')\s*円?|('+NUM+r')\s*円)\s*$')
QTY_ANY=re.compile(r'(?:[0-9]+\s*(?:個|点|コ|本|袋|パック)|(?:[xX×]\s*[0-9]+)|[0-9]+\s*[xX×])')
UNIT_ANY=re.compile(r'(?:@|単価|单価)\s*[0-9]+')
TAX_ANY=re.compile(r'(?:8|10)\s*%')
DISCOUNT=re.compile(r'(?:値引|值引|割引|クーポン)')
TAX_TARGET=re.compile(r'(?:対象|对象|対像|小計)')
CORR={'单':'単','剂':'剤'}
def clean(s):return unicodedata.normalize("NFKC",str(s or "")).strip()

def parsed_annotation(s):
    """Only strip an explicit terminal currency. Bare suffix is separately
    counted as a hypothesis; no inferred name/price enters the main metric."""
    t=clean(s)
    m=EXPLICIT_END.fullmatch(t)
    if m and JP.search(m[1]) and not DISCOUNT.search(m[1]):
        return norm(m[1]),int((m[2] or m[3]).replace(",","")),"explicit_currency"
    m=BARE_END.fullmatch(t)
    if m and JP.search(m[1]) and not DISCOUNT.search(m[1]):
        return norm(m[1]),int(m[2].replace(",","")),"bare_suffix_hypothesis"
    return norm(t),None,"unseparated"

def values(ts):
    found=[]
    for s in ts:
        s=clean(s)
        v=money(norm(s))
        if v is not None:
            found.append(v)
            continue
        for m in PRICE.finditer(s):
            found.append(int((m[1] or m[2]).replace(",","")))
    return found

def near_substring(needle,haystack):
    """Levenshtein distance to best substring, not an asserted OCR alignment.
    Returns distance only: no text or reconstructed names in the audit output."""
    if not needle:return 0
    if not haystack:return len(needle)
    prev=[0]*(len(haystack)+1)
    for i,a in enumerate(needle,1):
        cur=[i]
        for j,b in enumerate(haystack,1):
            cur.append(min(prev[j]+1,cur[j-1]+1,prev[j-1]+int(a!=b)))
        prev=cur
    return min(prev)

def best_distance(needle,rows):
    return min((near_substring(needle,r) for r in rows),default=len(needle))

def names(c):
    return [norm(i.get("rawName",i.get("name",""))) for i in c.get("items",[]) or [] if norm(i.get("rawName",i.get("name","")))]

def gate_reasons(s):
    d=s["diagnostics"];items=s["items"];n=len(items)
    reasons=[]
    if n<2:reasons.append("fewer_than_two_items")
    if d["conflicts"]:reasons.append("ambiguous_name_or_ref_row")
    if d["supported"]!=n:reasons.append("not_all_items_have_explicit_quantity_and_unit")
    if d["complete"]<.7*n:reasons.append("less_than_70pct_complete")
    if s["printedCount"] is not None and all(i["quantity"] is not None for i in items) and sum(i["quantity"] for i in items)!=s["printedCount"]:
        reasons.append("printed_count_mismatch")
    if s["printedCount"] is not None and any(i["quantity"] is None for i in items):
        reasons.append("printed_count_not_verifiable")
    return reasons

def self_test():
    assert parsed_annotation("牛乳 ¥128")==("牛乳",128,"explicit_currency")
    assert parsed_annotation("牛乳 128")==("牛乳",128,"bare_suffix_hypothesis")
    assert parsed_annotation("牛乳400g")==("牛乳400g",None,"unseparated")
    assert parsed_annotation("値引き 20円")[2]=="unseparated"
    assert values(["牛乳 ¥128","¥500","8%","400g"])==[128,500]
    assert near_substring("牛乳","国産牛乳400g")==0
    assert near_substring("牛乳","国産牛孔400g")==1
    assert near_substring("牛乳","")==2
    print("REAL_AUDIT_SELF_TEST passed")

def main(data,out):
    self_test()
    manifest=json.loads((Path(data)/"manifest.json").read_text())
    meta=json.loads((Path(out)/"summary.json").read_text())
    if manifest["dataset"]!="icoxfog417/biz-doc-vqa" or manifest["revision"]!="185fad5b76d9340f41c6fb2924145ecf7b1c60be" or len(manifest["records"])!=116:
        raise ValueError("unexpected dataset")
    corpus=Counter();shape=Counter();gate=Counter();fields=Counter();annotations=Counter()
    exact=defaultdict(Counter);money_audit=defaultdict(Counter);tax=Counter();confusions=Counter()
    for idx,record in enumerate(manifest["records"]):
        corpus["images"]+=1
        p=Path(out)/(str(idx)+".json")
        if not p.exists():
            corpus["ocrMissing"]+=1
            continue
        doc=json.loads(p.read_text())["ocr"];obs=doc["observations"]
        raw=[clean(o.get("text")) for o in obs];ts=[norm(x) for x in raw]
        rows=deskew_rows(obs)
        row_text=["".join(ts[i] for i in row) for row in rows]
        joined="".join(row_text)
        pairs=[row_text[j]+row_text[j+1] for j in range(len(rows)-1)]
        row_values=[values([raw[i] for i in row]) for row in rows]
        all_values=set(v for rr in row_values for v in rr)
        row_of={i:j for j,r in enumerate(rows) for i in r}
        types=[role(t)[0] for t in ts]
        first_footer=next((j for j,r in enumerate(rows) if any(FOOTER.fullmatch(ts[i]) for i in r)),len(rows))
        shape.update(observations=len(obs),rows=len(rows),oneObservationRows=sum(len(r)==1 for r in rows),
            multiObservationRows=sum(len(r)>1 for r in rows),
            nameAndMoneyRows=sum(any(types[i]=="name" for i in r) and bool(row_values[j]) for j,r in enumerate(rows)),
            rowsWithCurrency=sum(any(PRICE.search(raw[i]) for i in r) for r in rows),
            rowsWithEmbeddedNameAndCurrency=sum(any(JP.search(raw[i]) and PRICE.search(raw[i]) and money(ts[i]) is None for i in r) for r in rows),
            explicitQuantityTokens=types.count("quantity"),explicitUnitTokens=types.count("unit"),
            otherQuantityNotationTokens=sum(bool(QTY_ANY.search(x)) and k!="quantity" for x,k in zip(raw,types)),
            otherUnitNotationTokens=sum(bool(UNIT_ANY.search(x)) and k!="unit" for x,k in zip(raw,types)),
            explicitTaxTokens=types.count("tax"),taxRateNotationTokens=sum(bool(TAX_ANY.search(x)) for x in raw),
            refTokens=types.count("ref"),unknownOrOtherTokens=types.count("other"))
        for k,test in (
            ("imagesWithExplicitQuantity","quantity" in types),
            ("imagesWithExplicitUnit","unit" in types),
            ("imagesWithBothExplicitQuantityAndUnit","quantity" in types and "unit" in types),
            ("imagesWithAnyQuantityNotation",any(QTY_ANY.search(x) for x in raw)),
            ("imagesWithAnyUnitNotation",any(UNIT_ANY.search(x) for x in raw)),
            ("imagesWithRef","ref" in types),
            ("imagesWithEmbeddedNameAndCurrency",any(JP.search(x) and PRICE.search(x) and money(norm(x)) is None for x in raw)),
            ("imagesWithEarlyFooter",first_footer<len(rows)*.4),
            ("imagesWithoutRecognizedFooter",first_footer==len(rows)),
            ("imagesWithTaxRateNotation",any(TAX_ANY.search(x) for x in raw))):
            shape[k]+=int(test)
        s=reconstruct_spatial(obs)
        d=s["diagnostics"]
        gate["eligible"]+=int(s["eligible"])
        gate["rejected"]+=int(not s["eligible"])
        for reason in gate_reasons(s):gate[reason]+=1
        # A rejection can have multiple causes; distinguish intersections.
        if not s["eligible"] and not gate_reasons(s):gate["other_rejection"]+=1
        fields.update(spatialItems=len(s["items"]),spatialBlocks=d["blocks"],spatialConflicts=d["conflicts"],
            itemsWithQuantity=sum(i["quantity"] is not None for i in s["items"]),
            itemsWithUnit=sum(i["unitPrice"] is not None for i in s["items"]),
            itemsWithAmount=sum(i["grossAmount"] is not None or i["printedNetAmount"] is not None for i in s["items"]),
            itemsWithTax=sum(i["taxRate"] is not None for i in s["items"]),
            itemsWithDiscount=sum(i["individualDiscount"] is not None for i in s["items"]),
            explicitTotal=int(s["receiptTotal"] is not None),explicitCount=int(s["printedCount"] is not None))
        current=doc.get("parsed") or {}
        cand_names={"existingParser":names(current),"spatialWithoutGate":names(s)}
        for n,nn in cand_names.items():
            exact[n].update(outputCount=len(nn))
        for qa in record["qa"]:
            q=norm(qa["question"])
            answers=[clean(x) for x in qa["answers"] if clean(x)]
            if "購入品目" in q:
                annotations["itemQuestions"]+=1
                for answer in answers:
                    a=norm(answer)
                    annotations["answerStrings"]+=1
                    if DISCOUNT.search(a):annotations["containsDiscountLabel"]+=1
                    if not JP.search(a):annotations["withoutJapaneseCharacters"]+=1
                    pname,pv,kind=parsed_annotation(answer)
                    annotations[kind]+=1
                    direct=any(a in t for t in ts)
                    row_hits=[j for j,r in enumerate(row_text) if a in r]
                    same=bool(row_hits)
                    adjacent=any(a in r for r in pairs)
                    anydoc=a in joined
                    # Mutually exclusive ladder: observation -> reconstructed row
                    # -> adjacent rows -> anywhere in ordered text -> no exact.
                    category="singleObservation" if direct else "sameRowOnly" if same else "adjacentRowsOnly" if adjacent else "documentOnly" if anydoc else "notExact"
                    annotations["location_"+category]+=1
                    if not anydoc:
                        corrected_rows=[norm(correction_candidate(r) or r) for r in row_text]
                        annotations["limitedCorrectionRecovers"]+=int(any(a in r for r in corrected_rows))
                        distance=best_distance(a,row_text)
                        if len(a)>=3:
                            annotations["missingLengthAtLeast3"]+=1
                            annotations["withinOneEdit"]+=int(distance<=1)
                            annotations["within20PercentEdits"]+=int(distance<=max(1,math.floor(len(a)*.2)))
                    # Strict raw annotation compared separately from currency-stripped
                    # name and containment. No claim that containment is item accuracy.
                    for method,nn in cand_names.items():
                        c=exact[method]
                        c.update(annotationExpected=1,exactAny=int(a in nn),
                            annotationContainedInOutput=int(any(a in n for n in nn)),
                            outputContainedInAnnotation=int(any(n in a for n in nn if len(n)>=3)))
                        if kind=="explicit_currency":
                            c.update(explicitCurrencyNameExpected=1,explicitCurrencyNameExact=int(pname in nn),
                                explicitCurrencyNameContained=int(any(pname in n for n in nn)))
                    if kind!="unseparated":
                        # Bare suffix is diagnostic only, reported in its own group.
                        c=money_audit[kind];c["expected"]+=1
                        name_rows=[j for j,r in enumerate(row_text) if pname in r]
                        c["nameInOCRRow"]+=int(bool(name_rows))
                        c["priceObservedAnywhere"]+=int(pv in all_values)
                        c["priceObservedSameNameRow"]+=int(any(pv in row_values[j] for j in name_rows))
                        c["priceObservedAdjacentToName"]+=int(any(pv in row_values[k] for j in name_rows for k in (j-1,j,j+1) if 0<=k<len(rows)))
                        for method,can in (("existing",current),("spatial",s)):
                            candidates=can.get("items") or []
                            c[method+"NameAndObservedAmountExact"]+=int(any(norm(i.get("rawName",i.get("name","")))==pname and pv in (i.get("grossAmount"),i.get("printedNetAmount")) for i in candidates))
                    # Count explicit known character variants recoverable from
                    # the raw OCR, without logging the individual name.
                    for foreign,jp in CORR.items():
                        if jp in a and not same and any(a in r.replace(foreign,jp) for r in row_text):
                            confusions[foreign+"->"+jp]+=1
            elif "合計金額" in q:
                m=re.search(r"(8|10)%",q)
                if not m or len(answers)!=1:continue
                v=money(norm(answers[0]))
                if v is None:continue
                rate=m[1];tax["expected"]+=1
                tax["valueSeenAnywhere"]+=int(v in all_values)
                rate_rows=[j for j,r in enumerate(row_text) if re.search(rf"{rate}%",r)]
                label_rows=[j for j in rate_rows if TAX_TARGET.search(row_text[j])]
                tax["rateSeen"]+=int(bool(rate_rows))
                tax["targetLabelSeen"]+=int(bool(label_rows))
                tax["sameRateRowValue"]+=int(any(v in row_values[j] for j in rate_rows))
                tax["sameTargetRowValue"]+=int(any(v in row_values[j] for j in label_rows))
                tax["adjacentTargetRowValue"]+=int(any(v in row_values[k] for j in label_rows for k in (j-1,j,j+1) if 0<=k<len(rows)))
                tax["targetBeforeRate"]+=int(any(re.search(rf"(?:対象|对象|対像|小計).*{rate}%",row_text[j]) for j in label_rows))
                tax["targetAfterRate"]+=int(any(re.search(rf"{rate}%.*(?:対象|对象|対像|小計)",row_text[j]) for j in label_rows))
    if corpus["images"]!=116 or corpus["ocrMissing"]!=meta["errors"]:raise ValueError("audit coverage mismatch")
    summary={"corpus":dict(corpus),"layout":dict(shape),"gateRejectionReasonsNonexclusive":dict(gate),
        "spatialOutputBeforeGate":dict(fields),"annotationAudit":dict(annotations),
        "parserNameDiagnosticsNonexclusive":{k:dict(v) for k,v in exact.items()},
        "annotatedPriceDiagnostics":{k:dict(v) for k,v in money_audit.items()},
        "taxTargetDiagnostics":dict(tax),"limitedCharacterCorrectionRecovery":dict(confusions),
        "scope":"QA strings are partial and may include discounts, prices or other rows. Containment/edit distance are diagnostic, not item accuracy; no gold used for inference; bare price suffix is only a hypothesis; no individual data emitted."}
    print("REAL_RECEIPT_AUDIT "+json.dumps(summary,ensure_ascii=False,allow_nan=False),flush=True)

if __name__=="__main__":
    p=argparse.ArgumentParser();p.add_argument("data",nargs="?");p.add_argument("observations",nargs="?");p.add_argument("--self-test",action="store_true");a=p.parse_args()
    if a.self_test:self_test()
    elif a.data and a.observations:main(a.data,a.observations)
    else:p.error("data and observations required")
