"""Offline Chromium benchmark of the sample page. Requires Playwright and psutil."""
import argparse
import json
import threading
from pathlib import Path
import psutil
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
parser.add_argument("--profile", required=True, help="Disposable Chromium profile")
parser.add_argument("--inputs", nargs=2, help="TAIR10.1 FASTA.gz and GFF3.gz for a new profile")
args = parser.parse_args()
results = []
with sync_playwright() as pw:
    context = pw.chromium.launch_persistent_context(args.profile)
    context.set_offline(True)
    p = context.new_page()
    p.set_default_timeout(180000)
    p.on("pageerror", lambda e: print(e, flush=True))
    p.goto((Path(__file__).resolve().parents[1]/"v2.html").as_uri())
    if args.inputs:
        p.evaluate("""document.body.insertAdjacentHTML('beforeend','<input id=bench type=file multiple>')""")
        p.locator("#bench").set_input_files(args.inputs)
    heads = p.evaluate("""async()=>{
      const c=KmeromicsExplorer.client, files=document.querySelector("#bench")?.files;
      let d;
      if(files){
        d=await c.call("load",{kind:"local",file:files[0],persist:true,assembly:"GCF_000001735.4",name:"Arabidopsis thaliana"});
        d=(await c.call("annotate",{sourceId:d.id,files:[files[1]],options:{mode:"resilient",annotationMiB:128}})).source;
      }else{
        const {genomes}=await c.call("libraryList");
        d=await c.call("load",{kind:"saved",id:genomes[0].id});
      }
      const sequences=KM.sequences(d).filter(r=>/^NC_00307[01456]\\./.test(r.id));
      const genes=(await c.call("geneCatalog",{id:d.id})).rows.filter(g=>g.evidence==="Annotated" && sequences.some(r=>r.key===g.record));
      if(sequences.length!==5 || genes.length!==33056)throw Error("Unexpected TAIR10.1 population");
      const h=[];
      for(const [kind,members] of Object.entries({sequences,genes})){
        const s=await KM.publish(KM.snapshot(kind,"",{genome:d.name,assembly:d.assembly,reference:d.referenceFingerprint,fingerprint:d.fingerprint,kind,members}));
        h.push(s.id+"/"+s.version);
      }
      return h;
    }""")
    context.close()
    for index, head in enumerate(heads):
        for k in [1,2,4,6,8,10,12]:
            # A new browser per run avoids retaining a preceding k12 WASM heap.
            context = pw.chromium.launch_persistent_context(args.profile)
            context.set_offline(True)
            p = context.pages[0]
            p.goto((Path(__file__).resolve().parents[1]/"v2.html").as_uri()+"#kmers/"+head)
            p.locator('#workspace select[aria-label=Sample]').wait_for()
            if index:
                p.locator('#workspace select[aria-label=Orientation]').select_option('feature')
            renderers=[r for r in psutil.Process().children(recursive=True) if '--type=renderer' in r.cmdline()]
            assert renderers
            # Test-only hook: checksum the live buffer AFTER the timed interval.
            p.evaluate("""() => {
              const app=KmeromicsExplorer;
              app.client.worker.terminate();
              ExplorerWorkerSource=ExplorerWorkerSource.replace('switch (method) {',`switch (method) {
                case "sampleDigest": {
                  const {job}=Explorer.liveSpectrum(args.token);
                  return new Explorer.SHA256().update(job.m.HEAPU8.subarray(job.countsPtr,job.countsPtr+job.size*8)).digest();
                }`);
              app.client.start();
              const call=app.client.request.bind(app.client);
              app.client.request=(method,args,opts)=>{
                const r=call(method,args,opts);
                if(method==="sampleSpectrum")r.promise.then(v=>{window.meta=v.metadata;window.job=args.token;window.ready=performance.now(); requestAnimationFrame(()=>requestAnimationFrame(()=>window.paintEnd=performance.now()))});
                return r;
              };
            }""")
            p.locator('#workspace select[aria-label=k]').select_option(str(k))
            stop=threading.Event()
            samples=[]
            def monitor():
                while not stop.is_set():
                    samples.append(sum(r.memory_info().rss for r in renderers if r.is_running()))
                    stop.wait(.01)
            thread=threading.Thread(target=monitor,daemon=True)
            thread.start()
            p.evaluate("""()=>{window.meta=null;window.begin=performance.now();document.querySelector('#workspace button.primary').click()}""")
            p.wait_for_function("window.paintEnd || document.querySelector('.km-error').textContent",timeout=180000)
            data=p.evaluate("""async()=>{
              if(!window.meta)throw Error(document.querySelector('.km-error').textContent);

              return {...meta,display_ms:paintEnd-ready,wall_ms:paintEnd-begin}
            }""")
            stop.set()
            thread.join()
            data.update(peak_renderer_rss=max(samples),initial_renderer_rss=samples[0])
            data["sha256"]=p.evaluate("KmeromicsExplorer.client.call('sampleDigest',{token:job})")
            results.append(data)
            print(data["kind"], k, data["starts"], data["detected"],data["wall_ms"],flush=True)
            args.output.write_text(json.dumps(results,indent=2)+"\n")
            context.close()
