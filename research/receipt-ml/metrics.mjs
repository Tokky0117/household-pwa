function box(poly){
 if(!Array.isArray(poly)||poly.length<4||poly.some(p=>!Array.isArray(p)||p.length!==2||!p.every(Number.isFinite)))return null;
 return [Math.min(...poly.map(p=>p[0])),Math.min(...poly.map(p=>p[1])),Math.max(...poly.map(p=>p[0])),Math.max(...poly.map(p=>p[1]))];
}
function area(b){return Math.max(0,b[2]-b[0])*Math.max(0,b[3]-b[1]);}
function intersection(a,b){return area([Math.max(a[0],b[0]),Math.max(a[1],b[1]),Math.min(a[2],b[2]),Math.min(a[3],b[3])]);}
export function alignObservations(gold,geometry,metadata,observations){
 if(!metadata||metadata.crop||metadata.originalWidth!==geometry.width||metadata.originalHeight!==geometry.height||!(metadata.width>0&&metadata.height>0))throw Error("coordinate frame mismatch");
 const sx=metadata.width/geometry.width,sy=metadata.height/geometry.height,byId=new Map(gold.tokens.map(t=>[t.id,t]));
 const targets=geometry.tokens.map(t=>({id:t.id,b:box(t.poly.map(([x,y])=>[x*sx,y*sy]))}));
 if(targets.some(t=>!t.b||!area(t.b)||!byId.has(t.id)))throw Error("invalid target geometry");
 // This intentionally does not label merged or split OCR observations.
 // Require high coverage of both boxes, no other plausible overlap and unique claim.
 const candidates=observations.map(o=>{
  const b=box(o.poly);if(!b||!area(b))return [];
  return targets.map(t=>({id:t.id,g:intersection(t.b,b)/area(t.b),o:intersection(t.b,b)/area(b)})).filter(x=>x.g>=.20&&x.o>=.10);
 });
 const claims=new Map();
 for(const cs of candidates)if(cs.length===1&&cs[0].g>=.60&&cs[0].o>=.60)claims.set(cs[0].id,(claims.get(cs[0].id)||0)+1);
 return observations.map((o,i)=>{
  const cs=candidates[i],match=cs.length===1&&cs[0].g>=.60&&cs[0].o>=.60&&claims.get(cs[0].id)===1?byId.get(cs[0].id):null;
  return {observationIndex:i,goldTokenId:match?.id??null,role:match?.role??null,itemKeys:match?.itemKeys??null,status:match?"aligned":"unresolved"};
 });
}
function norm(s){return String(s??"").normalize("NFKC").replace(/\s+/gu,"").trim();}
export function levenshtein(a,b){
 const aa=Array.from(a),bb=Array.from(b);let prev=Array.from({length:bb.length+1},(_,i)=>i);
 for(let i=0;i<aa.length;i++){const cur=[i+1];for(let j=0;j<bb.length;j++)cur.push(Math.min(cur[j]+1,prev[j+1]+1,prev[j]+(aa[i]===bb[j]?0:1)));prev=cur;}return prev.at(-1);
}
function multisetMatches(a,b){
 const counts=new Map();for(const x of a)counts.set(x,(counts.get(x)||0)+1);
 let n=0;for(const x of b){if((counts.get(x)||0)>0){n++;counts.set(x,counts.get(x)-1);}}return n;
}
export function score(gold,parsed,observations,alignment){
 const g=gold.truth.items,p=Array.isArray(parsed?.items)?parsed.items:[];
 const names=a=>a.map(x=>norm(x.rawName??x.name));
 const tuples=(a,isGold)=>a.map(x=>JSON.stringify([norm(x.rawName??x.name),x.quantity??null,isGold?x.printedAmount:x.grossAmount??null]));
 const gt=tuples(g,true),pt=tuples(p,false);
 const c=parsed?.pricingCandidate,calc=c?.calculation;
 const byId=new Map(gold.tokens.map(t=>[t.id,t]));
 let chars=0,edits=0,aligned=0;
 for(const a of alignment){if(a.status!=="aligned")continue;const t=byId.get(a.goldTokenId);if(!t)throw Error("invalid alignment");const ref=norm(t.text),ocr=norm(observations[a.observationIndex].text);chars+=Array.from(ref).length;edits+=levenshtein(ref,ocr);aligned++;}
 const priceLines=c?.status==="candidate"&&Array.isArray(c.input?.lines)?c.input.lines:null;
 // Price evidence in parser item order. Only evaluate exact ordered line identity.
 const identity=JSON.stringify(names(g))===JSON.stringify(names(p));
 const taxMatches=identity&&priceLines?.length===g.length?g.filter((x,i)=>priceLines[i].taxBasis===x.taxBasis&&priceLines[i].taxRate===x.taxRate).length:0;
 const discountMatches=identity&&priceLines?.length===g.length?g.filter((x,i)=>priceLines[i].individualDiscount===x.individualDiscount).length:0;
 const normalizeGroups=(list,keys)=>list.map(x=>JSON.stringify([x.amount,x.taxBasis,(x.lineKeys??x.itemKeys??[]).map(k=>keys.indexOf(k)).sort((a,b)=>a-b)])).sort();
 const goldGroups=gold.truth.groupDiscounts;
 const groupExact=!!(identity&&priceLines?.length===g.length&&Array.isArray(c.input.groupDiscounts)&&JSON.stringify(normalizeGroups(goldGroups,g.map(x=>x.key)))===JSON.stringify(normalizeGroups(c.input.groupDiscounts,priceLines.map(x=>x.lineKey))));
 const countExact=parsed?.printedCount===gold.truth.printedCount,totalExact=parsed?.receiptTotal===gold.truth.printedTotal;
 const tupleExact=JSON.stringify(gt)===JSON.stringify(pt);
 const fullTrackedExact=tupleExact&&taxMatches===g.length&&discountMatches===g.length&&groupExact&&countExact&&totalExact;
 return {goldItems:g.length,predictedItems:p.length,nameMatches:multisetMatches(names(g),names(p)),tupleMatches:multisetMatches(gt,pt),tupleExact,countExact,totalExact,taxMatches,discountMatches,groupExact,fullTrackedExact,pricingStatus:calc?.status??c?.status??"missing",calculatedButTrackedMismatch:calc?.status==="calculated"&&!fullTrackedExact,aligned,goldTokens:gold.tokens.length,observations:observations.length,alignedChars:chars,alignedEdits:edits};
}
