"""Offline end-to-end tests of local samples and the shared Explorer library."""
import tempfile
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
V2 = (ROOT/'explorer/v2.html').as_uri()
FASTA = '>chr1 chromosome 1\nAAAAAAAAAA\n>s scaffold 1\nACGTACGTAC\n>c contig 1\nTTTTTTTTTT\n>z mitochondrion\nAAAA\n>unknown\nCCC'
GFF = ('chr1\tx\tgene\t1\t4\t.\t+\t.\tID=a;Name=Alpha;gene_biotype=protein_coding\n'
       'chr1\tx\tgene\t3\t10\t.\t-\t.\tID=b;Name=Beta\n'
       's\tx\tgene\t1\t9\t.\t+\t.\tID=c;Name=Scaf\n')


class Samples(unittest.TestCase):
    def test_workflow(self):
        with tempfile.TemporaryDirectory() as profile, sync_playwright() as pw:
            def launch():
                browser = pw.chromium.launch_persistent_context(profile)
                browser.set_offline(True)
                p = browser.new_page()
                p.set_default_timeout(8000)
                return browser, p

            browser, p = launch()
            p.goto((ROOT/'explorer/index.html').as_uri())
            p.evaluate("""async ([seq,gff])=>{
              const c=KmeromicsExplorer.client;
              const d=await c.call('load',{kind:'local',file:new File([seq],'genes.fa'),persist:true});
              await c.call('annotate',{sourceId:d.id,files:[new File([gff],'genes.gff3')],options:{}});
            }""", [FASTA,GFF])
            browser.close()
            browser,p=launch()
            p.goto(V2)
            def button(text):
                p.get_by_role('button',name=text,exact=True).first.click()
            def section(value):
                p.locator('[aria-label="Element type"]').select_option(value)
                p.wait_for_url('**/'+value)
                p.locator('.km-metrics').wait_for()
            def module(value):
                p.locator('[aria-label="Module"]').select_option(value)
                p.wait_for_url('**/'+value if value else '**/sequences')
            def selected(n):
                self.assertEqual(p.locator('.km-metrics strong').nth(1).inner_text(),str(n))
            def save(name):
                p.locator('dialog input').first.fill(name)
                button('Save sample')
                p.locator('#workspace h1').filter(has_text=name).wait_for()
            def create(name):
                button('Create sample')
                save(name)
            def preset(value):
                module('type')
                button('Uncheck all')
                for item in (['Nuclear chromosomes','Scaffolds'] if value=='both' else [value]):
                    p.get_by_role('checkbox',name=item,exact=True).check()
                button('Apply filter')
                module('')
            def goto(value):
                p.evaluate('v=>location.hash=v',value)
                p.wait_for_url('**#'+value)
            button('Open')
            section('sequences')
            selected(5)
            preset('Nuclear chromosomes')
            selected(1)
            section('genes')
            selected(2)
            create('Nuclear')
            p.go_back()
            module('length')
            p.locator('[aria-label="Min bp"]').fill('5')
            button('Apply filter')
            p.locator('[aria-label="Module"]').select_option('')
            selected(1)
            section('sequences')
            selected(1)
            preset('Scaffolds')
            section('genes')
            module('length')
            self.assertEqual(p.locator('[aria-label="Min bp"]').input_value(),'5')
            p.locator('[aria-label="Module"]').select_option('')
            p.wait_for_url('**/genes')
            selected(1)
            self.assertIn('Scaf',p.locator('.km-table').inner_text())
            create('Scaffold')
            p.go_back()
            section('sequences')
            preset('both')
            section('genes')
            selected(2)
            create('Long genes')
            p.go_back()
            section('sequences')
            module('individual')
            button('Select none')
            selected(0)
            module('')
            section('genes')
            selected(0)
            create('Empty')
            heads=p.evaluate('KM.list()')
            ids={h['name']:h['id'] for h in heads}
            for name,count in [('Union',3),('Intersection',1),('Difference',1)]:
                goto('samples')
                p.locator('summary',has_text='Set operations').click()
                for label,value in [('Sample A',ids['Nuclear']),('Sample B',ids['Long genes']),('Operation',name)]:
                    p.locator(f'select[aria-label="{label}"]').select_option(value)
                button('Create result')
                save(name)
                self.assertEqual(p.locator('.km-metrics strong').first.inner_text(),str(count))
            button('Duplicate')
            save('Copy')
            button('Rename')
            save('Renamed')
            button('Edit')
            p.locator('.km-table input:checked').first.uncheck()
            button('Save new version')
            save('Edited')
            self.assertEqual(p.locator('.km-metrics strong').first.inner_text(),'0')
            with p.expect_download() as download:
                button('Export element list')
            self.assertIn('zero-based half-open',download.value.path().read_text())
            p.locator('[aria-label="Version"]').select_option('1')
            p.locator('#workspace h1',has_text='Copy').wait_for()
            self.assertEqual(p.locator('.km-metrics strong').first.inner_text(),'1')
            goto('genomes')
            p.evaluate('''async()=>KmeromicsExplorer.load({kind:'local',
              name:'Other assembly',file:new File(['>another chromosome 3\\nAGCT'],'other.fa')}).then(d=>d.id)''')
            section('sequences')
            create('Second genome sequences')
            browser.close()
            browser,p=launch()
            p.goto(V2+'#comparison')
            p.locator('.km-picks').wait_for()
            for name in ['Nuclear','Scaffold','Empty','Second genome sequences']:
                p.locator('label',has_text=name).filter(has=p.locator('input[type=checkbox]')).first.check()
            button('Compare samples')
            p.locator('.km-list article').nth(3).wait_for()
            self.assertEqual(p.locator('.km-list article').count(),4)
            for width in (360,390,430,768,1024,1440):
                p.set_viewport_size({'width':width,'height':810})
                self.assertTrue(p.evaluate('document.documentElement.scrollWidth<=innerWidth'))
            browser.close()

    def test_many_references(self):
        with sync_playwright() as pw:
            b=pw.chromium.launch()
            p=b.new_page(viewport={'width':390,'height':840})
            p.goto(V2)
            p.evaluate("""async()=>KmeromicsExplorer.load({kind:'local',
              file:new File([Array.from({length:10000},(_,i)=>'>s'+i+' scaffold '+i+'\\nACGT\\n').join('')],'many.fna')}).then(d=>d.records.length)""")
            p.locator('[aria-label="Element type"]').select_option('sequences')
            p.locator('.km-table').wait_for()
            self.assertEqual(p.locator('tbody tr').count(),25)
            p.get_by_text('Clear group',exact=True).click()
            self.assertEqual(p.locator('.km-metrics strong').nth(1).inner_text(),'0')
            p.get_by_text('Select group',exact=True).click()
            self.assertEqual(p.locator('.km-metrics strong').nth(1).inner_text(),'10,000')
            p.get_by_text('Next',exact=True).click()
            p.locator('.km-table input').first.uncheck()
            self.assertIn('26–50',p.locator('.km-table').inner_text())
            self.assertEqual(p.locator('.km-metrics strong').nth(1).inner_text(),'9,999')
            self.assertTrue(p.evaluate('document.documentElement.scrollWidth<=innerWidth'))
            b.close()


if __name__=='__main__':
    unittest.main()
