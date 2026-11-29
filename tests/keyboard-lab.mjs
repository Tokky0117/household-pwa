import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM,VirtualConsole} from 'jsdom';
const errors=[];
const vc=new VirtualConsole();vc.on('jsdomError',e=>errors.push(e));
const dom=new JSDOM(readFileSync(new URL('../diagnostics/keyboard-lab/index.html',import.meta.url),'utf8'),{url:'https://example.test/diagnostics/keyboard-lab/',runScripts:'dangerously',pretendToBeVisual:true,virtualConsole:vc});
const {document:d}=dom.window;
const e=id=>d.getElementById(id);
assert.equal(errors.length,0,errors.map(String).join('\n'));
assert.equal(e('list').children.length,12);
assert.equal(e('capacity').parentElement.id,'inline');
for(const mode of ['B','C','D','A']){
 d.querySelector('[data-mode="'+mode+'"]').click();
 assert.equal(d.querySelector('[data-mode="'+mode+'"]').getAttribute('aria-pressed'),'true');
 assert.equal(d.querySelectorAll('[data-mode][aria-pressed="true"]').length,1);
 assert.equal(e('capacity').parentElement.id,mode==='A'?'inline':'layer');
 assert.ok(e('result').textContent.startsWith(mode+'｜'));
}
e('reset').click();
assert.ok(e('metrics').textContent.includes('offsetTop'));
e('qty').focus();
assert.equal(d.activeElement,e('qty'));
e('qty').value='250';
e('save').click();
assert.equal(e('qty').value,'250');
assert.notEqual(d.activeElement,e('qty'));
d.querySelector('[data-mode="D"]').click();
assert.equal(e('d-options').hidden,false);
assert.equal(e('name-shift').value,'64');
assert.equal(e('qty-shift').value,'400');
e('name-shift').value='32';e('name-shift').dispatchEvent(new dom.window.Event('change',{bubbles:true}));
assert.equal(e('name-shift').value,'32');
for(const id of ['name','qty']){
 const input=e(id);
 input.dispatchEvent(new dom.window.MouseEvent('mousedown',{bubbles:true,cancelable:true,button:0}));
 assert.equal(d.activeElement,input,'D focuses the original '+id+' input');
 input.blur();
}
assert.equal(errors.length,0,errors.map(String).join('\n'));
dom.window.close();
console.log('Keyboard lab initialization, A/B/C/D selection, reset and native input: OK');
