/* Synthetic membership microbenchmark only; not a replacement DNA engine. */
"use strict";
const assert = require("node:assert/strict");
const n = 1000000,
  spans = Array.from({ length: 1000 }, (_, i) => [i * 1000, i * 1000 + 500]),
  rows = [];
for (let repeat = 0; repeat < 3; repeat++)
  for (const strategy of ["binary", "bits", "cursor"]) {
    const prep = performance.now(),
      bits = strategy === "bits" ? new Uint8Array(Math.ceil(n / 8)) : null;
    if (bits)
      for (const [a, b] of spans)
        for (let x = a; x < b; x++) bits[x >> 3] |= 1 << (x & 7);
    const prepared = performance.now(),
      start = prepared;
    let count = 0,
      cursor = 0;
    for (let x = 0; x < n; x++) {
      if (strategy === "bits") count += (bits[x >> 3] >> (x & 7)) & 1;
      else if (strategy === "cursor") {
        while (cursor < spans.length && spans[cursor][1] <= x) cursor++;
        if (cursor < spans.length && spans[cursor][0] <= x) count++;
      } else {
        let a = 0,
          b = spans.length;
        while (a < b) {
          const mid = (a + b) >> 1;
          if (spans[mid][1] <= x) a = mid + 1;
          else b = mid;
        }
        if (a < spans.length && spans[a][0] <= x) count++;
      }
    }
    assert.equal(count, 500000);
    rows.push({
      strategy,
      repeat,
      prepare_ms: prepared - prep,
      scan_ms: performance.now() - start,
      positions: n,
      intervals: spans.length,
      typed_payload_bytes:
        strategy === "bits" ? bits.length : spans.length * 16,
    });
  }
console.log(
  JSON.stringify(
    {
      synthetic: true,
      measurement:
        "JS membership only; not comparative WASM/JS DNA throughput. Cursor not implemented in pinned Core.",
      rows,
    },
    null,
    2,
  ),
);
