import {makeReceipt,validateGold} from './generate.mjs';
export function makeTemplateReceipt(template,index,seed=20261213){
 if(!Number.isSafeInteger(template)||template<0||template>=60)throw Error("invalid template");
 const family=template%6,profile=Math.floor(template/6);
 // Retain a conservative split at the six underlying structural families.
 // Width, formatting, header/footer arrangement are variants, not independent families.
 const gold=makeReceipt(family,index,(seed+Math.imul(profile,65537))>>>0);
 const settings=[
  {w:600,margin:20,gap:28,money:0,header:0,summary:0,align:0},
  {w:440,margin:16,gap:27,money:1,header:1,summary:1,align:0},
  {w:720,margin:32,gap:31,money:2,header:2,summary:0,align:1},
  {w:500,margin:16,gap:24,money:3,header:0,summary:2,align:0},
  {w:660,margin:36,gap:35,money:4,header:1,summary:2,align:1},
  {w:560,margin:24,gap:30,money:0,header:2,summary:1,align:2},
  {w:480,margin:18,gap:33,money:1,header:0,summary:0,align:2},
  {w:760,margin:28,gap:25,money:2,header:1,summary:2,align:0},
  {w:620,margin:32,gap:26,money:3,header:2,summary:1,align:1},
  {w:520,margin:20,gap:37,money:4,header:0,summary:2,align:2}
 ][profile];
 const {w,margin,gap}=settings;
 const byId=new Map(gold.tokens.map(t=>[t.id,t]));
 let rows=gold.rows.map(r=>r.tokenIds.map(id=>{const {text,role,itemKeys,value}=byId.get(id);return {text,role,itemKeys:[...itemKeys],value};}));
 const header=rows.splice(0,3);
 const cash=rows.splice(-3);
 const totalRows=rows.splice(-2);
 if(settings.header===1)header.unshift(header.splice(1,1)[0]);
 if(settings.header===2)header.splice(1,0,header.pop());
 if(settings.summary===1)totalRows.reverse();
 if(settings.summary===2){const count=totalRows.shift();cash.push(count);}
 const moneyRoles=new Set(["line_amount","individual_discount","group_discount","subtotal","tax"]);
 const money=(n,negative)=>{
  const value=Math.abs(n);
  const formats=[()=>`¥${value.toLocaleString("en-US")}`,()=>`${value}円`,()=>`${value.toLocaleString("en-US")}`,()=>`￥${value}`,()=>`${value.toLocaleString("en-US")} 円`];
  const s=formats[settings.money]();
  return negative?(profile%2===0?"−"+s:s+"-"):s;
 };
 for(const r of [...header,...rows,...totalRows,...cash])for(const t of r){
  if(t.role==="store")t.text=["架空商店","サンプルマート","模擬ストア"][profile%3]+" "+(family+1);
  if(t.role==="header"&&t.text==="領収書")t.text=["領収書","お買上明細","レシート"][profile%3];
  if(moneyRoles.has(t.role))t.text=money(t.value,/discount/.test(t.role));
  if(t.role==="total")t.text=money(t.value,false);
  if(t.role==="quantity")t.text=[t.value+"個",t.value+"点",t.value+"コ",String(t.value)][profile%4];
  if(t.role==="unit_price")t.text=["@"+t.value,"単"+t.value,"単価"+t.value,"＠"+t.value][profile%4];
  if(t.role==="total_label")t.text=["合計","お買上合計","総額","合計金額"][profile%4];
  if(t.role==="individual_discount_label")t.text=["値引","値引き","割引"][profile%3];
 }
 // Optional separator is explicit non-merchandise, never a price.
 const divider=()=>[{text:"----------------",role:"separator",itemKeys:[],value:null}];
 if(profile%2)rows=[divider(),...rows,divider()];
 rows=[...header,...rows,...totalRows,...cash];
 const newRows=[],tokens=[];
 for(const [ri,cells] of rows.entries()){
  const rowId="r"+(ri+1),rowTokens=[],y=margin+ri*gap;
  const ws=cells.map(c=>Array.from(c.text).reduce((s,ch)=>s+(/^[\x20-\x7e]$/.test(ch)?10:18),0));
  if(ws.some(v=>v>w-2*margin))throw Error("text too wide");
  const xs=cells.map((c,i)=>i===0?margin:w-margin-ws[i]);
  if(cells.length===1&&settings.align===1&&["store","header","date"].includes(cells[0].role))xs[0]=Math.floor((w-ws[0])/2);
  if(cells.length===2&&settings.align===2){xs[1]=Math.max(xs[0]+ws[0]+12,Math.floor(w*.62));if(xs[1]+ws[1]>w-margin)xs[1]=w-margin-ws[1];}
  if(cells.length===2&&xs[0]+ws[0]+8>xs[1])throw Error("overlap");
  for(const [i,c] of cells.entries()){
   const t={id:"t"+(tokens.length+1),rowId,...c,bbox:[xs[i],y,xs[i]+ws[i],y+22]};
   tokens.push(t);rowTokens.push(t);
  }
  newRows.push({id:rowId,tokenIds:rowTokens.map(t=>t.id),text:rowTokens.map(t=>t.text).join(" ")});
 }
 const sampleId=`synthetic-${seed}-${template}-${index}`;
 return {...gold,sampleId,source:{...gold.source,generatorVersion:2,seed,family:template,structuralFamily:family,templateProfile:profile},templateId:`template-${template}`,image:{file:sampleId+".svg",width:w,height:margin*2+rows.length*gap},rows:newRows,tokens};
}
export function makePlan(templates,count,maxImages=templates*count*2){
 if(![6,12,60].includes(templates)||!Number.isSafeInteger(count)||count<1||count>1000||
    !Number.isSafeInteger(maxImages)||maxImages<templates*2||maxImages>templates*count*2||maxImages%2!==0)
  throw Error("invalid balanced image plan");
 // Round robin by template: all are represented before a second sample is emitted.
 const plan=[];
 for(let i=0;i<count;i++)for(let t=0;t<templates;t++){
  if(plan.length===maxImages/2)return plan;
  plan.push({template:t,index:i});
 }
 return plan;
}

export function makeStructuralReceipt(template,index,seed=20261213){
 if(!Number.isSafeInteger(template)||template<0||template>=60||!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)throw Error("invalid structural template");
 const family=template%12,profile=Math.floor(template/12),versionSeed=(seed+300003)>>>0;
 const sampleId=`synthetic-${versionSeed}-${template}-${index}`;
 const base=makeTemplateReceipt(profile*6+(family<6?family:2),index,versionSeed);
 const split=family<4||family>=6&&family<=9?"train":family===4||family===10?"validation":"test";
 const source={...base.source,generatorVersion:3,seed:versionSeed,family:template,structuralFamily:family,templateProfile:profile};
 const common={...base,sampleId,source,split,layoutGroup:"synthetic-family-"+family,templateId:"structural-v3-"+template,image:{...base.image,file:sampleId+".svg"}};
 if(family<6)return common;
 const byId=new Map(base.tokens.map(t=>[t.id,t]));
 const all=base.rows.map(r=>r.tokenIds.map(id=>{const {text,role,itemKeys,value}=byId.get(id);return {text,role,itemKeys:[...itemKeys],value};}));
 const first=all.findIndex(r=>r.some(t=>t.itemKeys.length));
 const last=all.findLastIndex(r=>r.some(t=>t.itemKeys.length));
 const header=all.slice(0,first),footer=all.slice(last+1);
 const groupRows=all.slice(first,last+1).filter(r=>r.some(t=>t.role==="group_discount"));
 const rows=[...header],row=(...tokens)=>{if(tokens.some(t=>!t))throw Error("missing field");rows.push(tokens);};
 const section=text=>row({text,role:"header",value:null,itemKeys:[]});
 const field=(key,role)=>{const a=base.tokens.filter(t=>t.role===role&&t.itemKeys.length===1&&t.itemKeys[0]===key);if(a.length!==1)throw Error("missing/duplicate field "+role);const {text,value,itemKeys}=a[0];return {text,value,itemKeys:[...itemKeys],role};};
 const ref=(key,role="item_reference")=>({text:[`明細 ${key}`,`番号 ${key}`,`No.${key}`,`商品 ${key}`,`行 ${key}`][profile],role,itemKeys:[key],value:key});
 const items=base.truth.items.map(i=>{
  const key=i.key;return {key,n:field(key,"item_name"),a:field(key,"line_amount"),q:field(key,"quantity"),u:field(key,"unit_price"),c:field(key,"product_code"),t:field(key,"tax_marker"),discount:i.individualDiscount?field(key,"individual_discount"):null,discountLabel:i.individualDiscount?field(key,"individual_discount_label"):null,marker:base.truth.groupDiscounts.some(g=>g.itemKeys.includes(key))?field(key,"group_marker"):null};
 });
 const extra=i=>{if(i.discount)row(i.discountLabel,i.discount);if(i.marker)row(i.marker);};
 // Distinct full-document structures, not merely fonts or price formatting.
 if(family===6)for(const i of items){row(ref(i.key,"item_anchor"),i.n);row(i.q,i.a);row(i.c,i.u);row(i.t);extra(i);}
 if(family===7){section("商品一覧");for(const i of items){row(ref(i.key,"item_anchor"),i.n);row(i.c);}
  section("金額内訳");for(const i of items){row(ref(i.key),i.a);row(i.q,i.u);row(i.t);extra(i);}}
 if(family===8)for(const i of items){row(ref(i.key,"item_anchor"));row(i.a,i.u);row(i.n,i.c);row(i.q,i.t);extra(i);}
 if(family===9){section("金額一覧");for(const i of items){row(ref(i.key),i.a);row(i.q,i.u);}
  section("品名内訳");for(const i of items){row(ref(i.key,"item_anchor"),i.n);row(i.c,i.t);extra(i);}}
 if(family===10){section("商品内訳");for(const i of items){row(i.n,ref(i.key,"item_anchor"));row(i.c,i.t);}
  section("数量金額一覧");for(const i of items){row(ref(i.key),i.q);row(i.u,i.a);extra(i);}}
 if(family===11){section("商品コード・数量");for(const i of items){row(ref(i.key),i.c);row(i.q,i.u);}
  section("購入明細");for(const i of items){row(ref(i.key,"item_anchor"),i.n);row(i.t,i.a);extra(i);}}
 rows.push(...groupRows,...footer);
 const w=Math.max(base.image.width,600),gap=[28,27,31,24,35][profile],margin=[20,16,32,16,36][profile];
 const tokens=[],newRows=[];
 for(const [ri,cells] of rows.entries()){
  const rowId="r"+(ri+1),y=margin+ri*gap;
  const ws=cells.map(c=>Array.from(c.text).reduce((s,ch)=>s+(/^[\x20-\x7e]$/.test(ch)?10:18),0));
  if(ws.some(v=>v>w-2*margin)||cells.length>2||cells.length===2&&margin+ws[0]+8>w-margin-ws[1])throw Error("overlap");
  const rowTokens=cells.map((c,j)=>{const x=j?w-margin-ws[j]:margin;const t={id:"t"+(tokens.length+1),rowId,...c,bbox:[x,y,x+ws[j],y+22]};tokens.push(t);return t;});
  newRows.push({id:rowId,tokenIds:rowTokens.map(t=>t.id),text:rowTokens.map(t=>t.text).join(" ")});
 }
 return {...common,image:{...common.image,width:w,height:margin*2+rows.length*gap},tokens,rows:newRows};
}
