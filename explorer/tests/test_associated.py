"""Offline gene-associated elements, ancestral selection and spliced WASM counts."""

import unittest
from collections import Counter
from pathlib import Path
from playwright.sync_api import sync_playwright

V2 = (Path(__file__).resolve().parents[1] / "v2.html").as_uri()
DNA = "AACCTTGGATCGGATTCCAATGGC"
ANNO = """gene 1 16 + . ID=g
mRNA 1 16 + . ID=t;Parent=g
mRNA 1 16 + . ID=iso;Parent=g
exon 1 4 + . ID=e;Parent=t,iso
exon 9 16 + . ID=e2;Parent=t
exon 13 16 + . ID=e3;Parent=iso
CDS 3 4 + 0 ID=c;Parent=t
CDS 9 12 + 1 ID=c;Parent=t
five_prime_UTR 1 2 + . ID=u;Parent=t
gene 9 24 - . ID=g2
mRNA 9 24 - . ID=rev;Parent=g2
exon 9 12 - . ID=x;Parent=rev
exon 17 24 - . ID=y;Parent=rev
CDS 11 12 - 2 ID=z;Parent=rev
CDS 17 20 - 0 ID=z;Parent=rev
gene 5 8 + . ID=nc
lnc_RNA 5 8 + . ID=n;Parent=nc
exon 5 8 + . ID=noncoding;Parent=n
mRNA 5 8 + . ID=partial;Parent=nc"""
GFF = "\n".join(
    "\t".join(["chr1", "unit", *fields[:3], ".", *fields[3:]])
    for fields in map(str.split, ANNO.splitlines())
)


class Associated(unittest.TestCase):
    def test_projection(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            page = browser.new_page(viewport={"width": 360, "height": 800})
            page.set_default_timeout(6000)
            page.context.set_offline(True)
            page.goto(V2)
            data = page.evaluate(
                """async ([dna,gff])=>{
              const app=KmeromicsExplorer,c=app.client;
              const d=await c.call("load",{kind:"local",persist:true,file:new File([">chr1\\n"+dna+"\\n>chr2\\nAAAA"],"Example.fa")});
              await c.call("annotate",{sourceId:d.id,files:[new File([gff],"example.gff3")],options:{}});
              const desc=await app.load({kind:"saved",id:(await c.call("libraryList")).genomes[0].id});
              const catalog=kind=>c.call("geneCatalog",{id:d.id,kind});
              const result={};
              for(const k of ["transcripts","exons","introns","cds","utr5","utr3"])result[k]=(await catalog(k)).rows;
              const sample=await KM.publish(KM.snapshot("CDS","",{kind:"cds",reference:d.referenceFingerprint,assembly:d.assembly,members:result.cds}));
              for(const representation of ["spliced","genomic"])
                result[representation]=await c.call("sampleSpectrum",{id:sample.id,version:1,k:2,orientation:"feature",representation,token:representation});
              result.cache=(await catalog("transcripts")).metrics.cached_shards;
              const tmp=await c.call("load",{kind:"local",assembly:"temporary",file:new File([">chr1\\n"+dna],"Temp.fa")});
              await c.call("annotate",{sourceId:tmp.id,files:[new File([gff],"temp.gff3")],options:{}});
              result.temp=(await c.call("geneCatalog",{id:tmp.id,kind:"cds"})).rows;
              for(const kind of ["transcripts","exons","introns","cds","utr5","utr3"]){
                const a={kind,members:result[kind]},b={kind,members:a.members.slice(1)};
                if(KM.combine(a,b,"Union").length!==a.members.length||
                   KM.combine(a,b,"Intersection").length!==b.members.length||
                   KM.combine(a,b,"Difference").length!==1)throw Error("Set membership: "+kind);
              }
              return result;
            }""",
                [DNA, GFF],
            )
            self.assertTrue(data["cache"])
            self.assertEqual(
                [o["phases"] for o in data["temp"]], [o["phases"] for o in data["cds"]]
            )
            self.assertEqual(len(data["transcripts"]), 5)
            self.assertEqual(len(data["exons"]), 6)
            self.assertEqual(len(data["introns"]), 3)
            self.assertEqual(
                len(next(o for o in data["exons"] if o["id"] == "e")["txKeys"]), 2
            )
            self.assertEqual(
                next(o for o in data["exons"] if o["id"] == "x")["ordinal"], ["2"]
            )
            self.assertEqual(
                next(o for o in data["transcripts"] if o["id"] == "partial")["length"],
                None,
            )
            self.assertEqual(
                {o["id"]: o["phases"] for o in data["cds"]},
                {"c": ["0", "1"], "z": ["2", "0"]},
            )
            for k in ["utr5", "utr3"]:
                self.assertEqual(len(data[k]), 2)
            self.assertEqual(
                {o["evidence"] for o in data["utr5"]}, {"Annotated", "Reconstructed"}
            )
            self.assertEqual(
                next(o for o in data["utr5"] if o["strand"] == "-")["segments"],
                [[20, 24]],
            )
            for mode, (a, b) in {
                "spliced": (DNA[2:4] + DNA[8:12], DNA[10:12] + DNA[16:20]),
                "genomic": (DNA[2:12], DNA[10:20]),
            }.items():
                words = Counter(
                    s[i : i + 2]
                    for s in [a, b.translate(str.maketrans("ACGT", "TGCA"))[::-1]]
                    for i in range(len(s) - 1)
                )
                self.assertEqual(
                    {w: n for w, n, _ in data[mode]["rows"] if n}, dict(words)
                )
            w = page.locator("#workspace")

            def visit(kind, mod=""):
                page.get_by_label("Element type", exact=True).select_option(kind)
                w.locator("h1").wait_for()
                page.get_by_label("Module", exact=True).select_option(mod)
                w.locator(".km-property" if mod else ".km-table").first.wait_for()
                self.assertTrue(
                    page.evaluate("document.documentElement.scrollWidth<=innerWidth")
                )

            def apply(label, v):
                w.get_by_label(label, exact=True).fill(v)
                w.get_by_text("Apply filter", exact=True).click()

            visit("genes", "length")
            apply("Min bp", "10")
            visit("transcripts", "name")
            self.assertIn("3 available", w.inner_text())
            apply("Name or ID", "t")
            for k, n in [
                ("exons", 2),
                ("introns", 1),
                ("cds", 1),
                ("utr5", 1),
                ("utr3", 1),
            ]:
                visit(k)
                self.assertEqual(w.locator("tbody tr").count(), n)
            visit("introns", "length")
            apply("Min bp", "100")
            visit("cds")
            self.assertEqual(w.locator("tbody tr").count(), 1)
            visit("sequences", "name")
            apply("Name or ID", "chr2")
            visit("cds")
            self.assertEqual(w.locator("tbody tr").count(), 0)
            browser.close()
