"""Rendered operation feedback; deliberate Worker delays are not biology benchmarks."""
import asyncio
import gzip
import json
import os
from pathlib import Path
import unittest
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
OUT = Path(os.environ.get('EXPLORER_FEEDBACK_REPORT', '/tmp/explorer-feedback-report.json'))
# Only test pages receive this instrumented Worker. Production contains no delays.
DELAY_WORKER = """
const originalLoad = Explorer.Engine.prototype.load;
Explorer.Engine.prototype.load = async function(spec, task) {
  const match = spec.file?.name.match(/^delay-(\\d+)/);
  if (match) {
    const start = performance.now(), duration = Number(match[1]) * 1000;
    while (performance.now() - start < duration) {
      task.signal.throwIfAborted();
      task.progress({phase:'Processing FASTA (test delay)', bases:Math.floor(performance.now()-start),record:'synthetic'});
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  return originalLoad.call(this, spec, task);
};
"""
INIT = 'let source; Object.defineProperty(globalThis,"ExplorerWorkerSource",{get(){return source},set(value){source=value+"\\n"+' + json.dumps(DELAY_WORKER) + '}});'

class Feedback(unittest.TestCase):
    def test_feedback_durations_errors_cancel_and_rename(self):
        asyncio.run(self.exercise())

    async def exercise(self):
        async with async_playwright() as pw:
            browser = await pw.chromium.launch(args=['--no-sandbox'])
            context = await browser.new_context(viewport={'width':390,'height':844})
            await context.add_init_script(INIT)
            reports = []
            errors = []
            async def duration(seconds):
                page = await context.new_page()
                page.on('pageerror', lambda error: errors.append(str(error)))
                await page.goto((ROOT/'explorer/index.html').as_uri())
                await page.locator('#fasta-file').set_input_files(dict(name=f'delay-{seconds}.fa.gz', mimeType='application/gzip', buffer=gzip.compress(b'>one\nACGTNACGT\n')))
                await page.locator('#load-fasta').click()
                self.assertTrue(await page.locator('#load-fasta').is_disabled())
                self.assertTrue(await page.locator('#cancel').is_visible())
                self.assertTrue(await page.locator('.operation-active').is_visible())
                await page.wait_for_function('document.querySelector("#status").textContent.includes("test delay")')
                self.assertIsNone(await page.locator('#progress').get_attribute('value'))
                await page.evaluate('window.scrollTo(0,document.body.scrollHeight)')
                box = await page.locator('.operation-active').bounding_box()
                self.assertLessEqual(box['y']+box['height'],845)
                if seconds == 10:
                    directory = Path(os.environ.get('EXPLORER_FEEDBACK_SCREENSHOTS', '/tmp/explorer-feedback-screenshots'))
                    directory.mkdir(parents=True,exist_ok=True)
                    await page.screenshot(path=str(directory/'mobile-loading.png'),full_page=True)
                await page.wait_for_function('window.KmeromicsExplorer?.state.context!==null', timeout=(seconds+15)*1000)
                self.assertFalse(await page.locator('#cancel').is_visible())
                self.assertFalse(await page.locator('#load-fasta').is_disabled())
                self.assertEqual(await page.locator('#content h2').inner_text(),'Overview')
                self.assertTrue(await page.locator('#elapsed').inner_text())
                self.assertFalse(await page.evaluate('document.documentElement.scrollWidth>innerWidth+1'))
                reports.append(dict(delay_seconds=seconds, elapsed=await page.locator('#elapsed').inner_text(), operation=await page.evaluate('window.KmeromicsExplorer.state.lastOperation')))
                await page.close()
            await asyncio.gather(*(duration(n) for n in [1,10,30,60]))
            page = await context.new_page()
            page.on('pageerror',lambda error:errors.append(str(error)))
            await page.goto((ROOT/'explorer/index.html').as_uri())
            await page.locator('#load-fasta').click()
            self.assertIn('Choose FASTA', await page.locator('#load-fasta').locator('..').inner_text())
            await page.locator('#fasta-file').set_input_files(dict(name='delay-60.fa',mimeType='text/plain',buffer=b'>x\nACGT'))
            await page.locator('#load-fasta').click()
            await page.wait_for_function('document.querySelector("#status").textContent.includes("test delay")')
            await page.locator('#cancel').click()
            await page.wait_for_function('document.querySelector("#cancel").hidden')
            self.assertIsNone(await page.evaluate('window.KmeromicsExplorer.state.context'))
            for name,data in [('bad.fa.gz', b'not gzip'), ('bad.fa',b'>x\nACZT')]:
                await page.locator('#fasta-file').set_input_files(dict(name=name,mimeType='application/octet-stream',buffer=data))
                await page.locator('#load-fasta').click()
                await page.wait_for_function('document.querySelector("#cancel").hidden')
                self.assertTrue(await page.locator('#source-panel .operation-feedback').first.inner_text())
                self.assertIsNone(await page.evaluate('window.KmeromicsExplorer.state.context'))
            await page.locator('#load-example').click()
            await page.wait_for_function('window.KmeromicsExplorer.state.context!==null')
            await page.locator('#research-context').evaluate('(el)=>el.open=true')
            before=await page.evaluate('window.KmeromicsExplorer.state.context.sourceFingerprint')
            await page.locator('#dataset-name').fill('A very long renamed dataset '+ 'long-name-'*15)
            await page.locator('#rename-dataset').click()
            await page.wait_for_function('document.querySelector("#status").textContent.includes("display name updated")')
            self.assertEqual(before,await page.evaluate('window.KmeromicsExplorer.state.context.sourceFingerprint'))
            self.assertIn('Chromosomes / Sequences',await page.locator('#scope-summary').inner_text())
            await page.get_by_role('button',name='K-mer Statistics',exact=True).click()
            await page.get_by_role('button',name='Calculate full spectrum',exact=True).click()
            await page.wait_for_function('window.KmeromicsExplorer.state.results.size>0')
            metrics=await page.evaluate('window.KmeromicsExplorer.state.lastOperation')
            self.assertIn('wasm_feed_ms',metrics['timings'])
            self.assertIn('wasm_input_prepare_ms',metrics['timings'])
            await page.locator('#research-context').evaluate('(el)=>el.open=false')
            summary = await page.locator('.dataset-summary').evaluate('(el)=>({height:el.getBoundingClientRect().height,line:parseFloat(getComputedStyle(el).lineHeight)})')
            self.assertLessEqual(summary['height'],summary['line']+1)
            cards_fit = await page.locator('#content .cards').first.evaluate("""el=>{
              for(const value of el.querySelectorAll('strong'))value.textContent='123,456,789,012,345,678';
              return [...el.querySelectorAll('strong')].every(value=>value.scrollWidth<=value.clientWidth+1);
            }""")
            self.assertTrue(cards_fit)
            self.assertEqual(errors,[])
            OUT.write_text(json.dumps(dict(synthetic=True, delayed_worker_tests=reports,analysis=metrics,errors=errors),indent=2)+'\n')
            await browser.close()

    def test_slow_view_can_be_superseded_without_recounting(self):
        async def exercise():
            async with async_playwright() as pw:
                browser=await pw.chromium.launch(args=['--no-sandbox'])
                page=await browser.new_page(viewport={'width':390,'height':844})
                extra="""
const oldView=Explorer.Engine.prototype.spectrumView;
Explorer.Engine.prototype.spectrumView=async function(id,args,task){
  for(let i=0;i<15;i++){task.signal.throwIfAborted();task.progress({phase:'Preparing spectrum view (test delay)'});await new Promise(r=>setTimeout(r,100));}
  return oldView.call(this,id,args,task);
};
"""
                await page.add_init_script('let source;Object.defineProperty(globalThis,"ExplorerWorkerSource",{get(){return source},set(v){source=v+"\\n"+'+json.dumps(extra)+'}});')
                await page.goto((ROOT/'explorer/index.html').as_uri())
                await page.locator('#load-example').click()
                await page.wait_for_function('window.KmeromicsExplorer.state.context!==null')
                await page.get_by_role('button',name='K-mer Statistics',exact=True).click()
                await page.locator('#research-context').evaluate('(el)=>el.open=true')
                await page.locator('.record-picker').evaluate('(el)=>el.open=true')
                await page.locator('#select-none').click()
                await page.locator('#research-context').evaluate('(el)=>el.open=false')
                await page.get_by_role('button',name='Calculate full spectrum',exact=True).click()
                self.assertTrue(await page.locator('#content .page-head > .operation-feedback').is_visible())
                self.assertIn('Select at least one',await page.locator('#content .page-head > .operation-feedback').inner_text())
                self.assertFalse(await page.locator('#cancel').is_visible())
                await page.locator('#research-context').evaluate('(el)=>el.open=true')
                await page.locator('#select-all').click()
                await page.locator('#research-context').evaluate('(el)=>el.open=false')
                await page.get_by_role('button',name='Calculate full spectrum',exact=True).click()
                await page.wait_for_function('document.querySelector("#status").textContent.includes("spectrum view (test delay)")')
                active=await page.evaluate('window.KmeromicsExplorer.state.currentTask')
                await page.evaluate("()=>{void KmeromicsExplorer.client.call('source',{id:KmeromicsExplorer.state.context.sourceId});}")
                self.assertEqual(active,await page.evaluate('window.KmeromicsExplorer.state.currentTask'))
                await page.get_by_role('button',name='Calculate full spectrum',exact=True).click()
                await page.wait_for_function('window.KmeromicsExplorer.state.lastOperation?.cached_result===true')
                await page.wait_for_function('document.querySelector("#cancel").hidden')
                self.assertEqual(await page.evaluate('window.KmeromicsExplorer.state.results.size'),1)
                await browser.close()
        asyncio.run(exercise())
