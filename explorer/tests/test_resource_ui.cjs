"use strict";
const fs = require("fs"),
  vm = require("vm"),
  assert = require("assert/strict");
globalThis.window = globalThis;
globalThis.KmeromicsScalar = require("../vendor/core-0.1.0/scalar.js");
globalThis.KmeromicsSIMD = require("../vendor/core-0.1.0/simd.js");
require("../vendor/core-0.1.0/adapter.js");
for (const file of [
  "common",
  "hash",
  "sources",
  "annotations",
  "engine",
  "views",
])
  vm.runInThisContext(fs.readFileSync(`explorer/js/${file}.js`, "utf8"));
const task = () => ({
  signal: new AbortController().signal,
  started: performance.now(),
  progress() {},
  timings: { mask_ms: 0, compute_ms: 0, prepare_ms: 0 },
});
(async () => {
  const stable = Explorer.stable({
    aliases: { Z: "upper", ä: "unicode", a: "lower" },
  });
  const compare = String.prototype.localeCompare;
  String.prototype.localeCompare = () => -1;
  try {
    assert.equal(
      Explorer.stable({ aliases: { a: "lower", ä: "unicode", Z: "upper" } }),
      stable,
    );
  } finally {
    String.prototype.localeCompare = compare;
  }

  const e = new Explorer.Engine(),
    d = await e.load(
      { kind: "local", file: new File([">x\nAAAAAAAAAA"], "tiny.fa") },
      task(),
    ),
    c = Explorer.newContext(d);
  c.k = 2;
  const r = await e.run(c, "spectrum", task()),
    top = await e.spectrumView(
      r.id,
      { mode: "top", limit: 30, metric: "count" },
      task(),
    );
  assert.equal(top.points.length, 1);
  assert.equal(top.summary.absent, 15);
  const full = await e.spectrumView(
    r.id,
    { mode: "full", metric: "count" },
    task(),
  );
  assert.equal(full.points.length, 16);
  e.releaseCore();
  assert.equal(e.m, null);
  assert.equal(e.results.size, 0);
  assert.equal(e.sources.size, 1);
  const again = await e.run(c, "spectrum", task());
  assert.equal(again.pooled.selected_starts, "9");
  console.log(
    "Resource/UI: absent words excluded only from Top, full spectrum retained, Core reclaimed and reinitialized without losing sources",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
