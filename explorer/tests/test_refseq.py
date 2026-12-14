"""Offline fixtures for RefSeq search, streaming, persistence and recovery."""

import gzip
from pathlib import Path
import unittest
from playwright.sync_api import sync_playwright

URL = (Path(__file__).resolve().parents[1] / "v2.html").as_uri()


class RefSeq(unittest.TestCase):
    def setUp(self):
        self.pw = sync_playwright().start()
        self.addCleanup(self.pw.stop)
        self.browser = self.pw.chromium.launch()
        self.addCleanup(self.browser.close)
        self.page = self.browser.new_page(viewport={"width": 360, "height": 800})
        self.page.set_default_timeout(7000)
        self.requests = []
        self.fail = False
        self.page.context.route("https://**/*", self.serve)
        self.page.goto(URL)
        self.ui = self.page.locator(".refseq")
        self.ui.locator("summary").click()
        self.assertFalse(self.requests)

    def serve(self, route):
        req = route.request
        url = req.url
        self.assertIn(req.method, ("HEAD", "GET"))
        self.assertIsNone(req.post_data)
        self.requests.append((req.method, url))
        headers = {"Access-Control-Allow-Origin": "*"}
        if "api.ncbi.nlm.nih.gov/" in url:
            report = {
                "accession": "GCF_123456789.1",
                "assembly_info": {"assembly_name": "Demo 1"},
                "organism": {"organism_name": "Synthetic plant"},
            }
            res = {"reports": [report, dict(report, accession="GCA_123456789.1")]}
            if "taxon" in url and "page_token" not in url:
                res["next_page_token"] = "v+1"
            return route.fulfill(json=res, headers=headers)
        self.assertIn("ftp.ncbi.nlm.nih.gov/genomes/all/GCF/", url)
        if url.endswith(".gff.gz"):
            if self.fail and req.method == "GET":
                return route.fulfill(status=503, headers=headers, body="unavailable")
            content = b"chr1\tx\tgene\t1\t5\t.\t+\t.\tID=g1\n"
        else:
            self.assertTrue(url.endswith(".fna.gz"))
            content = b">chr1\nACGNT\n>chr2\nTTAAA\n"
        data = gzip.compress(content)
        route.fulfill(body=data, headers=headers)

    def button(self, label):
        return self.ui.get_by_role("button", name=label, exact=True)

    def saved(self):
        return self.page.evaluate(
            "async()=> (await KmeromicsExplorer.client.call('libraryList')).genomes"
        )

    def test_search_and_persist(self):
        p = self.page
        self.ui.get_by_label("Search RefSeq").fill("Synthetic plant")
        self.button("Search").click()
        self.button("Next assemblies").click()
        self.button("Select").click()
        self.button("Download and import").click()
        p.wait_for_url("**/overview")
        self.assertTrue(any("page_token=v%2B1" in url for _, url in self.requests))
        self.assertEqual(len(self.saved()), 1)
        m = self.saved()[0]
        self.assertEqual(m["totalLength"], 10)
        self.assertEqual(m["annotationFiles"][0]["feature_records"], 1)
        self.assertIn("GCF/123/456/789/GCF_123456789.1_Demo_1/", m["refseq"]["gff"])
        p.evaluate("location.hash='genomes'")
        self.ui.locator("summary").click()
        self.ui.get_by_label("Search RefSeq").fill("GCF_123456789.1")
        self.button("Search").click()
        self.ui.locator("article").filter(has_text="Synthetic plant").locator(
            "button"
        ).click()
        self.button("Open genome").click()
        p.wait_for_url("**/overview")
        self.assertEqual(
            sum(m == "GET" and "ftp.ncbi" in u for m, u in self.requests), 2
        )
        p.context.set_offline(True)
        p.reload()
        self.assertEqual(self.saved()[0]["id"], m["id"])

    def test_retry_only_gff(self):
        self.fail = True
        self.button("Select").first.click()
        self.button("Download and import").click()
        self.button("Import annotation").wait_for()
        self.assertEqual(len(self.saved()), 1)
        self.assertFalse(self.saved()[0]["annotationFiles"])
        self.fail = False
        self.button("Import annotation").click()
        self.page.wait_for_url("**/overview")
        self.assertEqual(
            sum(m == "GET" and u.endswith(".fna.gz") for m, u in self.requests), 1
        )
        self.assertEqual(len(self.saved()[0]["annotationFiles"]), 1)

    def test_sequence_only(self):
        self.button("Select").first.click()
        self.ui.locator("input[type=checkbox]").uncheck()
        self.assertTrue(
            self.page.evaluate("document.documentElement.scrollWidth<=innerWidth")
        )
        self.button("Download and import").click()
        self.page.wait_for_url("**/overview")
        self.assertFalse(self.saved()[0]["annotationFiles"])
        self.assertFalse(
            any(m == "GET" and u.endswith(".gff.gz") for m, u in self.requests)
        )

    def test_cancel(self):
        p = self.page
        self.button("Select").first.click()
        self.button("Download and import").wait_for()
        payload = gzip.compress(b">large\n" + b"ACGT" * 2500000)
        p.context.route(
            "**/*.fna.gz",
            lambda route: route.fulfill(
                body=payload, headers={"Access-Control-Allow-Origin": "*"}
            ),
        )
        self.button("Download and import").click()
        p.locator("#cancel").click()
        p.locator("#cancel").wait_for(state="hidden")
        self.assertFalse(self.saved())
