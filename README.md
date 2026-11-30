# Kmeromics genome structure explorer

A standalone, dependency-free scientific genome browser and reproducible Python data builder. All new implementation is isolated here; existing research algorithms are unchanged. Classifications are evolving and independent evidence layers can overlap.

**Real ATH/ALY data are not bundled.** The initial audit and subsequent server inventory identify source availability; the two single-flank outputs remain optional ongoing research. Generated test packages contain artificial sequences and classifications and display a persistent synthetic-data banner.

For the first real map, use the reviewed [real-data configuration](builder/real-ath-aly.preliminary.json), [integration notes](docs/REAL_DATA_INTEGRATION.md) and [exact server commands](docs/REAL_BUILD_COMMANDS.md). The complete ALY assembly is retained; only eight verified scaffolds carry the existing primary-genome analyses.

## Build and open

Requires Python 3.10+ with its standard library for building only. The browser requires a modern desktop browser, Canvas, File API and Web Workers (with a synchronous fallback).

From the repository root:

```sh
python genome_map/builder/demo.py /tmp/kmeromics-inputs
python genome_map/builder/build.py build /tmp/kmeromics-inputs/config.json /tmp/kmeromics-data-v1
python genome_map/validation/validate.py /tmp/kmeromics-data-v1 --report /tmp/kmeromics-validation.json
python genome_map/builder/build.py package /tmp/kmeromics-data-v1 /tmp/kmeromics-standalone.zip
```

Extract the ZIP and open `browser/index.html` directly. Choose **Open package ZIP** and select the original ZIP, or **Open folder** and select `browser/data`. File-protocol pages cannot fetch neighboring JSON automatically; explicit File API selection is required. The same page also accepts an extracted data directory directly before packaging.

For static hosting, copy `browser/` and put a generated package in `browser/data/`. Serve as static files on the research server or GitHub Pages; no Python, Node, PHP, backend or CDN is used at runtime. The browser attempts `data/` automatically over HTTP. Another HTTP package URL may be entered; cross-origin hosts must permit CORS.

## Research data

Read [docs/INPUT_DATA.md](docs/INPUT_DATA.md) and [docs/SERVER_HANDOFF.md](docs/SERVER_HANDOFF.md) first. On the research server, run `python3 genome_map/builder/discover_inputs.py --output /tmp/kmeromics-inventory.json`; its default root is `/root/projects/kmeromics`. Create a versioned config using [builder/config.example.json](builder/config.example.json). Relative input paths resolve beside the config. Assign method and pipeline provenance to each source and declare its coordinates explicitly. Add authoritative coverage assertions before treating a package as reconciled with research results. Output directories must be new; failures leave no published partial package.

A source's `role` is one of `structure`, `evidence`, `annotation`, `status`, `gap`. Exact k-mer and recovery-candidate evidence should remain `evidence` unless research results explicitly establish another interpretation. Gene annotations remain annotations, not discovery input. No source is silently promoted into a final biological classification.

## Navigation and output

Choose species and chromosome, enter zero-based half-open coordinates, drag to pan or wheel to zoom. The minimap indicates the viewport. Search exact class labels, namespaced family IDs or gene IDs. Select categories for coverage, midpoint frequency or mean full-length profiles. Independent comparison panels support ATH/ALY composition, profiles and family distribution; relative-position navigation implies no biological correspondence.

Tracks can be hidden and reordered. At regional scales, clicking overlapping blocks reveals selectable metadata and reference-forward sequence. At broad scales, selected density profiles replace individual blocks. GC is an optional supplementary diagnostic.

Exports include the selected viewport in BED, full intersecting block metadata in TSV, exact profile bins in TSV, reference-forward FASTA and the current track canvas in PNG. SVG embeds the canvas PNG, rather than providing editable vector paths. Interval/sequence exports are bounded to 1 Mb; BED viewport export is unrestricted. Profile bins intersecting the viewport retain their full genomic bounds.

## Verification

```sh
python -m unittest discover -s genome_map/tests -v
node --check genome_map/browser/js/data.js
node --check genome_map/browser/js/app.js
```

Node is optional developer tooling for syntax checks and pure data-layer tests only. Run `node genome_map/tests/test_data_access.cjs DATA_DIRECTORY PACKAGE_ZIP` against the generated synthetic fixture to verify ZIP/folder/mocked-HTTP access without a browser. Browser integration tests use optional Playwright, not an application dependency; see [tests/browser_smoke.py](tests/browser_smoke.py). [validation/validate.py](validation/validate.py) independently reconciles detailed intervals and profiles and checks all package hashes. This exhaustive validator can be slow for dense maps; it is a release check, not a client operation.

See [docs/FORMAT.md](docs/FORMAT.md), [docs/DECISIONS.md](docs/DECISIONS.md), [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md), and [docs/PROGRESS.md](docs/PROGRESS.md) for contracts, limits and research integration status.
