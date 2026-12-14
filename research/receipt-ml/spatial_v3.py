"""OCR-only row/block parser. No template ID, gold text, learned product list or
inferred prices. Structure first; abstain on unsupported/ambiguous evidence."""
import re
from collections import Counter,defaultdict
from structure_v2 import norm,deskew_rows,reference_aliases,REF,SECTION,FOOTER,TAX,QTY,UNIT,NEG,OTHER,money,intval

DISC=re.compile(r'(?:特売|商品|会員|レジ|個別|クーポン)?(?:値引|值引|割引|クーポン)(?:き|!)?')
NET=re.compile(r'(?:値引|值引|割引)後(?:金額|価格|額)|(?:差引|値引後)計')
GROSS=re.compile(r'(?:明細額|商品金額|値引前金額|割引前金額|金額)')
HEAD=re.compile(r'(?:品名|商品名|数量|単価|单価|金額|商品コード)+')
META=re.compile(r'(?:.*(?:店舗|商店|ストア|市場|マート)|領収書|レシート|お買[い]?上[げ]?明細|領収証|\d{2,4}[/.-]\d{1,2}[/.-]\d{1,2}|[-ー―─=]{2,})')
JAPANESE=re.compile(r'[\u3040-\u30ff\u3400-\u9fff]')

def role(s):
    if FOOTER.fullmatch(s):return 'footer',None
    if SECTION.fullmatch(s):return 'section',s
    if m:=REF.fullmatch(s):return 'ref',m[1].lower()
    if m:=TAX.fullmatch(s):
        rate=int(m[2])
        return ('tax',('included' if m[1] in ('税込','税达','内税') else 'excluded',rate)) if rate<=100 else ('other',None)
    if NET.fullmatch(s):return 'net_label',None
    if DISC.fullmatch(s):return 'discount_label',None
    if GROSS.fullmatch(s):return 'gross_label',None
    if m:=QTY.fullmatch(s):return 'quantity',int(m[1])
    if m:=UNIT.fullmatch(s):return 'unit',intval(m[1])
    if m:=NEG.fullmatch(s):return 'negative',intval(m[1] or m[2])
    if (v:=money(s)) is not None:
        if re.fullmatch(r'[0-9]{6,13}',s):return 'code_or_number',v
        return ('money' if s.startswith('¥') or s.endswith('円') else 'number',v)
    if OTHER.fullmatch(s) or HEAD.fullmatch(s) or META.fullmatch(s):return 'other',None
    # Merchandise strings may include size, volume, count, model code or digits.
    if JAPANESE.search(s):return 'name',s
    return 'other',None

def reconstruct_spatial(observations):
    texts=[norm(o['text']) for o in observations]
    rows=deskew_rows(observations); aliases=reference_aliases(rows,texts)
    typed=[[(i,*role(texts[i])) for i in row] for row in rows]
    blocks=[];refs={};current=None;pool=[];conflicts=0;section=0;seen_names=set()
    diagnostics=Counter()
    def fresh(ref=None):
        b={'ref':ref,'names':[],'q':[],'u':[],'tax':[],'discount':[],
           'gross':[],'net':[],'untyped':[],'rows':[]}
        blocks.append(b)
        return b
    def has_fields(r):
        return any(k in ('quantity','unit','money','number','tax','gross_label','net_label','ref') for _,k,_ in r)
    # Keep footer separate. A label, rather than position alone, closes items.
    for ri,r in enumerate(typed):
        ks={k for _,k,_ in r}
        if 'footer' in ks:
            break
        if 'section' in ks:
            current=None;section+=1;continue
        rr={aliases.get(v,v) for _,k,v in r if k=='ref'}
        names=[i for i,k,v in r if k=='name']
        if len(rr)>1 or len(names)>1:
            current=None;conflicts+=1;continue
        if rr:
            key=next(iter(rr))
            if key not in refs:refs[key]=fresh(key)
            current=refs[key]
        elif names:
            # A name must have nearby independent merchandise evidence.
            # Standalone headers or merchant text do not start a block.
            support=has_fields(r) or (ri+1<len(typed) and has_fields(typed[ri+1]) and
                not any(k in ('footer','section','ref','name') for _,k,_ in typed[ri+1]))
            # A name may follow an explicit reference printed on a separate row.
            if current is not None and current['ref'] is not None and not current['names']:
                support=True
            if not support:
                current=None;continue
            if current is None or current['ref'] is None or current['names']:
                current=fresh()
        if current is None:
            # Amount-only table: do not infer an order link. Store observed
            # numeric rows for later one-to-one matching with independent q/u.
            nums=[(i,v) for i,k,v in r if k in ('money','number')]
            if section and len(nums)==1 and ks<= {'money','number','gross_label','net_label','other'} and any(k in ('money','number') for _,k,_ in r):
                pool.append((nums[0][0],nums[0][1],'net' if 'net_label' in ks else 'gross' if 'gross_label' in ks else 'untyped'))
            continue
        b=current;b['rows'].append(ri)
        if names:
            b['names'].extend(names);seen_names.update(names)
        for i,k,v in r:
            if k=='quantity':b['q'].append((i,v))
            elif k=='unit':b['u'].append((i,v))
            elif k=='tax':b['tax'].append((i,v))
            elif k=='negative' and 'discount_label' in ks:b['discount'].append((i,v))
            elif k in ('money','number') and 'discount_label' not in ks:
                dest='net' if 'net_label' in ks else 'gross' if 'gross_label' in ks else 'untyped'
                b[dest].append((i,v,k))
    def unique(xs):
        return xs[0][1] if len(xs)==1 else None
    items=[];pending=[]
    for b in blocks:
        if len(b['names'])!=1:
            conflicts+=1;continue
        ni=b['names'][0]
        q,u=unique(b['q']),unique(b['u'])
        discount=unique(b['discount']);tax=unique(b['tax'])
        numeric=b['gross']+b['net']+b['untyped']
        # Recover bare quantity only from its own observed number, when unique
        # arithmetic evidence identifies it. Do not use code-like strings.
        if q is None and not b['q'] and u is not None:
            pairs=[(a,z) for a in b['untyped'] if a[2]=='number' and 0<a[1]<=100
                   for z in numeric if a[0]!=z[0] and (a[1]*u==z[1] or discount is not None and a[1]*u-discount==z[1])]
            if len(pairs)==1:
                a,_=pairs[0];q=a[1];numeric=[z for z in numeric if z[0]!=a[0]]
        expected=q*u if q is not None and u is not None else None
        gross_expected=expected
        net_expected=expected-discount if expected is not None and discount is not None else None
        gross=[];net=[]
        for i,v,k in numeric:
            is_net=any(z[0]==i for z in b['net'])
            is_gross=any(z[0]==i for z in b['gross'])
            if is_net:
                if net_expected is None or v==net_expected:net.append((i,v))
            elif is_gross:
                if expected is None or v==expected:gross.append((i,v))
            elif expected is not None:
                if v==gross_expected:gross.append((i,v))
                elif net_expected is not None and v==net_expected:net.append((i,v))
            # One untyped number with independently observed quantity or
            # money marker is allowed only when no contrary arithmetic evidence.
            elif len(numeric)==1 and (q is not None or k=='money'):
                gross.append((i,v))
        gi=gross[0] if len(gross)==1 else None;ne=net[0] if len(net)==1 else None
        item={'rawName':observations[ni]['text'],'quantity':q,'unitPrice':u,
              'grossAmount':gi[1] if gi else None,'printedNetAmount':ne[1] if ne else None,
              'taxBasis':tax[0] if tax else None,'taxRate':tax[1] if tax else None,
              'individualDiscount':discount,'nameObservation':ni,
              'amountObservation':gi[0] if gi else None,'netObservation':ne[0] if ne else None}
        items.append(item)
        if gi is None and ne is None and not numeric and expected is not None:
            pending.append((item,expected,net_expected))
    # Only link a detached number when the value has a unique independent
    # expected owner and unique observed occurrence. Duplicate values with
    # multiple owners remain unassigned; never infer from table order alone.
    owner_count=Counter(v for _,gross,net in pending for v in {gross,net} if v is not None)
    pool_count=Counter(v for _,v,_ in pool)
    used=set()
    for item,gross,net in pending:
        choices=[(i,v,kind) for i,v,kind in pool if owner_count[v]==1 and pool_count[v]==1 and
                 ((v==gross and kind!='net') or (v==net and kind!='gross'))]
        if len(choices)!=1:continue
        i,v,k=choices[0]
        if i in used:continue
        used.add(i)
        if v==gross and k!='net':
            item['grossAmount']=v;item['amountObservation']=i
        else:
            item['printedNetAmount']=v;item['netObservation']=i
        diagnostics['detachedLinks']+=1
    items.sort(key=lambda i:i['nameObservation'])
    # Route only with receipt-level independent evidence. No forced global
    # choice of the new parser when it sees only one weakly supported item.
    complete=sum(i['quantity'] is not None and i['unitPrice'] is not None and
                 (i['grossAmount'] is not None or i['printedNetAmount'] is not None) for i in items)
    supported=sum(i['quantity'] is not None and i['unitPrice'] is not None for i in items)
    # Printed count is a diagnostic, not a source for invented fields.
    printed_count=None
    for r in typed:
        if any(texts[i]=='お買上点数' for i,_,_ in r):
            vs=[v for _,k,v in r if k=='quantity']
            if len(vs)==1:printed_count=vs[0]
    # Unrecognized blocks prevent replacing a complete existing parse.
    coverage=bool(len(items)>=2 and conflicts==0 and supported==len(items) and complete>=.7*len(items)
                  and (printed_count is None or sum(i['quantity'] for i in items)==printed_count))
    diagnostics.update(blocks=len(blocks),items=len(items),complete=complete,supported=supported,
                       detachedCandidates=len(pool),conflicts=conflicts,referenceKeys=len(refs))
    return {'items':items,'eligible':coverage,'diagnostics':dict(diagnostics)}

def self_test():
    def obs(rows):
        return [{"text":s,"poly":[[140*j,40*i],[140*j+90,40*i+1],[140*j+90,40*i+21],[140*j,40*i+20]]}
                for i,r in enumerate(rows) for j,s in enumerate(r)]
    a=reconstruct_spatial(obs([['レシート'],['品名','数量','単価','金額'],
        ['無糖牛乳400g','2個','@120','240円'],['税抜8%'],['150円','パン'],
        ['@150','1個'],['税达8%'],['合計','¥390']]))
    assert a['eligible'] and [i['grossAmount'] for i in a['items']]==[240,150]
    assert a['items'][0]['rawName']=='無糖牛乳400g'
    b=reconstruct_spatial(obs([['品名内訳'],['豆腐','2個','@150'],['パン','1個','@170'],
        ['金額一覧'],['170円'],['300円'],['合計','470円']]))
    assert b['eligible'] and [i['grossAmount'] for i in b['items']]==[300,170]
    c=reconstruct_spatial(obs([['No.X17','牛乳'],['2個','@120'],['值引後金額','220円'],
        ['特売值引','-20円'],['No.X28','パン'],['1個','@150'],['150円'],['合計','370円']]))
    assert c['eligible'] and c['items'][0]['grossAmount'] is None and c['items'][0]['printedNetAmount']==220
    d=reconstruct_spatial(obs([['品名内訳'],['豆腐','2個','@100'],['パン','1個','@200'],
        ['金額一覧'],['200円'],['200円'],['合計','400円']]))
    assert not d['eligible'] and all(i['grossAmount'] is None for i in d['items'])
    e=reconstruct_spatial(obs([['商品一覧'],['No.X17','45Lごみ袋'],['2個','@120'],
        ['No.X31','パン'],['1個','@150'],['金額一覧'],['No.X31','150円'],['No.X17','240円'],['合計','390円']]))
    assert e['eligible'] and [i['grossAmount'] for i in e['items']]==[240,150]
    assert not reconstruct_spatial(obs([['牛乳','200円'],['合計','200円']]))['eligible']
    print('SPATIAL_PARSER_SELF_TEST passed')
