/* Shared input rules. No DOM, network, storage or mutation of saved evidence. */
(function(root){
 'use strict';
 const nameKey=value=>String(value??'').normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('ja');
 function validText(value,{max=80,allowEmpty=false,raw=false}={}){
  if(typeof value!=='string')return false;
  const trimmed=value.trim(),checked=raw?value:trimmed;
  return (allowEmpty||!!trimmed)&&checked.length<=max&&!/^[=+@\-]/.test(trimmed)&&!/[\x00-\x1f\x7f<>]/.test(checked);
 }
 const validName=value=>validText(value);
 function validDate(value){
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
  const [y,m,d]=value.split('-').map(Number),actual=new Date(Date.UTC(y,m-1,d));
  return y>=2000&&y<=2100&&actual.getUTCFullYear()===y&&actual.getUTCMonth()+1===m&&actual.getUTCDate()===d;
 }
 root.KurashiInputValidation=Object.freeze({nameKey,validText,validName,validDate});
})(typeof window==='undefined'?globalThis:window);
