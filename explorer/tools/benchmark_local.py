#!/usr/bin/env python3
"""Opt-in local Chromium benchmark. Synthetic DNA by default; never reads research inputs implicitly."""
import argparse,gzip,http.server,json,os,random,tempfile,threading,time
from functools import partial
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser(description=__doc__)
p.add_argument('--sizes',default='1000000,10000000,30000000,120000000,250000000')
p.add_argument('--synthetic-input',action='store_true',help='Explicitly label a generated file supplied with --fasta as synthetic')
p.add_argument('--fasta',type=Path,help='Explicit owner-selected real FASTA/FASTA.gz; no default server paths')
p.add_argument('--annotation',type=Path)
p.add_argument('--compare-annotation-streaming',action='store_true')
p.add_argument('--output',type=Path,required=True)
p.add_argument('--repeats',type=int,default=2)
p.add_argument('--k',default='4,8,10,12')
a=p.parse_args()
if a.output.resolve().is_relative_to(ROOT):p.error('Write generated measurements outside Git, then review summaries before committing')
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
s=http.server.ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(ROOT)));threading.Thread(target=s.serve_forever,daemon=True).start()
report={'synthetic':True if a.fasta is None or a.synthetic_input else None,'input_kind':'synthetic' if a.fasta is None or a.synthetic_input else 'owner_supplied_unverified','physical_android':False,'sizes':[],'repeats':a.repeats,'k':list(map(int,a.k.split(','))),'memory_note':'wasm_heap_bytes is measured WebAssembly linear memory, not total process RSS or Android RAM. No total-memory claim.'}
try:
 with tempfile.TemporaryDirectory(prefix='explorer-local-benchmark-') as tmp,sync_playwright() as pw:
  browser=pw.chromium.launch(args=['--no-sandbox']);page=browser.new_page();page.set_default_timeout(120000)
  for size in ([0] if a.fasta else map(int,a.sizes.split(','))):
   if a.fasta:input_path=a.fasta.resolve()
   else:
    input_path=Path(tmp)/f'synthetic-{size}.fa.gz';rng=random.Random(801);chunk=bytes(rng.choice(b'ACGT') for _ in range(65536))
    with gzip.open(input_path,'wb',compresslevel=1) as out:
     out.write(b'>synthetic explicit artificial DNA\n')
     for start in range(0,size,len(chunk)):out.write(chunk[:min(len(chunk),size-start)])
     out.write(b'\n')
   page.goto(f'http://127.0.0.1:{s.server_port}/explorer/index.html');page.locator('#fasta-file').set_input_files(str(input_path))
   result=page.evaluate('''async args=>{
    const c=KmeromicsExplorer.client,file=document.querySelector('#fasta-file').files[0],rows=[];
    let at=performance.now();const streaming=await c.call('load',{kind:'local',file,assembly:'benchmark-streaming'}),streamImport=performance.now()-at;
    at=performance.now();const prepared=await c.call('load',{kind:'local',persist:true,file,assembly:'benchmark-prepared'}),preparedImport=performance.now()-at;
    for(const [mode,source]of [['streaming',streaming],['prepared',prepared]])for(const k of args.k)for(let repeat=0;repeat<args.repeats;repeat++){
      const ctx=Explorer.newContext(source);ctx.records=source.records.map(r=>r.key);ctx.k=k;ctx.memoryMiB=448;
      at=performance.now();const r=await c.call('run',{context:ctx,module:'spectrum'});rows.push({mode,k,repeat,request_ms:performance.now()-at,worker:r.metadata.timings,pooled:r.pooled,wasm_heap_bytes:r.metadata.wasm_heap_bytes});await c.call('drop',{id:r.id});
    }
    const reopened=await c.call('load',{kind:'saved',id:prepared.localId});
    const context=Explorer.newContext(reopened);context.records=reopened.records.map(r=>r.key);context.k=4;context.words=['AAAA','ACGT'];context.memoryMiB=448;context.window=Math.max(1,Math.ceil(reopened.records[0].length/100));context.step=context.window;
    const modules=[];for(const module of ['distribution','search']){at=performance.now();const r=await c.call('run',{context,module});modules.push({module,request_ms:performance.now()-at,timings:r.metadata.timings});await c.call('drop',{id:r.id})}
    return {streaming_import_ms:streamImport,streaming_import:streaming.diagnostics,prepared_import_ms:preparedImport,prepared_import:prepared.diagnostics,source_file_bytes:file.size,prepared_bytes:prepared.localBytes,records:prepared.records,fingerprint:prepared.fingerprint,localId:prepared.localId,sourceId:prepared.id,streamingSourceId:streaming.id,rows,modules};
   }''',{'k':report['k'],'repeats':a.repeats})
   if a.annotation:
    page.evaluate('''()=>{const i=document.createElement('input');i.type='file';i.id='benchmark-annotation';document.body.append(i)}''');page.locator('#benchmark-annotation').set_input_files(str(a.annotation.resolve()))
    if a.compare_annotation_streaming:
     result['legacy_annotation']=page.evaluate('''async id=>{const at=performance.now();return KmeromicsExplorer.client.call('annotate',{sourceId:id,files:[document.querySelector('#benchmark-annotation').files[0]],options:{annotationMiB:64}}).then(r=>({passed:true,elapsed_ms:performance.now()-at}),e=>({passed:false,error:e.message,elapsed_ms:performance.now()-at}))}''',result['streamingSourceId'])
    result['annotation']=page.evaluate('''async id=>{const t=performance.now(),r=await KmeromicsExplorer.client.call('annotate',{sourceId:id,files:[document.querySelector('#benchmark-annotation').files[0]],options:{annotationMiB:128}});return {request_ms:performance.now()-t,stored_bytes:r.stored_bytes,peak_staged_text_bytes:r.peak_staged_text_bytes,peak_simultaneous_logical_payload_bytes:r.peak_simultaneous_logical_payload_bytes,estimate:r.estimated_chromosome_workspace_bytes,timings:r.timings,files:r.files}}''',result['sourceId'])
   page.evaluate('id=>KmeromicsExplorer.client.call("libraryDelete",{id})',result['localId'])
   report['sizes'].append(result);a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(report,indent=2)+'\n');print(json.dumps({'completed_bases':sum(r['length']for r in result['records']),'stored_bytes':result['prepared_bytes'],'import_ms':round(result['prepared_import_ms'])}),flush=True)
   if not a.fasta:input_path.unlink()
  browser.close()
finally:s.shutdown();s.server_close()
