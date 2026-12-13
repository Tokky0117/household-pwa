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
 if(![6,60].includes(templates)||!Number.isSafeInteger(count)||count<1||count>1000||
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
