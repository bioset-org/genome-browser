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
     page.goto(url);page.locator('#sequence-text').fill('>one\nAAAANAAAA\n>two\nAAAA');page.locator('#load-text').click();page.wait_for_function("window.KmeromicsExplorer.state.context!==null");page.locator('.record-picker summary').click();page.locator('#select-all').click();page.locator('.record-picker summary').click();page.locator('#k').fill('3');page.locator('#k').dispatch_event('change');page.locator('#selected-words').fill('AAA');page.locator('#selected-words').dispatch_event('change')
     page.get_by_role('button',name='K-mer Statistics',exact=True).click();page.get_by_role('button',name='Calculate full spectrum',exact=True).click();page.wait_for_function("document.querySelector('#context-state').textContent.startsWith('Completed')");page.wait_for_selector('td:has-text("AAA")');self.assertEqual(page.evaluate("[...window.KmeromicsExplorer.state.results.values()].find(r=>r.type==='spectrum').pooled.selected_starts"),'6')
     page.get_by_role('button',name='K-mer Distribution',exact=True).click();page.get_by_label('Window size (bp)',exact=True).fill('4');page.get_by_label('Window size (bp)',exact=True).dispatch_event('change');page.get_by_label('Step (bp)',exact=True).fill('2');page.get_by_label('Step (bp)',exact=True).dispatch_event('change');page.get_by_role('button',name='Calculate distribution',exact=True).click();page.wait_for_function("[...window.KmeromicsExplorer.state.results.values()].some(r=>r.type==='distribution')");self.assertEqual(page.locator('#k').input_value(),'3');page.wait_for_selector('canvas.analytic-plot')
     page.get_by_role('button',name='Sequence Search',exact=True).click();page.get_by_label('Exact sequence',exact=True).fill('AAAA');page.get_by_label('Exact sequence',exact=True).dispatch_event('change');page.get_by_role('button',name='Find exact occurrences',exact=True).click();page.wait_for_function("[...window.KmeromicsExplorer.state.results.values()].some(r=>r.type==='search')");self.assertEqual(page.evaluate("[...window.KmeromicsExplorer.state.results.values()].find(r=>r.type==='search').matchTotal"),'3')
     self.assertFalse(page.evaluate('document.documentElement.scrollWidth>innerWidth+1'));page.screenshot(path='/tmp/explorer-mobile.png',full_page=True)
    self.assertEqual(errors,[]);browser.close()
  finally:server.shutdown();server.server_close()
if __name__=='__main__':unittest.main()
