/* Python/JavaScript lossless dictionary parity; no server or dependencies. */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),zlib=require('node:zlib');
const root=process.argv[2],context={window:{},TextDecoder,TextEncoder,Blob,DecompressionStream};vm.createContext(context);context.globalThis=context;
vm.runInContext(fs.readFileSync(path.join(__dirname,'../browser/js/compact.js'),'utf8'),context);
(async()=>{
 const manifest=JSON.parse(fs.readFileSync(path.join(root,'manifest.json'))),expected=JSON.parse(fs.readFileSync(path.join(root,'expected.json')));
 const source={bytes:async name=>new Uint8Array(fs.readFileSync(path.join(root,name)))};
 const map=await new context.window.CompactGenomePackage(source,manifest).init();
 const local=value=>Array.isArray(value)?Array.from(value,local):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([k,v])=>[k,local(v)])):value;
 for(const [id,value] of expected)assert.deepEqual(local(await map.value('values',id)),value);
 // A legacy dictionary can itself contain arrays; no codec means literal data.
 const legacy={...manifest,dictionary_codecs:undefined,dictionaries:{values:[[0,3,'legacy.json.gz']]}};
 fs.writeFileSync(path.join(root,'legacy.json.gz'),zlib.gzipSync(JSON.stringify([null,{object:[1,2,3]},' original '])));
 const old=await new context.window.CompactGenomePackage(source,legacy).init();
 assert.equal(JSON.stringify(await old.value('values',1)),JSON.stringify({object:[1,2,3]}));assert.equal(await old.value('values',2),' original ');
 console.log('PASS: lossless JSON/GFF spelling, shared values/Unicode labels, integer tokens and legacy dictionaries in JavaScript');
})().catch(e=>{console.error(e);process.exitCode=1;});
