#!/usr/bin/env python3
"""Opt-in annotation benchmark with CDP Worker heap samples (not Android RAM)."""
import argparse,asyncio,http.server,json,threading
from functools import partial
from pathlib import Path
from playwright.async_api import async_playwright
ROOT=Path(__file__).resolve().parents[2]
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--fasta',type=Path,required=True);p.add_argument('--annotation',type=Path,required=True);p.add_argument('--output',type=Path,required=True);p.add_argument('--synthetic-input',action='store_true');a=p.parse_args()
if a.output.resolve().is_relative_to(ROOT):p.error('Write measurements outside Git')
class Handler(http.server.SimpleHTTPRequestHandler):
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),partial(Handler,directory=str(ROOT)));threading.Thread(target=server.serve_forever,daemon=True).start()
async def main():
 async with async_playwright() as pw:
  browser=await pw.chromium.launch(args=['--no-sandbox']);page=await browser.new_page();await page.goto(f'http://127.0.0.1:{server.server_port}/explorer/index.html')
  await page.locator('#fasta-file').set_input_files(str(a.fasta.resolve()));await page.evaluate("()=>{const i=document.createElement('input');i.type='file';i.id='annotation-benchmark';document.body.append(i)}");await page.locator('#annotation-benchmark').set_input_files(str(a.annotation.resolve()))
  sources=await page.evaluate('''async()=>{const c=KmeromicsExplorer.client,f=document.querySelector('#fasta-file').files[0];return {legacy:await c.call('load',{kind:'local',file:f,assembly:'benchmark-streaming'}),modern:await c.call('load',{kind:'local',persist:true,file:f,assembly:'benchmark-prepared'})}}''')
  root=await browser.new_browser_cdp_session();targets=(await root.send('Target.getTargets'))['targetInfos'];worker=next(t for t in targets if t['type']=='worker' and t['url'].startswith('blob:'));session=(await root.send('Target.attachToTarget',{'targetId':worker['targetId'],'flatten':False}))['sessionId'];pending={};serial=0
  def response(event):
   message=json.loads(event['message']);future=pending.pop(message.get('id'),None)
   if future and not future.done():
    if 'error'in message:future.set_exception(RuntimeError(message['error']))
    else:future.set_result(message.get('result'))
  root.on('Target.receivedMessageFromTarget',response)
  async def command(method):
   nonlocal serial
   serial+=1;future=asyncio.get_running_loop().create_future();pending[serial]=future;await root.send('Target.sendMessageToTarget',{'sessionId':session,'message':json.dumps({'id':serial,'method':method})});return await asyncio.wait_for(future,10)
  rows=[]
  for mode in ['legacy','modern']:
   await command('HeapProfiler.collectGarbage');samples=[];running=True
   async def monitor():
    while running:
     try:samples.append(await command('Runtime.getHeapUsage'))
     except (asyncio.TimeoutError,RuntimeError):pass
     await asyncio.sleep(.1)
   task=asyncio.create_task(monitor())
   result=await page.evaluate('''async args=>{const c=KmeromicsExplorer.client,t=performance.now();try{const r=await c.call('annotate',{sourceId:args.id,files:[document.querySelector('#annotation-benchmark').files[0]],options:{annotationMiB:args.budget}});return {passed:true,elapsed_ms:performance.now()-t,elements:r.elements,stored_bytes:r.stored_bytes,peak_staged_text_bytes:r.peak_staged_text_bytes,peak_simultaneous_logical_payload_bytes:r.peak_simultaneous_logical_payload_bytes,model_estimate:r.estimated_chromosome_workspace_bytes,timings:r.timings,files:r.files};}catch(e){return {passed:false,error:e.message,elapsed_ms:performance.now()-t}}}''',{'id':sources[mode]['id'],'budget':64 if mode=='legacy' else 128})
   running=False;await task;rows.append({'mode':mode,'result':result,'worker_heap_peak_used_bytes':max((s['usedSize']for s in samples),default=None),'worker_heap_peak_total_bytes':max((s['totalSize']for s in samples),default=None),'worker_backing_storage_peak_bytes':max((s.get('backingStorageSize',0)for s in samples),default=None),'samples':samples})
   print(json.dumps({k:v for k,v in rows[-1].items() if k!='samples'}),flush=True)
  await page.evaluate('id=>KmeromicsExplorer.client.call("libraryDelete",{id})',sources['modern']['localId']);await browser.close()
  report={'synthetic':True if a.synthetic_input else None,'physical_android':False,'sample_interval_seconds':.1,'memory_note':'Measured Chromium V8 Worker heap. Not process RSS, total browser RAM, native decompressor/OPFS allocation or Android memory. GC requested before each trial only, not inside imports. Sampling can miss short peaks. Backing storage is reported separately and must not be blindly added to heap size.','trials':rows}
  a.output.parent.mkdir(parents=True,exist_ok=True);a.output.write_text(json.dumps(report,indent=2)+'\n')
try:asyncio.run(main())
finally:server.shutdown();server.server_close()
