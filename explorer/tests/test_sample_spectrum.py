"""Pooled spectra over exact sample revisions, including offline library fallback."""
import unittest
from pathlib import Path
from playwright.sync_api import sync_playwright

URL = (Path(__file__).resolve().parents[1]/"v2.html").as_uri()


class SampleSpectrum(unittest.TestCase):
    def test_all_lengths_and_missing_source(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            p = browser.new_page()
            p.context.set_offline(True)
            p.goto(URL)
            results = p.evaluate(r"""async()=>{
              const c=KmeromicsExplorer.client;
              const file=new File([">first\nTTTTTTTTTTTTTrTTTT\n>second\ntttttttttttt\n"],"t.fa");
              const d=await c.call("load",{kind:"local",file});
              const save=reference=>KM.publish(KM.snapshot("Runs","",{
                kind:"sequences",members:KM.sequences(d),reference,assembly:d.assembly,fingerprint:d.fingerprint}));
              const {id,version}=await save(d.referenceFingerprint);
              const runs=[];
              for(let k=1;k<=12;k++){
                const args={id,version,k,orientation:"reference",token:String(k)};
                const {metadata:m}=await c.call("sampleSpectrum",args);
                const [last]=await c.call("samplePage",{token:args.token,offset:4**k-1});
                runs.push([m.starts,m.detected,m.absent,last]);
              }
              const other=await save("wrong reference");
              let error;
              try{
                await c.call("sampleSpectrum",{id:other.id,version:1,k:2,orientation:"reference",token:"bad"});
              }catch(e){error=e.message}
              return {runs,error};
            }""")
            self.assertIn("Matching genome unavailable", results["error"])
            for k, row in enumerate(results["runs"], 1):
                starts = sum(max(0, n-k+1) for n in (13, 4, 12))
                self.assertEqual(row, [starts, 1, 4**k-1, ["T"*k, starts, 1]])
            browser.close()

    def test_sample_module(self):
        with sync_playwright() as pw:
            browser = pw.chromium.launch()
            p = browser.new_page(viewport={"width": 360, "height": 800})
            p.context.set_offline(True)
            p.set_default_timeout(10000)
            p.goto(URL)
            errors = []
            p.on("pageerror", lambda e: errors.append(str(e)))
            ids = p.evaluate(r"""async()=>{
              const c=KmeromicsExplorer.client;
              const file=new File([">a\nAaCGNCRT\n>b\nGG\n>unselected\nTTTTTT\n"],"test.fa");
              const d=await c.call("load",{kind:"local",persist:true,file});
              const seq=KM.sequences(d), record=seq[0].key;
              const save=(kind,members,name)=>KM.publish(KM.snapshot(name,"",{
                kind,members,assembly:d.assembly,genome:d.name,reference:d.referenceFingerprint,fingerprint:d.fingerprint}));
              const a=await save("sequences",seq.slice(0,2),"Two");
              await KM.publish({...a,members:seq.slice(2)});
              const g=await save("genes",[
                {record,start:0,end:3,length:3,strand:"+"},
                {record,start:1,end:4,length:3,strand:"-"},
                {record,start:0,end:4,length:4,strand:".",segments:[[0,2],[2,4]]}
              ],"Overlap");
              const empty=await save("genes",[],"Empty");
              return [a.id,g.id,empty.id];
            }""")
            p.reload()
            p.evaluate("id=>location.hash='kmers/'+id+'/1'",ids[0])
            w = p.locator("#workspace")
            sample = w.locator('[aria-label=Sample]')
            k = w.locator('[aria-label=k]')
            strand = w.locator('[aria-label=Orientation]')
            run = w.get_by_role("button",name="Calculate spectrum")
            k.select_option("2")
            self.assertTrue(strand.evaluate("e=>e.options[1].disabled"))
            p.evaluate("""()=>{
              const c=KmeromicsExplorer.client, request=c.request.bind(c);
              window.runs=[];
              c.request=(m,a,o)=>{
                const r=request(m,a,o);
                if(m==="sampleSpectrum") r.promise.then(v=>runs.push({...v,token:a.token}));
                return r;
              };
            }""")
            def check(expected, skipped=0):
                run.click()
                w.locator("table tbody tr").first.wait_for()
                data=p.evaluate("runs.at(-1)")
                m=data["metadata"]
                self.assertEqual(m["skipped"],skipped)
                total=sum(expected.values())
                self.assertEqual(m["starts"],total)
                self.assertEqual(m["detected"],len(expected))
                self.assertEqual(m["absent"],4**m["k"]-len(expected))
                for word,count,f in data["rows"]:
                    self.assertEqual(count,expected.get(word,0))
                    self.assertEqual(f,count/total if total else None)
                return data
            a=check({"AA":1,"AC":1,"CG":1,"GG":1})
            b=check({"AA":1,"AC":1,"CG":1,"GG":1})
            self.assertNotEqual(a["token"],b["token"])
            self.assertTrue(p.evaluate("document.documentElement.scrollWidth<=innerWidth"))
            sample.select_option(ids[0]+"/2")
            check({"TT":5})
            sample.select_option(ids[1]+"/1")
            check({"AA":2,"AC":2,"CG":2})
            strand.select_option("feature")
            check({"AA":1,"AC":1,"CG":1,"GT":1},1)
            k.select_option("4")
            check({},1)
            w.get_by_role("button",name="Next").click()
            w.locator("tbody tr").first.get_by_text("ATAG").wait_for()
            self.assertEqual(w.locator("tbody tr").count(),50)
            p.evaluate("""()=>{window.showSaveFilePicker=undefined;window.files={};
              Explorer.download=async(name,data)=>files[name]=typeof data==="string"?data:await data.text()}""")
            w.get_by_role("button",name="Export full TSV").click()
            p.wait_for_function("files['kmeromics-sample-spectrum.tsv']")
            lines=p.evaluate("files['kmeromics-sample-spectrum.tsv']").splitlines()
            self.assertEqual(len(lines),258)
            self.assertEqual(lines[-1],"TTTT\t0\tNA")
            sample.select_option(ids[2]+"/1")
            self.assertTrue(run.is_disabled())
            self.assertEqual(w.locator("table").count(),0)
            self.assertFalse(errors)
            browser.close()


if __name__ == "__main__":
    unittest.main()
