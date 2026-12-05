/* No browser/UI. Exercise typed columns, twoBit, ranges and no-range fallback. */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict');
const {File}=require('node:buffer'),{webcrypto}=require('node:crypto');
const root=process.argv[2];if(!root)throw Error('Pass a compact fixture directory');
const context={window:{},TextDecoder,TextEncoder,URL,AbortController,crypto:webcrypto,Blob,Response,DecompressionStream,location:{href:'https://test.invalid/'}};
vm.createContext(context);context.globalThis=context;
for(const name of ['profiles','sequence','catalog','compact','data'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../browser/js/',name+'.js'),'utf8'),context);
context.GenomeCatalog=context.window.GenomeCatalog;context.GenomeProfiles=context.window.GenomeProfiles;context.GenomeSequence=context.window.GenomeSequence;context.KmerData=context.window.KmerData;
function all(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?all(path.join(dir,e.name)):[path.join(dir,e.name)]);}
const files=all(root).map(p=>{const f=new File([fs.readFileSync(p)],path.basename(p));Object.defineProperty(f,'webkitRelativePath',{value:'data/'+path.relative(root,p)});return f;});
(async()=>{
 const local=await new context.KmerData.Package(new context.KmerData.FolderSource(files)).init();
 let calls=[];let ranges=true;
 context.fetch=async(url,options={})=>{const name=new URL(url).pathname.replace(/^\/data\//,'');calls.push({name,range:options.headers?.Range});const file=path.join(root,name);if(!fs.existsSync(file))return new Response('',{status:404});const raw=fs.readFileSync(file);if(options.headers?.Range&&ranges){const [,a,b]=/bytes=(\d+)-(\d+)/.exec(options.headers.Range).map(Number);return new Response(raw.subarray(a,b+1),{status:206,headers:{'Content-Range':`bytes ${a}-${b}/${raw.length}`}});}return new Response(raw,{status:200});};
 const online=await new context.KmerData.Package(new context.KmerData.HTTPSource('https://test.invalid/data/')).init();
 const blocks=await online.blocks('ATH','NC_test.1',65520,65570);
 assert(blocks.some(r=>r.structural_class==='unknown_sequence'));
 assert(!calls.some(c=>c.name.endsWith('.part')),'Block navigation must not fetch packed DNA');
 const seq=await online.sequence('ATH','NC_test.1',65525,65560);assert.equal(seq,await local.sequence('ATH','NC_test.1',65525,65560));assert.equal(seq.slice(5,25),'N'.repeat(20));
 assert(calls.filter(c=>c.name.endsWith('.part')).every(c=>c.range),'Online reference access should request byte ranges');
 assert.equal(await online.sequence('ATH','NC_test.1',0,20,undefined,'-'),context.GenomeSequence.reverseComplement(await online.sequence('ATH','NC_test.1',0,20)));
 ranges=false;const fallback=await new context.KmerData.Package(new context.KmerData.HTTPSource('https://test.invalid/data/')).init();assert.equal(await fallback.sequence('ATH','NC_test.1',65525,65560),seq);
 const gc=await local.profiles('ATH','NC_test.1','gc',1000,65000,66000);assert.equal(gc[0].gc_bp,226);assert.equal(gc[0].callable_bp,980);
 const periodic=Object.entries(local.manifest.selectors).find(([,s])=>s.kind==='class'&&s.label==='periodic')[0];const bins=await local.profiles('ATH','NC_test.1',periodic,1000,70000,72000);assert.equal(bins.reduce((s,b)=>s+b.covered_bp,0),2000);
 ranges=true;
 const onlineBins=await online.profiles('ATH','NC_test.1',periodic,1000,70000,72000);
 assert.equal(JSON.stringify(onlineBins),JSON.stringify(bins));
 assert(calls.some(c=>c.name.startsWith('profiles/containers/')&&c.range),'Profiles must use range reads');
 ranges=false;
 const fallbackBins=await fallback.profiles('ATH','NC_test.1',periodic,1000,70000,72000);
 assert.equal(JSON.stringify(fallbackBins),JSON.stringify(bins));
 if(process.argv[3]){
  const archive=new File([fs.readFileSync(process.argv[3])],'fixture.zip');
  const zip=await new context.KmerData.Package(await new context.KmerData.ZIPSource(archive).init()).init();
  assert.equal(JSON.stringify(await zip.profiles('ATH','NC_test.1',periodic,1000,70000,72000)),JSON.stringify(bins));
 }
 const cancelled=new AbortController();cancelled.abort();
 await assert.rejects(local.profiles('ATH','NC_test.1',periodic,1000,70000,72000,cancelled.signal),{name:'AbortError'});
 const family=Object.entries(local.manifest.selectors).find(([,s])=>s.kind==='family'&&s.label==='periodic:F01')[0];const dynamic=await local.profiles('ATH','NC_test.1',family,1000,70000,72000);assert.equal(dynamic.reduce((s,b)=>s+b.covered_bp,0),2000);
 const found=await local.search('ATH_periodic');assert.equal(found.rows.length,1);assert.equal(found.rows[0].start,70000);
 const detailed=await local.metadata((await local.blocks('ATH','NC_test.1',70000,72000)).find(r=>r.source_dataset==='periodic'));assert.equal(detailed.evidence.family,'F01');
 assert.equal(context.GenomeSequence.reverseComplement('aCgTrYsWkMbDhVn'),'nBdHvKmWsRyAcGt');
 console.log('PASS: compact typed columns, shared metadata, sparse family profiles, byte ranges, bounded no-range fallback, File.slice and reverse complements');
})().catch(e=>{console.error(e);process.exitCode=1;});
