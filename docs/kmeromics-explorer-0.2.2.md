# Kmeromics Explorer 0.2.2-preview — loading and calculation feedback

Date: 2026-12-12. Branch: `explorer-phase2`. Baseline: `efcd641`.
Release tag: `explorer-preview-0.2.2-20261212`.

## Changes

Starting a load or analysis immediately opens a fixed operation bar, before the
Worker request is posted. It remains visible when the page scrolls. The initiating
button is disabled until completion; another scientific operation is rejected
with an explicit message rather than silently queued. Cancel exists only while
an operation is active. Paging cannot steal its cancellation target. Slow
spectrum-view preparation also receives an indicator; a new scientific task can
supersede that presentation work without discarding scientific results.

The bar shows stage, record, elapsed time and available counters. Local import
reports reading/decompression, FASTA processing/sequence identification and dataset
preparation. Analysis reports preparation, structural masks, sequence reading,
calculation and result preparation. Percentages always name their denominator:
compressed input bytes, genomic bp, or elements of the current chromosome. Input
byte completion is **not** completion of parsing or the whole operation. Unknown
stages use native animated indeterminate progress and a 250 ms elapsed-time update.
No fabricated overall percentage is assigned to a multi-stage pipeline.

Validation and processing errors appear beside the initiating form as well as in
status. Empty FASTA/text/HTTP/annotation inputs give explicit errors. Choosing no
file in a cancelled file picker does not start an operation. A successful import
opens Overview and scrolls to its beginning. Cancelling a load never registers a
partial source. Reader cancellation propagates into pending local stream reads.
Calculations retain the existing cooperative Worker cancellation and bounded
block processing. The UI remains usable while a Worker is busy.

Research context now explicitly labels **Chromosomes / Sequences** and the
selected count. A dataset can be renamed after import. This changes its display
name only; fingerprints, sequence/object IDs, annotations and existing results
remain unchanged. Local original filenames are retained in descriptors and new
analytical metadata. Collapsed dataset summaries use one ellipsized line (the
full summary is available as a title); parameters use another line. Long numeric
card values wrap inside their own card instead of overlapping adjacent cards.

## Diagnosis and bounded sequence reuse

Previously the status lived below all three import forms, frequently outside a
phone's viewport. Unknown progress was drawn as a zero-valued bar, there was no
elapsed clock, and Cancel was always visible but disabled. A changing off-screen
message therefore looked like an unresponsive button.

A new scan of a gzip FASTA formerly always restarted reading, decompression and
parsing at the beginning of the file. Exact repeated scientific analyses could
already reuse the result cache, but changing the analysis or range required a
new sequence scan. Gzip is not an indexed random-access sequence format.

The existing **4 MiB per-source decoded block cache** is now also used for gzip,
including blocks produced while identifying records. A request entirely resident
in that cache avoids reading/decompression. A cache miss performs one sequential
scan, retaining only its bounded tail; it does not restart gzip for each tile.
Large chromosomes still require new scans. Neither a complete Arabidopsis genome
nor all chromosomes are retained decoded. Existing memory admission already
reserves 4 MiB for each local source. No genome storage format was introduced or
changed. Uncompressed FASTA or prepared twoBit remains preferable for extensive
repeated per-element analysis.

### Measured synthetic source benchmark

These are Node 24.22.3 measurements on the development machine, **not Android or
real-genome performance estimates**. Two sequential reads followed an import.
The highly compressible artificial DNA contains ACGTN; no research inputs were
used. Milliseconds below include sequence retrieval only, not k-mer computation.

| Synthetic length | Before: repeated reads, ms | After: repeated reads, ms | Gzip scans per repeated read, before → after |
|---|---:|---:|---:|
| 1,048,576 bp | 77.024 / 105.838 | 0.284 / 0.051 | 1 → 0 |
| 8,388,608 bp | 491.833 / 599.175 | 391.210 / 409.343 | 1 → 1 |

The small-data reuse is established by zero additional file bytes and gzip scans,
not just elapsed time. The large case still rescans and stays within 4,194,304
cached bytes; timings vary with runtime scheduling and are not a speed guarantee.
Initial import after the change took 86.006 ms / 460.126 ms respectively in this
run. Raw results are in `docs/measurements/explorer-0.2.2-source-io.json`.
Reproduce without reading research files:

```sh
node explorer/tools/benchmark_fasta.cjs > /tmp/explorer-source-io.json
```

### Timing definitions and real-device diagnostics

Expand **Research context → Technical details · performance** and use **Export
performance diagnostics** after loading or analysis. The JSON records application
version, last-operation measurements and source-load counters. Browser timings
can be quantized, especially for small inputs; zero is a valid measured duration.

- `file_read_wait_ms`, `file_bytes_read`: raw local stream reads and bytes consumed.
- `decompression_pipeline_wait_ms`: waits for decoded gzip output, including
  upstream reading and native decompression scheduling. This overlaps raw read
  waits and is **not isolated decompressor CPU time**. Native DecompressionStream
  does not expose that CPU time.
- `fasta_parse_ms`: active JavaScript FASTA parser sections, excluding downstream
  consumer suspension and stream read waits. `fingerprint_ms` separately measures
  compressed-file hashing during import.
- `gzip_scans`, `sequence_cache_hit_bases`: direct evidence of rescans or reuse.
- `wasm_input_prepare_ms`: preparing/copying input and, for twoBit, adapter decode
  and temporary-buffer management. `wasm_feed_ms`: existing Core feed calls.
- Existing `prepare_ms`, `mask_ms`, `compute_ms`, `total_ms` retain their meaning;
  `compute_ms` includes input preparation and must not be added to its new parts.
- `worker_roundtrip_ms`: dispatch through response, including queue/startup and
  serialization. It is not a pure transfer time. `dom_render_ms` measures synchronous
  result DOM work; `result_to_paint_ms` measures response to the next animation
  frame, including render/layout scheduling, not asynchronous graph completion.
- A result-cache hit is labeled explicitly; its scientific timing fields describe
  the original computation, while roundtrip describes the current request.

For a physical Android test, import the actual FASTA.gz, export diagnostics, run
Overview composition, Statistics and Distribution, exporting after each operation.
Repeat identical and changed-mask analyses. Compare gzip scan counters and timings;
keep device/browser version, file fingerprint, k, scope and mask with the reports.
No new real ATH/ALY or physical-device speed/RSS measurements were available here.
Do not infer mobile memory consumption from the small synthetic timing benchmark.

## Verification

The existing 46 Genome Browser Python regressions passed. Nine Explorer Python
end-to-end/reference/release tests passed, including 144 independent phase-1
reference cases, HTTP/offline operation, ZIP/folder/twoBit compatibility and the
six-width layout matrix (360, 390, 430, 768, 1024, 1440 px plus landscape).
Node foundation, engine, advanced, views, compact, Worker and new source-feedback
suites passed. Full FASTA/twoBit arrays remain equal for k1/2/3/4/6/8/10/12;
scalar/SIMD, boundaries, masks, ambiguity, exports and cancellation remain checked.

The new rendered feedback test uses deliberate **test-only Worker delays** of
1, 10, 30 and 60 seconds, concurrently in independent pages. It checks immediate
feedback, disabled initiating buttons, indeterminate progress, visible fixed bar
when scrolled, completion to Overview, hidden inactive Cancel and elapsed time.
It also checks cancellation, missing FASTA, corrupt gzip, invalid alphabet,
renaming without fingerprint change, clipped long names and large number layout.
Those delays are never included in the shipping application and are not biological
performance measurements. A separate Node regression verifies cancellation of a
blocked read, exact cached cross-block ranges and bounded eviction above 4 MiB.

```sh
python explorer/tools/build.py
python -m unittest discover -s tests
node explorer/tests/test_source_feedback.cjs
# Use the pinned upstream checkout; no Core code is copied into this repository.
KMEROMICS_CORE_ROOT=/path/to/kmeromics-core-phase1 \
  python -m unittest discover -s explorer/tests -v
```

The end-to-end tests require developer-installed Playwright and Chromium. These
are not runtime dependencies. `test_feedback.py` takes at least 60 seconds.
Rendered synthetic screenshots and machine-readable test logs accompany the release.

## Standalone release and owner-executed update

The ZIP includes local Worker/WASM/map assets, licenses, docs, VERSION.json and
SHA256SUMS. Extract it and open `explorer/index.html` directly. Scientific packages
remain external; nothing needs rebuilding. No public deployment has been performed.

For a server-only download, use the immutable source tag and build **application
assets only** (this does not invoke genome builders or compile Core):

```sh
mkdir -p /root/projects/kmeromics-map-releases/explorer-application
git clone --depth 1 --branch explorer-preview-0.2.2-20261212 \
  https://github.com/bioset-org/genome-browser.git /tmp/explorer-0.2.2-source
python3 /tmp/explorer-0.2.2-source/explorer/tools/package.py --output \
  /root/projects/kmeromics-map-releases/explorer-application/kmeromics-explorer-0.2.2-preview.zip
cd /root/projects/kmeromics-map-releases/explorer-application
sha256sum kmeromics-explorer-0.2.2-preview.zip > kmeromics-explorer-0.2.2-preview.zip.sha256
```

That ZIP records its own checked-out source commit and file checksums. ZIP
container timestamps can differ from the delivered prebuilt archive, so use its
own checksum when staging. This source route requires no Node on the server.
Choose an unused clone/output path rather than overwriting an earlier release.

Alternatively obtain the delivered ZIP and SHA-256 sidecar, copy them to the existing server's
application-release directory and verify the sidecar there. Then stage using the
already verified deployment helper from the current installation:

```sh
cd /root/projects/kmeromics-map-releases/explorer-application
sha256sum -c kmeromics-explorer-0.2.2-preview.zip.sha256
EXPLORER_ARCHIVE="$PWD/kmeromics-explorer-0.2.2-preview.zip"
EXPLORER_SHA=$(sha256sum "$EXPLORER_ARCHIVE" | cut -d ' ' -f 1)
EXPLORER_TOOL=/srv/kmeromics-explorer/current/deployment/release.py
sudo python3 "$EXPLORER_TOOL" status
sudo python3 "$EXPLORER_TOOL" stage --archive "$EXPLORER_ARCHIVE" \
  --sha256 "$EXPLORER_SHA" --version 0.2.2-preview
```

Review staging before activating. These next commands are for the owner to run
when ready to update; this development task does not execute them:

```sh
sudo python3 "$EXPLORER_TOOL" activate 0.2.2-preview
curl --fail https://gmap.bioset.org/explorer/VERSION.json
curl --fail --location --output /dev/null https://gmap.bioset.org/explorer/
# Confirm original Genome Browser remains available, then test synthetic data.
curl --fail --output /dev/null https://gmap.bioset.org/
# If required:
sudo python3 "$EXPLORER_TOOL" rollback
```

Force-refresh Explorer on Android so old HTML/JavaScript are not reused. Test an
empty FASTA selection, synthetic example, real FASTA.gz load/cancel and an analysis.
No Apache Alias change or reload is needed for this application-only symlink
update. Existing compatible genome URLs, ZIPs and folders remain usable. The
previous release is preserved for rollback. For first-time Apache setup or an
alternative verified helper path, see `docs/explorer-apache-deployment.md`.

Core remains 0.1.0 at `b42e491c6ea5d5abb6420c0087ac6297c87610b4`;
vendored checksums, scientific definitions, existing Browser files, genome
packages, research sources, main and published site are unchanged.
