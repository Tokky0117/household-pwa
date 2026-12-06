/* Product package size is NOT the number of purchased units on a receipt.
 * Infer only explicit capacity expressions inside a proposed product name.
 * No AI/network calls and no persistence of unconfirmed receipt evidence.
 */
(function(root){
 'use strict';
 const units={ml:'mL',l:'L',g:'g',kg:'kg','個':'個','枚':'枚','本':'本'};
 const UNITS=Object.freeze(['個','本','枚','g','kg','mL','L']);
 const scales={g:['g',1],kg:['g',1000],mL:['mL',1],L:['mL',1000],'個':['個',1],'本':['本',1],'枚':['枚',1]};
 const classifiers='袋|箱|パック|個|本|セット|包|ケース|缶|ボトル|本組';
 const sizeSource='(\\d+(?:\\.\\d+)?)\\s*(kg|ml|g|l|個|枚|本)';
 const measureRe=new RegExp(sizeSource,'gi');
 const composed=new RegExp(sizeSource+'\\s*[×x*]\\s*(\\d{1,3})\\s*(?:'+classifiers+')?(?:入(?:り)?)?','gi');
 const reverse=new RegExp('(\\d{1,3})\\s*(?:'+classifiers+')\\s*[×x*]\\s*'+sizeSource,'gi');
 function valid(quantity,unit){
  return Number.isFinite(quantity)&&quantity>0&&quantity<=100000&&
   Math.round(quantity*1000)===quantity*1000&&
   UNITS.includes(unit);
 }
 function infer(name){
  const s=String(name||'').normalize('NFKC').replace(/，/g,',');
  if(!s.trim())return null;
  const groups=[];
  for(const m of s.matchAll(composed)){
   const unit=units[m[2].toLowerCase()]||units[m[2]];
   const quantity=Number(m[1])*Number(m[3]);
   // No free-form multiplication such as 80g×3. An explicit set is required.
   if(!new RegExp('(?:'+classifiers+')(?:入(?:り)?)?$', 'i').test(m[0]))continue;
   if(valid(quantity,unit))groups.push({quantity,unit,from:m.index,to:m.index+m[0].length,kind:'multipack'});
  }
  for(const m of s.matchAll(reverse)){
   const unit=units[m[3].toLowerCase()]||units[m[3]];
   const quantity=Number(m[1])*Number(m[2]);
   if(valid(quantity,unit))groups.push({quantity,unit,from:m.index,to:m.index+m[0].length,kind:'multipack'});
  }
  // A double capacity expression requires human confirmation, not a guess.
  const chosen=groups.length===1?groups[0]:null;
  if(groups.length>1)return null;
  // An unlabeled multiplier is ambiguous; do not fall back to the single-unit weight.
  if(!chosen&&[...s.matchAll(composed)].length)return null;
  if(chosen){
   const remaining=s.slice(0,chosen.from)+' '+s.slice(chosen.to);
   if([...remaining.matchAll(measureRe)].length)return null;
   return {quantity:chosen.quantity,unit:chosen.unit,source:'name'};
  }
  const matches=[...s.matchAll(measureRe)];
  if(matches.length!==1)return null;
  const m=matches[0],unit=units[m[2].toLowerCase()]||units[m[2]],quantity=Number(m[1]);
  return valid(quantity,unit)?{quantity,unit,source:'name'}:null;
 }
 function fromAI(value){
  if(!value||typeof value!=='object')return null;
  const q=value.packageQuantity,unit=value.packageUnit;
  return valid(q,unit)?{quantity:q,unit,source:'ai'}:null;
 }
 function convert(amount,from,to){
  if(!Number.isFinite(amount)||amount<=0)return null;
  if(from===to)return amount;
  if(!UNITS.includes(from)||!UNITS.includes(to))return null;
  const a=scales[from],b=scales[to];
  return a[0]===b[0]?amount*a[1]/b[1]:null;
 }
 function equivalent(a,b){
  if(!a||!b||!UNITS.includes(a.unit)||!UNITS.includes(b.unit))return false;
  const quantity=convert(a.quantity,a.unit,b.unit);
  return quantity!==null&&Number.isFinite(b.quantity)&&b.quantity>0&&Math.abs(quantity-b.quantity)*scales[b.unit][1]<1e-8;
 }
 function sameCapacity(a,b){
  if(!a||!b)return false;
  const absent=x=>(x.quantity==null||x.quantity==='')&&(x.unit==null||x.unit==='');
  if(absent(a)||absent(b))return absent(a)&&absent(b);
  if(a.quantity==null||a.quantity===''||b.quantity==null||b.quantity==='')return false;
  return equivalent({quantity:Number(a.quantity),unit:a.unit},{quantity:Number(b.quantity),unit:b.unit});
 }
 function assess(name,suggestion=null){
  const named=infer(name),ai=fromAI(suggestion);
  const conflict=!!(named&&ai&&!equivalent(named,ai));
  return {capacity:conflict?null:ai||named,conflict};
 }
 function candidate(name,suggestion=null){return assess(name,suggestion).capacity;}
 root.KurashiProductPackage={infer,candidate,assess,equivalent,sameCapacity,convert,valid,UNITS};
})(typeof window==='undefined'?globalThis:window);
