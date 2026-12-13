"""Offline K12 benchmark with a disposable profile holding the TAIR10.1 genome."""
from pathlib import Path
import argparse
import threading
import time
import json
import psutil
from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("profile")
parser.add_argument("output", type=Path)
args=parser.parse_args()
with sync_playwright() as pw:
    b=pw.chromium.launch_persistent_context(args.profile,viewport={"width":1440,"height":960})
    b.set_offline(True)
    p=b.pages[0]
    p.set_default_timeout(120000)
    p.goto((Path(__file__).resolve().parents[1]/'v2.html').as_uri())
    p.locator('#library-list').get_by_role('button',name="Open",exact=True).first.click()
    w=p.locator('#workspace')
    p.locator('[aria-label="Element type"]').select_option('sequences')
    p.locator('[aria-label="Module"]').select_option('kmers')
    w.locator('[aria-label="k"]').select_option("12")
    p.evaluate("""()=>{
      const c=KmeromicsExplorer.client,request=c.request.bind(c);
      window.operations=[];
      c.request=(m,args,o)=>{
        const start=performance.now(),q=request(m,args,o);
        q.promise.then(result=>{
          const item={method:m,order:args.order,elapsed_ms:performance.now()-start};
          if(m==='sampleSpectrum'){
            window.token=args.token;
            window.summary=result.metadata;
          }else item.rows=result.length;
          operations.push(item);
        });
        return q;
      };
    }""")
    renderers=[r for r in psutil.Process().children(recursive=True) if '--type=renderer' in r.cmdline()]
    assert renderers
    results=[]
    def test(name,action,ready):
        stop=threading.Event()
        rss=[]
        def monitor():
            while not stop.is_set():
                rss.append(sum(r.memory_info().rss for r in renderers if r.is_running()))
                stop.wait(.01)
        t=threading.Thread(target=monitor,daemon=True)
        t.start()
        start=time.monotonic()
        action()
        w.locator(ready).first.wait_for()
        p.evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))")
        elapsed=time.monotonic()-start
        stop.set()
        t.join()
        result=dict(action=name,elapsed_ms=round(elapsed*1000,1),rss_start=rss[0],peak_renderer_rss=max(rss),
                    marks=w.locator('.viz-mark').count(),table_rows=w.locator('tbody tr').count())
        print(result,flush=True)
        results.append(result)
    def choose(label,value):
        return lambda:w.locator('[aria-label="'+label+'"]').select_option(value)
    test("k12",lambda:w.get_by_text("Calculate spectrum",exact=True).click(),"tbody tr")
    test("Descending",choose("Table order","descending"),"tbody tr")
    expected=w.locator("tbody tr").first.inner_text().split()
    test("Top",choose("Spectrum view","bar"),".viz-mark")
    assert w.locator(".viz-mark").first.get_attribute("aria-label").startswith(expected[0]+" · Count "+expected[1]+" ·")
    w.get_by_text("Chart settings",exact=True).click()
    test("Least",choose("Words displayed","least"),".viz-mark")
    assert min(map(int,w.locator(".viz-mark").evaluate_all("es=>es.map(e=>e.dataset.value)")))>0
    test("Range",choose("Words displayed","range"),".viz-mark")
    test("Line",choose("Spectrum view","line"),".viz-mark")
    test("Percent",choose("Displayed value","percent"),".viz-mark")
    test("Specified",choose("Words displayed","words"),".viz-mark")
    report=p.evaluate("({operations,summary})")
    assert sum(x['method']=='sampleSpectrum' for x in report['operations'])==1
    report.update(browser=b.browser.version,runs=results)
    args.output.write_text(json.dumps(report,indent=2)+'\n')
    b.close()
