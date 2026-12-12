/* Independent synthetic fixtures for format QA and three-valued membership. */
"use strict";
const fs = require("node:fs"),
  vm = require("node:vm"),
  assert = require("node:assert/strict");
globalThis.window = globalThis;
globalThis.location = { href: "http://localhost/" };
globalThis.KmeromicsScalar = require("../vendor/core-0.1.0/scalar.js");
globalThis.KmeromicsSIMD = require("../vendor/core-0.1.0/simd.js");
require("../vendor/core-0.1.0/adapter.js");
for (const name of [
  "common",
  "hash",
  "sources",
  "annotations",
  "annotation-quality",
  "engine",
  "advanced",
])
  vm.runInThisContext(fs.readFileSync(`explorer/js/${name}.js`, "utf8"));
const E = Explorer,
  records = new Map([
    ["one", { id: "one", key: "user|one", length: 100 }],
    ["mt", { id: "mt", key: "user|mt", length: 100 }],
  ]),
  line = (
    id,
    type = "gene",
    strand = "+",
    start = 1,
    end = 10,
    parent = "",
    ref = "one",
    extra = "",
  ) =>
    [
      ref,
      "x",
      type,
      start,
      end,
      ".",
      strand,
      type === "CDS" ? "0" : ".",
      "ID=" + id + (parent ? ";Parent=" + parent : "") + extra,
    ].join("\t");
let checks = 0;
function graph(text, format = "gff3", options = {}) {
  const g = new E.AnnotationGraph(records, options);
  text
    .split("\n")
    .forEach((s, i) =>
      g.add(E.inspectAnnotation(s, i + 1, format, records, options)),
    );
  return g.finish();
}
function test(name, fn) {
  fn();
  checks++;
}
test("valid children before parents and shared exons", () => {
  const g = graph(
    [
      line("e", "exon", "+", 1, 3, "t1,t2"),
      line("t1", "mRNA", "+", 1, 10, "g"),
      line("t2", "mRNA", "+", 1, 10, "g"),
      line("g"),
    ].join("\n"),
  );
  assert.equal(g.skip.size, 0);
});
test("identical duplicates", () => {
  const g = graph(line("g") + "\n" + line("g"));
  assert.deepEqual([...g.skip], [2]);
  assert.equal(g.decisions.get(2)[0].code, "IDENTICAL_DUPLICATE");
});
test("discontinuous gene", () => {
  const g = graph(line("g") + "\n" + line("g", "gene", "+", 20, 30));
  assert.equal(g.skip.size, 0);
  assert.equal(g.special.size, 2);
});
test("mixed strands with documented trans-splicing", () => {
  const g = graph(
    line("g", "gene", "+", 1, 3, "", "mt", ";exception=trans-splicing;part=1") +
      "\n" +
      line(
        "g",
        "gene",
        "-",
        20,
        30,
        "",
        "mt",
        ";exception=trans-splicing;part=2",
      ),
  );
  assert.equal(g.skip.size, 0);
  assert.equal(g.special.size, 2);
});
for (const [name, text, code] of [
  [
    "strand conflict",
    line("g") + "\n" + line("g", "gene", "-"),
    "STRAND_CONFLICT",
  ],
  ["missing parent", line("e", "exon", "+", 1, 3, "missing"), "MISSING_PARENT"],
  [
    "cycle",
    line("a", "mRNA", "+", 1, 10, "b") +
      "\n" +
      line("b", "mRNA", "+", 1, 10, "a"),
    "PARENT_CYCLE",
  ],
  [
    "invalid coordinates",
    line("g", "gene", "+", 0, 200),
    "INVALID_COORDINATES",
  ],
  [
    "unknown reference",
    line("g", "gene", "+", 1, 10, "", "absent"),
    "UNKNOWN_REFERENCE",
  ],
  ["invalid strand", line("g", "gene", "x"), "INVALID_STRAND"],
  ["malformed row", "one\tx\tgene", "MALFORMED_RECORD"],
])
  test(name, () => {
    const g = graph(text);
    assert(g.skip.size);
    assert([...g.decisions.values()].flat().some((e) => e.code === code));
    assert(g.unknown.length);
  });
test("local dependency quarantine leaves nuclear gene intact", () => {
  const g = graph(
    line("ok") +
      "\n" +
      line("bad", "gene", "+", 1, 20, "", "mt") +
      "\n" +
      line("e", "exon", "+", 25, 20, "bad", "mt"),
  );
  assert(!g.skip.has(1));
  assert(g.skip.has(2));
  assert(g.skip.has(3));
  assert(g.unknown.every((r) => r.record === "user|mt"));
});
test("NCBI circular virtual coordinates", () => {
  const g = graph(line("g", "gene", "+", 90, 120, "", "mt"), "gff3", {
    circular: new Set(["mt"]),
  });
  assert.equal(g.skip.size, 0);
  assert.deepEqual(g.rows[0].segments, [
    [89, 100],
    [0, 20],
  ]);
});
test("source IDs retain reference namespace", () => {
  const a = graph(line("same")),
    b = graph(line("same", "gene", "+", 1, 10, "", "mt"));
  assert.equal(a.skip.size + b.skip.size, 0);
  assert.equal(a.rows[0].rawId, b.rows[0].rawId);
  assert.notEqual(a.rows[0].record, b.rows[0].record);
});
test("GTF child-only parent identities", () => {
  const g = graph(
    'one\tx\texon\t1\t10\t.\t+\t.\tgene_id "g"; transcript_id "t";',
    "gtf",
  );
  assert.equal(g.skip.size, 0);
});
test("BED12 block validation", () => {
  const g = graph("one\t0\t10\te\t0\t+\t0\t10\t0\t2\t3,20\t0,5", "bed");
  assert(g.skip.size);
});
test("RepeatMasker local invalid coordinates", () => {
  const g = graph(
    "1 0 0 0 one 0 110 (0) + Alu SINE 1 10 (0) 1",
    "repeatmasker",
  );
  assert(g.skip.size);
});
test("unknown parent orientation retains explicit records", () => {
  const g = graph(
    line("g", "gene", ".") + "\n" + line("e", "exon", "+", 1, 3, "g"),
  );
  assert.equal(g.skip.size, 0);
  assert.equal(g.special.size, 2);
});
test("GTF contradictory gene spans are quarantined", () => {
  const g = graph(
    'one\tx\tgene\t1\t10\t.\t+\t.\tgene_id "g";\none\tx\tgene\t20\t30\t.\t+\t.\tgene_id "g";',
    "gtf",
  );
  assert(g.skip.size);
  assert(
    [...g.decisions.values()].flat().some((r) => r.code === "ID_SPAN_CONFLICT"),
  );
});
const task = () => ({
  signal: new AbortController().signal,
  progress: () => {},
  started: performance.now(),
  timings: { prepare_ms: 0, compute_ms: 0, mask_ms: 0 },
});
(async () => {
  const resolve = async (id) =>
    id === "g"
      ? { yes: [[0, 3]], unknown: [[5, 8]] }
      : { yes: [[2, 6]], unknown: [[8, 10]] };
  for (const [expression, yes, unknown] of [
    [
      "NOT g",
      [
        [3, 5],
        [8, 10],
      ],
      [[5, 8]],
    ],
    ["g AND e", [[2, 3]], [[5, 6]]],
    ["g OR e", [[0, 6]], [[6, 10]]],
  ]) {
    const v = await E.evaluateTruth(
      E.parseExpression(expression),
      resolve,
      [0, 10],
    );
    assert.deepEqual(v.yes, yes, expression);
    assert.deepEqual(v.unknown, unknown, expression);
    checks++;
  }
  const engine = new E.Engine(),
    d = await engine.load(
      {
        kind: "local",
        file: new File(
          [">one\n" + "A".repeat(100) + "\n>mt\n" + "A".repeat(100)],
          "s.fa",
        ),
      },
      task(),
    );
  const annotations = [
    line("ok", "gene", "+", 1, 10),
    line("good", "gene", "+", 1, 10, "", "mt"),
    line("bad", "gene", "+", 20, 30, "", "mt"),
    line("child", "exon", "+", 40, 30, "bad", "mt"),
  ].join("\n");
  const ann = await engine.annotate(
    d.id,
    [new File([annotations], "test.gff3")],
    {},
    task(),
  );
  assert(ann.quality.partial);
  assert.equal(ann.quality.excluded_records, 2);
  assert.equal(ann.quality.accepted_records, 2);
  const c = E.newContext(ann.source);
  c.records = ["user|mt"];
  c.k = 2;
  c.words = ["AA"];
  c.window = 20;
  c.step = 20;
  c.expression = "NOT gene";
  const result = await engine.run(c, "spectrum", task());
  assert.equal(result.pooled.selected_starts, "0");
  assert.equal(result.pooled.source_starts, "9");
  assert(result.masks[0].partial);
  const page = await engine.page(result.id, { word: "AA" }, task());
  assert.equal(page.rows[0].frequency_selected, null);
  assert.equal(page.rows[0].contribution_source, 0);
  const windows = await engine.run(c, "distribution", task());
  assert.equal(windows.windows[1].rows[0].contribution_source, null);
  c.expression = "ALL";
  const all = await engine.run(c, "spectrum", task());
  assert.equal(all.pooled.source_starts, "99");
  const old = engine.source(d.id).fingerprint;
  await assert.rejects(
    engine.annotate(
      d.id,
      [new File([line("x", "gene", "-", 0, 10)], "strict.gff3")],
      { mode: "strict" },
      task(),
    ),
    /Structural contradiction/,
  );
  assert.equal(engine.source(d.id).fingerprint, old);
  const issues = await E.annotationIssues(
    engine.source(d.id),
    { reportId: ann.quality.id, limit: 1 },
    task(),
  );
  assert.equal(issues.rows.length, 1);
  assert(issues.total >= 2);
  assert(issues.rows[0].raw_record);
  console.log(
    `Annotation QA: ${checks} format/truth fixtures; resilient/strict, original IDs, partial masks, WASM denominators, windows, ALL bypass and paged diagnostics passed`,
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
