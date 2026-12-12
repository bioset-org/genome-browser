"""Feature-strand UI and Worker integration over HTTP and extracted file mode."""
import http.server,threading,unittest
from functools import partial
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
class FeatureStrand(unittest.TestCase):
 def test_ui_workers_and_original_coordinates(self):
  class H(http.server.SimpleHTTPRequestHandler):
   def log_message(self,*args):pass
  server=http.server.ThreadingHTTPServer(('127.0.0.1',0),partial(H,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start()
  try:
   with sync_playwright()as pw:
    b=pw.chromium.launch(args=['--no-sandbox']);p=b.new_page(viewport={'width':390,'height':844})
    for url in [(ROOT/'explorer/index.html').as_uri(),f'http://127.0.0.1:{server.server_port}/explorer/index.html']:
     p.goto(url);p.locator('#sequence-text').fill('>chr\nAAAATTTT');p.locator('#load-text').click();p.wait_for_function('KmeromicsExplorer.state.context!==null')
     p.locator('details[data-disclosure="Optional gene and repeat annotation"]').evaluate('(e)=>e.open=true')
     p.locator('#annotation-files').set_input_files(dict(name='genes.gff3',mimeType='text/plain',buffer=b'chr\tx\tgene\t1\t4\t.\t+\t.\tID=p\nchr\tx\tgene\t5\t8\t.\t-\t.\tID=m\n'))
     p.get_by_role('button',name='Import annotations',exact=True).click();p.wait_for_function('KmeromicsExplorer.state.sources.get(KmeromicsExplorer.state.context.sourceId).categories.some(c=>c.id==="gene")')
     p.locator('#research-context').evaluate('(e)=>e.open=true');p.locator('#strand').select_option('4');self.assertIn('5′→3′',p.locator('#strand option:checked').inner_text());p.locator('#filters').evaluate('(e)=>e.open=true');p.locator('#filter-expression').fill('gene');p.locator('#apply-filter').click()
     p.get_by_role('button',name='Compute selected composition',exact=True).click();p.wait_for_function('[...KmeromicsExplorer.state.results.values()].some(r=>r.type==="overview")')
     data=p.evaluate('()=>[...KmeromicsExplorer.state.results.values()].find(r=>r.type==="overview")');self.assertEqual(data['pooled']['bases'],['8','0','0','0']);self.assertTrue(p.get_by_text('Feature strand diagnostics',exact=True).is_visible());self.assertFalse(p.evaluate('document.documentElement.scrollWidth>innerWidth+1'))
     p.get_by_role('button',name='Sequence Search',exact=True).click();self.assertEqual(p.locator('#strand').input_value(),'4')
     check=p.evaluate('''async()=>{const {client,state}=KmeromicsExplorer,c=structuredClone(state.context);c.module.search.query='AAA';c.module.search.bothStrands=false;c.window=8;c.step=8;const r=await client.call('run',{context:c,module:'search'});let content='';await client.call('export',{id:r.id,kind:'search',format:'json'},{chunk:s=>content+=s});return {r,exported:JSON.parse(content)}}''')
     self.assertEqual(check['r']['matchTotal'],'4');self.assertEqual(len(check['exported']['rows']),4);self.assertEqual(check['exported']['rows'][2]['orientation'],-1)
     p.locator('#filter-expression').fill('NOT gene');p.locator('#apply-filter').click();p.get_by_role('button',name='Overview',exact=True).click();p.get_by_role('button',name='Compute selected composition',exact=True).click();p.wait_for_function('document.querySelector("#status").textContent.includes("no unambiguous feature anchor")')
     self.assertTrue(p.locator('#cancel').is_hidden())
    b.close()
  finally:server.shutdown();server.server_close()
if __name__=='__main__':unittest.main()
