// Research-only wrapper; the deployed engine-entry is unmodified.
import {scanReceiptImage,disposeReceiptOCR} from '../../ocr-lab/engine-entry.js';
const adapter=window.KurashiReceiptPaddle;
const original=adapter.createReader;
let observations=null,active=false;
adapter.createReader=function(...args){
 const reader=original.apply(this,args),read=reader.readImage;
 reader.readImage=async function(...params){
  const r=await read.apply(this,params);
  observations=r.observations.map(o=>({
   text:String(o.text??''),poly:Array.isArray(o.poly)?o.poly.map(p=>Array.from(p,Number)):null,
   confidence:Number.isFinite(o.score)?o.score:Number.isFinite(o.confidence)?o.confidence:null
  }));
  return r;
 };
 return reader;
};
export async function observeReceipt(file){
 if(active)throw Error('concurrent research OCR');
 active=true;observations=null;
 try{
  const result=await scanReceiptImage(file,{mode:'gray'});
  if(!Array.isArray(observations))throw Error('OCR observations missing');
  return {...result,observations};
 }finally{active=false;observations=null;}
}
export {disposeReceiptOCR};
