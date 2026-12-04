/* Pure data tests for real-data format, including a deliberately ZIP64 archive. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {File}=require('node:buffer'),{webcrypto}=require('node:crypto');
const context={window:{},TextDecoder,TextEncoder,URL,AbortController,crypto:webcrypto,location:{href:'https://test.invalid/'}};
vm.createContext(context);vm.runInContext(fs.readFileSync(path.join(__dirname,'../browser/js/profiles.js'),'utf8'),context);context.GenomeProfiles=context.window.GenomeProfiles;vm.runInContext(fs.readFileSync(path.join(__dirname,'../browser/js/data.js'),'utf8'),context);
const {Package,ZIPSource,FolderSource}=context.window.KmerData;
const [directory,archive]=process.argv.slice(2);
function all(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?all(path.join(dir,e.name)):[path.join(dir,e.name)]);}
(async()=>{
 const files=all(directory).map(p=>{const file=new File([fs.readFileSync(p)],path.basename(p));Object.defineProperty(file,'webkitRelativePath',{value:'data/'+path.relative(directory,p)});return file;});
 const folder=await new Package(new FolderSource(files)).init();
 const zip=await new Package(await new ZIPSource(new File([fs.readFileSync(archive)],'test64.zip')).init()).init();
 assert.equal(zip.manifest.schema_version,'1.1.0');
 assert.equal(await zip.sequence('ATH','NC_test.1',65525,65560),await folder.sequence('ATH','NC_test.1',65525,65560));
 const gaps=await zip.blocks('ATH','NC_test.1',65520,65570);assert.equal(gaps.filter(r=>r.role==='gap').length,1);
 const sid=Object.keys(zip.manifest.selectors).find(s=>zip.manifest.selectors[s].kind==='class'&&zip.manifest.selectors[s].label==='periodic');
 const zeros=await zip.profiles('ATH','NC_test.1',sid,1000,200000,210000);
 assert.equal(zeros.length,10);assert(zeros.every(b=>b.coverage===0&&b.count===0&&b.mean_length===null));
 const coverage=Object.keys(zip.manifest.selectors).find(s=>zip.manifest.selectors[s].kind==='class'&&zip.manifest.selectors[s].label==='reference_known');
 assert((await zip.profiles('ATH','NC_test.1',coverage,1000,0,2000)).every(r=>r.frequency===null&&r.mean_length===null));
 const extra=await zip.blocks('ALY','CALY_extra.1',0,6);assert(extra.some(r=>r.structural_class==='not_analyzed'));assert(!extra.some(r=>r.structural_class==='unclassified'));
 assert.equal(JSON.stringify(extra),JSON.stringify(await folder.blocks('ALY','CALY_extra.1',0,6)));
 console.log('PASS: schema 1.1 paged blocks, sparse zeros/nulls, unanalysed contigs, ZIP64 directory/offsets and folder equivalence');
})().catch(e=>{console.error(e);process.exitCode=1;});
