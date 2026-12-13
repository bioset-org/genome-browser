"""Genome-scoped annotation UI, independent of the analytical workspace."""
import unittest
from pathlib import Path

from playwright.sync_api import sync_playwright

URL = (Path(__file__).resolve().parents[1] / "v2.html").as_uri()
DNA = b">chr1\nACGTACGT\n"
GENE = b"chr1\tx\tgene\t1\t6\t.\t+\t.\tID=gene1;Name=First\n"


class GenomeAnnotations(unittest.TestCase):
    def test_legacy_gene_projection(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page()
            page.context.set_offline(True)
            # Model an older immutable shard containing just the attribute pointer.
            page.add_init_script("""let bundle;
            Object.defineProperty(globalThis, 'ExplorerWorkerSource', {
              get(){return bundle},
              set(v){bundle=v.replace('geneView: E.geneProperties(attrs)', 'geneView: undefined')}
            })""")
            page.goto(URL)
            results = page.evaluate(r"""async () => {
              const c = KmeromicsExplorer.client;
              const file = new File(['>chr1\nACGTACGT\n'], 'test.fa');
              const gene = new File(['chr1\tx\tgene\t1\t6\t.\t+\t.\tID=g;Name=Legacy;gene_biotype=coding\n'], 'a.gff3');
              const {id} = await c.call('load', {kind:'local', file, persist:true, name:'legacy'});
              await c.call('annotate', {sourceId:id, files:[gene], options:{mode:'resilient',annotationMiB:128}});
              const first = await c.call('geneCatalog', {id});
              const second = await c.call('geneCatalog', {id});
              return [first,second];
            }""")
            first, second = results
            self.assertEqual(first["rows"], second["rows"])
            self.assertEqual(first["rows"][0]["name"], "Legacy")
            self.assertEqual(first["rows"][0]["biotype"], "coding")
            self.assertEqual(first["metrics"]["attribute_pages"], 1)
            self.assertGreater(first["metrics"]["cache_bytes_written"], 0)
            self.assertEqual(second["metrics"]["cached_shards"], 1)
            self.assertEqual(second["metrics"]["attribute_pages"], 0)
            browser.close()

    def test_genome_import(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 360, "height": 800})
            page.context.set_offline(True)
            page.set_default_timeout(10000)
            errors = []
            page.on("pageerror", lambda e: errors.append(str(e)))
            page.goto(URL)
            page.wait_for_selector("#fasta-file", state="visible")
            page.locator("#save-genome").check()
            page.locator("#fasta-file").set_input_files(
                dict(name="example.fa", mimeType="text/plain", buffer=DNA)
            )
            page.locator("#load-fasta").click()
            workspace = page.locator("#workspace")

            def button(text):
                page.get_by_role("button", name=text, exact=True).click()

            def assert_annotation_page():
                page.wait_for_url("**/annotations")
                page.locator("#annotation-files").wait_for()
                self.assertIn("#genome/", page.url)
                self.assertFalse(page.locator("#research").is_visible())
                self.assertFalse(page.locator("#navigation").is_visible())
                self.assertFalse(page.locator("#research-context").is_visible())
                self.assertEqual(page.locator("#annotation-files").count(), 1)
                self.assertTrue(page.evaluate("document.documentElement.scrollWidth <= innerWidth"))

            def upload(data):
                page.locator("#annotation-files").set_input_files(
                    dict(name="genes.gff3", mimeType="text/plain", buffer=data)
                )
                button("Import annotations")

            button("Annotations and reports")
            assert_annotation_page()
            initial = page.url
            button("Import annotations")
            workspace.get_by_text("Choose annotation files before importing").wait_for()
            upload(GENE)
            workspace.locator(".km-outcome").filter(has_text="Import completed").wait_for()
            self.assertEqual(initial, page.url)
            assert_annotation_page()
            self.assertEqual(page.locator("#content .page-head").count(), 0)
            workspace.get_by_text("Available categories", exact=False).first.click()
            workspace.locator("td", has_text="gene").first.wait_for()
            assert_annotation_page()
            page.locator(".km-area select:first-of-type").select_option("overview")
            workspace.get_by_text("1 imported object", exact=False).wait_for()
            workspace.get_by_text("Browse genes").click()
            workspace.get_by_text("First", exact=True).wait_for()
            self.assertEqual(page.evaluate("KmeromicsExplorer.state.lastOperation.method"), "geneCatalog")
            for section in ("sequences", "genes"):
                page.locator(".km-area select:first-of-type").select_option(section)
                page.wait_for_url("**/" + section)
                workspace.locator(".km-table").first.wait_for()
            workspace.get_by_text("First", exact=True).wait_for()
            metrics = page.evaluate("""async () => {
              const a=KmeromicsExplorer;
              const r=await a.client.call("geneCatalog",{id:a.state.context.sourceId});
              return r.metrics;
            }""")
            self.assertEqual(metrics["attribute_pages"], 0)
            self.assertEqual(metrics["cache_bytes_written"], 0)

            page.locator(".km-nav select").select_option("genomes")
            button("Add annotations")
            assert_annotation_page()
            page.locator("#annotation-mode").select_option("strict")
            upload(b"chr1\tx\tgene\t1\t500\t.\t+\t.\tID=outside\n")
            workspace.locator(".km-outcome").filter(has_text="Import failed").wait_for()
            assert_annotation_page()
            page.reload()
            assert_annotation_page()
            page.locator(".km-area select:first-of-type").select_option("genes")
            workspace.get_by_text("First", exact=True).wait_for()
            page.locator(".km-nav select").select_option("analysis")
            page.locator("#navigation").wait_for()
            self.assertEqual(page.locator("#annotation-files").count(), 0)
            button("K-mer Statistics")
            button("Calculate full spectrum")
            page.wait_for_function("KmeromicsExplorer.state.results.size > 0")
            self.assertFalse(errors)
            browser.close()


if __name__ == "__main__":
    unittest.main()
