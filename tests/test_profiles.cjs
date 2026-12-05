const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {File}=require('node:buffer'),{webcrypto}=require('node:crypto');
const context={window:{},TextDecoder,TextEncoder,URL,AbortController,crypto:webcrypto,Blob,Response,DecompressionStream,location:{href:'https://test.invalid/'}};
vm.createContext(context);context.globalThis=context;
for(const name of ['profiles','sequence','catalog','compact','data'])vm.runInContext(fs.readFileSync(path.join(__dirname,'../browser/js/',name+'.js'),'utf8'),context);
for(const name of ['GenomeProfiles','GenomeSequence','KmerData'])context[name]=context.window[name];
const P=context.GenomeProfiles;
const values=P.normalize([{start:0,end:1000,coverage:0,count:0,mean_length:null},{start:1000,end:2000,coverage:10,count:2,mean_length:50}],0,3000,1000,2500,{countable:true});
assert.equal(values[0].count,0);assert.equal(values[0].mean_length,null);assert.equal(values[1].frequency,2000);assert.equal(values[2].count,null);
const terminal=P.normalize([{start:2000,end:2500,coverage:10,count:2,mean_length:50}],2000,2500,1000,2500,{countable:true});assert.equal(terminal[0].frequency,4000);
assert.equal(P.normalize(values,0,1000,1000,3000,{countable:false})[0].count,null);
assert(P.ticks(10000000,20000000,180,s=>s.length*7).length<P.ticks(10000000,20000000,1000,s=>s.length*7).length);
assert(!P.presets.genes.matches({kind:'class',label:'mrna'}));assert(P.presets.structure.matches({kind:'class',label:'cds'}));
function all(dir){return fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?all(path.join(dir,e.name)):[path.join(dir,e.name)]);}
async function open(root){const files=all(root).map(p=>{const f=new File([fs.readFileSync(p)],path.basename(p));Object.defineProperty(f,'webkitRelativePath',{value:'data/'+path.relative(root,p)});return f;});return new context.KmerData.Package(new context.KmerData.FolderSource(files)).init();}
(async()=>{if(process.argv[2]){
 const original=await open(process.argv[2]),enhanced=await open(process.argv[3]);
 const id=label=>Object.keys(enhanced.manifest.selectors).find(s=>enhanced.manifest.selectors[s].kind==='class'&&enhanced.manifest.selectors[s].label===label);
 assert.equal((await original.profiles('ATH','NC_test.1',id('gene'),1000,1000,2000))[0].count,null);
 const gene=(await enhanced.profiles('ATH','NC_test.1',id('gene'),1000,1000,2000))[0];assert.equal(gene.count,1);assert.equal(gene.frequency,1000);assert.equal(gene.mean_length,1000);
 const cds=(await enhanced.profiles('ATH','NC_test.1',id('cds'),1000,1000,2000))[0];assert.equal(cds.mean_length,200);assert.equal(cds.count,1);
 const zero=(await enhanced.profiles('ATH','NC_test.1',id('gene'),1000,9000,10000))[0];assert.equal(zero.count,0);assert.equal(zero.mean_length,null);
 const missing=(await enhanced.profiles('ATH','NC_test.1',id('gene'),1000,150000,151000))[0];assert.equal(missing.count,null);assert.equal(missing.frequency,null);
 const evidence=Object.keys(enhanced.manifest.selectors).find(s=>enhanced.manifest.selectors[s].label==='reference_known'&&enhanced.manifest.selectors[s].kind==='total');assert.equal((await enhanced.profiles('ATH','NC_test.1',evidence,1000,1000,2000))[0].count,null);
 }console.log('PASS: Count, exact frequency, missing versus zero, identity-aware feature lengths, presets and adaptive ticks');})().catch(e=>{console.error(e);process.exitCode=1;});
