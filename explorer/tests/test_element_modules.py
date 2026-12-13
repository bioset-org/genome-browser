"""Element scope, property modules and live vs frozen spectra."""
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright

V2 = (Path(__file__).resolve().parents[1] / "v2.html").as_uri()


class ElementModules(unittest.TestCase):
    def test_paged_values_and_name(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            p = browser.new_page(viewport={"width":390,"height":800})
            p.context.set_offline(True)
            p.set_default_timeout(7000)
            p.goto(V2)
            p.evaluate(r"""async()=>{
              const app=KmeromicsExplorer, c=app.client;
              const d=await c.call("load",{kind:"local",persist:true,
                file:new File([">chr1\n"+"A".repeat(200)],"types.fa")});
              const text=Array.from({length:32},(_,i)=>[
                "chr1","x","gene",1+i*4,4+i*4,".","+",".",
                "ID=g"+i+";Name=Item"+i+";gene_biotype=t"+String(i).padStart(2,"0")
              ].join("\t")).join("\n");
              await c.call("annotate",{sourceId:d.id,files:[new File([text],"types.gff3")],options:{}});
              await app.load({kind:"saved",id:(await c.call("libraryList")).genomes[0].id});
            }""")
            w = p.locator("#workspace")
            p.get_by_label("Element type",exact=True).select_option("genes")
            module = p.get_by_label("Module",exact=True)
            module.select_option("biotype")
            w.locator(".viz-mark").first.click()
            self.assertTrue(w.get_by_label("t00",exact=True).is_checked())
            w.get_by_text("Uncheck value",exact=True).click()
            self.assertFalse(w.get_by_label("t00",exact=True).is_checked())
            self.assertIn("32 selected after",w.inner_text())
            w.get_by_text("Apply filter",exact=True).click()
            self.assertIn("31 selected after",w.inner_text())
            w.get_by_text("Uncheck all",exact=True).click()
            self.assertEqual(w.locator(".km-options input").count(),24)
            w.get_by_label("t01",exact=True).check()
            w.get_by_text("Next",exact=True).click()
            w.get_by_label("t31",exact=True).check()
            w.get_by_label("Find values").fill("t01")
            self.assertTrue(w.get_by_label("t01",exact=True).is_checked())
            w.get_by_text("Apply filter",exact=True).click()
            self.assertIn("2 selected after",w.inner_text())
            module.select_option("name")
            w.get_by_label("Name or ID").fill("Item3*")
            w.get_by_text("Apply filter",exact=True).click()
            self.assertIn("1 selected after",w.inner_text())
            w.get_by_text("Clear filter",exact=True).click()
            self.assertIn("2 selected after",w.inner_text())
            browser.close()

    def test_filtered_spectrum(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            p = browser.new_page(viewport={"width":360,"height":800})
            p.context.set_offline(True)
            p.set_default_timeout(7000)
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            p.goto(V2)
            p.evaluate(r"""async()=>{
              const app=KmeromicsExplorer, c=app.client;
              const d=await c.call('load',{kind:'local',persist:true,
                file:new File(['>chr1\nAACCGGTTAAAATTTT\n>s scaffold 2\nCCCCCCCCCCCC\n'],'demo.fa')});
              const rows=[
                ['chr1',1,6,'+','A'], ['chr1',7,14,'-','B'], ['chr1',1,3,'+','A'],
                ['chr1',1,9,'+','C'],['chr1',3,14,'.','X'],['s',1,11,'-','B']
              ];
              const text=rows.map(([r,a,b,s,t],i)=>[r,'x','gene',a,b,'.',s,'.','ID=g'+i+';gene_biotype='+t].join('\t')).join('\n');
              await c.call('annotate',{sourceId:d.id,files:[new File([text],'g.gff3')],options:{}});
              await app.load({kind:'saved',id:(await c.call('libraryList')).genomes[0].id});
              const req=c.request.bind(c);
              window.runs=[];
              c.request=(method,args,opt)=>{
                const r=req(method,args,opt);
                if(method==='sampleSpectrum')r.promise.then(v=>runs.push(v));
                return r;
              };
            }""")
            w=p.locator('#workspace')
            def control(label):
                return p.locator(f'#workspace [aria-label="{label}"],.km-area [aria-label="{label}"]')
            def button(label):
                w.get_by_role('button',name=label,exact=True).click()
            def module(value):
                control("Module").select_option(value)
                p.wait_for_url("**/"+(value or 'genes'))
                self.assertTrue(p.evaluate('document.documentElement.scrollWidth<=innerWidth'))
            def choose(*values):
                button('Uncheck all')
                for value in values:
                    w.get_by_role('checkbox',name=value,exact=True).check()
                button('Apply filter')
            def run():
                button("Calculate spectrum")
                w.locator("tbody tr").first.wait_for()
                return p.evaluate("runs.at(-1)")
            control('Element type').select_option('genes')
            w.locator('.km-modules').wait_for()
            self.assertEqual(w.locator('.km-property').count(),0)
            module('length')
            control('Min bp').fill('5')
            button('Apply filter')
            module('strand')
            self.assertIn('5 available',w.inner_text())
            choose('+ Forward','− Reverse')
            module('biotype')
            self.assertIn('4 available',w.inner_text())
            choose('A','B')
            self.assertIn('3 selected after',w.inner_text())
            module('length')
            self.assertEqual(control('Min bp').input_value(),'5')
            module('kmers')
            control("k").select_option("2")
            control("Orientation").select_option("feature")
            control("Element type").select_option("sequences")
            p.wait_for_url('**/sequences/kmers')
            self.assertEqual(control('k').input_value(),'2')
            self.assertEqual(control('Orientation').input_value(),'reference')
            self.assertEqual(run()['metadata']['elements'],2)
            module("type")
            choose("Nuclear chromosomes")
            module('kmers')
            self.assertEqual(w.locator("table").count(),0)
            self.assertEqual(run()['metadata']['elements'],1)
            control("Element type").select_option("genes")
            p.wait_for_url('**/genes/kmers')
            self.assertEqual(w.locator("table").count(),0)
            self.assertEqual(control('Orientation').input_value(),'feature')
            live=run()
            self.assertEqual(live['metadata']['elements'],2)
            self.assertEqual(live['metadata']['starts'],12)
            self.assertEqual(p.evaluate("KM.list()"),[])
            module('')
            with p.expect_download() as dl:
                button('Export element list')
            self.assertEqual(len(dl.value.path().read_text().splitlines()),4)
            button('Create sample')
            p.locator('dialog input').first.fill('Frozen')
            p.get_by_role('button',name='Save sample').click()
            w.get_by_role("link",name="K-mers",exact=True).click()
            saved=run()
            self.assertEqual(saved['rows'],live['rows'])
            self.assertEqual(saved['metadata']['starts'],12)
            p.go_back()
            p.go_back()
            module('strand')
            choose()
            self.assertIn('0 selected after',w.inner_text())
            module('kmers')
            self.assertTrue(w.get_by_role("button",name="Calculate spectrum").is_disabled())
            self.assertEqual(w.locator("table").count(),0)
            self.assertEqual(p.evaluate("(async()=> (await KM.list())[0].stats.n)()"),2)
            self.assertFalse(errors)
            browser.close()

if __name__ == "__main__":
    unittest.main()
