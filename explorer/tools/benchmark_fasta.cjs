/* Small synthetic diagnostic only; no research files are opened or modified. */
"use strict";
const fs = require("node:fs"),
  vm = require("node:vm"),
  zlib = require("node:zlib"),
  path = require("node:path");
process.chdir(path.resolve(__dirname, "../.."));
for (const f of ["common", "hash", "sources"])
  vm.runInThisContext(fs.readFileSync(`explorer/js/${f}.js`, "utf8"));
(async () => {
  const results = [];
  for (const size of [1048576, 8388608]) {
    const text = ">one\n" + "ACGTN".repeat(Math.ceil(size / 5)).slice(0, size),
      raw = zlib.gzipSync(text);
    const source = await new Explorer.LocalSource(
      new File([raw], "measured.fa.gz"),
    ).init();
    const load = { ...source.diagnostics },
      runs = [];
    for (let i = 0; i < 2; i++) {
      const before = { ...source.diagnostics },
        at = performance.now();
      let bases = 0;
      for await (const block of source.chunks("user|one", 0, size))
        bases += block.bytes.length;
      runs.push({
        bases,
        wall_ms: performance.now() - at,
        metrics: Object.fromEntries(
          Object.entries(source.diagnostics).map(([key, value]) => [
            key,
            value - (before[key] || 0),
          ]),
        ),
      });
    }
    results.push({
      bases: size,
      gzip_bytes: raw.length,
      load,
      runs,
      cache_bytes: source.cacheBytes,
    });
  }
  console.log(
    JSON.stringify(
      {
        synthetic: true,
        runtime: process.version,
        cache_limit_bytes: 4 * 1048576,
        results,
      },
      null,
      2,
    ),
  );
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
