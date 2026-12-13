"""Touch, filtering and numerical parity checks for shared charts."""
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright

V2=(Path(__file__).resolve().parents[1]/"v2.html").as_uri()


class Charts(unittest.TestCase):
    def setUp(self):
        pw=sync_playwright().start()
        self.addCleanup(pw.stop)
        b=pw.chromium.launch()
        self.addCleanup(b.close)
        self.p=b.new_page(viewport={"width":360,"height":820},has_touch=True)
        self.p.context.set_offline(True)
        self.p.set_default_timeout(6000)
        self.errors=[]
        self.p.on("pageerror",lambda e:self.errors.append(str(e)))
        self.p.goto(V2)
        self.w=self.p.locator("#workspace")

    def tearDown(self):
        self.assertFalse(self.errors)

    def choose(self,label,key):
        self.p.locator(f'.km-area select[aria-label="{label}"], #workspace select[aria-label="{label}"]').select_option(key)

    def test_sequence_lengths(self):
        self.p.evaluate(r"""async()=>{await KmeromicsExplorer.load({kind:'local',file:new File(
          ['>a chromosome 1\nAACCGG\n>b chromosome 2\nTTTT\n>c plastid\nCG\n'],'toy.fa')})}""")
        self.choose("Element type","sequences")
        w=self.w
        marks=w.locator('.viz-mark')
        marks.first.wait_for()
        self.assertEqual(marks.count(),3)
        self.assertEqual(w.locator('.viz').count(),2)
        self.assertEqual(w.locator('th',has_text='Type').count(),0)
        self.assertEqual(w.locator('.km-table .km-row:visible').count(),0)
        marks.first.tap()
        self.assertIn("a · 6 bp",w.locator('.viz-info').first.inner_text())
        selected=w.locator('.km-metrics strong').nth(1)
        self.assertEqual(selected.inner_text(),"3")
        w.get_by_text("Exclude sequence",exact=True).tap()
        self.assertEqual(selected.inner_text(),"2")
        marks.first.tap()
        w.get_by_text("Include sequence",exact=True).tap()
        self.assertEqual(selected.inner_text(),"3")

    def test_scaffolds(self):
        self.p.evaluate(r"""async()=>{await KmeromicsExplorer.load({kind:'local',file:new File(
          [Array.from({length:10000},(_,i)=>'>s'+i+' scaffold '+i+'\n'+'A'.repeat(1+i%100)).join('\n')],'many.fa')})}""")
        self.choose("Element type","sequences")
        w=self.w
        bars=w.locator('[data-chart=histogram] .viz-mark')
        bars.first.wait_for()
        def mass():
            return bars.evaluate_all("buttons=>buttons.reduce((s,b)=>s+Number(b.dataset.value),0)")
        self.assertEqual(mass(),10000)
        self.assertLessEqual(bars.count(),100)
        w.get_by_text("Chart settings",exact=True).tap()
        self.choose("Length scale","log")
        self.choose("Histogram values","share")
        w.locator('[aria-label=Bins]').fill('12')
        w.locator('[aria-label="Display maximum bp"]').fill('50')
        w.get_by_text("Update chart",exact=True).tap()
        self.assertAlmostEqual(mass(),50)
        self.assertEqual(w.locator(".km-metrics strong").nth(1).inner_text(),"10,000")
        bars.first.tap()
        self.assertIn("1–1 bp",w.locator(".viz-info").inner_text())
        w.get_by_text("Use interval",exact=True).tap()
        self.assertEqual(w.locator(".km-metrics strong").nth(1).inner_text(),"100")
        self.assertEqual(w.locator("tbody tr").count(),25)
        self.assertTrue(self.p.evaluate("document.documentElement.scrollWidth<=innerWidth"))

    def test_spectrum(self):
        self.p.evaluate(r"""async()=>{
          const app=KmeromicsExplorer;
          await app.load({kind:'local',file:new File(['>chr1\nAACGTTACGTNCCC'],'words.fa')});
          const c=app.client,r=c.request.bind(c);
          window.calls=0;
          c.request=(m,a,o)=>{if(m==='sampleSpectrum')calls++;return r(m,a,o)};
          window.showSaveFilePicker=undefined;window.files={};
          Explorer.download=async(name,value)=>files[name]=typeof value==="string"?value:await value.text();
        }""")
        self.choose("Element type","sequences")
        self.choose("Module","kmers")
        w=self.w
        for k in range(1,5):
            self.choose('k',str(k))
            w.get_by_text("Calculate spectrum",exact=True).tap()
            w.locator("table tbody tr").first.wait_for()
            self.assertEqual(w.get_by_text("Next",exact=True).count(),int(k>=3))
            self.p.evaluate("window.files={}")
            w.get_by_text("Export full TSV",exact=True).tap()
            self.p.wait_for_function("files['kmeromics-sample-spectrum.tsv']")
            rows=[line.split('\t') for line in self.p.evaluate("files['kmeromics-sample-spectrum.tsv']").splitlines()[2:]]
            self.assertEqual(len(rows),4**k)
            table=w.locator('tbody tr').all_inner_texts()
            for tr,row in zip(table,rows):
                self.assertEqual(tr.split()[:2],row[:2])
            for mode in ['bar','line']+(['heatmap'] if k>=2 else []):
                self.choose("Spectrum view",mode)
                marks=w.locator(f'[data-chart="{mode}"] .viz-mark')
                marks.first.wait_for()
                self.assertEqual(marks.count(),4**k)
                self.assertEqual(marks.evaluate_all("es=>es.map(e=>e.dataset.value)"),[row[1] for row in rows])
                if mode=='heatmap':
                    self.assertEqual(w.locator('.viz-prefix').count(),4**(k//2))
                marks.first.tap()
                self.assertIn(rows[0][0],w.locator('.viz-info').inner_text())
                self.assertTrue(self.p.evaluate("document.documentElement.scrollWidth<=innerWidth"))
            self.choose("Displayed value","percent")
            marks.first.wait_for()
            self.assertEqual(marks.evaluate_all("es=>es.map(e=>Number(e.dataset.value))"),[100*float(row[2]) for row in rows])
            self.choose("Spectrum view","table")
            self.choose("Table order","freq-down")
            w.locator("tbody tr").first.wait_for()
            self.assertEqual(w.locator("tbody tr").first.inner_text().split()[0],max(rows,key=lambda r:int(r[1]))[0])
            self.assertEqual(self.p.evaluate("calls"),k)


if __name__=="__main__":
    unittest.main()
