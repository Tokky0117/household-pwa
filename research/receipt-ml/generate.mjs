// Offline synthetic receipt dataset pilot. Not imported by the PWA.
import {mkdirSync,writeFileSync,existsSync,realpathSync} from 'node:fs';
import {resolve,relative,isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';
export function makeReceipt(family,index,seed=20261213){
 if(!Number.isSafeInteger(family)||family<0||family>5||!Number.isSafeInteger(index)||index<0||!Number.isSafeInteger(seed)||seed<0||seed>0xffffffff)throw Error("invalid seed/family/index");
 let state=(seed^Math.imul(family+1,0x9e3779b9)^Math.imul(index+1,0x85ebca6b))>>>0;
 const rnd=n=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return Math.floor(state/4294967296*n);};
 const sampleId=`synthetic-${seed}-${family}-${index}`,split=family<4?"train":family===4?"validation":"test";
 const width=600,lineHeight=28,margin=20,rows=[],tokens=[],items=[],groups=[],taxes=[],subtotals=[];
 const money=v=>family%2===0?"¥"+v.toLocaleString("en-US"):v+"円";
 const field=(text,role,itemKeys=[],value=null)=>({text:String(text),role,itemKeys,value});
 function row(...cells){
  const id="r"+(rows.length+1),y=margin+rows.length*lineHeight,rowTokens=[];
  for(const [i,c] of cells.entries()){
   const w=Array.from(c.text).reduce((s,ch)=>s+(/^[\x20-\x7e]$/.test(ch)?10:18),0);
   if(w>width-2*margin)throw Error("text too wide");
   const x=i===0?margin:width-margin-w;
   if(i===1&&rowTokens[0].bbox[2]+8>x)throw Error("overlapping columns");
   const t={id:"t"+(tokens.length+1),rowId:id,...c,bbox:[x,y,x+w,y+22]};
   tokens.push(t);rowTokens.push(t);
  }
  rows.push({id,tokenIds:rowTokens.map(t=>t.id),text:cells.map(c=>c.text).join(" ")});
 }
 row(field("架空店舗 "+(family+1),"store"));
 row(field("領収書","header"));
 row(field("2026/11/"+String(1+rnd(28)).padStart(2,"0"),"date"));
 const names=[["牛乳",8],["食パン",8],["納豆",8],["食器用洗剤",10],["台所用スポンジ",10],["トイレットペーパー",10],["歯ブラシ",10],["レジ袋",10]];
 const count=3+rnd(5),mode=["included","excluded","mixed"][index%3];
 for(let i=0;i<count;i++){
  const [name,rate]=names[(i+rnd(names.length))%names.length],key="i"+(i+1);
  const basis=mode==="mixed"?(i%2?"included":"excluded"):mode;
  const q=name==="レジ袋"?1:1+rnd(3),unit=name==="レジ袋"?5:80+rnd(920),gross=unit*q;
  const discount=name==="レジ袋"?0:rnd(4)===0?Math.min(gross,5+rnd(30)):0;
  const code=family===2?String(100000+i+family*100):null;
  items.push({key,name,code,quantity:q,unitPrice:unit,printedAmount:gross,printedAmountRole:"gross",individualDiscount:discount,taxBasis:basis,taxRate:rate,excluded:name==="レジ袋"});
 }
 const eligible=items.filter(i=>!i.excluded&&i.taxBasis===items[0].taxBasis&&i.taxRate===items[0].taxRate);
 if(index%4===0&&eligible.length>=2){
  const keys=eligible.map(i=>i.key),amount=Math.min(40,eligible.reduce((s,i)=>s+i.printedAmount-i.individualDiscount,0));
  groups.push({key:"A",itemKeys:keys,amount,taxBasis:eligible[0].taxBasis,taxRate:eligible[0].taxRate});
 }
 for(const i of items){
  const {key,name,code,quantity:q,unitPrice:unit,printedAmount:gross,individualDiscount:discount,taxBasis:basis,taxRate:rate}=i;
  const n=field(name,"item_name",[key]),a=field(money(gross),"line_amount",[key],gross),qf=field(q+"個","quantity",[key],q),uf=field("@"+unit,"unit_price",[key],unit);
  if(groups.length||family===5)row(field("明細番号 "+key,"item_anchor",[key],key));
  if(family===0){row(n,a);row(qf,uf);}
  if(family===1){row(n);row(qf,uf);row(field("明細額","label",[key]),a);}
  if(family===2){row(field(code,"product_code",[key],code));row(n,a);row(qf,uf);}
  if(family===3){row(qf,uf);row(n,a);}
  if(family===4){row(field("商品 "+key,"item_reference",[key],key),a);row(n);row(qf,uf);}
  if(family===5){row(n);row(qf,uf);}
  row(field((basis==="included"?"税込":"税抜")+rate+"%","tax_marker",[key],{basis,rate}));
  if(discount)row(field("値引","individual_discount_label",[key]),field("-"+money(discount),"individual_discount",[key],discount));
  if(groups.some(g=>g.itemKeys.includes(key)))row(field("A対象","group_marker",[key],"A"));
 }
 if(family===5){
  row(field("明細金額一覧","header"));
  for(const i of items)row(field("明細 "+i.key,"item_reference",[i.key],i.key),field(money(i.printedAmount),"line_amount",[i.key],i.printedAmount));
 }
 for(const g of groups)row(field("A一括割引","group_discount_label",g.itemKeys,"A"),field("-"+money(g.amount),"group_discount",g.itemKeys,g.amount));
 const buckets=new Map();
 for(const i of items){const k=i.taxBasis+":"+i.taxRate;const b=buckets.get(k)||{basis:i.taxBasis,rate:i.taxRate,amount:0,count:0};b.amount+=i.printedAmount-i.individualDiscount;b.count+=i.quantity;buckets.set(k,b);}
 for(const g of groups)buckets.get(g.taxBasis+":"+g.taxRate).amount-=g.amount;
 let total=0;
 for(const b of buckets.values()){
  const tax=Math.floor(b.amount*b.rate/(b.basis==="included"?100+b.rate:100));
  subtotals.push({basis:b.basis,rate:b.rate,amount:b.amount,count:b.count,phase:"after-group"});
  taxes.push({basis:b.basis,rate:b.rate,amount:tax});
  row(field((b.basis==="included"?"税込":"税抜")+b.rate+"%対象","subtotal_label",[],{basis:b.basis,rate:b.rate}),field(money(b.amount),"subtotal",[],b.amount));
  row(field((b.basis==="included"?"内税":"外税")+"("+b.rate+"%)","tax_label",[],{basis:b.basis,rate:b.rate}),field(money(tax),"tax",[],tax));
  total+=b.amount+(b.basis==="excluded"?tax:0);
 }
 const printedCount=items.reduce((s,i)=>s+i.quantity,0);
 row(field("お買上点数","count_label"),field(printedCount+"点","printed_count",[],printedCount));
 row(field("合計","total_label"),field(money(total),"total",[],total));
 const cash=Math.ceil(total/1000)*1000;
 row(field("お預り","payment_label"),field(money(cash),"payment",[],cash));
 row(field("お釣り","payment_label"),field(money(cash-total),"payment",[],cash-total));
 row(field("ポイント残高","payment_label"),field(String(rnd(999)),"payment"));
 return {schemaVersion:"kurashi-structure-gold-1",sampleId,source:{kind:"synthetic",generatorVersion:1,seed,family,index,license:"project-authored"},layoutGroup:"synthetic-family-"+family,split,reviewStatus:"generated",image:{file:sampleId+".svg",width,height:margin*2+rows.length*lineHeight},rows,tokens,truth:{items,groupDiscounts:groups,subtotals,taxes,printedTotal:total,printedCount}};
}
export function validateGold(s){
 const fail=m=>{throw Error(s.sampleId+": "+m);};
 const {items,groupDiscounts,subtotals,taxes,printedTotal,printedCount}=s.truth;
 const keys=new Set(items.map(i=>i.key)),ids=new Set(s.tokens.map(t=>t.id));
 if(keys.size!==items.length||ids.size!==s.tokens.length)fail("duplicate keys");
 const rowIds=new Set(s.rows.map(r=>r.id));
 if(rowIds.size!==s.rows.length||s.rows.flatMap(r=>r.tokenIds).length!==ids.size||new Set(s.rows.flatMap(r=>r.tokenIds)).size!==ids.size)fail("invalid row membership");
 const tokenMap=new Map(s.tokens.map(t=>[t.id,t]));
 for(const r of s.rows){if(r.tokenIds.some(id=>tokenMap.get(id)?.rowId!==r.id)||r.text!==r.tokenIds.map(id=>tokenMap.get(id).text).join(" "))fail("bad row reference");}
 for(const t of s.tokens){if(!rowIds.has(t.rowId)||t.itemKeys.some(k=>!keys.has(k)))fail("bad token link");const [x,y,X,Y]=t.bbox;if(!(x>=0&&y>=0&&X>x&&Y>y&&X<=s.image.width&&Y<=s.image.height))fail("bad box");}
 const one=(role,key)=>s.tokens.filter(t=>t.role===role&&t.itemKeys.includes(key));
 const bucket=new Map();
 for(const i of items){
  if(!Number.isSafeInteger(i.quantity)||i.quantity<1||i.printedAmount!==i.quantity*i.unitPrice||i.individualDiscount<0||i.individualDiscount>i.printedAmount)fail("bad item math");
  for(const [role,value] of [["item_name",null],["quantity",i.quantity],["unit_price",i.unitPrice],["line_amount",i.printedAmount]]){
   const ts=one(role,i.key);if(ts.length!==1||(role==="item_name"?ts[0].text!==i.name:ts[0].value!==value))fail("missing printed field "+role);
  }
  const marker=one("tax_marker",i.key);if(marker.length!==1||marker[0].value.basis!==i.taxBasis||marker[0].value.rate!==i.taxRate)fail("bad tax evidence");
  const ds=one("individual_discount",i.key);if(ds.length!==(i.individualDiscount?1:0)||(ds.length&&ds[0].value!==i.individualDiscount))fail("bad discount evidence");
  const k=i.taxBasis+":"+i.taxRate;
  const b=bucket.get(k)||{amount:0,count:0};b.amount+=i.printedAmount-i.individualDiscount;b.count+=i.quantity;bucket.set(k,b);
 }
 for(const g of groupDiscounts){
  if(g.itemKeys.length<2||new Set(g.itemKeys).size!==g.itemKeys.length||g.amount<=0)fail("bad group");
  const ts=s.tokens.filter(t=>t.role==="group_discount"&&t.value===g.amount&&JSON.stringify(t.itemKeys)===JSON.stringify(g.itemKeys));if(ts.length!==1)fail("missing group print");
  for(const key of g.itemKeys){const i=items.find(i=>i.key===key);if(!i||i.taxBasis!==g.taxBasis||i.taxRate!==g.taxRate||one("group_marker",key).length!==1||one("item_anchor",key).length!==1)fail("bad group scope");}
  const b=bucket.get(g.taxBasis+":"+g.taxRate);b.amount-=g.amount;if(b.amount<0)fail("negative group amount");
 }
 let total=0;if(subtotals.length!==bucket.size||taxes.length!==bucket.size)fail("missing tax bucket");
 for(const [k,b] of bucket){
  const [basis,rateText]=k.split(":"),rate=Number(rateText);
  const sub=subtotals.filter(x=>x.basis===basis&&x.rate===rate),tax=taxes.filter(x=>x.basis===basis&&x.rate===rate);
  if(sub.length!==1||sub[0].amount!==b.amount||sub[0].count!==b.count||tax.length!==1||tax[0].amount!==Math.floor(b.amount*rate/(basis==="included"?100+rate:100)))fail("tax math");
  total+=b.amount+(basis==="excluded"?tax[0].amount:0);
 }
 if(total!==printedTotal||items.reduce((n,i)=>n+i.quantity,0)!==printedCount)fail("receipt totals");
 for(const [role,value] of [["total",printedTotal],["printed_count",printedCount]]){const ts=s.tokens.filter(t=>t.role===role);if(ts.length!==1||ts[0].value!==value)fail("missing receipt summary");}
 return true;
}
export function renderSvg(s){
 const escape=x=>String(x).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;").replaceAll('"',"&quot;");
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${s.image.width}" height="${s.image.height}" viewBox="0 0 ${s.image.width} ${s.image.height}"><rect width="100%" height="100%" fill="#fffdf6"/><g font-family="Noto Sans CJK JP, Noto Sans JP, sans-serif" font-size="18" fill="#202020">${s.tokens.map(t=>`<text x="${t.bbox[0]}" y="${t.bbox[1]+18}" textLength="${t.bbox[2]-t.bbox[0]}" lengthAdjust="spacingAndGlyphs">${escape(t.text)}</text>`).join("")}</g></svg>`;
}
export function selfTest(){
 let count=0,discounts=0,groups=0,mixed=0;const splits=new Map();
 for(let f=0;f<6;f++)for(let i=0;i<120;i++){
  const s=makeReceipt(f,i);validateGold(s);
  if(renderSvg(s).length<100||JSON.stringify(s)!==JSON.stringify(makeReceipt(f,i)))throw Error("invalid SVG/determinism");
  if(splits.has(s.layoutGroup)&&splits.get(s.layoutGroup)!==s.split)throw Error("split leak");
  splits.set(s.layoutGroup,s.split);count++;discounts+=s.truth.items.filter(i=>i.individualDiscount>0).length;groups+=s.truth.groupDiscounts.length;mixed+=new Set(s.truth.items.map(i=>i.taxBasis)).size>1?1:0;
 }
 if(!groups||!discounts||!mixed)throw Error("missing coverage");
 const bad=makeReceipt(0,0);bad.truth.printedTotal++;let caught=false;try{validateGold(bad);}catch{caught=true;}if(!caught)throw Error("invalid total accepted");
 return {tested:count,discounts,groups,mixed,layoutGroups:splits.size};
}
const root=fileURLToPath(new URL('../../',import.meta.url));
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);
 if(args.length===1&&args[0]==='--self-test'){console.log(JSON.stringify(selfTest()));}
 else{
  if(args.length!==3||args[0]!=='--output')throw Error('usage: node research/receipt-ml/generate.mjs --output /outside/repo/new-dir count-per-family');
  const out=resolve(args[1]),n=Number(args[2]);
  if(!Number.isSafeInteger(n)||n<1||n>10000||existsSync(out))throw Error('new output directory and count 1..10000 required');
  // Reject repository paths even through symlinks; require an existing parent.
  const parent=realpathSync(resolve(out,'..')),actual=join(parent,out.split(/[\\/]/).at(-1)),rel=relative(realpathSync(root),actual);
  if(rel===''||(!rel.startsWith('..'+(process.platform==='win32'?'\\':'/'))&&rel!=='..'&&!isAbsolute(rel)))throw Error('output must be outside repository');
  mkdirSync(actual);
  const manifest=[];
  for(let f=0;f<6;f++)for(let i=0;i<n;i++){
   const s=makeReceipt(f,i);validateGold(s);
   const svg=renderSvg(s),json=s.sampleId+'.json';
   writeFileSync(join(actual,s.image.file),svg,{flag:'wx'});
   writeFileSync(join(actual,json),JSON.stringify(s,null,2)+'\n',{flag:'wx'});
   manifest.push({sampleId:s.sampleId,layoutGroup:s.layoutGroup,split:s.split,image:s.image.file,gold:json});
  }
  writeFileSync(join(actual,'manifest.json'),JSON.stringify({schemaVersion:1,samples:manifest},null,2)+'\n',{flag:'wx'});
  console.log(JSON.stringify({generated:manifest.length,output:actual}));
 }
}
