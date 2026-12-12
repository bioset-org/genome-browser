"""Local persistence, exact scientific parity and failure recovery in real Chromium."""
import gzip,http.server,json,os,tempfile,threading,unittest
from functools import partial
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
INSPECT="""
case 'testCrash': { const lib=await Explorer.Library.open();await lib.save({id:'g_crash',backend:lib.backend,status:'staging'});await lib.put('g_crash','incomplete',new Uint8Array([1]));return true;}
case 'testAbsent': {Object.defineProperty(globalThis,'indexedDB',{value:undefined});return true;}
case 'testNoOPFS': {navigator.storage.getDirectory=()=>Promise.reject(Error('OPFS blocked for test'));return true;}
case 'testDetails': {const s=service.source(args.id),rows=[];if(s.prepared){for(const r of s.records)for(const category of s.categories.keys())if(!['intergenic','te'].includes(category)&&!category.startsWith('family:'))for await(const o of s.annotationObjects(category,r.key,0,r.length,task.signal,true))rows.push(o);}else rows.push(...s.elements.values());return rows.map(({sourceRows,localDetails,...o})=>o);}
case 'testDigest': {const r=service.result(args.id),bytes=service.m.HEAPU8.subarray(r.session.countsPtr,r.session.countsPtr+8*r.countsSize);return [...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(x=>x.toString(16).padStart(2,'0')).join('');}
case 'testSource': {const s=service.source(args.id);return {meta:s.localMeta,genes:await s.objects('gene',s.records[0].key,0,s.records[0].length,task.signal),exons:await s.category('exon',s.records[0].key,0,s.records[0].length,task.signal)};}
case 'testCorrupt': {const s=service.source(args.id),row=s.localMeta.files.find(r=>r.kind==='sequence');await s.lib.put(s.localId,row.path,new Uint8Array([1,2,3]),s.localMeta.backend);s.cache.clear();s.cacheBytes=0;return true;}
case 'testQuota': {const old=Explorer.Library.prototype.put;Explorer.Library.prototype.put=async()=>{throw new DOMException('Artificial quota limit','QuotaExceededError')};try{return await service.load(args,task)}finally{Explorer.Library.prototype.put=old}}
"""
INIT='let bundle;Object.defineProperty(globalThis,"ExplorerWorkerSource",{get(){return bundle},set(v){bundle=v.replace(\'case "load":\','+json.dumps(INSPECT)+'+\'case "load":\')}});'
class LibraryTests(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  class Handler(http.server.SimpleHTTPRequestHandler):
   def log_message(self,*args):pass
  cls.server=http.server.ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(ROOT)))
  threading.Thread(target=cls.server.serve_forever,daemon=True).start();cls.url=f'http://127.0.0.1:{cls.server.server_port}/explorer/index.html'
 @classmethod
 def tearDownClass(cls):cls.server.shutdown();cls.server.server_close()
 def test_scientific_parity_and_restart(self):
  with tempfile.TemporaryDirectory(prefix='explorer-library-') as profile,sync_playwright() as pw:
   context=pw.chromium.launch_persistent_context(profile,args=['--no-sandbox']);context.add_init_script(INIT);page=context.new_page();page.goto(self.url)
   result=page.evaluate('''async()=>{
    const c=KmeromicsExplorer.client,seq='ACGT'.repeat(17000)+'NryswkmbdhvacgtN'+'AAAACCCC',text='>one full original header\\n'+seq+'\\n>two separate record\\nAAAACGTNACGT';
    const zipped=await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).blob();
    const plain=await c.call('load',{kind:'local',file:new File([text],'same.fa')});
    const gzip=await c.call('load',{kind:'local',file:new File([zipped],'same.fa.gz')});
    const stored=await c.call('load',{kind:'local',persist:true,file:new File([zipped],'same.fa.gz')});
    const reopen=await c.call('load',{kind:'saved',id:stored.localId});
    const outputs=[];
    for(let k=1;k<=12;k++){
      const rows=[];
      // Reloading prepared sources with identical identity replaces streaming sources;
      // distinct assemblies isolate all four scientific comparisons in the registry.
      for(const mode of ['plain','gzip','stored','reopen']){
       let d;if(mode==='plain')d=await c.call('load',{kind:'local',file:new File([text],'same.fa'),assembly:'plain'});
       else if(mode==='gzip')d=await c.call('load',{kind:'local',file:new File([zipped],'same.fa.gz'),assembly:'gzip'});
       else d=mode==='stored'?stored:await c.call('load',{kind:'saved',id:stored.localId});
       const ctx=Explorer.newContext(d);ctx.records=d.records.map(r=>r.key);ctx.k=k;ctx.memoryMiB=448;
       const r=await c.call('run',{context:ctx,module:'spectrum'}),hash=await c.call('testDigest',{id:r.id});rows.push({mode,hash,pooled:r.pooled,gzip_scans:r.metadata.timings.gzip_scans||0});await c.call('drop',{id:r.id});
      }outputs.push({k,rows});
    }
    const gff='one\\tx\\texon\\t2\\t4\\t.\\t+\\t.\\tID=shared;Parent=t1,t2;Note=all%20attributes\\none\\tx\\texon\\t10\\t15\\t.\\t+\\t.\\tID=e2;Parent=t1\\ntwo\\tx\\tgene\\t1\\t4\\t.\\t-\\t.\\tID=g2\\none\\tx\\tmRNA\\t1\\t20\\t.\\t+\\t.\\tID=t2;Parent=g1\\none\\tx\\tgene\\t1\\t20\\t.\\t+\\t.\\tID=g1;Dbxref=exact%3Ax\\none\\tx\\tmRNA\\t1\\t20\\t.\\t+\\t.\\tID=t1;Parent=g1\\n';
    const ann=await c.call('annotate',{sourceId:stored.id,files:[new File([gff],'original.gff3')],options:{annotationMiB:128}});
    const details=await c.call('testSource',{id:stored.id});
    const ctx=Explorer.newContext(ann.source);ctx.records=ann.source.records.map(r=>r.key);ctx.k=4;ctx.words=['AAAA','ACGT'];ctx.window=1000;ctx.step=500;ctx.memoryMiB=448;ctx.expression='gene AND NOT exon';
    const windows=await c.call('run',{context:ctx,module:'distribution'}),search=await c.call('run',{context:ctx,module:'search'});
    const integrity=await c.call('libraryVerify',{id:stored.localId});
    return {outputs,stored,ann,details,windows:{pooled:windows.pooled,io:windows.metadata.timings},search:{matchTotal:search.matchTotal,io:search.metadata.timings},integrity};
   }''')
   for case in result['outputs']:
    self.assertEqual(len({row['hash'] for row in case['rows']}),1,case['k']);self.assertTrue(all(row['pooled']==case['rows'][0]['pooled'] for row in case['rows']))
    self.assertTrue(all(row['gzip_scans']==0 for row in case['rows'][2:]))
   self.assertTrue(result['integrity']['passed']);self.assertEqual(result['details']['exons'],[[1,4],[9,15]])
   local_id=result['stored']['localId'];fingerprint=result['ann']['source']['fingerprint'];context.close()
   context=pw.chromium.launch_persistent_context(profile,args=['--no-sandbox']);context.add_init_script(INIT);page=context.new_page();page.goto(self.url)
   restored=page.evaluate('''async id=>{const c=KmeromicsExplorer.client,d=await c.call('load',{kind:'saved',id});return {d,check:await c.call('libraryVerify',{id}),map:await c.call('map',{sourceId:d.id,method:'sequence',args:['user','one',65530,65560,null,'+']})}}''',local_id)
   self.assertEqual(restored['d']['fingerprint'],fingerprint);self.assertEqual(len(restored['map']),30);self.assertTrue(restored['check']['passed'])
   page.evaluate('id=>KmeromicsExplorer.client.call("libraryRemoveAnnotations",{id})',local_id)
   removed=page.evaluate('id=>KmeromicsExplorer.client.call("load",{kind:"saved",id})',local_id);self.assertEqual(removed['categories'],[])
   page.evaluate('id=>KmeromicsExplorer.client.call("testCorrupt",{id})',removed['id'])
   error=page.evaluate('id=>KmeromicsExplorer.client.call("libraryVerify",{id}).then(()=>null,e=>e.message)',local_id);self.assertIn('corrupt',error)
   page.evaluate('id=>KmeromicsExplorer.client.call("libraryDelete",{id})',local_id);self.assertEqual(page.evaluate('()=>KmeromicsExplorer.client.call("libraryList").then(r=>r.genomes.length)'),0)
   context.close();Path(os.environ.get('EXPLORER_LIBRARY_REPORT','/tmp/explorer-library-report.json')).write_text(json.dumps(result,indent=2)+'\n')
 def test_quota_idb_fallback_and_unavailable_storage(self):
  with sync_playwright() as pw:
   b=pw.chromium.launch(args=['--no-sandbox']);page=b.new_page();page.add_init_script(INIT);page.goto(self.url)
   result=page.evaluate('''async()=>{const c=KmeromicsExplorer.client,spec={kind:'local',persist:true,file:new File(['>x\\nACGTNacgt'],'small.fa'),storageOptions:{forceIDB:true}};const d=await c.call('load',spec);const check=await c.call('libraryVerify',{id:d.localId});await c.call('libraryDelete',{id:d.localId});const error=await c.call('testQuota',spec).then(()=>null,e=>e.message);return {backend:d.backend,check,error,list:await c.call('libraryList')}}''')
   self.assertEqual(result['backend'],'indexeddb');self.assertTrue(result['check']['passed']);self.assertIn('quota',result['error']);self.assertEqual(result['list']['genomes'],[])
   b.close()
 def test_annotation_identity_metadata_and_failure_recovery(self):
  with sync_playwright() as pw:
   b=pw.chromium.launch(args=['--no-sandbox']);page=b.new_page();page.add_init_script(INIT);page.goto(self.url)
   result=page.evaluate('''async()=>{
    const c=KmeromicsExplorer.client,text='>one original header\\n'+'ACGT'.repeat(25000)+'\\n>two\\n'+'ACGT'.repeat(100);
    const plain=await c.call('load',{kind:'local',file:new File([text],'x.fa'),assembly:'temporary'}),saved=await c.call('load',{kind:'local',persist:true,file:new File([text],'x.fa')});
    const gtf='one\\tsource\\texon\\t1\\t10\\t.\\t+\\t.\\tgene_id "g1"; transcript_id "t1"; exon_id "e1"; note "full preserved attribute";\\none\\tsource\\tCDS\\t4\\t10\\t0.9\\t+\\t0\\tgene_id "g1"; transcript_id "t1";\\none\\tsource\\texon\\t21\\t30\\t.\\t+\\t.\\tgene_id "g1"; transcript_id "t1";\\none\\tsource\\tCDS\\t21\\t25\\t0.8\\t+\\t2\\tgene_id "g1"; transcript_id "t1";\\n';
    for(const d of [plain,saved])await c.call('annotate',{sourceId:d.id,files:[new File([gtf],'original.gtf')],options:{annotationMiB:128}});
    const left=await c.call('testDetails',{id:plain.id}),right=await c.call('testDetails',{id:saved.id});
    const unavailable=await c.call('map',{sourceId:saved.id,method:'profiles',args:['user','two','gene',100,0,100]}).then(()=>null,e=>e.message);
    const cross='one\\tx\\tmRNA\\t1\\t20\\t.\\t+\\t.\\tID=t_other\\ntwo\\tx\\texon\\t1\\t4\\t.\\t+\\t.\\tParent=t_other\\n';
    const error=await c.call('annotate',{sourceId:saved.id,files:[new File([cross],'invalid.gff3')],options:{mode:"strict"}}).then(()=>null,e=>e.message);
    const before=(await c.call('libraryList')).genomes[0];
    const q=c.request('annotate',{sourceId:saved.id,files:[new File([Array.from({length:4000},(_,i)=>`one\\tx\\texon\\t${i+1}\\t${i+2}\\t.\\t+\\t.\\tID=x${i};Note=${'large'.repeat(300)}\\n`).join('')],'cancel.gff3')],options:{}},{progress:v=>{if(v.phase.includes('staging'))c.cancel(q.id)}});
    const cancel=await q.promise.then(()=>null,e=>e.cancelled);
    const after=(await c.call('libraryList')).genomes[0];
    await c.call('testCrash');const clean=await c.call('libraryList');
    return {left,right,unavailable,error,cancel,beforeFingerprint:before.fingerprint,afterFingerprint:after.fingerprint,count:clean.genomes.length,check:await c.call('libraryVerify',{id:saved.localId})};
   }''')
   def canonical(rows):
    return sorted([{k:v for k,v in row.items() if k not in ['localDetails','sourceRows']} for row in rows],key=lambda x:(x['category'],x['id']))
   self.assertEqual(canonical(result['left']),canonical(result['right']))
   self.assertIn('unavailable',result['unavailable']);self.assertIn('MISSING_PARENT',result['error']);self.assertTrue(result['cancel']);self.assertEqual(result['beforeFingerprint'],result['afterFingerprint']);self.assertTrue(result['check']['passed']);self.assertEqual(result['count'],1)
   b.close()
 def test_cancel_genome_and_temporary_fallback(self):
  with sync_playwright() as pw:
   b=pw.chromium.launch(args=['--no-sandbox']);page=b.new_page();page.add_init_script(INIT);page.goto(self.url)
   result=page.evaluate('''async()=>{const c=KmeromicsExplorer.client,q=c.request('load',{kind:'local',persist:true,file:new File(['>one\\n'+'ACGT'.repeat(500000)],'cancel.fa')},{progress:v=>{if(v.phase.includes('Writing local'))c.cancel(q.id)}});const cancel=await q.promise.then(()=>false,e=>e.cancelled);const list=await c.call('libraryList');await c.call('testNoOPFS');const idb=await c.call('load',{kind:'local',persist:true,file:new File(['>x\\nACGTN'],'fallback.fa')});await c.call('testAbsent');const failed=await c.call('libraryList').then(()=>false,e=>e.message);const temporary=await c.call('load',{kind:'local',file:new File(['>temp\\nACGTN'],'temp.fa')});return {cancel,count:list.genomes.length,backend:idb.backend,failed,temporary};}''')
   self.assertTrue(result['cancel']);self.assertEqual(result['count'],0);self.assertEqual(result['backend'],'indexeddb');self.assertIn('unavailable',result['failed']);self.assertFalse(result['temporary'].get('prepared',False));b.close()
 def test_annotation_missing_and_declared_region(self):
  with sync_playwright() as pw:
   b=pw.chromium.launch(args=['--no-sandbox']);page=b.new_page();page.goto(self.url)
   result=page.evaluate('''async()=>{const c=KmeromicsExplorer.client,d=await c.call('load',{kind:'local',persist:true,file:new File(['>one\\n'+'A'.repeat(100)+'\\n>two\\nAAAA'],'scope.fa')});const ann=await c.call('annotate',{sourceId:d.id,files:[new File(['##gff-version 3\\n##sequence-region one 2 50\\none\\tx\\tgene\\t2\\t10\\t.\\t+\\t.\\tID=g1\\n'],'scoped.gff3')],options:{}});const ctx=Explorer.newContext(ann.source);ctx.records=[d.records[0].key];ctx.k=2;ctx.expression='gene';const outside=await c.call('run',{context:ctx,module:'spectrum'});ctx.rangeStart=1;ctx.rangeEnd=50;const selected=await c.call('run',{context:ctx,module:'spectrum'});ctx.rangeStart=0;ctx.rangeEnd=null;ctx.records=[d.records[1].key];const missing=await c.call('run',{context:ctx,module:'spectrum'});await c.call('libraryDelete',{id:d.localId});return {outside,selected:selected.pooled,missing}}''')
   self.assertTrue(result['outside']['masks'][0]['partial']);self.assertEqual(result['outside']['pooled']['source_starts'],'48');self.assertTrue(result['missing']['masks'][0]['partial']);self.assertEqual(result['missing']['pooled']['source_starts'],'0');self.assertEqual(result['selected']['selected_starts'],'8');b.close()
 def test_independent_copies_and_original_headers(self):
  with sync_playwright() as pw:
   b=pw.chromium.launch(args=['--no-sandbox']);page=b.new_page();page.goto(self.url)
   result=page.evaluate('''async()=>{const c=KmeromicsExplorer.client,file=new File(['>  exact full header  \\nACGTACGT'],'original.fa');const first=await c.call('load',{kind:'local',persist:true,file,name:'copy one'}),second=await c.call('load',{kind:'local',persist:true,file,name:'copy two'});await c.call('libraryDelete',{id:first.localId});const ctx=Explorer.newContext(second),r=await c.call('run',{context:ctx,module:'spectrum'});return {first,second,selected:r.pooled.selected_starts,check:await c.call('libraryVerify',{id:second.localId})}}''')
   self.assertNotEqual(result['first']['id'],result['second']['id']);self.assertEqual(result['first']['fingerprint'],result['second']['fingerprint']);self.assertEqual(result['second']['records'][0]['header'],'  exact full header  ');self.assertEqual(result['selected'],'5');self.assertTrue(result['check']['passed']);b.close()
