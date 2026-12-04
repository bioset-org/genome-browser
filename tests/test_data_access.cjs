/* Pure data-layer tests: no browser launch, UI, network or HTTP server. */
'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {File}=require('node:buffer');
const {webcrypto}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const data=process.argv[2],archive=process.argv[3];
if(!data||!archive)throw Error('Usage: node test_data_access.cjs DATA_DIRECTORY PACKAGE_ZIP');
const context={window:{},TextDecoder,TextEncoder,URL,AbortController,crypto:webcrypto,location:{href:'https://test.invalid/'}};
vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(__dirname,'../browser/js/profiles.js'),'utf8'),context);context.GenomeProfiles=context.window.GenomeProfiles;vm.runInContext(fs.readFileSync(path.join(root,'browser/js/data.js'),'utf8'),context);
const {ZIPSource,FolderSource,Package,HTTPSource}=context.window.KmerData;
function filesAt(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?filesAt(path.join(dir,e.name)):[path.join(dir,e.name)]);}
(async()=>{
  const files=filesAt(data).map(p=>{const file=new File([fs.readFileSync(p)],path.basename(p));Object.defineProperty(file,'webkitRelativePath',{value:'data/'+path.relative(data,p).split(path.sep).join('/')});return file;});
  const folder=await new Package(new FolderSource(files)).init();
  const zip=await new Package(await new ZIPSource(new File([fs.readFileSync(archive)],'fixture.zip')).init()).init();
  assert.equal(JSON.stringify(folder.manifest),JSON.stringify(zip.manifest));
  const records=await zip.blocks('ATH','chr1',65520,65630);
  assert.equal(new Set(records.map(r=>r.id)).size,records.length);
  assert(records.some(r=>r.label==='boundary'&&r.start===65520&&r.end===65620));
  const sequence=await zip.sequence('ATH','chr1',65525,65560);
  assert.equal(sequence,await folder.sequence('ATH','chr1',65525,65560));
  assert.equal(sequence.slice(5,25),'N'.repeat(20));
  const gaps=records.filter(r=>r.role==='gap');assert.equal(gaps.length,1);assert.equal(gaps[0].end-gaps[0].start,20);
  context.crypto={}; // Exercise the plain-HTTP SHA-256 fallback.
  const gene=await zip.search('TEST_ATH_1_0');assert.equal(gene.rows.length,1);assert.equal(gene.rows[0].start,1000);
  const sid=Object.keys(zip.manifest.selectors).find(id=>zip.manifest.selectors[id].label==='periodic'&&zip.manifest.selectors[id].kind==='class');
  const bins=await zip.profiles('ATH','chr1',sid,1000,65520,65630);assert(bins.every(b=>b.coverage>=0&&b.coverage<=100));
  assert.equal(JSON.stringify(bins),JSON.stringify(await folder.profiles('ATH','chr1',sid,1000,65520,65630)));
  await assert.rejects(zip.blocks('ATH','chr1',0,1000001),/1 Mb/);
  const cancelled=new AbortController();cancelled.abort();await assert.rejects(zip.sequence('ATH','chr1',200000,200010,cancelled.signal));
  assert.throws(()=>new HTTPSource('file:///tmp/data/'),/file:/);
  let requested=[];
  context.fetch=async(url,{signal})=>{signal?.throwIfAborted();requested.push(String(url));const pathname=new URL(url).pathname.replace(/^\/data\//,'');return {ok:true,text:async()=>fs.readFileSync(path.join(data,pathname),'utf8')};};
  const http=await new Package(new HTTPSource('https://test.invalid/data/')).init();
  assert.equal(await http.sequence('ATH','chr1',65525,65560),sequence);
  assert(requested.every(url=>url.startsWith('https://test.invalid/data/')));
  assert(http.bytes<=http.limit&&zip.bytes<=zip.limit);
  console.log('PASS: folder/ZIP/mocked-HTTP equivalence, cross-chunk intervals and N runs, exact search, profiles, cancellation, query/cache bounds');
})().catch(error=>{console.error(error);process.exitCode=1;});
