// New post-freeze holdout: never used to fit the original role or link models.
import {makeReceipt,validateGold} from './generate.mjs';
export const HOLDOUT_SEED=318240517;
export const FAMILIES=8;
export const familyNames=[
 'four_columns_no_reference','amount_left_without_reference','two_tables_no_reference',
 'reordered_tables_nonsequential_reference','three_columns_reference',
 'three_blocks_shuffled_reference','no_item_tax_marker','net_only_discounted_lines'
];
export function makeHoldout(family,index){
 if(!Number.isSafeInteger(family)||family<0||family>=FAMILIES||!Number.isSafeInteger(index)||index<0)throw Error('invalid holdout ID');
 let idx=index*4+1;
 let base=makeReceipt(2,idx,(HOLDOUT_SEED+family*65537)>>>0);
 if(family===7)while(!base.truth.items.some(i=>i.individualDiscount>0)){idx+=4;base=makeReceipt(2,idx,(HOLDOUT_SEED+family*65537)>>>0);}
 validateGold(base);
 if(base.truth.groupDiscounts.length)throw Error('unexpected group discount');
 const names8=['国産絹ごし豆腐','無糖ヨーグルト400g','冷凍うどん','北海道産じゃがいも','麦茶パック','ミニトマト'];
 const names10=['キッチンペーパー','衣料用洗剤詰替','ボックスティッシュ5箱','泡ハンドソープ','45Lごみ袋','乾電池単3','レジ袋'];
 const items=base.truth.items.map((i,j)=>{
   const names=i.taxRate===8?names8:names10.slice(0,-1);
   const name=i.excluded?'レジ袋':names[(index+j*3+family)%names.length];
   const grossPrinted=family!==7||!i.individualDiscount;
   return {...i,name,grossPrinted,taxMarkerPrinted:family!==6,
     printedNetAmount:grossPrinted?null:i.printedAmount-i.individualDiscount};
 });
 const rows=[],tokens=[],width=740+(index%3)*40,margin=22,gap=[30,26,35,28][index%4];
 const field=(text,role,itemKeys=[],value=null)=>({text:String(text),role,itemKeys,value});
 const row=(...cells)=>{if(!cells.length)throw Error('empty row');rows.push(cells)};
 const money=n=>[String(n)+'円','￥'+n,n.toLocaleString('en-US')][index%3];
 const name=i=>field(i.name,'item_name',[i.key]);
 const amount=i=>i.grossPrinted?field(money(i.printedAmount),'line_amount',[i.key],i.printedAmount):
     field(money(i.printedNetAmount),'net_amount',[i.key],i.printedNetAmount);
 const q=i=>field(i.quantity+(index%2?'点':'個'),'quantity',[i.key],i.quantity);
 const u=i=>field((index%2?'単価':'@')+i.unitPrice,'unit_price',[i.key],i.unitPrice);
 const tax=i=>field((i.taxBasis==='included'?'税込':'税抜')+i.taxRate+'%','tax_marker',[i.key],{basis:i.taxBasis,rate:i.taxRate});
 const ref=(i,role='item_reference')=>field('No.X'+(17+items.indexOf(i)*11),role,[i.key],i.key);
 const code=i=>field(i.code,'product_code',[i.key],i.code);
 const header=s=>row(field(s,'header'));
 const extra=i=>{
   if(i.taxMarkerPrinted)row(tax(i));
   if(i.individualDiscount)row(field(index%2?'特売値引':'値引','individual_discount_label',[i.key]),field('-'+money(i.individualDiscount),'individual_discount',[i.key],i.individualDiscount));
 };
 row(field('検証用生活市場','store'));header(index%2?'お買い上げ明細':'レシート');
 row(field('2026/12/'+String(1+index%28).padStart(2,'0'),'date'));
 if(family===0){
   header('品名　　　数量　　単価　　　金額');
   for(const i of items){row(name(i),q(i),u(i),amount(i));extra(i);}
 }
 if(family===1)for(const i of items){row(amount(i),name(i));row(u(i),q(i));extra(i);}
 if(family===2){
   header('品名内訳');
   for(const i of items){row(name(i),q(i),u(i));extra(i);}
   header('金額一覧');for(const i of items)row(amount(i));
 }
 if(family===3){
   header('商品一覧');for(const i of items){row(ref(i,'item_anchor'),name(i));row(q(i),u(i));extra(i);}
   header('金額一覧');for(const i of [...items].reverse())row(ref(i),amount(i));
 }
 if(family===4)for(const i of items){row(ref(i,'item_anchor'),name(i),amount(i));row(q(i),u(i),tax(i));if(i.individualDiscount)row(field('値引','individual_discount_label',[i.key]),field('-'+money(i.individualDiscount),'individual_discount',[i.key],i.individualDiscount));}
 if(family===5){
   header('金額内訳');for(const i of [...items].reverse())row(ref(i),amount(i));
   header('商品一覧');for(const i of items){row(ref(i,'item_anchor'),name(i));row(tax(i));if(i.individualDiscount)row(field('値引','individual_discount_label',[i.key]),field('-'+money(i.individualDiscount),'individual_discount',[i.key],i.individualDiscount));}
   header('数量金額一覧');for(const i of [...items.slice(1),items[0]]){row(ref(i),q(i));row(code(i),u(i));}
 }
 if(family===6)for(const i of items){row(ref(i,'item_anchor'),name(i));row(q(i),u(i));row(field('明細額','label',[i.key]),amount(i));extra(i);}
 if(family===7)for(const i of items){row(ref(i,'item_anchor'),name(i));row(q(i),u(i));row(field(i.grossPrinted?'明細額':'値引後金額','label',[i.key]),amount(i));extra(i);}
 // Use independently validated totals from the base arithmetic; only the printed
 // layout and name strings change. Tax amounts remain printed in the footer.
 const bmap=new Map(base.tokens.map(t=>[t.id,t]));
 for(const r of base.rows){
   const cells=r.tokenIds.map(id=>bmap.get(id));
   if(cells.some(t=>['subtotal_label','tax_label','count_label','total_label','payment_label'].includes(t.role)))
     row(...cells.map(t=>field(t.text,t.role,[...t.itemKeys],t.value)));
 }
 const outputRows=[];
 for(const [ri,cells] of rows.entries()){
   const y=margin+ri*gap,id='r'+(ri+1);
   const ws=cells.map(c=>Array.from(c.text).reduce((a,ch)=>a+(/^[\x20-\x7e]$/.test(ch)?10:18),0));
   const xs=cells.length===1?[margin]:cells.length===2?[margin,width-margin-ws[1]]:
     cells.length===3?[margin,Math.round(width*.50),width-margin-ws[2]]:
     [margin,Math.round(width*.46),Math.round(width*.62),width-margin-ws[3]];
   if(xs.some((x,j)=>x<0||x+ws[j]>width-margin||j>0&&xs[j-1]+ws[j-1]+8>x))throw Error('holdout columns overlap '+family+' '+index+' '+JSON.stringify(cells));
   const ts=cells.map((c,j)=>({id:'t'+(tokens.length+j+1),rowId:id,...c,bbox:[xs[j],y,xs[j]+ws[j],y+22]}));
   tokens.push(...ts);outputRows.push({id,tokenIds:ts.map(t=>t.id),text:ts.map(t=>t.text).join(' ')});
 }
 const sampleId='synthetic-'+HOLDOUT_SEED+'-'+family+'-'+index;
 const result={...base,sampleId,source:{kind:'synthetic',generatorVersion:4,seed:HOLDOUT_SEED,family,structuralFamily:12+family,index,holdoutFamily:familyNames[family],license:'project-authored'},layoutGroup:'holdout-v4-'+family,split:'test',image:{file:sampleId+'.svg',width,height:margin*2+rows.length*gap},tokens,rows:outputRows,truth:{...base.truth,items}};
 validateHoldout(result);
 return result;
}
export function validateHoldout(g){
 if(g.source.seed!==HOLDOUT_SEED||g.split!=='test'||g.source.generatorVersion!==4)throw Error('holdout scope');
 const ids=new Set(g.tokens.map(t=>t.id)),keys=new Set(g.truth.items.map(i=>i.key));
 if(ids.size!==g.tokens.length||g.rows.flatMap(r=>r.tokenIds).length!==ids.size||new Set(g.rows.flatMap(r=>r.tokenIds)).size!==ids.size)throw Error('row membership');
 for(const t of g.tokens){const [x,y,X,Y]=t.bbox;if(!(x>=0&&y>=0&&X>x&&Y>y&&X<=g.image.width&&Y<=g.image.height)||t.itemKeys.some(k=>!keys.has(k)))throw Error('holdout bounds');}
 for(const i of g.truth.items){
  const one=(r)=>g.tokens.filter(t=>t.role===r&&t.itemKeys.length===1&&t.itemKeys[0]===i.key);
  for(const [r,v] of [['quantity',i.quantity],['unit_price',i.unitPrice],[i.grossPrinted?'line_amount':'net_amount',i.grossPrinted?i.printedAmount:i.printedNetAmount]]){
   const ts=one(r);if(ts.length!==1||ts[0].value!==v)throw Error('missing '+r);
  }
  if(one('item_name').length!==1||one('item_name')[0].text!==i.name||one('tax_marker').length!==Number(i.taxMarkerPrinted)||one('individual_discount').length!==Number(i.individualDiscount>0)||one(i.grossPrinted?'net_amount':'line_amount').length)throw Error('bad item evidence');
  if(i.printedAmount!==i.quantity*i.unitPrice||!i.grossPrinted&&i.printedNetAmount!==i.printedAmount-i.individualDiscount)throw Error('bad price');
 }
 for(const [r,v] of [['total',g.truth.printedTotal],['printed_count',g.truth.printedCount]]){const ts=g.tokens.filter(t=>t.role===r);if(ts.length!==1||ts[0].value!==v)throw Error('bad footer');}
 return true;
}
export function selfTest(){
 let count=0;
 for(let f=0;f<FAMILIES;f++)for(let i=0;i<20;i++){const g=makeHoldout(f,i);if(JSON.stringify(g)!==JSON.stringify(makeHoldout(f,i)))throw Error('not deterministic');count++;}
 return count;
}
