"""Real rendered layout, interactions and screenshot matrix using synthetic DNA."""
import json
import os
from pathlib import Path
import random
import unittest
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
OUTPUT=Path(os.environ.get('EXPLORER_SCREENSHOTS','/tmp/kmeromics-explorer-phase2e-screenshots'))
PAGES={'overview':'Overview','statistics':'K-mer Statistics','distribution':'K-mer Distribution','search':'Sequence Search','elements':'Element Statistics','comparison':'Comparison','map':'Genome Map'}

def prepare(page):
    rng=random.Random(277)
    names=['synthetic-chr1','synthetic-chr2','synthetic-contig-long-identifier-for-layout']
    fasta=''.join('>'+name+'\n'+''.join(rng.choice('ACGTACGTAAAAN') for _ in range(18000))+'\n' for name in names)
    page.goto((ROOT/'explorer/index.html').as_uri())
    page.locator('#local-name').fill('SYNTHETIC UI validation')
    page.locator('#assembly').fill('Artificial reference · not ATH/ALY')
    page.locator('#fasta-file').set_input_files(dict(name='synthetic-layout.fa',mimeType='text/plain',buffer=fasta.encode()))
    page.locator('#load-fasta').click()
    page.wait_for_function('window.KmeromicsExplorer?.state.context != null')
    gff=[]
    for name in names:
        for i in range(8):
            a=i*1800+100;b=a+1400;gene=f'{name}_gene{i}';tx=gene+'_t1'
            gff.extend([f'{name}\tUI\tgene\t{a+1}\t{b}\t.\t+\t.\tID={gene}',f'{name}\tUI\tmRNA\t{a+1}\t{b}\t.\t+\t.\tID={tx};Parent={gene}'])
            for j,(x,y) in enumerate([(a,a+350),(a+700,b)]):
                gff.append(f'{name}\tUI\texon\t{x+1}\t{y}\t.\t+\t.\tID={tx}_e{j};Parent={tx}')
                gff.append(f'{name}\tUI\tCDS\t{x+1}\t{y}\t.\t+\t0\tID={tx}_c{j};Parent={tx}')
    # The setup uses the real Worker; results are never mocked for screenshots.
    page.locator('details[data-disclosure="Optional gene and repeat annotation"] > summary').click()
    page.locator('#annotation-files').set_input_files(dict(name='layout.gff3',mimeType='text/plain',buffer=('\n'.join(gff)+'\n').encode()))
    page.get_by_role('button',name='Import annotations',exact=True).click()
    page.wait_for_function('KmeromicsExplorer.state.sources.values().next().value.categories.length>0')
    page.locator('details[data-disclosure="Optional gene and repeat annotation"] > summary').click()
    page.locator('#research-context > summary').click();page.locator('.record-picker > summary').click();page.locator('#select-all').click();page.locator('.record-picker > summary').click();page.locator('#research-context > summary').click()
    page.evaluate('''async ()=>{
      const E=Explorer,{state:S,client}=KmeromicsExplorer,c=S.context;
      const imported={source:S.sources.get(c.sourceId)};c.records=imported.source.records.map(r=>r.key);c.k=4;c.words=['AAAA','ACGT'];c.window=1000;c.step=500;c.module.elements={category:'gene',mode:'individual'};
      for(const module of ['overview','spectrum','distribution','search']){const r=await client.call('run',{context:structuredClone(c),module});S.results.set(E.signature(c,module),r);}
      const elements=await client.call('elements',{context:structuredClone(c)});S.results.set(E.signature(c,'elements'),elements);
      const whole=S.results.get(E.signature(c,'spectrum')),masked=await client.call('run',{context:{...structuredClone(c),expression:'gene'},module:'spectrum'});
      for(const [label,r]of [['All selected records',whole],['Gene spans',masked]]){await client.call('pin',{id:r.id,pinned:true});S.populations.push({id:r.id,label,sourceId:c.sourceId,metadata:r.metadata});}
      S.comparison=await client.call('comparison',{ids:S.populations.map(p=>p.id),limit:25});
      document.querySelector('#research-context').open=false;
    }''')
    page.get_by_role('button',name='Overview',exact=True).click()

class ResponsiveLayout(unittest.TestCase):
 def test_all_sections_matrix_and_presentation_controls(self):
  OUTPUT.mkdir(parents=True,exist_ok=True)
  observations=[]
  with sync_playwright() as pw:
   browser=pw.chromium.launch(headless=True,executable_path=pw.chromium.executable_path,args=['--no-sandbox'])
   page=browser.new_page(viewport=dict(width=390,height=844),has_touch=True);errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
   prepare(page)
   for width in [360,390,430,768,1024,1440]:
    height=844 if width<768 else 900
    page.set_viewport_size(dict(width=width,height=height))
    for key,title in PAGES.items():
     page.get_by_role('button',name=title,exact=True).click()
     if key=='map':
      page.frame_locator('iframe.map-frame').locator('#panels canvas.plot').wait_for();page.frame_locator('iframe.map-frame').locator('#panels .status-line').get_by_text('visible records',exact=False).wait_for()
     else:page.locator('#content canvas.analytic-plot').first.wait_for()
     if key=='statistics':page.wait_for_function("document.querySelector('.spectrum-display canvas') != null")
     page.evaluate('window.scrollTo(0,0)')
     size=page.evaluate('''()=>{const nav=document.querySelector('#navigation'),buttons=[...nav.children],context=document.querySelector('#research-context');return {width:innerWidth,bodyWidth:document.documentElement.scrollWidth,navLines:new Set(buttons.map(b=>Math.round(b.getBoundingClientRect().top))).size,contextHeight:context.getBoundingClientRect().height,contextOpen:context.open,canvas:[...document.querySelectorAll('#content canvas')].map(c=>({width:c.getBoundingClientRect().width,height:c.getBoundingClientRect().height})),page:document.querySelector('#content').dataset.page}}''')
     self.assertLessEqual(size['bodyWidth'],width+1,(key,width,size))
     self.assertEqual(size['navLines'],1,(key,width,size))
     self.assertFalse(size['contextOpen'])
     self.assertLess(size['contextHeight'],140,(key,width,size))
     self.assertTrue(all(c['width']>120 and c['height']>=180 for c in size['canvas']))
     observations.append(size)
     folder=OUTPUT/str(width);folder.mkdir(exist_ok=True)
     page.screenshot(path=str(folder/(key+'.png')))
     if width in [390,1440]:page.screenshot(path=str(folder/(key+'-full.png')),full_page=True)
   # Landscape orientation: same controls and no body-level overflow.
   page.set_viewport_size(dict(width=844,height=390));landscape=OUTPUT/'landscape';landscape.mkdir(exist_ok=True)
   for key,title in PAGES.items():
    page.get_by_role('button',name=title,exact=True).click()
    if key=='map':
      page.frame_locator('iframe.map-frame').locator('#panels canvas.plot').wait_for();page.frame_locator('iframe.map-frame').locator('#panels .status-line').get_by_text('visible records',exact=False).wait_for()
    else:page.locator('#content canvas.analytic-plot').first.wait_for()
    self.assertLessEqual(page.evaluate('document.documentElement.scrollWidth'),844)
    page.screenshot(path=str(landscape/(key+'.png')))
   # Collapsed tables, local paging, exact-value access and hidden columns.
   page.set_viewport_size(dict(width=390,height=844));page.get_by_role('button',name='K-mer Statistics',exact=True).click();page.locator('.spectrum-display canvas').wait_for()
   table=page.locator('details[data-disclosure="Spectrum table"]');self.assertFalse(table.evaluate('(el)=>el.open'))
   table.locator(':scope > summary').click();table.locator('tbody tr').first.wait_for()
   self.assertLessEqual(table.locator('tbody tr').count(),25)
   heights=table.locator('tbody tr').evaluate_all('(rows)=>rows.map(r=>r.getBoundingClientRect().height)');self.assertTrue(all(28<=h<=36 for h in heights),heights)
   rows=table.get_by_label('Rows',exact=True);rows.select_option('50');table=page.locator('details[data-disclosure="Spectrum table"]');table.locator('tbody tr').first.wait_for();self.assertLessEqual(table.locator('tbody tr').count(),50)
   self.assertEqual(table.locator('th:has-text("Reverse complement")').count(),0)
   # A pure display change must not start an analysis job or mutate source counts.
   page.evaluate('''()=>{const {state:S,client}=KmeromicsExplorer;window.__analysisCalls=0;const call=client.request.bind(client);client.request=(method,args,options)=>{if(['run','elements','load','annotate'].includes(method))__analysisCalls++;return call(method,args,options)};}''')
   page.locator('details[data-disclosure="Plot settings"] > summary').click();page.get_by_label('Spectrum view',exact=True).select_option('histogram');page.wait_for_function("document.querySelector('.spectrum-display h3')?.textContent==='Metric distribution'")
   page.get_by_label('Hide absent k-mers',exact=True).check();page.wait_for_selector('.spectrum-display canvas');self.assertEqual(page.evaluate('__analysisCalls'),0)
   page.locator('#research-context > summary').click()
   for field in ['dataset-select','strand','normalization']:
    bounds=page.locator('#'+field).bounding_box();self.assertGreaterEqual(bounds['x'],0);self.assertLessEqual(bounds['x']+bounds['width'],391)
   self.assertTrue(page.locator('#normalization + .selected-value').is_visible())
   page.screenshot(path=str(OUTPUT/'390'/'research-context-expanded.png'))
   page.locator('#research-context > summary').click()
   page.get_by_label('Spectrum view',exact=True).select_option('oe');page.wait_for_function("document.querySelector('.spectrum-display h3')?.textContent==='O/E distribution'");self.assertEqual(page.locator('.spectrum-display .chart-legend button').first.inner_text(),'O/E');self.assertEqual(page.get_by_label('Chart metric',exact=True).input_value(),'observed_expected')
   # Interactive legend and fullscreen use the same exact data.
   legend=page.locator('.spectrum-display .chart-legend button').first;legend.click();self.assertEqual(legend.get_attribute('aria-pressed'),'false');legend.click()
   page.locator('.spectrum-display').get_by_role('button',name='Fullscreen',exact=True).click();self.assertTrue(page.locator('.spectrum-display .plot-card').evaluate('(el)=>el.classList.contains("expanded")'));page.keyboard.press('Escape')
   # Wide window table; detailed mode retains denominators and full word rows.
   page.get_by_role('button',name='K-mer Distribution',exact=True).click();raw=page.locator('details[data-disclosure="Raw window table"]');self.assertFalse(raw.evaluate('(el)=>el.open'));raw.locator(':scope > summary').click();self.assertEqual(raw.locator('th:has-text("AAAA")').count(),1)
   page.get_by_label('Window table layout',exact=True).select_option('detailed');page.locator('details[data-disclosure="Raw window table"] th:has-text("Selected starts")').wait_for()
   # Histogram interval selects actual elements; a query filters in Worker.
   page.get_by_role('button',name='Element Statistics',exact=True).click();page.locator('#content .plot-card').first.wait_for();page.locator('details[data-disclosure="Element selection"] > summary').click();page.get_by_label('Find object ID',exact=True).fill('gene0');page.get_by_label('Find object ID',exact=True).press('Tab');detail=page.locator('details[data-disclosure="Individual objects"]');detail.locator(':scope > summary').click();detail.locator('tbody tr').first.wait_for();self.assertTrue(all('gene0' in t for t in detail.locator('tbody td:first-child').all_text_contents()))
   # Actual touch input: vertical scroll through a canvas remains native.
   page.get_by_role('button',name='K-mer Distribution',exact=True).click();canvas=page.locator('#content canvas').first;canvas.scroll_into_view_if_needed();box=canvas.bounding_box();session=page.context.new_cdp_session(page)
   before=page.evaluate('scrollY');x=box['x']+box['width']/2;y=min(650,box['y']+box['height']*.8)
   session.send('Input.dispatchTouchEvent',dict(type='touchStart',touchPoints=[dict(x=x,y=y)]))
   for step in range(1,7):session.send('Input.dispatchTouchEvent',dict(type='touchMove',touchPoints=[dict(x=x,y=y-step*25)]))
   session.send('Input.dispatchTouchEvent',dict(type='touchEnd',touchPoints=[]));page.wait_for_timeout(200)
   self.assertGreater(page.evaluate('scrollY'),before)
   # Horizontal touch after zoom pans the plot without scrolling the page.
   card=page.locator('#content .plot-card').first;card.get_by_role('button',name='Zoom +',exact=True).click();canvas=card.locator('canvas');canvas.scroll_into_view_if_needed();box=canvas.bounding_box();before_view=json.loads(canvas.get_attribute('data-viewport'));scroll=page.evaluate('scrollY');x=box['x']+box['width']*.55;y=box['y']+box['height']*.5
   session.send('Input.dispatchTouchEvent',dict(type='touchStart',touchPoints=[dict(x=x,y=y)]))
   for step in range(1,7):session.send('Input.dispatchTouchEvent',dict(type='touchMove',touchPoints=[dict(x=x-step*12,y=y+1)]))
   session.send('Input.dispatchTouchEvent',dict(type='touchEnd',touchPoints=[]));page.wait_for_timeout(100)
   after_view=json.loads(canvas.get_attribute('data-viewport'));self.assertNotEqual(before_view,after_view);self.assertLessEqual(abs(page.evaluate('scrollY')-scroll),3)
   # A two-finger pinch changes the plot span; cancellation leaves it usable.
   x=box['x']+box['width']*.55;points=[dict(x=x-25,y=y,id=1),dict(x=x+25,y=y,id=2)]
   session.send('Input.dispatchTouchEvent',dict(type='touchStart',touchPoints=points))
   for step in range(1,5):session.send('Input.dispatchTouchEvent',dict(type='touchMove',touchPoints=[dict(x=x-25-step*8,y=y,id=1),dict(x=x+25+step*8,y=y,id=2)]))
   session.send('Input.dispatchTouchEvent',dict(type='touchCancel',touchPoints=[]));page.wait_for_timeout(100)
   pinched=json.loads(canvas.get_attribute('data-viewport'));self.assertLess(pinched[1]-pinched[0],after_view[1]-after_view[0]);card.get_by_role('button',name='Reset',exact=True).click()

   self.assertEqual(errors,[])
   browser.close()
  (OUTPUT/'layout-results.json').write_text(json.dumps(dict(synthetic=True,observations=observations,passed=True),indent=2)+'\n')

if __name__=='__main__':unittest.main()
