"""App-shell offline reopening, explicit URL import and device-only payload checks."""
import gzip,http.server,threading,unittest
from functools import partial
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
DNA=b'>one full header\nACGTNacgtrySWKMbDHV\n>two\nAAAAACGT\n'
class OfflineLibrary(unittest.TestCase):
 def test_offline_reload_and_url(self):
  class Handler(http.server.SimpleHTTPRequestHandler):
   def log_message(self,*args):pass
   def do_GET(self):
    if self.path.startswith('/input/'):
     data=gzip.compress(DNA) if self.path.endswith('.gz') or self.path.endswith('encoded.fa') else DNA
     self.send_response(200)
     if self.path.endswith('encoded.fa'):self.send_header('Content-Encoding','gzip')
     self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data);return
    super().do_GET()
  server=http.server.ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start()
  try:
   with sync_playwright() as pw:
    b=pw.chromium.launch(args=['--no-sandbox']);context=b.new_context(viewport={'width':390,'height':844});page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    url=f'http://127.0.0.1:{server.server_port}/explorer/index.html';page.goto(url)
    page.wait_for_function('navigator.serviceWorker.controller!==null',timeout=30000)
    loaded=page.evaluate('''async base=>{const c=KmeromicsExplorer.client,out=[];for(const name of ['x.fa.gz','encoded.fa']){const d=await c.call('load',{kind:'url',url:base+'/input/'+name,persist:true});out.push(d);}return out}''',f'http://127.0.0.1:{server.server_port}')
    self.assertTrue(all(d['prepared'] for d in loaded));self.assertEqual([r['length']for r in loaded[0]['records']],[19,8])
    # The failed fetch cannot trigger a proxy or upload fallback.
    error=page.evaluate('''()=>KmeromicsExplorer.client.call('load',{kind:'url',persist:true,url:'http://127.0.0.1:1/not-allowed.fa'}).then(()=>null,e=>e.message)''');self.assertIn('CORS',error);self.assertIn('locally',error)
    requests=[];context.on('request',lambda r:requests.append((r.method,r.url,r.post_data)))
    context.set_offline(True);page.close();page=context.new_page();page.goto(url);page.get_by_role('button',name='My genomes',exact=True).click();page.get_by_role('button',name='Open',exact=True).first.click();page.wait_for_selector('#content h2:has-text("Overview")')
    self.assertFalse(page.locator('#content canvas').count())
    self.assertFalse(page.evaluate('document.documentElement.scrollWidth>innerWidth+1'))
    page.get_by_role('button',name='Compute selected composition',exact=True).click();page.wait_for_function("[...KmeromicsExplorer.state.results.values()].some(r=>r.type==='overview')")
    page.get_by_role('button',name='Genome Map',exact=True).click();page.frame_locator('iframe.map-frame').locator('#panels canvas.plot').wait_for()
    self.assertTrue(all(method=='GET' and body is None for method,_,body in requests));self.assertTrue(all('/input/'not in u for _,u,_ in requests));self.assertEqual(errors,[])
    b.close()
  finally:server.shutdown();server.server_close()
