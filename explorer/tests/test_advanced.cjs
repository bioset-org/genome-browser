"use strict";
const fs = require("node:fs"),
  vm = require("node:vm"),
  assert = require("node:assert/strict");
globalThis.window = globalThis;
globalThis.location = { href: "http://localhost/" };
globalThis.KmeromicsScalar = require("../vendor/core-0.1.0/scalar.js");
globalThis.KmeromicsSIMD = require("../vendor/core-0.1.0/simd.js");
require("../vendor/core-0.1.0/adapter.js");
for (const path of [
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
    "export",
  ].map((n) => "explorer/js/" + n + ".js"),
])
  vm.runInThisContext(fs.readFileSync(path, "utf8"), { filename: path });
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
    src = await e.load(
      { kind: "local", file: new File([">chr\nAAAAAAAAAAAA"], "test.fa") },
      task(),
    );
  const imported = await e.annotate(
    src.id,
    [
      new File(
        [
          "chr\tx\tgene\t1\t8\t.\t+\t.\tID=g1\nchr\tx\tmRNA\t1\t8\t.\t+\t.\tID=t1;Parent=g1\nchr\tx\texon\t1\t3\t.\t+\t.\tID=x1;Parent=t1\nchr\tx\texon\t6\t8\t.\t+\t.\tID=x2;Parent=t1\nchr\tx\tCDS\t1\t3\t.\t+\t0\tID=c1;Parent=t1\nchr\tx\tCDS\t6\t8\t.\t+\t0\tID=c1;Parent=t1\nchr\tx\tgene\t5\t12\t.\t+\t.\tID=g2\n",
        ],
        "genes.gff3",
      ),
    ],
    {},
    task(),
  );
  const c = Explorer.newContext(imported.source);
  c.k = 3;
  c.words = ["AAA"];
  c.module.elements.category = "gene";
  c.module.elements.mode = "pooled";
  const pooled = await e.elementStats(c, task());
  assert.equal(pooled.pooled.selected_starts, "10");
  assert.equal(pooled.selectedRows[0].count, "10");
  c.module.elements.mode = "individual";
  const individual = await e.elementStats(c, task());
  assert.equal(individual.total, 2);
  assert.equal(
    individual.rows.reduce((n, r) => n + Number(r.rows[0].count), 0),
    12,
  );
  assert.equal(individual.summaries[0].mean, 1);
  c.module.elements.category = "cds";
  const cds = await e.elementStats(c, task());
  assert.equal(cds.total, 1);
  assert.equal(cds.rows[0].rows[0].count, "2");
  assert.equal(cds.rows[0].stats.selected, "6");
  assert.equal(cds.rows[0].stats.source_starts, "6");
  c.expression = "ALL";
  const a = await e.run(c, "spectrum", task());
  c.expression = "gene";
  const b = await e.run(c, "spectrum", task());
  const compare = await e.compare([a.id, b.id], {}, task());
  assert.equal(compare.correlations[0].value, 1);
  assert.equal(compare.rows[0].frequency_difference, 0);
  const chunks = [];
  globalThis.postMessage = (data) => {
    chunks.push(data.chunk);
    setImmediate(() => globalThis.__exportAcks.get(data.id)?.());
  };
  const ex = await e.export(
    { id: a.id, format: "json", kind: "spectrum" },
    task(),
  );
  const parsed = JSON.parse(chunks.join(""));
  assert.equal(parsed.metadata.core_commit, Explorer.CORE_REV);
  assert.equal(parsed.rows[0].count, "10");
  assert.equal(parsed.rows.length, 64);
  assert.equal(ex.rows, 64);
  chunks.length = 0;
  await e.export(
    { id: pooled.id, format: "json", kind: "element-union" },
    task(),
  );
  assert.equal(JSON.parse(chunks.join("")).rows[0].count, "10");
  chunks.length = 0;
  const fasta = await e.export(
    { context: { ...c, expression: "exon" }, format: "fasta" },
    task(),
  );
  const txt = chunks.join("");
  assert(txt.includes("chr:0-3") && txt.includes("chr:5-8"));
  assert(!txt.includes("AAAAAA\n"));
  assert.equal(fasta.rows, 2);
  assert.equal(fasta.metadata.core_commit, Explorer.CORE_REV);
  assert.equal(fasta.metadata.source_fingerprint, imported.source.fingerprint);
  chunks.length = 0;
  c.expression = "ALL";
  c.module.search.query = "AA";
  const searched = await e.run(c, "search", task());
  const bed = await e.export(
    { id: searched.id, kind: "search", format: "bed" },
    task(),
  );
  const bedRows = chunks
    .join("")
    .trim()
    .split("\n")
    .filter((line) => !line.startsWith("#"));
  assert.equal(bedRows.length, 11);
  assert(bedRows.every((row) => row.split("\t").length === 6));
  assert.equal(bed.rows, 11);
  console.log(
    "Advanced: annotation identity, overlapping unions, multipart CDS, comparison and backpressured exports passed",
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
