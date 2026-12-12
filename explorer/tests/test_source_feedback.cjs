/* Source diagnostics, bounded gzip reuse, partial ranges, failures and aborts. */
"use strict";
const assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm"),
  zlib = require("node:zlib");
for (const f of ["common", "hash", "sources"])
  vm.runInThisContext(fs.readFileSync(`explorer/js/${f}.js`, "utf8"));
(async () => {
  const data = "acgtNRYSWKMBDHV".repeat(9000),
    text = ">one\n" + data + "\n>two\nTTTT";
  const stages = [],
    source = await new Explorer.LocalSource(
      new File([zlib.gzipSync(text)], "test.fa.gz"),
    ).init(undefined, (p) => stages.push(p));
  assert.equal(source.diagnostics.gzip_scans, 1);
  assert(stages.some((p) => p.phase.includes("identifying")));
  const read = async (a, b) => {
    let result = "";
    for await (const block of source.chunks("user|one", a, b))
      result += new TextDecoder().decode(block.bytes);
    return result;
  };
  assert.equal(await read(65530, 131080), data.slice(65530, 131080));
  assert.equal(source.diagnostics.gzip_scans, 1);
  assert(source.diagnostics.sequence_cache_hit_bases > 0);
  assert(source.cacheBytes <= 4 * 1048576);
  await assert.rejects(() =>
    new Explorer.LocalSource(new File(["bad"], "bad.fa.gz")).init(),
  );
  await assert.rejects(
    () => new Explorer.LocalSource(new File([">x\nACZT"], "bad.fa")).init(),
    /Invalid FASTA/,
  );
  const controller = new AbortController();
  const stalled = {
    name: "stalled.fa",
    size: 10,
    stream: () =>
      new ReadableStream({ pull: () => new Promise(() => {}), cancel() {} }),
  };
  const waiting = new Explorer.LocalSource(stalled).init(controller.signal);
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(waiting, (e) => e.name === "AbortError");
  const native = globalThis.DecompressionStream,
    writes = [];
  globalThis.DecompressionStream = class {
    constructor(format) {
      const gate = new TransformStream({
          transform(bytes, c) {
            writes.push(bytes.length);
            c.enqueue(bytes);
          },
        }),
        decode = new native(format);
      return {
        writable: gate.writable,
        readable: gate.readable.pipeThrough(decode),
      };
    }
  };
  try {
    let state = 17;
    const dna = new Uint8Array(300000);
    for (let i = 0; i < dna.length; i++) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      dna[i] = "ACGT".charCodeAt(state >>> 30);
    }
    const compressed = zlib.gzipSync(
      Buffer.concat([Buffer.from(">bounded\n"), Buffer.from(dna)]),
    );
    await new Explorer.LocalSource(
      new File([compressed], "bounded.fa.gz"),
    ).init();
    assert(writes.length > 1);
    assert(
      Math.max(...writes) <= 4096,
      "Native gzip writes must be bounded independently of File.stream chunk size",
    );
  } finally {
    globalThis.DecompressionStream = native;
  }
  const big = new Explorer.LocalSource(
    new File([zlib.gzipSync(">big\n" + "ACGT".repeat(1500000))], "big.fa.gz"),
  );
  await big.init();
  assert(big.cacheBytes <= 4 * 1048576);
  const metrics = {};
  let bases = 0;
  for await (const block of big.chunks("user|big", 0, 6000000, undefined, {
    timings: metrics,
  }))
    bases += block.bytes.length;
  assert.equal(bases, 6000000);
  assert.equal(metrics.gzip_scans, 1);
  assert(big.cacheBytes <= 4 * 1048576);
  console.log(
    "Source feedback: stage reporting, exact gzip cache ranges, 4 MiB bound, malformed files and blocked-read cancellation passed",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
