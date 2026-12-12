/* Packed transport only; scientific decoding uses the pinned C implementation. */
"use strict";
const fs = require("fs"),
  vm = require("vm"),
  assert = require("assert/strict");
globalThis.KmeromicsScalar = require("../vendor/core-0.1.0/scalar.js");
require("../vendor/core-0.1.0/adapter.js");
for (const file of ["common", "hash", "sources", "library"])
  vm.runInThisContext(fs.readFileSync(`explorer/js/${file}.js`, "utf8"));
(async () => {
  const m = await KmeromicsScalar(),
    alphabet = "ACGTNacgtnRYSWKMBDHVryswkmbdhv";
  let cases = 0;
  for (const length of [1, 2, 3, 4, 7, 31, 100, 65536]) {
    const text = Array.from(
        { length },
        (_, i) => alphabet[(i * 13 + (i >> 4)) % alphabet.length],
      ).join(""),
      encoded = Explorer.encodeLocalBlock(new TextEncoder().encode(text));
    for (const [a, b] of [
      [0, length],
      [Math.min(length, 3), Math.min(length, 29)],
      [Math.max(0, length - 17), length],
    ]) {
      const block = Explorer.decodeLocalBlock(encoded, 751, 751 + a, 751 + b),
        decoded = KmeromicsAdapter.withTwoBit(m, block, 4 * 1048576, (p, n) =>
          new TextDecoder().decode(m.HEAPU8.subarray(p, p + n)),
        );
      assert.equal(decoded, text.slice(a, b));
      for (const group of [block.unknown, block.soft, block.iupac])
        for (const [start, end] of group)
          assert(start < 751 + b && end > 751 + a);
      cases++;
    }
  }
  console.log(
    "Local codec: " +
      cases +
      " exact C-decoded ranges preserve IUPAC, case, padding and coordinates",
  );
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
