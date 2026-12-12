"""Resilient persistence, fatal rollback, diagnostics and operation navigation in Chromium."""
import http.server,json,threading,unittest
from functools import partial
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
FAULTS='''
case 'annotationFault':{
 const old=Explorer.Library.prototype.put;
 Explorer.Library.prototype.put=async function(id,path,...rest){if(path.startsWith('ann/'))throw args.kind==='quota'?new DOMException('Injected quota failure','QuotaExceededError'):new DOMException('Injected storage transaction aborted','AbortError');return old.call(this,id,path,...rest)};
 try{return await service.annotate(args.sourceId,args.files,{},task)}finally{Explorer.Library.prototype.put=old}
}
case 'testMeta':return service.source(args.id).localMeta;
'''
INIT='let bundle;Object.defineProperty(globalThis,"ExplorerWorkerSource",{get(){return bundle},set(v){bundle=v.replace(\'case "load":\','+json.dumps(FAULTS)+'+\'case "load":\')}});'
class Resilient(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  class Handler(http.server.SimpleHTTPRequestHandler):
   def log_message(self,*args):pass
  cls.server=http.server.ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(ROOT)))
  threading.Thread(target=cls.server.serve_forever,daemon=True).start();cls.url=f'http://127.0.0.1:{cls.server.server_port}/explorer/index.html'
 @classmethod
 def tearDownClass(cls):cls.server.shutdown();cls.server.server_close()
 def test_partial_persistence_fatal_rollback_and_exports(self):
  with sync_playwright() as pw:
   browser=pw.chromium.launch(args=['--no-sandbox']);page=browser.new_page();page.add_init_script(INIT);page.goto(self.url)
   r=page.evaluate('''async()=>{
    const c=KmeromicsExplorer.client,refs=['n1','n2','n3','n4','n5','mt','cp'],d=await c.call('load',{kind:'local',persist:true,file:new File([refs.map(r=>'>'+r+'\\n'+'A'.repeat(100)).join('\\n')],'genome.fa')});
    const row=(ref,id,type='gene',a=1,b=10,strand='+',parent='',extra='')=>[ref,'x',type,a,b,'.',strand,type==='CDS'?'0':'.','ID='+id+(parent?';Parent='+parent:'')+extra].join('\\t');
    const text=[...refs.slice(0,5).map(ref=>row(ref,'same_original_ID')),row('cp','split','gene',10,13,'-','',';exception=trans-splicing;part=1'),row('cp','split','gene',30,35,'+','',';exception=trans-splicing;part=2'),row('mt','bad'),row('mt','broken','exon',40,20,'+','bad')].join('\\n');
    const ann=await c.call('annotate',{sourceId:d.id,files:[new File([text],'original.gff3')],options:{}}),reopened=await c.call('load',{kind:'saved',id:d.localId});
    const issues=await c.call('annotationIssues',{sourceId:reopened.id,reportId:ann.quality.id,limit:1}),filtered=await c.call('annotationIssues',{sourceId:reopened.id,reportId:ann.quality.id,reference:'mt',category:'exon'});
    let exported='';await c.call('export',{kind:'annotation-quality',format:'json',sourceId:reopened.id,reportId:ann.quality.id},{chunk:s=>exported+=s});
    const masks=[];for(const key of refs.slice(0,5)){const ctx=Explorer.newContext(reopened);ctx.records=['user|'+key];ctx.k=2;ctx.expression='gene';masks.push((await c.call('run',{context:ctx,module:'spectrum'})).pooled.selected_starts);}
    const before=(await c.call('testMeta',{id:reopened.id})).fingerprint,failures=[];
    for(const kind of ['quota','transaction'])failures.push(await c.call('annotationFault',{sourceId:reopened.id,kind,files:[new File([row('n1','new_'+kind)],kind+'.gff3')]}).then(()=>null,e=>({name:e.name,message:e.message,quality:e.annotationQuality})));
    const after=await c.call('load',{kind:'saved',id:d.localId}),meta=await c.call('testMeta',{id:after.id}),integrity=await c.call('libraryVerify',{id:d.localId});
    const strict=await c.call('annotate',{sourceId:after.id,files:[new File([row('cp','a','exon',1,2,'+','missing')],'strict.gff3')],options:{mode:'strict'}}).then(()=>null,e=>e.message);
    const corrupt=await c.call('annotate',{sourceId:after.id,files:[new File(['not gzip'],'corrupt.gff3.gz')],options:{}}).then(()=>null,e=>e.message);
    await c.call('libraryRemoveAnnotations',{id:d.localId});const clean=await c.call('load',{kind:'saved',id:d.localId});
    return {ann,reopened,issues,filtered,exported:JSON.parse(exported),masks,before,after,meta,failures,integrity,strict,corrupt,clean};
   }''')
   self.assertEqual(r['masks'],['9']*5);self.assertTrue(r['ann']['quality']['partial']);self.assertEqual(r['ann']['quality']['excluded_records'],2)
   self.assertEqual(len(r['issues']['rows']),1);self.assertTrue(r['filtered']['rows']);self.assertEqual(len(r['exported']['issues']),r['ann']['quality']['issue_entries'])
   self.assertEqual(r['before'],r['after']['fingerprint']);self.assertTrue(r['integrity']['passed']);self.assertEqual(len(r['meta']['annotationReports']),3)
   self.assertEqual(r['failures'][1]['name'],'AnnotationStorageError');self.assertIn('quota',r['failures'][0]['message']);self.assertIn('transaction aborted',r['failures'][1]['message']);self.assertNotIn('Conflicting annotation',r['failures'][1]['message'])
   self.assertIn('MISSING_PARENT',r['strict']);self.assertTrue(r['corrupt']);self.assertEqual(r['clean']['categories'],[]);self.assertEqual(r['clean']['annotationReports'],[])
   browser.close()
 def test_operation_navigation_guard(self):
  delay='''const original=Explorer.Engine.prototype.load;Explorer.Engine.prototype.load=async function(spec,task){if(spec.file?.name==='slow.fa'){for(let i=0;i<100;i++){task.signal.throwIfAborted();task.progress({phase:'Test processing'});await new Promise(r=>setTimeout(r,100));}}return original.call(this,spec,task)};'''
  init='let bundle;Object.defineProperty(globalThis,"ExplorerWorkerSource",{get(){return bundle},set(v){bundle=v+"\\n"+'+json.dumps(delay)+'}});'
  with sync_playwright() as pw:
   b=pw.chromium.launch(args=['--no-sandbox']);page=b.new_page(viewport={'width':390,'height':844});page.add_init_script(init);page.goto(self.url)
   is_guarded='()=>{const e=new Event("beforeunload",{cancelable:true});window.dispatchEvent(e);return e.defaultPrevented}'
   self.assertFalse(page.evaluate(is_guarded));page.locator('#load-example').click();page.wait_for_function('window.KmeromicsExplorer.state.context!==null');page.locator('#source-panel').evaluate('(e)=>e.hidden=false');page.locator('#fasta-file').set_input_files(dict(name='slow.fa',mimeType='text/plain',buffer=b'>x\nACGT'))
   page.locator('#load-fasta').click();page.wait_for_function('document.querySelector("#status").textContent.includes("Test processing")');self.assertTrue(page.evaluate(is_guarded))
   page.evaluate('()=>{const a=document.createElement("a");a.id="exit-test";a.href="/elsewhere";a.textContent="Leave test";document.body.append(a);a.click()}')
   self.assertTrue(page.get_by_role('dialog').is_visible());page.get_by_role('button',name='Stay on page',exact=True).click();self.assertFalse(page.get_by_role('dialog').count())
   page.get_by_role('button',name='K-mer Statistics',exact=True).click();self.assertTrue(page.locator('.operation-active').is_visible());self.assertTrue(page.evaluate(is_guarded))
   page.locator('#cancel').click();page.wait_for_function('document.querySelector("#cancel").hidden');self.assertFalse(page.evaluate(is_guarded));b.close()
if __name__=='__main__':unittest.main()
