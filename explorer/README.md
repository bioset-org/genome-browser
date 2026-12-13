# Kmeromics Explorer

Working preliminary analytical application (`0.3.3-preview`) on the
`explorer-phase2` branch. The existing Genome Browser, builders, scientific
packages and main branch remain unchanged. See the complete
[implementation and scientific limitations report](../docs/kmeromics-explorer-phase2.md).

See the [Phase 2E interface report](../docs/kmeromics-explorer-phase2e.md) for
chart rules, adaptive-layout verification and controlled Apache update commands.

See the [0.2.2 loading and operation-feedback report](../docs/kmeromics-explorer-0.2.2.md)
for progress, cancellation, performance diagnostics and update instructions.

See the [0.3.0 report](../docs/kmeromics-explorer-0.3.0.md),
[local format specification](../docs/kmeromics-local-storage.md) and
[Android retest](../docs/android-test-0.3.0.md). My genomes uses OPFS or IndexedDB
on this device; temporary streaming remains available.

## Open the application

From a source checkout, generate local assets once:

```sh
python explorer/tools/build.py
```

Then open **`explorer/index.html` directly**. A server, Python runtime, Node,
database, external CDN and network connection are unnecessary for offline use.
Choose an existing Compact Schema 2 STORE ZIP/extracted folder, local FASTA or
FASTA.gz, or paste DNA/multi-record FASTA. Optional GTF/GFF3/BED/RepeatMasker
annotations are imported from Overview after loading FASTA. Local files stay on
the device. Assembly and optional dataset name can be supplied before FASTA load.

A distributed ZIP already contains generated assets: extract it and open
`explorer/index.html`. Keep `browser/` and `explorer/` together; the auxiliary map
reuses the original browser assets. Research genome data are selected separately
and are not included in the application-only archive.

For static HTTP hosting, copy the complete `browser/` and `explorer/` directories
to a separate staging location, then visit `/explorer/index.html`. For local HTTP
checks only, `python -m http.server 8000` from the repository root is sufficient.
Remote packages need same-origin/CORS access. Original Range, twoBit part fallback,
indexed containers, scientific IDs and offline loading are retained. This branch
does not deploy or replace the published site.

For Cloud preview authentication failures, local HTTP commands and a future
isolated `/explorer/` deployment plan, see
[alternative preview instructions](../docs/explorer-preview.md). Deployment is
not performed by these instructions.

## Analysis

Select records/range, k, strand, words, memory allowance and Structural Filters.
`ALL` means the original selected range, including ambiguity in its length but
excluding ambiguity from valid word starts. Use Include/Exclude controls or type
an explicitly grouped expression, e.g. `gene AND NOT repeatmasker`. Category IDs
are dataset-defined; absence of annotation is an error, not zero coverage.

Navigate among Overview, Statistics, Distribution, Search, Elements, Comparison
and Genome Map. Raw counts survive display-only changes. Save complete spectra
as named comparison populations before changing datasets/masks. Graph legends
and units sit above the plots. Raw windows and denominators are exportable.

k12 needs at least one 128 MiB counter array; pooled scans and separate strands
may need more. Set a suitable memory allowance or reduce k/scope/use selected
words. Explicit limits and scientific definitions are in the report. Current
separate-array mode is full-spectrum only. Gzip random access is a bounded rescan;
uncompressed FASTA/twoBit is preferable for repeated per-element analyses.

Export TSV/CSV/JSON, search BED, selected-fragment FASTA, PNG and vector SVG.
Keep metadata sidecars. If direct streaming save is unavailable, large exports
pause every approximately 8 MiB for a bounded part download; concatenate parts
in order. Cancelled parts are not complete results.

## Test

Developer requirements: Python 3.10+, Node 22+ and optional Playwright/Chromium
for end-to-end checks. These are not application runtime dependencies.

```sh
python explorer/tools/build.py
node explorer/tests/test_foundation.cjs
node explorer/tests/test_engine.cjs
node explorer/tests/test_advanced.cjs
node explorer/tests/test_worker.cjs
node explorer/tests/test_views.cjs

# Tiny synthetic fixture only, outside Git; no full scientific map build.
python explorer/tests/make_fixture.py /tmp/explorer-fixture
node explorer/tests/test_compact.cjs /tmp/explorer-fixture

# Optional independent oracle from the exact upstream checkout; no copied oracle.
KMEROMICS_CORE_ROOT=/path/to/pinned-kmeromics \
  python -m unittest discover -s explorer/tests -p test_oracle.py -v

# Optional real-browser tests. Use a virtual environment for developer packages.
pip install playwright
python -m playwright install chromium
python -m unittest discover -s explorer/tests -p test_browser.py -v

# Unchanged Genome Browser regressions.
python -m unittest discover -s tests
```

The package test uses `/tmp/explorer-fixture`; generate it first. The oracle
checks upstream HEAD exactly. All new fixtures are synthetic; real benchmark
commands and honest missing-measurement notes are in the report. The opt-in
`explorer/tools/benchmark.py --help` runs in a real browser and writes reports
outside Git. Do not run heavy tests on a busy scientific server.

## Standalone release

For Ubuntu Apache at `https://gmap.bioset.org/explorer/`, use the
[test deployment, update and rollback runbook](../docs/explorer-apache-deployment.md).
The archive includes `deployment/apache-explorer.conf` and a checksum-verifying
`deployment/release.py`; these never edit/reload Apache or rebuild genomes.


```sh
python explorer/tools/package.py \
  --output /path/outside/git/kmeromics-explorer-0.3.0-preview.zip
```

The application-only archive includes generated Worker/map assets, original
browser assets, vendor/source license notices, version information, report and
SHA-256 checksums. It contains no scientific genome packages and does not rebuild
or alter them. Validate package scientific contents with the existing original
validation commands; Explorer introduces no new genome storage format.

## Pinned core dependency

`vendor/core-0.1.0` contains compiled scalar/SIMD factories, the upstream ABI
adapter, license and checksums from `bioset-org/kmeromics` commit
`b42e491c6ea5d5abb6420c0087ac6297c87610b4` (Core 0.1.0, Emscripten 4.0.22).
There are no copied C algorithm sources. The build verifies vendored hashes.
To reproduce these release artifacts, build the exact upstream revision using
its phase-1 instructions, then run:

```sh
python explorer/tools/import_core.py /path/to/exact/core-checkout
python explorer/tools/build.py
```

Core changes require a separate agreed branch in the research repository.
All further modules should share context, source adapters, normalized masks,
Worker cancellation and metadata contracts rather than implement new counters.

## 0.3.1 resilient annotations

Default Resilient/optional Strict import, persistent quality journals and three-valued
structural masks preserve usable data without treating unknown annotations as absent.
Existing 0.3.0 local reference genomes reopen without FASTA reimport. See
[the report](../docs/kmeromics-explorer-0.3.1.md),
[Android checklist](../docs/android-test-0.3.1.md) and
[owner-run update/rollback](../docs/explorer-update-0.3.1.md).

## 0.3.2 feature orientation

Strand mode now includes Feature strand (5′→3′). Independent objects retain
overlapping contributions; coordinate unions exclude ambiguous orientation and
preserve original coordinates and feature boundaries. See
[the report](../docs/kmeromics-explorer-0.3.2.md),
[Android checklist](../docs/android-test-0.3.2.md), and
[owner-run update/rollback](../docs/explorer-update-0.3.2.md).

## 0.3.3 individual element performance

See [the paired Arabidopsis benchmark](../docs/kmeromics-explorer-0.3.3.md)
and [update, rollback and Android retest](../docs/explorer-update-0.3.3.md).

## KMeromics v2, Phase 1

Run `python3 explorer/tools/build.py` from the repository root and open
`explorer/v2.html`. See [elements, filters, versioned samples and owner-run deployment](../docs/kmeromics-v2-phase1.md).
