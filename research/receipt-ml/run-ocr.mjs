// Synthetic-only local benchmark. No app/GAS connection, no public images.
import {readFileSync,writeFileSync,mkdirSync,existsSync,realpathSync,statSync,createReadStream} from 'node:fs';
import {resolve,join,relative,isAbsolute,sep,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {chromium} from '../../ocr-lab/node_modules/playwright/index.mjs';
import {makeReceipt,validateGold} from './generate.mjs';
import {makeTemplateReceipt,makePlan} from './scale.mjs';
import {rasterize} from './rasterize.mjs';
import {alignObservations,score} from './metrics.mjs';
const [buildArg,outArg,nArg='1',...flags]=process.argv.slice(2);
if(!buildArg||!outArg||flags.some(x=>!['--expanded','--keep-images'].includes(x)&&!/^--images=\d+$/.test(x))||new Set(flags).size!==flags.length||flags.filter(x=>x.startsWith('--images=')).length>1)throw Error('usage: node research/receipt-ml/run-ocr.mjs BUILD_DIR NEW_OUTPUT_DIR count-per-template [--expanded] [--images=N] [--keep-images]');
const n=Number(nArg),templates=flags.includes('--expanded')?60:6,keepImages=flags.includes('--keep-images');
const planned=Number(flags.find(x=>x.startsWith('--images='))?.split('=')[1]??templates*n*2);
const plan=makePlan(templates,n,planned);
if(existsSync(outArg))throw Error('new output directory required');
const repo=realpathSync(fileURLToPath(new URL('../../',import.meta.url)));
const build=realpathSync(buildArg),out=resolve(outArg);
const parent=realpathSync(resolve(out,'..')),actual=join(parent,out.split(sep).at(-1));
const rel=relative(repo,actual);
if(!rel||(!rel.startsWith('..'+sep)&&rel!=='..'&&!isAbsolute(rel)))throw Error('output must be outside repository');
for(const font of ['Noto Sans CJK JP','Noto Serif CJK JP']){
 const family=execFileSync('fc-match',['-f','%{family}',font],{encoding:'utf8'});if(!family.includes(font))throw Error('missing Japanese font: '+font);
}
const buildInfo=JSON.parse(readFileSync(join(build,'build-info.json'),'utf8'));
if(buildInfo.model!=='PP-OCRv6_small'||buildInfo.backend!=='wasm'||buildInfo.threads!==1)throw Error('unexpected OCR build');
const hash=f=>createHash('sha256').update(readFileSync(join(build,f))).digest('hex');
mkdirSync(actual);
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
const started=Date.now();let pngBytes=0,storedPngBytes=0,compressedBytes=0,peakNodeRss=process.memoryUsage().rss;
const origin='http://127.0.0.1:'+server.address().port;
try{
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage();
 // Never send receipt content to non-local destinations.
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 await page.goto(origin+'/');
 await page.evaluate(async()=>{window.researchEngine=await import('/engine.js');});
 for(const {template,index} of plan){
  const gold=templates===60?makeTemplateReceipt(template,index):makeReceipt(template,index);validateGold(gold);
  for(const variant of ['clean','degraded']){
   const key=gold.sampleId+'-'+variant;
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
    const entry={key,sampleId:gold.sampleId,layoutGroup:gold.layoutGroup,split:gold.split,variant,status:'ok',elapsedMs:result.elapsedMs,...m};
    // PNG only lives in memory for this iteration unless explicitly retained.
    // Store the full auditable observation/evidence record in compressed form.
    const bytes=gzipSync(JSON.stringify({gold,geometry:rendered.geometry,ocr:result,alignment,metrics:entry}),{level:6});
    writeFileSync(join(actual,key+'.json.gz'),bytes,{flag:'wx'});
    compressedBytes+=bytes.length;
    peakNodeRss=Math.max(peakNodeRss,process.memoryUsage().rss);
    results.push(entry);
   }catch(error){results.push({key,sampleId:gold.sampleId,layoutGroup:gold.layoutGroup,split:gold.split,variant,status:'error',error:String(error)});}
  }
 }
 await page.evaluate(()=>window.researchEngine.disposeReceiptOCR());
}finally{await browser?.close();await new Promise(ok=>server.close(ok));}
const aggregate=rows=>{
 const ok=rows.filter(x=>x.status==='ok'),sum=k=>ok.reduce((a,x)=>a+(Number(x[k])||0),0);
 const yes=k=>ok.filter(x=>x[k]===true).length;
 return {attempted:rows.length,completed:ok.length,errors:rows.length-ok.length,goldItems:sum('goldItems'),predictedItems:sum('predictedItems'),nameMatches:sum('nameMatches'),tupleMatches:sum('tupleMatches'),taxMatches:sum('taxMatches'),discountMatches:sum('discountMatches'),tupleExact:yes('tupleExact'),totalExact:yes('totalExact'),countExact:yes('countExact'),groupExact:yes('groupExact'),fullTrackedExact:yes('fullTrackedExact'),calculatedButTrackedMismatch:yes('calculatedButTrackedMismatch'),aligned:sum('aligned'),goldTokens:sum('goldTokens'),observations:sum('observations'),alignedChars:sum('alignedChars'),alignedEdits:sum('alignedEdits'),meanMs:ok.length?Math.round(sum('elapsedMs')/ok.length):null};
};
const summary={schemaVersion:2,templates,plannedImages:planned,storage:{keepImages,pngBytesGenerated:pngBytes,pngBytesStored:storedPngBytes,compressedObservationBytes:compressedBytes,peakSampledNodeRss:peakNodeRss,wallMs:Date.now()-started},buildInfo,engineSha256:hash('engine.js'),modelHashes:{det:hash('models/det.tar'),rec:hash('models/rec.tar')},all:aggregate(results),byVariant:Object.fromEntries(['clean','degraded'].map(v=>[v,aggregate(results.filter(x=>x.variant===v))])),bySplit:Object.fromEntries(['train','validation','test'].map(s=>[s,aggregate(results.filter(x=>x.split===s))]))};
writeFileSync(join(actual,'summary.json'),JSON.stringify({summary,results},null,2),{flag:'wx'});
console.log('SYNTHETIC_OCR_PILOT '+JSON.stringify(summary));
for(const r of results.filter(x=>x.status==='error'))console.error(r.key+': '+r.error);
if(summary.all.errors||summary.all.completed!==planned)process.exitCode=1;
