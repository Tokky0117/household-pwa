"""Conservative OCR-only structural reconstruction; no gold data at inference."""
import re, unicodedata
from collections import defaultdict
import numpy as np

def norm(s):
    return re.sub(r'\s+','',unicodedata.normalize('NFKC',str(s or '')))
REF=re.compile(r'(?:明細(?:番号)?|商品(?:番号)?|番号|行|No\.?|#)([A-Za-z]*[0-9]+|[A-Za-z]+[lI])',re.I)
SECTION=re.compile(r'(?:商品一覧|品名内訳|金額一覧|金額内訳|商品内訳|数量金額一覧|購入明細|商品コード・数量|明細金額一覧)')
FOOTER=re.compile(r'(?:小計|合計|総額|お買上合計|合計金額|(?:税込|税抜|税达|税拔|内税|外税)\d+%[対对][象像]|(?:内税|外税|消費税)\(?\d+%\)?|お買上点数|お預り|お釣り|ポイント残高|.*一括割引)')
DISCOUNT=re.compile(r'(?:値引|值引|割引|クーポン)(?:き|!)?')
TAX=re.compile(r'(税込|税抜|税达|税拔|内税|外税)(\d+)%')
QTY=re.compile(r'([0-9]+)(?:個|点|コ)')
UNIT=re.compile(r'(?:@|単価|单価|単)([0-9]+(?:,[0-9]{3})*)')
AMOUNT=re.compile(r'(¥?)([0-9]+(?:,[0-9]{3})*)(円?)')
NEG=re.compile(r'(?:[-−]¥?([0-9]+(?:,[0-9]{3})*)円?|¥?([0-9]+(?:,[0-9]{3})*)円?[-−])')
OTHER=re.compile(r'(?:明細額|金額|数量|単価|品名|商品名|商品コード|[A-Z][対对][象像])')

def intval(s):
    return int(s.replace(',',''))

def money(s):
    m=AMOUNT.fullmatch(s)
    if not m:return None
    v=intval(m[2]);return v if v<=100000000 else None

def deskew_rows(observations):
    points={};slopes=[];heights=[]
    for i,o in enumerate(observations):
        try:p=np.asarray(o['poly'],dtype=float)
        except (ValueError,TypeError,KeyError):continue
        if p.shape!=(4,2) or not np.isfinite(p).all():continue
        w=p[1,0]-p[0,0];h=(p[3,1]-p[0,1]+p[2,1]-p[1,1])/2
        if w<=0 or h<=0:continue
        slopes.append((p[1,1]-p[0,1])/w);heights.append(h);points[i]=p.mean(axis=0)
    if not points:return []
    slope=float(np.median(slopes));height=float(np.median(heights));ys={i:y-slope*x for i,(x,y) in points.items()}
    rows=[]
    for i in sorted(points,key=lambda i:(ys[i],points[i][0],i)):
        if rows and abs(ys[i]-np.median([ys[j] for j in rows[-1]]))<=.45*height:rows[-1].append(i)
        else:rows.append([i])
    return [sorted(r,key=lambda i:points[i][0]) for r in rows]

def reference_aliases(rows,texts):
    """Repair l/I vs 1 only with matching independent printed sequences.

    Do not globally rewrite letters in reference IDs or product codes.
    Require explicit section boundaries, equal sequence lengths, identical
    contiguous suffixes beginning at 2, and both forms of the first ID.
    """
    sections=[[]]
    for row in rows:
        ts=[texts[i] for i in row]
        if any(FOOTER.fullmatch(t) for t in ts):
            break
        if any(SECTION.fullmatch(t) for t in ts):
            if sections[-1]:
                sections.append([])
            continue
        refs={m[1].lower() for t in ts if (m:=REF.fullmatch(t))}
        if len(refs)>1:
            return {}
        if refs:
            key=next(iter(refs))
            if not sections[-1] or sections[-1][-1]!=key:
                sections[-1].append(key)
    sections=[x for x in sections if x]
    if len(sections)<2 or len(sections[0])<2:
        return {}
    m=re.fullmatch(r'([a-z]+)2',sections[0][1])
    if not m:
        return {}
    prefix=m[1]
    want=[prefix+str(n) for n in range(1,len(sections[0])+1)]
    bad=prefix+'l'
    if (all(len(seq)==len(want) and seq[0] in (bad,want[0]) and seq[1:]==want[1:] for seq in sections)
            and {seq[0] for seq in sections}=={bad,want[0]}):
        return {bad:want[0]}
    return {}

def reconstruct_explicit(observations):
    texts=[norm(o['text']) for o in observations];rows=deskew_rows(observations)
    aliases=reference_aliases(rows,texts)
    groups=defaultdict(list);current=None;section=0;seen=set();blocked=False
    for row in rows:
        ts=[texts[i] for i in row]
        # Labelled summary/payment rows close the item region. Section headings
        # delimit blocks. Do not classify their positive numbers as item amounts.
        if any(FOOTER.fullmatch(t) for t in ts):current=None;blocked=True;continue
        if any(SECTION.fullmatch(t) for t in ts):current=None;section+=1;continue
        refs={aliases.get(m[1].lower(),m[1].lower()) for t in ts if (m:=REF.fullmatch(t))}
        if len(refs)>1:current=None;continue
        if refs and not blocked:
            key=next(iter(refs));current=(section,key);seen.add(key)
        if current is not None and not blocked:groups[current].append(row)
    bykey=defaultdict(list)
    for (_,key),rs in groups.items():bykey[key].extend(rs)
    items=[]
    for key,rs in bykey.items():
        names=[];quantities=[];units=[];amounts=[];discounts=[];taxes=[];bare=[]
        for row in rs:
            ts=[texts[i] for i in row];disc=any(DISCOUNT.fullmatch(t) for t in ts)
            for i in row:
                s=texts[i]
                if REF.fullmatch(s) or SECTION.fullmatch(s) or OTHER.fullmatch(s) or DISCOUNT.fullmatch(s):continue
                if m:=TAX.fullmatch(s):
                    rate=int(m[2]);basis='included' if m[1] in ('税込','税达','内税') else 'excluded'
                    if 0<=rate<=100:taxes.append((basis,rate))
                elif m:=QTY.fullmatch(s):quantities.append(int(m[1]))
                elif m:=UNIT.fullmatch(s):units.append(intval(m[1]))
                elif m:=NEG.fullmatch(s):
                    if disc:discounts.append(intval(m[1] or m[2]))
                elif (v:=money(s)) is not None:
                    if disc:continue
                    if s.startswith('¥') or s.endswith('円'):amounts.append((i,v))
                    elif not re.fullmatch(r'[0-9]{6,13}',s):bare.append((i,v))
                elif re.search(r'[\u3040-\u30ff\u3400-\u9fff]',s) and not re.search(r'\d',s):names.append(i)
        if len(names)!=1:continue
        if not quantities:
            # Independent printed unit and distinct observed numbers are evidence,
            # never an arithmetic replacement for a missing observation.
            pairs=[(p,a) for p in bare if p[1]>0 for a in amounts+bare
                   if p[0]!=a[0] and len(units)==1 and p[1]*units[0]==a[1]]
            q=[p for p in bare if 0<p[1]<=100 and any(p[0] in row and any(UNIT.fullmatch(texts[j]) for j in row) for row in rs)]
            if len(pairs)==1:q=[pairs[0][0]]
            elif len(pairs)>1:q=[]
            if len(q)==1:quantities.append(q[0][1]);bare.remove(q[0])
        q=quantities[0] if len(quantities)==1 else None
        u=units[0] if len(units)==1 else None
        candidates=amounts+bare
        if q is not None and u is not None:
            matches=[p for p in candidates if p[1]==q*u]
        else:matches=[]
        chosen=matches[0] if len(matches)==1 else candidates[0] if len(candidates)==1 and (q is not None or amounts or any(REF.fullmatch(texts[j]) for row in rs if candidates[0][0] in row for j in row)) else None
        # Keep a printed discounted net value distinct from gross. If the gross
        # is not observed, do not fill it with quantity times unit price.
        net=None
        if chosen and len(discounts)==1 and q is not None and u is not None and chosen[1]!=q*u:
            if chosen[1]==q*u-discounts[0]:net=chosen[1]
            chosen=None
        tax=taxes[0] if len(taxes)==1 else None
        items.append({'rawName':observations[names[0]]['text'],'quantity':q,'grossAmount':chosen[1] if chosen else None,'unitPrice':u,'taxBasis':tax[0] if tax else None,'taxRate':tax[1] if tax else None,'individualDiscount':discounts[0] if len(discounts)==1 else None,'printedNetAmount':net,'nameObservation':names[0],'amountObservation':chosen[0] if chosen else None})
    return {"items":items,"referenceKeys":len(seen),"completeReferenceCoverage":len(seen)>=2 and len(items)==len(seen)}

def self_test():
    def observations(rows):
        return [{"text":s,"poly":[[100*j,40*i],[100*j+70,40*i+2],[100*j+70,40*i+22],[100*j,40*i+20]]}
                for i,row in enumerate(rows) for j,s in enumerate(row)]
    r=reconstruct_explicit(observations([
      ["明細1"],["牛乳"],["2個","@100"],["税达8%"],
      ["明細2"],["食パン"],["1個","@150"],["税拔10%"],
      ["明細金額一覧"],["明細1","¥180"],["値引","-20円"],["明細2","¥150"],
      ["税込8%対象","¥180"],["合計","¥330"]]))
    assert r["completeReferenceCoverage"]
    a,b=r["items"]
    assert a["grossAmount"] is None and a["printedNetAmount"]==180 and a["individualDiscount"]==20
    assert a["taxBasis"]=="included" and a["taxRate"]==8
    assert b["grossAmount"]==150 and b["taxBasis"]=="excluded"
    assert not reconstruct_explicit(observations([["牛乳","¥200"]]))["completeReferenceCoverage"]
    assert not reconstruct_explicit(observations([["明細1","牛乳"],["明細2","食パン"],["明細2","納豆"]]))["completeReferenceCoverage"]
    # Independent matching sections allow only the ambiguous first ID to be
    # repaired. Group membership markers are not item names.
    cross=[
      ["商品一覧"],["番号al","牛乳"],["2個","@100"],["税达8%"],["A对象"],
      ["番号a2","食パン"],["1個","@150"],["税拔10%"],
      ["金額一覧"],["番号a1","¥200"],["番号a2","¥150"],
      ["税达8%对象","¥200"],["合計","¥350"]]
    o=observations(cross)
    assert reference_aliases(deskew_rows(o),[norm(x["text"]) for x in o])=={"al":"a1"}
    fixed=reconstruct_explicit(o)
    assert fixed["completeReferenceCoverage"]
    assert [i["grossAmount"] for i in fixed["items"]]==[200,150]
    broken=[r if r[0]!="番号a2" or "¥150" not in r else ["番号a3","¥150"] for r in cross]
    o=observations(broken)
    assert not reference_aliases(deskew_rows(o),[norm(x["text"]) for x in o])
    assert not reconstruct_explicit(o)["completeReferenceCoverage"]
    print("STRUCTURAL_V2_SELF_TEST passed")
