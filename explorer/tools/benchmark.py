#!/usr/bin/env python3
"""Opt-in real-browser measurements; never starts a scientific map build.

Requires Playwright and Chromium on the measuring workstation. Measurements
are real observations of the supplied input, not estimates for other genomes.
"""
import argparse
import json
import platform
import subprocess
import time
from pathlib import Path
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]

def main():
    p = argparse.ArgumentParser(description=__doc__)
    source = p.add_mutually_exclusive_group(required=True)
    source.add_argument('--fasta', type=Path)
    source.add_argument('--folder', type=Path)
    source.add_argument('--url', help='Static Compact Schema 2 package URL')
    p.add_argument('--assembly', help='Exact local reference assembly/version')
    p.add_argument('--name', help='Local dataset display name')
    p.add_argument('--annotation', type=Path, action='append', default=[])
    p.add_argument('--record', action='append', default=[])
    p.add_argument('--start', type=int, default=0)
    p.add_argument('--end', type=int)
    p.add_argument('--expression', default='ALL')
    p.add_argument('--synthetic', action='store_true', help='Explicitly label synthetic input')
    p.add_argument('--repeats', type=int, default=3)
    p.add_argument('--k', type=int, nargs='+', default=[4, 6, 8, 10, 12])
    p.add_argument('--memory-mib', type=int, default=448)
    p.add_argument('--output', type=Path, required=True)
    args = p.parse_args()
    if args.repeats < 2:
        p.error('At least two repeats are required')
    subprocess.run(['python', str(ROOT/'explorer/tools/build.py')], check=True)
    report = dict(synthetic=args.synthetic, measured_utc=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()), platform=platform.platform(), repeats=args.repeats, operations=[], memory_note='WASM linear heap is observed. It is not browser RSS or a reliable JS heap measurement. No RSS estimate is substituted.', scope=vars(args).copy())
    with sync_playwright() as pw:
        browser = pw.chromium.launch(headless=True, executable_path=pw.chromium.executable_path, args=['--no-sandbox'])
        report['browser'] = browser.version
        page = browser.new_page(viewport=dict(width=1280, height=850))
        page.goto((ROOT/'explorer/index.html').as_uri())
        page.evaluate('window.__heartbeat=[];let last=performance.now();setInterval(()=>{const now=performance.now();__heartbeat.push(now-last);last=now},20)')
        begin = time.perf_counter()
        if args.fasta:
            if args.assembly:
                page.locator('#assembly').fill(args.assembly)
            if args.name:
                page.locator('#local-name').fill(args.name)
            page.locator('#fasta-file').set_input_files(str(args.fasta.resolve()))
            page.locator('#load-fasta').click()
        elif args.folder:
            page.locator('#package-folder').set_input_files(str(args.folder.resolve()))
        else:
            page.locator('#package-url').fill(args.url)
            page.locator('#load-http').click()
        page.wait_for_function("window.KmeromicsExplorer?.state.context != null || document.querySelector('#status').style.color !== ''", timeout=0)
        if not page.evaluate('KmeromicsExplorer.state.context != null'):
            raise RuntimeError(page.locator('#context-state').inner_text())
        report['initial_load_ms'] = (time.perf_counter()-begin)*1000
        if args.annotation:
            page.locator('details[data-disclosure="Optional gene and repeat annotation"] > summary').click()
            page.locator('#annotation-files').set_input_files([str(f.resolve()) for f in args.annotation])
            page.get_by_role('button', name='Import annotations', exact=True).click()
            page.wait_for_function("document.querySelector('#status').textContent.startsWith('Imported') || document.querySelector('#status').style.color !== ''", timeout=0)
        settings = dict(records=args.record, rangeStart=args.start, rangeEnd=args.end, expression=args.expression, memoryMiB=args.memory_mib)
        report['source'] = page.evaluate('KmeromicsExplorer.state.sources.values().next().value')
        for k in args.k:
            for repeat in range(args.repeats):
                for module in ['mask', 'spectrum', 'distribution', 'search']:
                    result = page.evaluate('''async ({settings,k,module,repeat})=>{
                        const {state,client}=KmeromicsExplorer,c=structuredClone(state.context);
                        for(const [key,value]of Object.entries(settings))if(key!=='records')c[key]=value;
                        c.records=settings.records.length?settings.records:state.context.records;
                        c.k=k;c.words=['A'.repeat(k)];c.window=10000;c.step=10000;c.module.search.query='ACGTACGT';
                        const t=performance.now();let r;
                        try{
                            r=await client.call('run',{context:c,module});
                            const total=performance.now()-t,at=performance.now();
                            const cached=await client.call('run',{context:c,module});
                            const row={k,repeat,module,wall_ms:total,cache_wall_ms:performance.now()-at,cache_hit:cached.cacheHit,metadata:r.metadata,stats:r.pooled,window_count:r.windowCount,matches:r.matchTotal,masks:r.masks};
                            await client.call('drop',{id:r.id});return row;
                        }catch(e){return {k,repeat,module,error:e.message};}
                    }''', dict(settings=settings,k=k,module=module,repeat=repeat))
                    report['operations'].append(result)
                    print(json.dumps({key:result.get(key) for key in ['k','repeat','module','wall_ms','error']}), flush=True)
                    args.output.parent.mkdir(parents=True,exist_ok=True)
                    args.output.write_text(json.dumps(report,indent=2,default=str)+'\n')
        report['main_thread_timer_ms'] = page.evaluate('({samples:__heartbeat.length,max:Math.max(...__heartbeat),mean:__heartbeat.reduce((a,b)=>a+b,0)/__heartbeat.length})')
        browser.close()
    args.output.write_text(json.dumps(report,indent=2,default=str)+'\n')

if __name__ == '__main__':
    main()
