import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import vm from 'node:vm';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
assert.match(read('app.js'),/^const APP_VERSION='1\.0\.0';/);
const pages=read('.github/workflows/pages-previews.yml');
assert.match(pages,/branches-ignore:\s*\n\s*- 'release-v1\.0\.0-preparation'/);
assert.ok(pages.includes("if: github.ref != 'refs/heads/release-v1.0.0-preparation'"));
assert.ok(pages.includes('"$branch" == release-v1.0.0-preparation'));
assert.ok(pages.includes('KURASHI_PRODUCTION_GAS_EXEC'));
const dir=mkdtempSync(join(tmpdir(),'kurashi-release-'));
try {
 execFileSync(process.execPath,[new URL('../scripts/build-production-gas.mjs',import.meta.url).pathname,dir]);
 const api=readFileSync(join(dir,'Api.gs'),'utf8'),setup=readFileSync(join(dir,'Setup.gs'),'utf8');
 const schema=vm.runInNewContext(setup+'; ({old:KURASHI_NEW_SCHEMA,next:KURASHI_SYNC_SCHEMA})');
 assert.equal(Object.keys(schema.old).length,9);assert.equal(Object.keys(schema.next).length,9);
 assert.equal(Object.values(schema.old).reduce((n,c)=>n+c.length,0),76);
 assert.equal(Object.values(schema.next).reduce((n,c)=>n+c.length,0),78);
 for(const [table,cols] of Object.entries(schema.old))assert.equal(JSON.stringify(schema.next[table]),JSON.stringify([...cols,...(table==='products'?['cleanup_after']:table==='change_log'?['affected_targets']:[])]));
 assert.ok(api.includes('function kurashiInspectSyncMigration()'));
 assert.ok(api.includes('function kurashiMigrateSyncSchema()'));
 assert.ok(api.includes('Number(input.client_schema_version)!==2'));
 assert.ok(!api.includes('client_protocol_version'));
 console.log('Production release: version, isolation, 76-to-78 schema, existing client compatibility verified');
}finally{rmSync(dir,{recursive:true,force:true})}
