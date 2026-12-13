"""OCR-only contextual features and conservative one-to-one reconstruction.
No gold labels, gold keys, layout IDs, or truth values are used by inference.
"""
import re
import numpy as np
from scipy.optimize import linear_sum_assignment
from reconstruct import norm,printed_integer,ROLE_MIN,LINK_MIN,LINK_MARGIN

# Explicit printed references, not arbitrary digit strings or guessed OCR corrections.
REFERENCE=re.compile(r"(?:明細(?:番号)?|商品(?:番号)?|番号|行|No\.?|#)\s*([A-Za-z]*[0-9]{1,8})",re.I)
def reference(text):
    m=REFERENCE.fullmatch(norm(text))
    return m.group(1).lower() if m else None

def enrich(features,texts,text_features,reference_radius=4.2):
    if reference_radius<=.65:
        raise ValueError('invalid reference radius')
    if not features:
        return {},{}
    ordered=sorted(features,key=lambda i:(features[i][5],features[i][4],i))
    height=max(.0001,float(np.median([features[i][7] for i in ordered])))
    refs={i:reference(texts[i]) for i in ordered}
    markers=[i for i in ordered if refs[i] is not None]
    # Associate a field to an explicitly printed reference on its row or a nearby
    # preceding row. Multiple plausible distinct markers on the same row are ambiguous.
    context={}
    for i in ordered:
        g=features[i]
        same=[j for j in markers if abs(features[j][5]-g[5])<=.65*height]
        prior=[j for j in markers if .65*height<g[5]-features[j][5]<=reference_radius*height]
        if same:
            options=same
        elif prior:
            y=max(features[j][5] for j in prior)
            options=[j for j in prior if abs(features[j][5]-y)<=.65*height]
        else:
            options=[]
        keys={refs[j] for j in options}
        # A section/footer label between a marker and a field terminates association.
        # Restrict to explicit labels rather than any text containing a price word.
        if options and not same:
            y=max(features[j][5] for j in options)
            if any(y+.65*height<features[j][5]<g[5]-.65*height and
                   re.fullmatch(r"(?:商品一覧|品名内訳|金額一覧|金額内訳|商品内訳|数量金額一覧|購入明細|商品コード・数量|明細金額一覧|合計|総額|小計)",norm(texts[j])) for j in ordered):
                keys=set()
        context[i]=(next(iter(keys)) if len(keys)==1 else None,bool(same),height)
    result={}
    size=len(text_features(""))
    for i in ordered:
        g=features[i]; y=g[5];x=g[4]
        # Separate nearest left/right/same-row and nearest above/below context,
        # so a sectioned table does not look identical to an isolated amount.
        buckets=[
            [j for j in ordered if j!=i and abs(features[j][5]-y)<=.65*height and features[j][4]<x],
            [j for j in ordered if j!=i and abs(features[j][5]-y)<=.65*height and features[j][4]>x],
            [j for j in ordered if features[j][5]<y-.65*height],
            [j for j in ordered if features[j][5]>y+.65*height]]
        extra=[]
        for js in buckets:
            if js:
                j=min(js,key=lambda j:(abs(features[j][5]-y)/height+.3*abs(features[j][4]-x),j))
                other=features[j]
                extra.extend([1.,other[4]-x,(other[5]-y)/height,*text_features(texts[j])])
            else:
                extra.extend([0.]*(3+size))
        key,same,_=context[i]
        s=norm(texts[i])
        extra.extend([float(refs[i] is not None),float(key is not None),float(same),
                      float(bool(re.fullmatch(r"(?:[0-9]+)(?:個|点|コ)",s))),
                      float(bool(re.fullmatch(r"(?:@|単価|単)[0-9,]+",s))),
                      float(bool(re.fullmatch(r"(?:¥[0-9,]+|[0-9,]+円)",s)))])
        # No actual reference ID is stored in the role-classifier vector.
        result[i]=np.concatenate([g,extra])
    return result,context

def context_pair(features,context,i,j):
    a,b=features[i],features[j]
    ka,sa,h=context[i];kb,sb,_=context[j]
    dy=(b[5]-a[5])/h
    return np.concatenate([a,b,b[:8]-a[:8],np.abs(b[:8]-a[:8]),
                           [float(ka is not None and kb is not None and ka==kb),
                            float(ka is not None and kb is not None and ka!=kb),
                            float(ka is not None),float(kb is not None),
                            float(sa),float(sb),dy,abs(dy)]])

def assign_unique(scores,minimum=LINK_MIN,margin=LINK_MARGIN):
    """Match each field once, with dummy unmatched columns. Reject ambiguous edges."""
    n,m=scores.shape
    if not n or not m:
        return {}
    # Forbid low scores, include one independent abstention option per anchor.
    weight=np.concatenate([np.where(scores>=minimum,scores,-1.),np.full((n,n),minimum-1e-6)],axis=1)
    rr,cc=linear_sum_assignment(weight,maximize=True)
    out={}
    for i,j in zip(rr,cc):
        if j>=m or scores[i,j]<minimum:
            continue
        # Require a clear alternative margin on both sides. No forced matching.
        row=np.delete(scores[i],j);col=np.delete(scores[:,j],i)
        if (row.size and scores[i,j]-np.max(row)<margin) or (col.size and scores[i,j]-np.max(col)<margin):
            continue
        out[int(i)]=int(j)
    return out

def reconstruct_context(features,texts,context,role_model,link_model):
    ids=list(features)
    if not ids:
        return {"items":[],"printedCount":None,"receiptTotal":None,"abstainedFields":0}
    if len(ids)>1500:
        raise ValueError("too many OCR observations")
    probs=role_model.predict_proba(np.asarray([features[i] for i in ids]))
    classes=list(role_model.classes_)
    roles={i:str(classes[int(np.argmax(p))]) for i,p in zip(ids,probs) if float(np.max(p))>=ROLE_MIN}
    anchors=sorted((i for i in ids if roles.get(i)=="item_name"),key=lambda i:(features[i][5],features[i][4],i))
    assigned={}
    for role in ("quantity","line_amount"):
        fields=[i for i in ids if roles.get(i)==role and printed_integer(texts[i],role) is not None]
        if not fields or not anchors:
            continue
        scores=np.zeros((len(anchors),len(fields)))
        for j,field in enumerate(fields):
            x=np.asarray([context_pair(features,context,i,field) for i in anchors])
            scores[:,j]=link_model.predict_proba(x)[:,list(link_model.classes_).index(1)]
        # Explicitly conflicting OCR references are not silently matched.
        # Do not invent a link from reference equality alone.
        for a,i in enumerate(anchors):
            for b,j in enumerate(fields):
                ka,kb=context[i][0],context[j][0]
                if ka is not None and kb is not None and ka!=kb:
                    scores[a,b]=-1.
        for a,b in assign_unique(scores).items():
            assigned[(anchors[a],role)]=printed_integer(texts[fields[b]],role)
    items=[{"rawName":texts[i],"quantity":assigned.get((i,"quantity")),"grossAmount":assigned.get((i,"line_amount"))} for i in anchors]
    def footer(role):
        candidates=[i for i in ids if roles.get(i)==role]
        return printed_integer(texts[candidates[0]],role) if len(candidates)==1 else None
    return {"items":items,"printedCount":footer("printed_count"),"receiptTotal":footer("total"),
            "abstainedFields":sum(x[k] is None for x in items for k in ("quantity","grossAmount"))}

def self_test():
    assert reference("明細番号 i12")=="i12"
    assert reference("Ｎｏ．１２")=="12"
    assert reference("¥123") is None and reference("123") is None
    assert assign_unique(np.array([[.94,.1],[.2,.95]]))=={0:0,1:1}
    assert assign_unique(np.array([[.94,.90],[.2,.95]]))=={}
    assert assign_unique(np.array([[.2]]))=={}
    texts=["明細 i1","牛乳","明細 i2","食パン","金額一覧","明細 i1","¥120","明細 i2","¥300"]
    coords=[(.1,.1),(.5,.1),(.1,.2),(.5,.2),(.1,.3),(.1,.4),(.6,.4),(.1,.5),(.6,.5)]
    features={i:np.array([x,y,x+.03,y+.02,x,y,.03,.02]) for i,(x,y) in enumerate(coords)}
    f,c=enrich(features,texts,lambda t:[float(bool(t))])
    assert c[1][0]==c[6][0]=="i1" and c[3][0]==c[8][0]=="i2"
    assert c[4][0] is None or c[4][0]!="i1"
    assert context_pair(f,c,1,6)[-8]==1 and context_pair(f,c,1,8)[-7]==1
    assert context_pair(f,c,1,6).shape==context_pair(f,c,1,8).shape
