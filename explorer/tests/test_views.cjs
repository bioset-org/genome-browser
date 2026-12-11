/* Presentation reducers consume exact existing results and cannot rescan DNA. */
"use strict";
const fs = require("node:fs"),
  vm = require("node:vm"),
  assert = require("node:assert/strict"),
  crypto = require("node:crypto");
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
  ...[
    "common",
    "hash",
    "sources",
    "annotations",
    "engine",
    "advanced",
    "views",
    "export",
  ].map((n) => "explorer/js/" + n + ".js"),
])
  vm.runInThisContext(fs.readFileSync(p, "utf8"), { filename: p });
function task() {
  return {
    id: 1,
    signal: new AbortController().signal,
    progress: () => {},
    started: performance.now(),
    timings: { prepare_ms: 0, compute_ms: 0, mask_ms: 0 },
  };
}
(async () => {
  const e = new Explorer.Engine(),
    s = await e.load(
      {
        kind: "local",
        file: new File([">one\nAAAACGTATATNAAAACGTAAAA"], "view.fa"),
      },
      task(),
    ),
    c = Explorer.newContext(s);
  c.k = 2;
  c.words = ["AA", "AC"];
  c.window = 8;
  c.step = 4;
  const r = await e.run(c, "spectrum", task()),
    stored = e.result(r.id),
    digest = () =>
      crypto
        .createHash("sha256")
        .update(
          Buffer.from(
            e.m.HEAPU8.buffer,
            stored.session.countsPtr,
            stored.countsSize * 8,
          ),
        )
        .digest("hex"),
    before = digest();
  const original = e.source(s.id).chunks;
  e.source(s.id).chunks = () => {
    throw Error("Presentation must never rescan DNA");
  };
  for (const hideAbsent of [false, true]) {
    const full = await e.spectrumView(
        r.id,
        { mode: "full", metric: "count", hideAbsent },
        task(),
      ),
      positive = full.points.filter((p) => Number(p.count) > 0);
    assert.equal(full.summary.possible, 16);
    assert.equal(full.summary.present, positive.length);
    assert.equal(full.summary.absent, 16 - positive.length);
    if (hideAbsent) assert(full.points.every((p) => Number(p.count) > 0));
    else assert.equal(full.points.length, 16);
    const rank = await e.spectrumView(
      r.id,
      { mode: "rank", hideAbsent },
      task(),
    );
    assert.equal(
      rank.points.at(-1).end - 1,
      hideAbsent ? full.summary.present : 16,
    );
    for (let i = 1; i < rank.points.length; i++)
      assert(rank.points[i].y <= rank.points[i - 1].y);
    for (const mode of ["histogram", "oe"]) {
      const h = await e.spectrumView(
        r.id,
        { mode, metric: "frequency_selected", hideAbsent },
        task(),
      );
      assert.equal(
        h.points.reduce((n, p) => n + p.y, 0) + h.missing,
        hideAbsent ? full.summary.present : 16,
      );
      assert(h.points.length <= 40);
      const originals = Array.from({ length: 16 }, (_, code) =>
        e.row(stored, code, "frequency_selected"),
      ).filter((row) => !hideAbsent || row.count !== "0");
      for (let i = 0; i < h.points.length; i++) {
        const bin = h.points[i],
          expected = originals.filter((row) => {
            const v =
              mode === "oe" ? row.observed_expected : row.frequency_selected;
            return (
              v !== null &&
              v >= bin.x &&
              (i === h.points.length - 1 ? v <= bin.end : v < bin.end)
            );
          }).length;
        assert.equal(bin.y, expected, "Histogram boundary membership");
      }

      assert.strictEqual(
        await e.spectrumView(
          r.id,
          { mode, metric: "frequency_selected", hideAbsent },
          task(),
        ),
        h,
      );
    }
  }
  const filtered = await e.page(r.id, { hideAbsent: true, limit: 200 }, task());
  assert(filtered.rows.every((r) => r.count !== "0"));
  assert.equal(digest(), before);
  e.source(s.id).chunks = original;
  const w = await e.run(c, "distribution", task()),
    at = e.windowAt(w.id, c.records[0], 5);
  assert.equal(at.overlapping, 2);
  assert(at.rows.every((w) => w.start <= 5 && w.end > 5));
  c.strand = 2;
  const rc = await e.run(c, "spectrum", task()),
    canonical = await e.spectrumView(
      rc.id,
      { mode: "full", metric: "count" },
      task(),
    );
  assert.equal(canonical.summary.possible, 10);
  assert.equal(canonical.points.length, 10);
  const unknown = await e.load(
      { kind: "local", file: new File([">n\nNNNN"], "n.fa") },
      task(),
    ),
    nc = Explorer.newContext(unknown);
  nc.k = 2;
  const missing = await e.run(nc, "spectrum", task()),
    hist = await e.spectrumView(missing.id, { mode: "histogram" }, task());
  assert.equal(hist.missing, 16);
  assert.equal(hist.points.length, 0);
  const comparison = await e.compare(
    [rc.id, rc.id],
    { offset: 5, limit: 3 },
    task(),
  );
  assert.equal(comparison.total, 10);
  assert.equal(comparison.rows.length, 3);
  assert(
    comparison.rows.every(
      (row) =>
        Explorer.code(row.word) <= Explorer.rcCode(Explorer.code(row.word), 2),
    ),
  );
  const chunks = [];
  globalThis.postMessage = (data) => {
    chunks.push(data.chunk);
    setImmediate(() => globalThis.__exportAcks.get(data.id)?.());
  };
  const exported = await e.export(
    { id: r.id, kind: "spectrum", format: "json" },
    task(),
  );
  assert.equal(exported.rows, 16);
  assert(JSON.parse(chunks.join("")).rows.some((row) => row.count === "0"));
  assert.equal(digest(), before);
  const windowResult = e.result(w.id),
    savedWindows = windowResult.windows;
  windowResult.windows = [
    {
      record: "first",
      start: 0,
      end: 10,
      rows: [{ word: "AA", count: "2", frequency_selected: 0.2 }],
    },
    {
      record: "second",
      start: 0,
      end: 10,
      rows: [{ word: "AA", count: "99", frequency_selected: 0.99 }],
    },
  ];
  const paged = e.plotData(w.id, { recordLimit: 1, normalization: "count" });
  assert.equal(paged.recordTotal, 2);
  assert.equal(paged.groups.length, 1);
  assert.equal(paged.maximum, 99);
  assert.equal(
    e.plotData(w.id, { recordOffset: 1, recordLimit: 1 }).groups[0].record,
    "second",
  );
  windowResult.windows = savedWindows;
  const syntheticId = "synthetic-elements";
  e.results.set(syntheticId, {
    rows: [
      { id: "left", rows: [{ word: "AA", frequency_selected: 0 }] },
      { id: "edge", rows: [{ word: "AA", frequency_selected: 0.5 }] },
      { id: "right", rows: [{ word: "AA", frequency_selected: 1 }] },
    ],
  });
  assert.equal(
    e.elementPage(syntheticId, {
      word: "AA",
      minimum: 0,
      maximum: 0.5,
      maximumExclusive: true,
    }).total,
    1,
  );
  assert.equal(
    e.elementPage(syntheticId, { word: "AA", minimum: 0.5, maximum: 1 }).total,
    2,
  );
  const elementsHist = e.elementPlots(syntheticId, {
    word: "AA",
    metric: "frequency_selected",
  });
  assert.equal(
    elementsHist.bins.reduce((n, b) => n + b.count, 0),
    3,
  );
  elementsHist.bins.forEach((bin, i) =>
    assert.equal(
      e.elementPage(syntheticId, {
        word: "AA",
        minimum: bin.start,
        maximum: bin.end,
        maximumExclusive: i < elementsHist.bins.length - 1,
      }).total,
      bin.count,
    ),
  );
  e.results.delete(syntheticId);
  console.log(
    "Views: immutable counts, complete censuses/ranks, histogram mass, canonical universe, absent/NA distinction, cached redraw and exact overlapping-window inspection passed",
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
