"use strict";
const fs = require("node:fs"),
  vm = require("node:vm"),
  assert = require("node:assert/strict");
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
  const engine = new Explorer.Engine(),
    source = await engine.load(
      {
        kind: "local",
        file: new File([">one\nAAAANAAAA\n>two\nAAAA"], "test.fa"),
      },
      task(),
    ),
    c = Explorer.newContext(source);
  c.k = 3;
  c.words = ["AAA"];
  c.records = source.records.map((r) => r.key);
  c.window = 4;
  c.step = 2;
  const r = await engine.run(c, "spectrum", task());
  assert.equal(r.pooled.selected_starts, "6");
  assert.equal(r.pooled.ambiguous, "1");
  const page = await engine.page(r.id, { limit: 10 }, task());
  assert.equal(page.rows[0].word, "AAA");
  assert.equal(page.rows[0].count, "6");
  const again = await engine.run(c, "spectrum", task());
  assert(again.cacheHit);
  const w = await engine.run(c, "distribution", task());
  assert.equal(w.windowCount, 7);
  assert.equal(w.windows[0].rows[0].count, "2");
  assert.equal(w.windows[4].rows[0].frequency_selected, null);
  c.module.search.query = "AAAA";
  const search = await engine.run(c, "search", task());
  assert.equal(search.matchTotal, "3");
  assert.equal(search.matches.length, 3);
  const result = await engine.annotate(
    source.id,
    [new File(["one\t0\t2\none\t5\t9\ntwo\t0\t4\n"], "genes.bed")],
    { bedCategory: "gene" },
    task(),
  );
  c.sourceFingerprint = result.source.fingerprint;
  c.expression = "gene";
  const masked = await engine.run(c, "spectrum", task());
  assert.equal(masked.pooled.selected_starts, "4");
  assert.equal(masked.pooled.source_starts, "6");
  const p = await engine.page(masked.id, { word: "AAA" }, task());
  assert.equal(p.rows[0].frequency_selected, 1);
  assert.equal(p.rows[0].contribution_source, 4 / 6);
  assert(engine.variant === "scalar" || engine.variant === "simd");
  console.log(
    "Engine: real pinned WASM, pooled records, masks, denominators, windows, search and cache passed",
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
