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
    "views",
  ].map((n) => "explorer/js/" + n + ".js"),
])
  vm.runInThisContext(fs.readFileSync(p, "utf8"), { filename: p });
const E = Explorer,
  task = () => ({
    id: 1,
    signal: new AbortController().signal,
    progress: () => {},
    started: performance.now(),
    timings: { prepare_ms: 0, mask_ms: 0, compute_ms: 0 },
  }),
  g = (id, a, b, strand = "+", type = "gene") =>
    `chr\tx\t${type}\t${a + 1}\t${b}\t.\t${strand}\t.\tID=${id}\n`;
async function setup(seq, gff) {
  const engine = new E.Engine(),
    source = await engine.load(
      { kind: "local", file: new File([">chr\n" + seq], "s.fa") },
      task(),
    ),
    ann = await engine.annotate(
      source.id,
      [new File([gff], "g.gff3")],
      {},
      task(),
    ),
    c = E.newContext(ann.source);
  c.strand = 4;
  c.expression = "gene";
  c.k = 2;
  c.words = ["AA", "GG"];
  return { engine, c };
}
(async () => {
  const { engine: e, c } = await setup(
    "AAAATTTT",
    g("p", 0, 4) + g("m", 4, 8, "-"),
  );
  const r = await e.run(c, "spectrum", task()),
    page = await e.page(r.id, { word: "AA" }, task());
  assert.equal(page.rows[0].count, "6");
  assert.equal(r.pooled.selected_starts, "6");
  assert.equal(r.pooled.source_starts, "7");
  assert.deepEqual(r.pooled.bases, ["8", "0", "0", "0"]);
  assert.equal(page.rows[0].observed_expected, 1);
  c.window = 8;
  c.step = 8;
  const w = await e.run(c, "distribution", task());
  assert.equal(w.windows[0].rows[0].count, "6");
  assert.deepEqual(w.windows[0].stats.bases, r.pooled.bases);
  c.module.search.query = "AAA";
  c.module.search.bothStrands = false;
  const search = await e.run(c, "search", task());
  assert.equal(search.matchTotal, "4");
  assert.deepEqual(
    search.matches.map((m) => [m.start, m.end, m.orientation]),
    [
      ["0", "3", 1],
      ["1", "4", 1],
      ["5", "8", -1],
      ["4", "7", -1],
    ],
  );
  c.module.elements.mode = "individual";
  c.module.elements.category = "gene";
  c.expression = "ALL";
  const elements = await e.elementStats(c, task());
  assert.equal(elements.total, 2);
  for (const row of elements.rows) {
    assert.equal(row.rows[0].count, "3");
    assert.deepEqual(row.stats.bases, ["4", "0", "0", "0"]);
    assert.equal(row.rows[0].observed_expected, 1);
  }
  c.expression = "NOT gene";
  await assert.rejects(
    e.run(c, "spectrum", task()),
    /no unambiguous feature anchor/,
  );
  const b = await setup("AAAACCCC", g("a", 0, 5) + g("b", 3, 8));
  b.c.k = 4;
  b.c.words = ["AACC"];
  const out = await b.engine.run(b.c, "spectrum", task()),
    abs = await b.engine.page(out.id, { word: "AACC" }, task());
  assert.equal(abs.rows[0].count, "0");
  assert.equal(out.pooled.selected_starts, "4");
  assert.equal(out.pooled.selected, "8");
  b.c.k = 2;
  b.c.words = ["AC"];
  const pooled = await b.engine.run(b.c, "spectrum", task());
  assert.equal(pooled.pooled.selected_starts, "7");
  b.c.module.elements.mode = "individual";
  b.c.expression = "ALL";
  const ind = await b.engine.elementStats(b.c, task());
  assert.equal(
    ind.rows.reduce((n, o) => n + Number(o.stats.selected_starts), 0),
    8,
  );
  const opposite = await setup("AAAACCCC", g("a", 0, 5) + g("b", 3, 8, "-"));
  const o = await opposite.engine.run(opposite.c, "overview", task());
  assert.deepEqual(o.pooled.bases, ["3", "0", "3", "0"]);
  assert.equal(o.masks[0].unknown_length, 2);
  assert(o.masks[0].partial);
  const unknown = await setup("AAAAGGGG", g("a", 0, 4) + g("u", 4, 8, "."));
  const u = await unknown.engine.run(unknown.c, "spectrum", task());
  assert.equal(u.pooled.selected, "4");
  assert.equal(u.masks[0].unknown_length, 4);
  assert.equal(
    u.metadata.feature_strand.diagnostics[0].unknown_orientation_objects,
    1,
  );
  unknown.c.expression = "ALL";
  unknown.c.module.elements.mode = "individual";
  const ui = await unknown.engine.elementStats(unknown.c, task());
  assert.equal(ui.total, 1);
  assert.equal(ui.metadata.feature_strand.unknown_orientation_objects, 1);
  // Block reversal must agree with a whole-sequence independent RC, including IUPAC.
  const seq = "A".repeat(E.CHUNK - 2) + "CGTNry" + "C".repeat(13),
    large = await setup(seq, g("reverse", 0, seq.length, "-"));
  large.c.k = 3;
  const lr = await large.engine.run(large.c, "spectrum", task());
  const forward = await setup(
    GenomeSequence.reverseComplement(seq),
    g("forward", 0, seq.length),
  );
  forward.c.k = 3;
  forward.c.strand = 0;
  const fr = await forward.engine.run(forward.c, "spectrum", task());
  const lp = await large.engine.page(
      lr.id,
      { sort: "word", limit: 64 },
      task(),
    ),
    fp = await forward.engine.page(fr.id, { sort: "word", limit: 64 }, task());
  assert.deepEqual(
    lp.rows.map((r) => r.count),
    fp.rows.map((r) => r.count),
  );
  assert.deepEqual(lr.pooled.bases, fr.pooled.bases);
  const chunks = [];
  globalThis.postMessage = (data) => {
    chunks.push(data.chunk);
    setImmediate(() => globalThis.__exportAcks.get(data.id)?.());
  };
  await e.export({ id: search.id, kind: "search", format: "json" }, task());
  const exported = JSON.parse(chunks.join(""));
  assert.equal(exported.rows.length, 4);
  assert.equal(exported.rows[2].orientation, -1);
  assert.equal(exported.rows[2].feature_orientation, "-");
  chunks.length = 0;
  c.expression = "gene";
  await e.export({ context: c, format: "fasta" }, task());
  const fasta = chunks.join("");
  assert.equal((fasta.match(/AAAA/g) || []).length, 2);
  assert(fasta.includes("orientation=-"));
  assert.equal((fasta.match(/^>/gm) || []).length, 2);
  // A single positive feature anchor remains defined under additional exclusions.
  const anchor = await setup(
    "AAAACCCC",
    g("a", 0, 8) + g("e", 2, 4, "+", "exon"),
  );
  anchor.c.expression = "gene AND NOT exon";
  const masked = await anchor.engine.run(anchor.c, "spectrum", task());
  assert.equal(masked.pooled.selected, "6");
  assert.equal(masked.pooled.selected_starts, "4");
  // Independent exact start enumeration, not interval-union code, for k1–k12.
  const dna = "AAAACGTACGTACGTTTTACGTCGATCGTANAAAAA",
    features = [
      { a: 0, b: 16, s: "+" },
      { a: 14, b: 30, s: "-" },
      { a: 30, b: 35, s: "." },
    ],
    oracleCase = await setup(
      dna,
      features.map((f, i) => g("q" + i, f.a, f.b, f.s)).join(""),
    );
  for (let k = 1; k <= 12; k++) {
    const counts = new Map(),
      starts = new Set(),
      allowed = Array.from(dna, (_, i) => {
        const x = features.filter((f) => f.a <= i && i < f.b);
        return x.some((f) => f.s === ".") || new Set(x.map((f) => f.s)).size > 1
          ? null
          : x[0]?.s;
      });
    for (const f of features)
      if (f.s !== ".")
        for (let a = f.a; a + k <= f.b; a++)
          if (allowed.slice(a, a + k).every((s) => s === f.s)) {
            let word = dna.slice(a, a + k);
            if (!/^[ACGT]+$/.test(word)) continue;
            if (f.s === "-") word = GenomeSequence.reverseComplement(word);
            const key = a + f.s;
            if (starts.has(key)) continue;
            starts.add(key);
            counts.set(word, (counts.get(word) || 0) + 1);
          }
    const chosen = [...counts.keys()].slice(0, 16);
    if (!chosen.length) chosen.push("A".repeat(k));
    oracleCase.c.k = k;
    oracleCase.c.words = chosen;
    const r = await oracleCase.engine.run(
        oracleCase.c,
        "element-union",
        task(),
      ),
      stored = oracleCase.engine.result(r.id);
    assert.equal(
      Number(r.pooled.selected_starts),
      starts.size,
      "eligible k" + k,
    );
    stored.words.forEach((code, i) =>
      assert.equal(
        Number(oracleCase.engine.m.HEAPU64[stored.session.countsPtr / 8 + i]),
        counts.get(E.word(code, k)) || 0,
        "counts k" + k,
      ),
    );
  }
  globalThis.__coreSIMD = false;
  const scalarCase = await setup("AAAATTTT", g("p", 0, 4) + g("m", 4, 8, "-")),
    scalarResult = await scalarCase.engine.run(
      scalarCase.c,
      "spectrum",
      task(),
    );
  assert.equal(scalarCase.engine.variant, "scalar");
  assert.deepEqual(scalarResult.pooled, r.pooled);
  large.c.k=4;const controller=new AbortController(),cancelTask=task();cancelTask.signal=controller.signal;cancelTask.progress=v=>{if(v.phase==='Computing feature-strand intervals')controller.abort()};
  await assert.rejects(large.engine.run(large.c,'spectrum',cancelTask),e=>e.name==='AbortError');
  const recovered=await large.engine.run(large.c,'spectrum',task());assert.equal(recovered.type,'spectrum');
  const duplicateId=await setup('AAAA',g('original',0,4));const provider=duplicateId.engine.source(duplicateId.c.sourceId),originalObjects=provider.objects.bind(provider);
  provider.objects=async(...args)=>{const [o]=await originalObjects(...args);return [{...o,id:'same-id',strand:'+'},{...o,id:'same-id',strand:'-'}]};
  const conflictingId=await duplicateId.engine.run(duplicateId.c,'overview',task());assert.equal(conflictingId.pooled.selected,'0');assert.equal(conflictingId.masks[0].unknown_length,4);
  const unanchored=await setup('AAAACCCC',g('a',0,4));unanchored.c.expression='ALL OR gene';await assert.rejects(unanchored.engine.run(unanchored.c,'spectrum',task()),/no unambiguous feature anchor/);
  // Disjoint runs, an unaffected gene, an empty mask, and a partial gene.
  const batch = await setup("AAAACCCCTTTT", g("a", 0, 4) + g("b", 4, 8) + g("c", 8, 12, "-"));
  batch.c.module.elements.mode = "individual";
  batch.c.module.elements.category = "gene";
  batch.c.words = ["AA", "TT"];
  batch.engine.mask = async () => ({
    spans: [[0, 4], [8, 10], [11, 12]],
    unknown: [[10, 11]],
    summary: { partial: true },
  });
  const src = batch.engine.source(batch.c.sourceId);
  const readChunks = src.chunks.bind(src);
  let reads = 0;
  src.chunks = (...args) => {
    reads++;
    return readChunks(...args);
  };
  const messages = [], work = task();
  work.progress = (v) => messages.push(v);
  const result = await batch.engine.elementStats(batch.c, work);
  assert.equal(reads, 4); // Only the third gene needs a second denominator pass.
  assert.deepEqual(result.rows.map(o => o.stats.source_starts), ["3", "3", "1"]);
  assert.deepEqual(result.rows.map(o => o.stats.original_source_starts), ["3", "3", "3"]);
  assert.deepEqual(result.rows.map(o => o.stats.selected_starts), ["3", "0", "1"]);
  assert.deepEqual(result.rows.map(o => o.rows[0].count), ["3", "0", "1"]);
  assert.equal(result.rows[1].rows[0].frequency_selected, null);
  assert.equal(messages.at(-1).done, 3);
  assert.equal(messages.at(-1).total, 3);
  assert.ok(work.timings.element_loop_ms >= 0);
  const interrupted = task(), stop = new AbortController();
  interrupted.signal = stop.signal;
  interrupted.progress = () => stop.abort();
  await assert.rejects(batch.engine.elementStats(batch.c, interrupted), e => e.name === "AbortError");
  assert.deepEqual((await batch.engine.elementStats(batch.c, task())).rows, result.rows);
  console.log(
    "Feature strand: union starts/composition, object overlaps, reverse chunk order, IUPAC, unknown/opposing strands, original hit coordinates, windows, iid and unsupported masks passed",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
