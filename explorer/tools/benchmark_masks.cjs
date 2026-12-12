/* Transport/mask-lookup benchmark, not a replacement for Kmeromics Core. */
"use strict";
const length = 1000000,
  spans = Array.from({ length: 10000 }, (_, i) => [i * 100, i * 100 + 37]),
  runs = [];
const measure = (name, fn, bytes) => {
  const t = performance.now(),
    count = fn();
  runs.push({
    name,
    selected: count,
    scan_ms: performance.now() - t,
    representation_logical_payload_bytes: bytes,
  });
};
measure(
  "binary search",
  () => {
    let selected = 0;
    for (let x = 0; x < length; x++) {
      let lo = 0,
        hi = spans.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (spans[m][0] <= x) lo = m + 1;
        else hi = m;
      }
      if (lo && spans[lo - 1][1] > x) selected++;
    }
    return selected;
  },
  spans.length * 16,
);
measure(
  "sequential cursor",
  () => {
    let selected = 0,
      i = 0;
    for (let x = 0; x < length; x++) {
      while (i < spans.length && spans[i][1] <= x) i++;
      if (i < spans.length && spans[i][0] <= x) selected++;
    }
    return selected;
  },
  spans.length * 16 + 8,
);
const at = performance.now(),
  bits = new Uint8Array(Math.ceil(length / 8));
for (const [a, b] of spans)
  for (let x = a; x < b; x++) bits[x >> 3] |= 1 << (x & 7);
const prepare_ms = performance.now() - at;
measure(
  "bit mask",
  () => {
    let selected = 0;
    for (let x = 0; x < length; x++) selected += (bits[x >> 3] >> (x & 7)) & 1;
    return selected;
  },
  bits.length,
);
runs[2].prepare_ms = prepare_ms;
if (!runs.every((r) => r.selected === 370000))
  throw Error("Mask membership differs");
console.log(
  JSON.stringify(
    {
      synthetic: true,
      language: "JavaScript",
      bases: length,
      intervals: spans.length,
      runs,
      core_changed: false,
      memory_note:
        "Interval bytes describe a packed pair representation, not measured JS array heap; bitset byteLength is exact.",
    },
    null,
    2,
  ),
);
