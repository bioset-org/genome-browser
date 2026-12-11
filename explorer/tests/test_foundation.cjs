'use strict';
const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs'),vm=require('node:vm');
for(const f of ['common','hash','sources','annotations'])vm.runInThisContext(fs.readFileSync(`explorer/js/${f}.js`,'utf8'),{filename:f});
const E=Explorer;
(async()=>{
 for(const n of [0,1,55,56,63,64,65,1000,65537]){const data=crypto.createHash('sha256').update(String(n)).digest();const input=Buffer.alloc(n);for(let i=0;i<n;i++)input[i]=data[i%32];for(const size of [1,7,64,4096]){const h=new E.SHA256();for(let at=0;at<n;at+=size)h.update(input.subarray(at,at+size));assert.equal(h.digest(),crypto.createHash('sha256').update(input).digest('hex'));}}
 const ast=E.parseExpression('NOT (Genes OR Repeats) AND "Extra category"');const sets={Genes:[[2,5],[3,6]],Repeats:[[7,8]],'Extra category':[[0,10]]};assert.deepEqual(await E.evaluateMask(ast,id=>sets[id],[0,10]),[[0,2],[6,7],[8,10]]);
 assert.throws(()=>E.parseExpression('Genes AND (Repeats'));assert.throws(()=>E.admit({k:12,memoryMiB:128}),/exceeds/);
 const fasta=new File(['>one header\r\nacgtNRY\nAA\n>empty\n>two\nTTTT\n'],'tiny.fa');const s=await new E.LocalSource(fasta).init();assert.equal(s.records[0].length,9);assert.equal(s.records.length,3);let got='';for await(const c of s.chunks('user|one',3,8))got+=new TextDecoder().decode(c.bytes);assert.equal(got,'tNRYA');
 const gtf=new File(['one\tt\texon\t1\t3\t.\t+\t.\tgene_id "g1"; transcript_id "t1";\none\tt\texon\t7\t9\t.\t+\t.\tgene_id "g1"; transcript_id "t1";\none\tt\tCDS\t1\t3\t.\t+\t0\tgene_id "g1"; transcript_id "t1";\n'],'test.gtf');await E.importAnnotations(s,[gtf]);assert.deepEqual(await s.category('gene','user|one',0,9),[[0,9]]);assert.deepEqual(await s.category('intron','user|one',0,9),[[3,6]]);assert.equal((await s.objects('gene','user|one',0,9)).length,1);
 const empty=new File([''],'empty.bed');await E.importAnnotations(s,[empty],{bedCategory:'empty'});assert.deepEqual(await s.category('empty','user|one',0,9),[]);await assert.rejects(()=>s.category('absent','user|one',0,9),/unavailable/);
 const bad=new File(['unknown\t0\t1\n'],'bad.bed');await assert.rejects(()=>E.importAnnotations(s,[bad]),/absent/);
 console.log('Foundation: hashes, masks, admission, FASTA checkpoints and annotation identities passed');
})().catch(e=>{console.error(e);process.exit(1);});
