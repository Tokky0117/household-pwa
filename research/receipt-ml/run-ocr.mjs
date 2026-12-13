// Synthetic-only local benchmark. No app/GAS connection, no public images.
import {readFileSync,writeFileSync,mkdirSync,existsSync,realpathSync,statSync,createReadStream,lstatSync,renameSync,unlinkSync,linkSync} from 'node:fs';
import {resolve,join,relative,isAbsolute,sep,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {chromium} from '../../ocr-lab/node_modules/playwright/index.mjs';
import {makeReceipt,validateGold} from './generate.mjs';
import {makeTemplateReceipt,makeStructuralReceipt,makePlan} from './scale.mjs';
import {rasterize} from './rasterize.mjs';
import {alignObservations,score} from './metrics.mjs';
import {checkpointIdentity,checkResumeRecord,capacityEstimate} from './checkpoint.mjs';
const [buildArg,outArg,nArg='1',...flags]=process.argv.slice(2);
if(!buildArg||!outArg||flags.some(x=>!['--expanded','--structural','--keep-images','--resume'].includes(x)&&!/^--images=\d+$/.test(x))||new Set(flags).size!==flags.length||flags.filter(x=>x.startsWith('--images=')).length>1)throw Error('usage: node research/receipt-ml/run-ocr.mjs BUILD_DIR NEW_OUTPUT_DIR count-per-template [--expanded] [--structural] [--images=N] [--keep-images] [--resume]');
const structural=flags.includes('--structural');
const n=Number(nArg),templates=flags.includes('--expanded')?60:structural?12:6,keepImages=flags.includes('--keep-images');
const planned=Number(flags.find(x=>x.startsWith('--images='))?.split('=')[1]??templates*n*2);
const plan=makePlan(templates,n,planned);
const resume=flags.includes('--resume');
if(resume&&keepImages)throw Error('resume requires default image-free mode');
const repo=realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
const build=realpathSync(buildArg),out=resolve(outArg);
const parent=realpathSync(resolve(out,'..')),actual=join(parent,out.split(sep).at(-1));
const rel=relative(repo,actual);
if(!rel||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel)))throw Error('output must be outside repository');
if(existsSync(actual)&&(!resume||!lstatSync(actual).isDirectory()||realpathSync(actual)!==actual))throw Error('existing directory requires --resume and no symlink');
if(resume&&!existsSync(actual))throw Error('resume directory missing');
const fontHashes={};
for(const font of ['Noto Sans CJK JP','Noto Serif CJK JP']){
 const family=execFileSync('fc-match',['-f','%{family}',font],{encoding:'utf8'});if(!family.includes(font))throw Error('missing Japanese font: '+font);
 const fontPath=execFileSync('fc-match',['-f','%{file}',font],{encoding:'utf8'});fontHashes[font]=createHash('sha256').update(readFileSync(fontPath)).digest('hex');
}
const buildInfo=JSON.parse(readFileSync(join(build,'build-info.json'),'utf8'));
if(buildInfo.model!=='PP-OCRv6_small'||buildInfo.backend!=='wasm'||buildInfo.threads!==1)throw Error('unexpected OCR build');
const hash=f=>createHash('sha256').update(readFileSync(join(build,f))).digest('hex');
const codeHashes=Object.fromEntries(['generate.mjs','scale.mjs','rasterize.mjs','metrics.mjs','run-ocr.mjs','checkpoint.mjs'].map(name=>[name,createHash('sha256').update(readFileSync(new URL('./'+name,import.meta.url))).digest('hex')]));
const identity={schemaVersion:1,structural,templates,planned,plan,keepImages,engineSha256:hash('engine.js'),modelHashes:{det:hash('models/det.tar'),rec:hash('models/rec.tar')},codeHashes,fontHashes,buildInfo,node:process.version,playwright:JSON.parse(readFileSync(new URL('../../ocr-lab/node_modules/playwright/package.json',import.meta.url),'utf8')).version};
const identityFile=join(actual,'run-plan.json');
if(resume){
 if(!lstatSync(identityFile).isFile()||checkpointIdentity(JSON.parse(readFileSync(identityFile,'utf8')))!==checkpointIdentity(identity))throw Error('resume plan/build mismatch');
}else{
 mkdirSync(actual);
 writeFileSync(identityFile,checkpointIdentity(identity)+'\n',{flag:'wx'});
}
// Commit a complete gzip record atomically, without replacing an existing record.
// Interrupted writes leave only .part files; these are never used for training.
function writeRecord(dest,bytes){
 const temp=dest+'.'+randomUUID()+'.part';
 try{writeFileSync(temp,bytes,{flag:'wx'});linkSync(temp,dest);}
 finally{if(existsSync(temp))unlinkSync(temp);}
}
const mime={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.tar':'application/octet-stream','.json':'application/json'};
const server=createServer((req,res)=>{
 try{
  if(req.method!=='GET'){res.writeHead(405).end();return;}
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><meta charset="utf-8"><title>Local synthetic OCR benchmark</title>');return;}
  const name=decodeURIComponent(url.pathname.slice(1));
  if(!/^(?:engine\.js|(?:models|runtime)\/[a-zA-Z0-9_.-]+)$/.test(name)){res.writeHead(404).end();return;}
  const f=realpathSync(join(build,name));if(!f.startsWith(build+sep)||!statSync(f).isFile())throw Error('bad asset');
  res.writeHead(200,{'Content-Type':mime[extname(f)]||'application/octet-stream'});createReadStream(f).pipe(res);
 }catch{res.writeHead(404).end();}
});
await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
let browser;
const results=[];
const started=Date.now();let pngBytes=0,storedPngBytes=0,compressedBytes=0,peakNodeRss=process.memoryUsage().rss,resumed=0,newCompleted=0,newCompressedBytes=0;
const progress=()=>{if(results.length%10===0||results.length===planned)console.log('OCR_PROGRESS '+JSON.stringify({attempted:results.length,planned,resumed,newCompleted,errors:results.filter(r=>r.status==='error').length,wallMs:Date.now()-started,compressedBytes,nodeRss:process.memoryUsage().rss,estimate:newCompleted?capacityEstimate(planned-resumed,newCompleted,Date.now()-started,newCompressedBytes):null}));};
const origin='http://127.0.0.1:'+server.address().port;
try{
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage();
 // Never send receipt content to non-local destinations.
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 await page.goto(origin+'/');
 await page.evaluate(async()=>{window.researchEngine=await import('/engine.js');});
 for(const {template,index} of plan){
  const gold=structural?makeStructuralReceipt(template,index):templates===60?makeTemplateReceipt(template,index):makeReceipt(template,index);validateGold(gold);
  for(const variant of ['clean','degraded']){
   const key=gold.sampleId+'-'+variant;
   const checkpoint=join(actual,key+'.json.gz');
   if(resume&&existsSync(checkpoint)){
    if(!lstatSync(checkpoint).isFile())throw Error('invalid checkpoint file');
    const bytes=readFileSync(checkpoint),doc=JSON.parse(gunzipSync(bytes).toString('utf8'));
    const entry=checkResumeRecord(doc,gold,key,variant);
    const verified=score(gold,doc.ocr.parsed,doc.ocr.observations,doc.alignment);
    for(const [k,v] of Object.entries(verified))if(entry[k]!==v)throw Error('checkpoint metric mismatch: '+key);
    results.push(entry);resumed++;compressedBytes+=bytes.length;progress();continue;
   }
   try{
    const rendered=await page.evaluate(({code,gold,variant})=>{const fn=(0,eval)('('+code+')');return fn(gold,variant);},{code:rasterize.toString(),gold,variant});
    const png=Buffer.from(rendered.png,'base64');
    if(png.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('PNG signature');
    pngBytes+=png.length;
    if(keepImages){writeFileSync(join(actual,key+'.png'),png,{flag:'wx'});storedPngBytes+=png.length;}
    const result=await page.evaluate(async base64=>{
     const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0)),file=new File([bytes],'synthetic.png',{type:'image/png'});
     const start=performance.now(),r=await window.researchEngine.observeReceipt(file);
     return {...r,elapsedMs:performance.now()-start};
    },rendered.png);
    const alignment=alignObservations(gold,rendered.geometry,result.metadata,result.observations);
    const m=score(gold,result.parsed,result.observations,alignment);
    const entry={key,sampleId:gold.sampleId,layoutGroup:gold.layoutGroup,split:gold.split,variant,status:'ok',elapsedMs:result.elapsedMs,pngBytes:png.length,...m};
    // PNG only lives in memory for this iteration unless explicitly retained.
    // Store the full auditable observation/evidence record in compressed form.
    const bytes=gzipSync(JSON.stringify({gold,geometry:rendered.geometry,ocr:result,alignment,metrics:entry}),{level:6});
    writeRecord(checkpoint,bytes);
    compressedBytes+=bytes.length;newCompressedBytes+=bytes.length;newCompleted++;
    peakNodeRss=Math.max(peakNodeRss,process.memoryUsage().rss);
    results.push(entry);
   }catch(error){results.push({key,sampleId:gold.sampleId,layoutGroup:gold.layoutGroup,split:gold.split,variant,status:'error',error:String(error)});console.error('OCR_SAMPLE_ERROR '+key+': '+String(error));}
   progress();
  }
 }
 await page.evaluate(()=>window.researchEngine.disposeReceiptOCR());
}finally{await browser?.close();await new Promise(ok=>server.close(ok));}
const aggregate=rows=>{
 const ok=rows.filter(x=>x.status==='ok'),sum=k=>ok.reduce((a,x)=>a+(Number(x[k])||0),0);
 const yes=k=>ok.filter(x=>x[k]===true).length;
 return {attempted:rows.length,completed:ok.length,errors:rows.length-ok.length,goldItems:sum('goldItems'),predictedItems:sum('predictedItems'),nameMatches:sum('nameMatches'),tupleMatches:sum('tupleMatches'),taxMatches:sum('taxMatches'),discountMatches:sum('discountMatches'),tupleExact:yes('tupleExact'),totalExact:yes('totalExact'),countExact:yes('countExact'),groupExact:yes('groupExact'),fullTrackedExact:yes('fullTrackedExact'),calculatedButTrackedMismatch:yes('calculatedButTrackedMismatch'),aligned:sum('aligned'),goldTokens:sum('goldTokens'),observations:sum('observations'),alignedChars:sum('alignedChars'),alignedEdits:sum('alignedEdits'),meanMs:ok.length?Math.round(sum('elapsedMs')/ok.length):null};
};
const summary={schemaVersion:2,structural,templates,plannedImages:planned,storage:{keepImages,resumed,newCompleted,pngBytesGeneratedThisRun:pngBytes,pngBytesStored:storedPngBytes,compressedObservationBytes:compressedBytes,peakSampledNodeRss:peakNodeRss,wallMs:Date.now()-started},buildInfo,engineSha256:hash('engine.js'),modelHashes:{det:hash('models/det.tar'),rec:hash('models/rec.tar')},all:aggregate(results),byVariant:Object.fromEntries(['clean','degraded'].map(v=>[v,aggregate(results.filter(x=>x.variant===v))])),bySplit:Object.fromEntries(['train','validation','test'].map(s=>[s,aggregate(results.filter(x=>x.split===s))]))};
const summaryTemp=join(actual,'summary.'+randomUUID()+'.part');
writeFileSync(summaryTemp,JSON.stringify({summary,results},null,2),{flag:'wx'});renameSync(summaryTemp,join(actual,'summary.json'));
console.log('SYNTHETIC_OCR_PILOT '+JSON.stringify(summary));
for(const r of results.filter(x=>x.status==='error'))console.error(r.key+': '+r.error);
if(summary.all.errors||summary.all.completed!==planned)process.exitCode=1;
