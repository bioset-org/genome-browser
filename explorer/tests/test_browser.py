"""Functional first-party browser checks; all data are small synthetic fixtures."""
import contextlib,http.server,json,threading,unittest
from functools import partial
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
class ExplorerBrowser(unittest.TestCase):
 def test_offline_and_http_core_workflow(self):
  class Handler(http.server.SimpleHTTPRequestHandler):
   def log_message(self,*args):pass
  server=http.server.ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start()
  try:
   with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,executable_path=pw.chromium.executable_path,args=['--no-sandbox']);context=browser.new_context(viewport={'width':390,'height':844});page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    for url in [(ROOT/'explorer/index.html').as_uri(),f'http://127.0.0.1:{server.server_port}/explorer/index.html']:
     page.goto(url);page.locator('#sequence-text').fill('>one\nAAAANAAAA\n>two\nAAAA');page.locator('#load-text').click();page.wait_for_function("window.KmeromicsExplorer.state.context!==null");page.locator('#research-context').evaluate('(el)=>el.open=true');page.locator('.record-picker summary').click();page.locator('#select-all').click();page.locator('.record-picker summary').click();page.locator('#research-context').evaluate('(el)=>el.open=true');page.locator('#k').fill('3');page.locator('#k').dispatch_event('change');page.locator('#selected-words').fill('AAA');page.locator('#selected-words').dispatch_event('change')
     page.get_by_role('button',name='K-mer Statistics',exact=True).click();page.get_by_role('button',name='Calculate full spectrum',exact=True).click();page.wait_for_function("document.querySelector('#context-state').textContent.startsWith('Completed')");page.locator('details[data-disclosure="Spectrum table"] > summary').click();page.wait_for_selector('td:has-text("AAA")');self.assertEqual(page.evaluate("[...window.KmeromicsExplorer.state.results.values()].find(r=>r.type==='spectrum').pooled.selected_starts"),'6')
     page.get_by_role('button',name='K-mer Distribution',exact=True).click();page.get_by_label('Window size (bp)',exact=True).fill('4');page.get_by_label('Window size (bp)',exact=True).dispatch_event('change');page.get_by_label('Step (bp)',exact=True).fill('2');page.get_by_label('Step (bp)',exact=True).dispatch_event('change');page.get_by_role('button',name='Calculate distribution',exact=True).click();page.wait_for_function("[...window.KmeromicsExplorer.state.results.values()].some(r=>r.type==='distribution')");self.assertEqual(page.locator('#k').input_value(),'3');page.wait_for_selector('canvas.analytic-plot')
     page.get_by_role('button',name='Sequence Search',exact=True).click();page.get_by_label('Exact sequence',exact=True).fill('AAAA');page.get_by_label('Exact sequence',exact=True).dispatch_event('change');page.get_by_role('button',name='Find exact occurrences',exact=True).click();page.wait_for_function("[...window.KmeromicsExplorer.state.results.values()].some(r=>r.type==='search')");self.assertEqual(page.evaluate("[...window.KmeromicsExplorer.state.results.values()].find(r=>r.type==='search').matchTotal"),'3')
     self.assertFalse(page.evaluate('document.documentElement.scrollWidth>innerWidth+1'));page.screenshot(path='/tmp/explorer-mobile.png',full_page=True)
    self.assertEqual(errors,[]);browser.close()
  finally:server.shutdown();server.server_close()
 def test_annotations_elements_comparison_map_and_svg(self):
  with sync_playwright() as pw:
   browser=pw.chromium.launch(headless=True,executable_path=pw.chromium.executable_path,args=['--no-sandbox']);page=browser.new_page(viewport={'width':1280,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   page.goto((ROOT/'explorer/index.html').as_uri());page.locator('#sequence-text').fill('>chr\nAAAAAAAAAAAA');page.locator('#load-text').click();page.wait_for_function("window.KmeromicsExplorer?.state.context!==null")
   gff=b'chr\tx\tgene\t1\t8\t.\t+\t.\tID=g1\nchr\tx\tmRNA\t1\t8\t.\t+\t.\tID=t1;Parent=g1\nchr\tx\texon\t1\t3\t.\t+\t.\tID=e1;Parent=t1\nchr\tx\texon\t6\t8\t.\t+\t.\tID=e2;Parent=t1\nchr\tx\tCDS\t1\t3\t.\t+\t0\tID=c1;Parent=t1\nchr\tx\tCDS\t6\t8\t.\t+\t0\tID=c1;Parent=t1\nchr\tx\tgene\t5\t12\t.\t+\t.\tID=g2\n'
   page.locator('details[data-disclosure="Optional gene and repeat annotation"] > summary').click();page.locator('#annotation-files').set_input_files(dict(name='test.gff3',mimeType='text/plain',buffer=gff));page.get_by_role('button',name='Import annotations',exact=True).click();page.wait_for_function("window.KmeromicsExplorer.state.sources.values().next().value.categories.length>0")
   page.locator('#research-context').evaluate('(el)=>el.open=true');page.locator('#k').fill('3');page.locator('#k').dispatch_event('change');page.locator('#selected-words').fill('AAA');page.locator('#selected-words').dispatch_event('change')
   page.get_by_role('button',name='Element Statistics',exact=True).click();page.get_by_role('button',name='Analyze elements',exact=True).click();page.wait_for_function("[...window.KmeromicsExplorer.state.results.values()].some(r=>r.elementMode==='union')");self.assertIn('Pooled interval-union',page.locator('#content').inner_text())
   page.get_by_label('Population definition',exact=True).select_option('individual');page.get_by_role('button',name='Analyze elements',exact=True).click();page.wait_for_function("[...window.KmeromicsExplorer.state.results.values()].some(r=>r.elementMode==='individual')");page.locator('details[data-disclosure="Individual objects"] > summary').click();page.wait_for_selector('#element-table td');self.assertEqual(page.evaluate("[...window.KmeromicsExplorer.state.results.values()].find(r=>r.elementMode==='individual').total"),2)
   page.get_by_role('button',name='K-mer Statistics',exact=True).click();page.get_by_role('button',name='Calculate full spectrum',exact=True).click();page.wait_for_function("[...window.KmeromicsExplorer.state.results.values()].some(r=>r.type==='spectrum')");page.once('dialog',lambda d:d.accept('Whole selected scope'));page.get_by_role('button',name='Save comparison population',exact=True).click();page.wait_for_function('window.KmeromicsExplorer.state.populations.length===1')
   page.locator('#filters > summary').click();page.locator('#filter-expression').fill('gene');page.get_by_role('button',name='Apply expression',exact=True).click();page.get_by_role('button',name='Calculate full spectrum',exact=True).click();page.wait_for_function("[...window.KmeromicsExplorer.state.results.values()].some(r=>r.type==='spectrum'&&r.metadata.context.expression.includes('gene'))");page.once('dialog',lambda d:d.accept('Genes'));page.get_by_role('button',name='Save comparison population',exact=True).click();page.wait_for_function('window.KmeromicsExplorer.state.populations.length===2');page.get_by_role('button',name='Comparison',exact=True).click();page.get_by_role('button',name='Compare saved populations',exact=True).click();page.wait_for_function('window.KmeromicsExplorer.state.comparison!==null');self.assertEqual(page.evaluate('window.KmeromicsExplorer.state.comparison.correlations[0].value'),1)
   page.get_by_role('button',name='K-mer Distribution',exact=True).click();page.get_by_label('Window size (bp)',exact=True).fill('4');page.get_by_label('Window size (bp)',exact=True).dispatch_event('change');page.get_by_label('Step (bp)',exact=True).fill('4');page.get_by_label('Step (bp)',exact=True).dispatch_event('change');page.get_by_role('button',name='Calculate distribution',exact=True).click();page.wait_for_function("[...window.KmeromicsExplorer.state.results.values()].some(r=>r.type==='distribution')");page.wait_for_selector('canvas.analytic-plot')
   svg=page.evaluate("Explorer.svgPlot({title:'x',series:[{label:'AAA',points:[{x:0,end:4,y:1}]}],unit:'frequency'})");self.assertIn('<path',svg);self.assertNotIn('<image',svg)
   page.get_by_role('button',name='Genome Map',exact=True).click();page.wait_for_selector('iframe.map-frame');frame=page.frame_locator('iframe.map-frame');frame.locator('#panels canvas.plot').wait_for();page.wait_for_function("window.KmeromicsExplorer.state.mapReady");frame.locator('#panels .status-line').get_by_text('visible records',exact=False).wait_for();frame.get_by_text('Tracks and categories',exact=True).click();frame.locator('#tracks').get_by_text('Dynamic k-mers',exact=False).wait_for();self.assertIn('Dynamic k-mers',frame.locator('#tracks').inner_text());self.assertEqual(errors,[]);browser.close()
 def test_compact_http_ranges_fallback_and_offline_packages(self):
  fixture=Path('/tmp/explorer-fixture')
  if not (fixture/'map.zip').exists():self.skipTest('Generate /tmp/explorer-fixture with make_fixture.py first')
  requests=[]
  class Handler(http.server.SimpleHTTPRequestHandler):
   ranges=True
   def log_message(self,*args):pass
   def do_GET(self):
    if not self.path.startswith('/fixture/'):return super().do_GET()
    target=fixture/'map'/self.path[len('/fixture/'):]
    if not target.is_file():self.send_error(404);return
    data=target.read_bytes();header=self.headers.get('Range');requests.append((self.ranges,header))
    if self.ranges and header:
     start,end=map(int,header.removeprefix('bytes=').split('-'));end=min(end,len(data)-1);self.send_response(206);self.send_header('Content-Range',f'bytes {start}-{end}/{len(data)}');data=data[start:end+1]
    else:self.send_response(200)
    self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
  server=http.server.ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start()
  try:
   with sync_playwright() as pw:
    browser=pw.chromium.launch(headless=True,executable_path=pw.chromium.executable_path,args=['--no-sandbox']);page=browser.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
    for mode in ['http-range','http-fallback','zip','folder']:
     page.goto(f'http://127.0.0.1:{server.server_port}/explorer/index.html' if mode.startswith('http') else (ROOT/'explorer/index.html').as_uri())
     if mode.startswith('http'):
      Handler.ranges=mode=='http-range';page.locator('#package-url').fill(f'http://127.0.0.1:{server.server_port}/fixture/');page.locator('#load-http').click()
     elif mode=='zip':page.locator('#package-zip').set_input_files(str(fixture/'map.zip'))
     else:page.locator('#package-folder').set_input_files(str(fixture/'map'))
     page.wait_for_function('window.KmeromicsExplorer?.state.context != null')
     r=page.evaluate("""async()=>{const {state,client}=KmeromicsExplorer,c=structuredClone(state.context);c.rangeStart=0;c.rangeEnd=1000;c.k=3;const r=await client.call('run',{context:c,module:'spectrum'});return {stats:r.pooled,rows:(await client.call('page',{id:r.id,options:{sort:'word',limit:64}})).rows}}""")
     if mode=='http-range':expected=r
     else:self.assertEqual(r,expected)
    self.assertTrue(any(r and h for r,h in requests));self.assertTrue(any(not r and h for r,h in requests));self.assertEqual(errors,[]);browser.close()
  finally:server.shutdown();server.server_close()
if __name__=='__main__':unittest.main()
