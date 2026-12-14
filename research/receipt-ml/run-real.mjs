// Temporary, local-only OCR on the pinned BizDocVQA real-image benchmark.
// Do not output per-image text, images or raw observations to logs/artifacts.
import {readFileSync,writeFileSync,createReadStream,realpathSync,statSync,mkdirSync} from 'node:fs';
import {resolve,join,sep,extname} from 'node:path';
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
import {chromium} from '../../ocr-lab/node_modules/playwright/index.mjs';
const [buildArg,dataArg,outArg]=process.argv.slice(2);
if(!buildArg||!dataArg||!outArg)throw Error('build, data, output required');
const build=realpathSync(buildArg),data=realpathSync(dataArg),out=resolve(outArg);
const manifest=JSON.parse(readFileSync(join(data,'manifest.json'),'utf8'));
if(manifest.dataset!=='icoxfog417/biz-doc-vqa'||manifest.revision!=='185fad5b76d9340f41c6fb2924145ecf7b1c60be'||manifest.records.length!==116)throw Error('unexpected manifest');
mkdirSync(out,{mode:0o700});
const mime={'.js':'text/javascript','.mjs':'text/javascript','.wasm':'application/wasm','.tar':'application/octet-stream','.json':'application/json'};
const server=createServer((req,res)=>{
 try{
  if(req.method!=='GET'){res.writeHead(405).end();return;}
  const url=new URL(req.url,'http://localhost');
  if(url.pathname==='/'){res.writeHead(200,{'Content-Type':'text/html'}).end('<!doctype html><meta charset="utf-8">');return;}
  const name=decodeURIComponent(url.pathname.slice(1));
  if(!/^(?:engine\.js|(?:models|runtime)\/[a-zA-Z0-9_.-]+)$/.test(name)){res.writeHead(404).end();return;}
  const f=realpathSync(join(build,name));if(!f.startsWith(build+sep)||!statSync(f).isFile())throw Error('asset');
  res.writeHead(200,{'Content-Type':mime[extname(f)]||'application/octet-stream'});createReadStream(f).pipe(res);
 }catch{res.writeHead(404).end();}
});
await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok);});
const origin='http://127.0.0.1:'+server.address().port;
let browser,completed=0,errors=0;const start=Date.now();
try{
 browser=await chromium.launch({headless:true});
 const page=await browser.newPage();
 await page.route('**/*',r=>r.request().url().startsWith(origin+'/')?r.continue():r.abort());
 await page.goto(origin+'/');
 await page.evaluate(async()=>{window.researchEngine=await import('/engine.js');});
 for(const [index,row] of manifest.records.entries()){
  if(!/^receipt-\d{3}\.jpg$/.test(row.file))throw Error('invalid input filename');
  try{
   const base64=readFileSync(join(data,row.file)).toString('base64');
   const ocr=await page.evaluate(async s=>{
    const f=new File([Uint8Array.from(atob(s),c=>c.charCodeAt(0))],'receipt.jpg',{type:'image/jpeg'});
    return await window.researchEngine.observeReceipt(f);
   },base64);
   writeFileSync(join(out,index+'.json'),JSON.stringify({ocr}),{mode:0o600,flag:'wx'});
   completed++;
  }catch{errors++;}
  if((index+1)%10===0||index+1===manifest.records.length)console.log('REAL_OCR_PROGRESS '+JSON.stringify({attempted:index+1,completed,errors,wallMs:Date.now()-start}));
 }
 await page.evaluate(()=>window.researchEngine.disposeReceiptOCR());
}finally{await browser?.close();await new Promise(ok=>server.close(ok));}
const hash=f=>createHash('sha256').update(readFileSync(join(build,f))).digest('hex');
writeFileSync(join(out,'summary.json'),JSON.stringify({completed,errors,engineSha256:hash('engine.js'),modelHashes:{det:hash('models/det.tar'),rec:hash('models/rec.tar')}}),{mode:0o600});
if(!completed)process.exitCode=1;
