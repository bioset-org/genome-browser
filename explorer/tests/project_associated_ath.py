"""Collect projection rows and WASM results for check_associated_ath.py."""

from playwright.sync_api import sync_playwright
from pathlib import Path
import json, time, sys

profile, folder = map(Path, sys.argv[1:])
if not (profile / "Default").is_dir():
    raise SystemExit(
        "Provide a copy of an offline Chromium test profile with one saved TAIR10.1 genome"
    )
folder.mkdir(exist_ok=False)
with sync_playwright() as pw:
    b = pw.chromium.launch_persistent_context(profile, offline=True)
    p = b.new_page()
    p.goto(Path("explorer/v2.html").resolve().as_uri())

    p.evaluate(
        """async()=>{window.c=KmeromicsExplorer.client;const list=(await c.call("libraryList",{})).genomes;if(list.length!==1)throw Error("Expected one genome");const g=list[0];window.d=await c.call("load",{kind:"saved",id:g.id});if(d.records.length!==7||!d.annotationFiles.some(a=>a.sha256.startsWith("d6a3aa3c00df97cf")))throw Error("Expected original TAIR10.1 annotation")}"""
    )
    for kind in "transcripts exons introns cds utr5 utr3 transcripts".split():
        t = time.time()
        data = p.evaluate(
            """async kind=>{const {rows,metrics,issues}=await c.call('geneCatalog',{kind,id:d.id},{progress:v=>console.log(v.record||v.phase)});window.rows=rows;return {kind,n:rows.length,bp:rows.reduce((a,b)=>a+b.length,0),unknown:rows.filter(r=>r.length==null).length,derived:rows.filter(r=>r.evidence==='Reconstructed').length,metrics,issues}}""",
            kind,
        )
        data["seconds"] = time.time() - t
        print(json.dumps(data), flush=True)
        with open(folder / (kind + ".jsonl"), "w") as out:
            for i in range(0, data["n"], 10000):
                out.write(
                    p.evaluate(
                        """i=>rows.slice(i,i+10000).map(o=>JSON.stringify([o.reference,o.id,o.strand,o.segments,o.parentTranscript,o.phases,o.evidence])).join("\\n")""",
                        i,
                    )
                    + "\n"
                )
        spec = p.evaluate(
            """async kind=>{const members=['+','-'].flatMap(s=>rows.filter(o=>o.segments.length&&o.strand===s).slice(0,100));return await c.call('sampleSpectrum',{selection:{sourceId:d.id,reference:d.referenceFingerprint,assembly:d.assembly,fingerprint:d.fingerprint,kind,members},k:2,orientation:'feature',token:'test'})}""",
            kind,
        )
        json.dump(spec, open(folder / (kind + ".spec"), "w"))
        if kind == "cds":
            totals = p.evaluate(
                """async()=>{const spec=await c.call('sampleSpectrum',{selection:{sourceId:d.id,reference:d.referenceFingerprint,assembly:d.assembly,fingerprint:d.fingerprint,kind:'cds',members:rows},k:2,orientation:'feature',token:'full'});return spec.rows.map(r=>r.join('\\t'))}"""
            )
            (folder / "fullCDS31.json").write_text(json.dumps(totals))
    b.close()
