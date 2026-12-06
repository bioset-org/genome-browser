/* Scientific graph pages use identical Typed Arrays over HTTP, folder and ZIP. */
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),assert=require('node:assert/strict'),{File}=require('node:buffer'),{webcrypto}=require('node:crypto');
const [root,archive]=process.argv.slice(2),context={window:{},TextDecoder,TextEncoder,URL,AbortController,crypto:webcrypto,Blob,Response,DecompressionStream,location:{href:'https://test.invalid/'}};
vm.createContext(context);context.globalThis=context;
for(const name of ['profiles','sequence','catalog','compact','data'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../browser/js',name+'.js'),'utf8'),context);
for(const key of ['GenomeProfiles','GenomeSequence','GenomeCatalog','KmerData'])context[key]=context.window[key];
function files(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(path.join(dir,e.name)):[path.join(dir,e.name)]);}
(async()=>{
 const local=files(root).map(p=>{const f=new File([fs.readFileSync(p)],path.basename(p));Object.defineProperty(f,'webkitRelativePath',{value:'data/'+path.relative(root,p)});return f;});
 const folder=await new context.KmerData.Package(new context.KmerData.FolderSource(local)).init();const zip=await new context.KmerData.Package(await new context.KmerData.ZIPSource(new File([fs.readFileSync(archive)],'map.zip')).init()).init();
 let requests=[],ranges=true;context.fetch=async(url,options={})=>{const p=new URL(url).pathname.replace(/^\/data\//,'');requests.push(p);const raw=fs.readFileSync(path.join(root,p));if(options.headers?.Range&&ranges){const [,a,b]=/bytes=(\d+)-(\d+)/.exec(options.headers.Range).map(Number);return new Response(raw.subarray(a,b+1),{status:206,headers:{'Content-Range':`bytes ${a}-${b}/${raw.length}`}});}return new Response(raw,{status:200});};
 const http=await new context.KmerData.Package(new context.KmerData.HTTPSource('https://test.invalid/data/')).init();
 const blocks=await http.blocks('ATH','NC_test.1',90000,95000);assert(blocks.some(r=>r.structural_class==='final_evidence'));assert(!blocks.some(r=>r.structural_class==='final-coordinate-overlay'));assert(!requests.some(p=>p.startsWith('catalog/')),'Navigation must not load relationship metadata');
 for(const pkg of [folder,zip,http]){
  const gene=(await pkg.blocks('ATH','NC_test.1',1000,2000)).filter(r=>r.structural_class==='gene');assert.equal(gene.length,1,'Catalog alias must not duplicate existing genes');
  assert((await pkg.metadata(gene[0])).scientific_objects.includes('Ogene'));
  const relations=await pkg.catalogRelations('OsingleATH');assert.equal(relations.rows[0].object_b,'Otarget');assert.equal(JSON.parse(relations.rows[0].attributes).identity,97.1);
  const target=await pkg.catalogObject('Otarget');assert.equal(target.start,150000);assert(target.context_only);assert.equal(target.relationship_status,'context only; relationships not exported');
  const familySelector=Object.keys(pkg.manifest.selectors).find(s=>pkg.manifest.selectors[s].scientific_family_id==='Fseed');assert.equal((await pkg.profiles('ATH','NC_test.1',familySelector,1000,70000,72000)).reduce((n,r)=>n+r.covered_bp,0),2000);
  assert.equal((await pkg.search('operiodic')).rows.length,1,'Scientific object index preserves case-insensitive identifier search');
  assert.equal((await pkg.search('fseed')).rows.length,1,'Sparse family search preserves case-insensitive identifiers');
  assert.equal((await pkg.search('CDHIT_PRIMARY_SEED:CLUSTER1')).rows.length,1,'Namespace-label search shares the same physical family list');
  const family=await pkg.catalogFamily('Fseed');assert.equal(family.namespace,'CDHIT_primary_seed');assert.equal(family.details.member_count,2);
  const members=await pkg.catalogFamilyMembers('Fseed');assert.equal(members.rows.length,2);assert(members.rows.some(r=>r.object_id==='Operiodic'));
  const alignment=await pkg.catalogFamilyAlignments('Fseed');assert.equal(alignment.rows[0].evalue,1e-20);assert.equal(alignment.rows[0].match_class,'partial');
  const library=await pkg.catalogFamily('Flibrary');assert.equal(library.namespace,'library_entry_Dfam');assert.equal(library.library_references[0].original_header,'entry1 original header');
  assert.equal((await pkg.catalogFamilyMembers('Flibrary')).status,'not exported');
  const sid=Object.keys(pkg.manifest.selectors).find(s=>pkg.manifest.selectors[s].label==='final_evidence');const profile=await pkg.profiles('ATH','NC_test.1',sid,1000,92000,95000);assert.equal(profile.reduce((n,r)=>n+r.covered_bp,0),1100,'Organelle envelope must not become accepted coverage');assert(profile.every(r=>r.count===null));
  const motif=(await pkg.profiles('ATH','NC_test.1',sid,1000,97000,98000))[0];assert.equal(motif.covered_bp,0,'Candidate motifs never increase final coverage');
  const classified=Object.keys(pkg.manifest.selectors).find(s=>pkg.manifest.selectors[s].kind==='total'&&pkg.manifest.selectors[s].label==='classified');assert.equal((await pkg.profiles('ATH','NC_test.1',classified,1000,90000,91000))[0].covered_bp,0,'Original classified definition stays unchanged');
 }
 ranges=false;const fallback=await new context.KmerData.Package(new context.KmerData.HTTPSource('https://test.invalid/data/')).init();assert.equal((await fallback.catalogObject('OproteinATH')).scientific_id,'OproteinATH');
 const canceled=new AbortController();canceled.abort();await assert.rejects(folder.catalogObject('Ogene',canceled.signal),{name:'AbortError'});
 assert(!requests.some(p=>p.endsWith('.sqlite')));console.log('PASS: scientific aliases, lazy relationships/families/alignments, namespace preservation, exact overlay accounting, offline ZIP/folder and HTTP Range/fallback');
})().catch(e=>{console.error(e);process.exitCode=1;});
