/* Real worker queue, cancellation, scalar/SIMD parity and bounded admission. */
"use strict";
const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { Worker } = require("node:worker_threads");
const bundle = fs.readFileSync("explorer/build/worker-bundle.js", "utf8");
async function exercise(scalar) {
  const w = new Worker(
    `const {parentPort}=require('node:worker_threads');globalThis.location={href:'http://localhost/'};globalThis.__coreSIMD=${!scalar};globalThis.postMessage=d=>parentPort.postMessage(d);${bundle}\neval(ExplorerWorkerSource);parentPort.on('message',data=>onmessage({data}));`,
    { eval: true },
  );
  let serial = 0;
  const pending = new Map();
  w.on("message", (d) => {
    const p = pending.get(d.id);
    if (d.type === "progress") {
      p?.progress?.(d.value);
      return;
    }
    if (d.type === "response" || d.type === "error") {
      pending.delete(d.id);
      d.type === "error"
        ? p.reject(Object.assign(Error(d.error.message), d.error))
        : p.resolve(d.value);
    }
  });
  const call = (method, args = {}, progress) => {
    const id = ++serial;
    const promise = new Promise((resolve, reject) =>
      pending.set(id, { resolve, reject, progress }),
    );
    w.postMessage({ type: "request", id, method, args });
    return { id, promise };
  };
  try {
    const source = await call("load", {
      kind: "local",
      file: new File([">x\n" + "ACGT".repeat(1000000)], "large.fa"),
    }).promise;
    const c = {
      sourceId: source.id,
      sourceFingerprint: source.fingerprint,
      records: [source.records[0].key],
      rangeStart: 0,
      rangeEnd: null,
      k: 4,
      words: ["ACGT"],
      strand: 0,
      expression: "ALL",
      window: 10000,
      step: 10000,
      normalization: "frequency_selected",
      memoryMiB: 256,
      maskMode: "intervals",
      module: { search: { query: "ACGT", bothStrands: true } },
    };
    let cancelled = false,
      q;
    q = call("run", { context: c, module: "spectrum" }, () => {
      if (!cancelled) {
        cancelled = true;
        w.postMessage({ type: "cancel", id: q.id });
      }
    });
    await assert.rejects(q.promise, (e) => e.cancelled === true);
    assert(cancelled);
    const r = await call("run", {
      context: { ...c, rangeEnd: 10000 },
      module: "spectrum",
    }).promise;
    const page = await call("page", { id: r.id, options: { word: "ACGT" } })
      .promise;
    assert.equal(page.rows[0].count, "2500");
    await assert.rejects(
      call("run", {
        context: { ...c, k: 12, memoryMiB: 64 },
        module: "spectrum",
      }).promise,
      /exceeds/,
    );
    const larger = await call("run", {
      context: { ...c, k: 10, rangeEnd: 10000 },
      module: "spectrum",
    }).promise;
    let pageCancelled = false,
      filtered;
    filtered = call(
      "page",
      { id: larger.id, options: { minFrequency: 2 } },
      () => {
        if (!pageCancelled) {
          pageCancelled = true;
          w.postMessage({ type: "cancel", id: filtered.id });
        }
      },
    );
    await assert.rejects(filtered.promise, (e) => e.cancelled === true);
    assert(pageCancelled);
    return page.rows;
  } finally {
    await w.terminate();
  }
}
(async () => {
  assert.deepEqual(await exercise(true), await exercise(false));
  console.log(
    "Worker: cancellation after progress, clean rerun, scalar/SIMD parity and memory refusal passed",
  );
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
