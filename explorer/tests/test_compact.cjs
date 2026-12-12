"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  vm = require("node:vm"),
  crypto = require("node:crypto"),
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
  ...[
    "common",
    "hash",
    "sources",
    "annotations",
    "annotation-quality",
    "engine",
    "advanced",
    "feature-strand",
    "export",
  ].map((n) => "explorer/js/" + n + ".js"),
])
  vm.runInThisContext(fs.readFileSync(p, "utf8"), { filename: p });
function files(root, prefix = "map") {
  const out = [];
  for (const f of fs.readdirSync(root, { withFileTypes: true })) {
    if (f.isDirectory())
      out.push(...files(path.join(root, f.name), prefix + "/" + f.name));
    else
      out.push({
        path: prefix + "/" + f.name,
        file: new File([fs.readFileSync(path.join(root, f.name))], f.name),
      });
  }
  return out;
}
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
  const root = process.argv[2],
    e = new Explorer.Engine(),
    plain = await e.load(
      {
        kind: "local",
        file: new File(
          [fs.readFileSync(path.join(root, "inputs/ATH.fa"))],
          "ATH.fa",
        ),
        assembly: "synthetic",
      },
      task(),
    ),
    folder = await e.load(
      { kind: "folder", files: files(path.join(root, "map")) },
      task(),
    ),
    zip = await new Explorer.CompactSource({
      kind: "zip",
      file: new File([fs.readFileSync(path.join(root, "map.zip"))], "map.zip"),
    }).init();
  assert.equal(zip.fingerprint, folder.fingerprint);
  assert(folder.subset);
  assert(folder.synthetic);
  const c = Explorer.newContext(plain),
    p = Explorer.newContext(folder);
  c.records = [plain.records[0].key];
  p.records = ["ATH|NC_test.1"];
  c.rangeEnd = p.rangeEnd = 100000;
  c.memoryMiB = p.memoryMiB = 448;
  const digest = (r) =>
    crypto
      .createHash("sha256")
      .update(
        Buffer.from(e.m.HEAPU8.buffer, r.session.countsPtr, r.countsSize * 8),
      )
      .digest("hex");
  for (const k of [1, 2, 3, 4, 6, 8, 10, 12]) {
    c.k = p.k = k;
    const a = await e.run(c, "spectrum", task()),
      b = await e.run(p, "spectrum", task());
    assert.equal(
      digest(e.result(a.id)),
      digest(e.result(b.id)),
      `Full counter array k${k}`,
    );
    assert.equal(a.pooled.source_starts, b.pooled.source_starts);
    assert.deepEqual(a.pooled.bases, b.pooled.bases);
    assert.equal(a.pooled.ambiguous, b.pooled.ambiguous);
    e.drop(a.id);
    e.drop(b.id);
  }
  c.k = p.k = 3;
  c.words = p.words = ["AAA"];
  c.window = p.window = 1000;
  c.step = p.step = 500;
  const a = await e.run(c, "distribution", task()),
    b = await e.run(p, "distribution", task());
  assert.deepEqual(
    a.windows.map((w) => w.rows),
    b.windows.map((w) => w.rows),
  );
  const s = e.source(folder.id),
    gene = folder.categories.find((c) => c.label === "gene");
  assert.deepEqual(await s.category(gene.id, "ATH|NC_test.1", 0, 100000), [
    [1000, 2000],
  ]);
  const family = folder.categories.find((c) => c.kind === "family");
  assert((await s.category(family.id, "ATH|NC_test.1", 0, 100000)).length > 0);
  await assert.rejects(
    () => s.category(gene.id, "ALY|CALY_extra.1", 0, 6),
    /not available/,
  );
  await assert.rejects(async () => {
    for await (const _ of s.chunks("ATH|NC_test.1", 100000, 110000)) {
    }
  }, /unavailable/);
  const objects = await s.objects(gene.id, "ATH|NC_test.1", 0, 100000);
  assert.equal(objects.length, 1);
  assert.equal(objects[0].start, 1000);
  const original = fs
    .readFileSync(path.join(root, "inputs/ATH.fa"), "utf8")
    .split("\n")
    .filter((l) => !l.startsWith(">"))
    .join("")
    .slice(0, 100000);
  const decoded = await e.map(
    {
      sourceId: folder.id,
      method: "sequence",
      args: ["ATH", "NC_test.1", 0, 100000],
    },
    task(),
  );
  assert.equal(decoded, original);
  p.strand = 4;
  p.expression = JSON.stringify(gene.id);
  p.k = 3;
  const oriented = await e.run(p, "overview", task()),
    text =
      objects[0].strand === "-"
        ? GenomeSequence.reverseComplement(original.slice(1000, 2000))
        : original.slice(1000, 2000);
  if (["+", "-"].includes(objects[0].strand))
    assert.deepEqual(
      oriented.pooled.bases,
      [..."ACGT"].map((b) =>
        String([...text.toUpperCase()].filter((x) => x === b).length),
      ),
    );
  else {
    assert.deepEqual(oriented.pooled.bases, ["0", "0", "0", "0"]);
    assert.equal(
      oriented.metadata.feature_strand.diagnostics[0]
        .unknown_orientation_objects,
      1,
    );
  }
  e.drop(oriented.id);
  e.sources.set(folder.id, zip);
  const zipOriented = await e.run(p, "overview", task());
  assert.deepEqual(zipOriented.pooled, oriented.pooled);
  console.log(
    "Compact: full arrays k1/2/3/4/6/8/10/12 match FASTA; twoBit N/IUPAC/soft mask; windows, families, scope and ZIP/folder parity passed",
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
