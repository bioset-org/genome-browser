# Kmeromics Explorer

Independent analytical application on the `explorer-phase2` branch. The existing
`browser/`, builders, scientific packages and main branch remain unchanged.

Kmeromics Core release artifacts are pinned to `bioset-org/kmeromics` commit
`b42e491c6ea5d5abb6420c0087ac6297c87610b4`. `vendor/core-0.1.0` contains the
compiled scalar/SIMD factories, upstream ABI adapter, license and checksums;
there are no copied C algorithm sources. Reimport with
`python explorer/tools/import_core.py /path/to/exact/core-checkout` after building
that pinned revision as documented upstream.

Build local Worker assets and the unchanged browser's auxiliary map shell:

```sh
python explorer/tools/build.py
```

The resulting application is static HTML/CSS/JS/WASM. Python is a build/test
tool, never a required application server. No CDN or runtime package install is
used. Local user files remain on the device.

Small foundation tests:

```sh
node explorer/tests/test_foundation.cjs
node explorer/tests/test_engine.cjs
```

All annotation masks use original reference coordinates. Missing annotation
raises an availability error, while a present empty annotation selects zero
bases. Sequence records and excluded runs are never joined for word counting.
