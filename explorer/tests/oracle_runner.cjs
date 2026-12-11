/* Test harness over the production Worker engine; no alternate counter here. */
"use strict";
const fs = require("node:fs"),
  vm = require("node:vm");
globalThis.window = globalThis;
globalThis.location = { href: "http://localhost/" };
globalThis.KmeromicsScalar = require("../vendor/core-0.1.0/scalar.js");
globalThis.KmeromicsSIMD = require("../vendor/core-0.1.0/simd.js");
require("../vendor/core-0.1.0/adapter.js");
for (const p of [
  "browser/js/profiles.js",
  "browser/js/sequence.js",
  "browser/js/catalog.js",
  "browser/js/compact.js",
  "browser/js/data.js",
  ...["common", "hash", "sources", "annotations", "engine"].map(
    (n) => "explorer/js/" + n + ".js",
  ),
])
  vm.runInThisContext(fs.readFileSync(p, "utf8"), { filename: p });
function task() {
  return {
    signal: new AbortController().signal,
    progress: () => {},
    started: performance.now(),
    timings: { prepare_ms: 0, compute_ms: 0, mask_ms: 0 },
  };
}
(async () => {
  const out = [];
  for (const test of JSON.parse(fs.readFileSync(0, "utf8"))) {
    const e = new Explorer.Engine();
    let s = await e.load(
      { kind: "local", file: new File([">chr\n" + test.sequence], "test.fa") },
      task(),
    );
    if (test.mask !== null)
      s = (
        await e.annotate(
          s.id,
          [
            new File(
              [test.mask.map(([a, b]) => `chr\t${a}\t${b}\n`).join("")],
              "mask.bed",
            ),
          ],
          { bedCategory: "mask" },
          task(),
        )
      ).source;
    const c = Explorer.newContext(s);
    Object.assign(c, {
      k: test.k,
      strand: test.strand,
      rangeStart: test.start,
      rangeEnd: test.end,
      words: ["A".repeat(test.k)],
      expression: test.mask === null ? "ALL" : "mask",
      window: 20,
      step: 10,
    });
    const spectrum = await e.run(c, "spectrum", task()),
      r = e.result(spectrum.id),
      counts = Array.from(
        e.m.HEAPU64.subarray(
          r.session.countsPtr / 8,
          r.session.countsPtr / 8 + r.countsSize,
        ),
        String,
      ),
      reverse = r.session.reversePtr
        ? Array.from(
            e.m.HEAPU64.subarray(
              r.session.reversePtr / 8,
              r.session.reversePtr / 8 + r.countsSize,
            ),
            String,
          )
        : null;
    c.module.search.query = test.query;
    const search = await e.run({ ...c, strand: 0 }, "search", task());
    out.push({
      counts,
      reverse,
      stats: spectrum.pooled,
      matches: search.matches,
      search: search.records[0].stats,
    });
    for (const id of [...e.results.keys()]) e.drop(id);
  }
  console.log(JSON.stringify(out));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
