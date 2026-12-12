"""Time prepared individual gene analysis in Chromium. No external requests."""
import argparse
import json
from pathlib import Path

from playwright.sync_api import sync_playwright

# The checksum runs in the test worker after the timed response. Avoid sending
# 33,056 gene rows to the main thread or modifying the shipped Worker.
HOOK = """
case 'benchmarkRows': {
  const result = service.result(args.id);
  const bases = [0, 0, 0, 0];
  const records = result.rows.map(({start, end, strand, stats, rows}) => {
    stats.bases.forEach((n, i) => bases[i] += Number(n));
    return [start, end, strand, stats, rows];
  });
  const bytes = new TextEncoder().encode(JSON.stringify(records));
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
    .map(n => n.toString(16).padStart(2, '0')).join('');
  return {hash, bases, objects: records.length};
}
"""
RUN = """
async modes => {
  const client = KmeromicsExplorer.client;
  const [file, annotation] = document.querySelector('#benchmark').files;
  const d = await client.call('load', {kind:'local', persist:true, file});
  if (!d.prepared) throw Error('Local storage unavailable');
  const a = await client.call('annotate', {sourceId:d.id, files:[annotation], options:{}});
  const c = Explorer.newContext(a.source);
  const nuclear = ['NC_003070.9','NC_003071.7','NC_003074.8','NC_003075.7','NC_003076.8'];
  c.records = nuclear.map(id => d.records.find(r => r.id === id).key);
  Object.assign(c, {k:1, words:['A','C','G','T'], memoryMiB:448, expression:'ALL'});
  Object.assign(c.module.elements, {mode:'individual', category:'gene'});
  const output = [];
  for (const strand of modes) {
    c.strand = strand;
    const start = performance.now();
    const r = await client.call('elements', {context:c});
    const elapsed = performance.now() - start;
    const check = await client.call('benchmarkRows', {id:r.id});
    output.push({strand, elapsed, timings:r.metadata.timings, ...check});
    await client.call('drop', {id:r.id});
  }
  return {version:Explorer.VERSION, output};
}
"""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("fasta", type=Path)
    parser.add_argument("study_gff", type=Path)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[2])
    parser.add_argument("--repeats", type=int, default=1)
    args = parser.parse_args()
    if args.repeats < 1:
        parser.error("At least one repetition is required")
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page()
        page.context.set_offline(True)
        page.add_init_script("""
          let bundle;
          Object.defineProperty(globalThis, 'ExplorerWorkerSource', {
            get() {return bundle},
            set(v) {bundle = v.replace('case "load":', """ + json.dumps(HOOK) + """ + 'case "load":')}
          });
        """)
        page.goto((args.root.resolve() / "explorer/index.html").as_uri())
        page.evaluate("""document.body.insertAdjacentHTML('beforeend',
          '<input type="file" multiple id="benchmark">')""")
        page.locator("#benchmark").set_input_files([args.fasta, args.study_gff])
        report = page.evaluate(RUN, [4, 0] * args.repeats)
        print(json.dumps(report, indent=2))
        browser.close()


if __name__ == "__main__":
    main()
