# Kmeromics Explorer 0.3.0-preview

Date: 2026-12-12. Branch: `explorer-phase2`. Baseline: `c452e07` (0.2.2-preview).
Release tag: `explorer-preview-0.3.0-20261212`.

## Implemented

- My genomes: device-only library, preferred OPFS payloads, IndexedDB catalog/blob
  fallback, quota/usage display, persistence request, reopen/rename, annotation
  addition/removal, integrity checks and individual genome deletion.
- One-pass FASTA/FASTA.gz preparation into independently readable UCSC-packed
  65,536-base blocks. Original headers, record IDs/boundaries, coordinates,
  N/IUPAC/soft masking and source fingerprint are retained. Original selected
  files are never changed. A complete decoded genome is not created in memory.
- All analytical modules and sequence exports can consume prepared blocks through
  the pinned Core decoder. Reopening a library genome needs no original gzip or
  file-picker permission. Reference caching remains bounded to 4 MiB per source.
- Temporary streaming remains available when saving is unchecked or storage is
  unavailable. Prepared Compact Schema 2 ZIP/folder/HTTP inputs keep their original
  twoBit, indexed containers, scientific IDs, relationships and lazy readers.
- Annotation import partitions interleaved records on disk by sequence, validates
  cross-sequence parents with a temporary ID index, externalizes text attributes,
  reuses the biological identity/reconstruction reducer and stores typed coordinate
  shards with shared metadata dictionaries. Coordinates are not repeated in the
  ordinary object metadata. Attribute/source rows are loaded for details only.
- Explicit and inferred transcripts, genes, shared exons, multipart CDS, introns,
  UTR, strand, phases, alternative parents and original attributes are preserved.
  Reconstructed transcript spans are labeled inferred genomic spans, not spliced
  mature transcripts. Original line ordinals/file hashes preserve scientific IDs
  when staging changes record order. BED/GTF/GFF3/RepeatMasker remain supported.
- Annotation scopes distinguish unannotated records/declared regions from zero
  reported features. `##sequence-region` is retained; masks outside known scope
  give an unavailable-data error, including NOT expressions. An explicitly empty
  BED category remains defined empty. Annotation-defined complements are not a
  claim of complete biological absence.
- Input/decompression/encoding/write/catalog, parent/reconstruction/merge/save
  progress and cancellation. Failed/cancelled/quota-limited annotations retain
  the previously published genome/annotation. Interrupted imports are not ready
  datasets. Checksums are checked lazily and by an explicit integrity operation.
- Direct FASTA URLs use the same pipeline with Fetch/CORS and no server proxy.
  HTTP Content-Encoding and file gzip are distinguished. Errors suggest local
  file loading. Temporary URL analysis uses bounded sequential rereads; prepared
  URL imports require no further source requests.
- Optional service-worker caching of a fixed **application-asset allowlist only**.
  Ready app assets and local genomes work without a network, including Genome
  Map. User DNA, annotation, packages and arbitrary URLs are not added to that
  cache. A standalone file ZIP never registers a service worker.

No source classification criteria, Core counting algorithms, research results,
scientific packages, monograph, main branch, existing `browser/` code or published
site were changed. Core stays 0.1.0 at
`b42e491c6ea5d5abb6420c0087ac6297c87610b4`; bundling verifies artifact hashes.
The format and publication/recovery details are in
[kmeromics-local-storage.md](kmeromics-local-storage.md).

## Import diagnosis and memory

The former annotation path admitted at most 64 MiB by default independently of
Task allowance. It retained full attribute objects alongside parsed feature rows,
transcript maps, an expanded row array and the final object model. Its estimates
accumulated intermediate/final stages. A global line-number-based workspace guard
also cannot be used unchanged after chromosome partitioning.

The new path retains a bounded chromosome model with identity/parent fields and
small text references. Rows are released as the existing reducer consumes them;
the expanded full row array is replaced by an iterator. Text staging is reclaimed
per chromosome and the temporary ID index before publication. Final coordinates,
metadata and original attribute rows live in separate shards. The optimized
chromosome model has a configurable estimate cap, at most 128 MiB; this is **not**
a promise of total browser RAM below 128 MiB. Actual object overhead, native APIs,
WASM and other tabs are separate. The app displays operation/allowance estimates
and suggestions rather than silently dropping features to fit.

A further measured issue was native gzip buffering: a single Blob stream read
was observed at 2,031,616 compressed bytes. Native decompression could queue a
large decoded output from such a write. Compressed writes are now capped at
**4 KiB**, independent of the browser's raw read chunk size. This preserves bytes
and hashes while bounding each native expansion; raw read metrics remain honest.

Before annotation import the optional, checked **Release cached calculations**
control drops derived results/comparison populations, frees masks and releases the
old WASM instance while keeping loaded datasets. Its label explains the effect;
exports are unaffected. A new Core instance is created when needed. Users can
uncheck it, but retained large spectra can increase import RAM. Raising Task
allowance alone is not the solution.

### Synthetic attribute-rich GFF3 measurement

Input: five artificial sequences, 120,000 exon records, deliberately interleaved
chromosomes, approximately 2,000-character notes per feature. Separate semantic
fixtures test transcript/CDS/UTR/alternative-parent reconstruction; this stress
fixture is not an ATH annotation or proof of real-device success.

- Compressed annotation: **2,278,776 bytes**; decoded text: **247,171,886 bytes**.
- Input feature records: **120,000**, final objects: **120,000**, no feature loss.
- Stored annotation payload: **7,441,853 bytes**.
- Peak staged text: **249,820,770 logical bytes**; peak simultaneous staged/output
  payload: **251,309,127 logical bytes**. These exclude filesystem allocation
  overhead and the temporary IndexedDB parent-index implementation overhead.
- Largest chromosome final-model estimate: **25,384,650 bytes**. This is a model
  serialization/overhead estimate, not measured heap or RSS.
- Legacy temporary import with the 64 MiB setting reproduced its workspace error.
  Optimized import completed; a profiled run took **135.136 seconds**.

CDP sampled the actual Worker V8 heap/backing storage every approximately 100 ms,
with GC requested **before** each trial, not inside imports:

| Profiled candidate | Peak used V8 heap | Peak backing storage |
|---|---:|---:|
| Optimized model before compressed-input cap | 60,835,484 B | 238,529,582 B |
| With 4 KiB compressed input pieces | 58,947,408 B | 41,987,886 B |

Sampling can miss short peaks. Backing storage includes buffers/external storage;
these columns are not total process RAM and must not be blindly added. A separate
short observed Chromium process-tree RSS sample was approximately 889 MB, including
browser processes/shared pages; it is not the Worker model size, unique memory or
an Android peak. Real-device total RAM was unavailable. The checked cache-release
option and bounded buffering should be exercised on the actual Android GFF3 next.

Reproduce on an owner workstation, keeping generated files outside Git:

```sh
python explorer/tools/build.py
python explorer/tools/make_annotation_fixture.py --output /tmp/explorer-annotation-fixture
python explorer/tools/benchmark_annotation.py \
  --fasta /tmp/explorer-annotation-fixture/genome.fa.gz \
  --annotation /tmp/explorer-annotation-fixture/annotation.gff3.gz \
  --synthetic-input --output /tmp/explorer-annotation-memory.json
```

The fixture generator is deterministic in content; gzip container timestamps and
thus compressed-input fingerprints can differ. Keep the generated input hashes
with any comparison. Timings below are exploratory shared-cloud measurements,
with profiling/regression activity during some runs, not controlled Android speed
claims or guaranteed speedups.

## Synthetic reference/analysis performance

Full spectrum k4/k8/k10/k12, two independent scans per mode/k; completed result
objects were dropped to prevent result-cache reuse. A seeded 65,536-base canonical
DNA chunk was repeated to the requested length in one clearly artificial record.
The sample does not model biological diversity, IUPAC cost or multichromosome
pooling. Mixed symbols and record boundaries are checked separately for correctness.

Times are seconds. Each k column pair is **temporary gzip / prepared local** mean
request time, including Worker/transport but excluding asynchronous Canvas work.

| Bases | Prepared import s | Packed reference B | k4 gzip | k4 local | k8 gzip | k8 local | k10 gzip | k10 local | k12 gzip | k12 local |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1000000 | 0.311 | 250384 | 0.094 | 0.059 | 0.082 | 0.074 | 0.122 | 0.079 | 0.229 | 0.163 |
| 10000000 | 2.276 | 2503672 | 1.296 | 0.632 | 1.375 | 0.764 | 1.736 | 0.962 | 2.430 | 1.283 |
| 30000000 | 4.975 | 7510992 | 3.592 | 1.245 | 3.676 | 1.326 | 4.433 | 1.649 | 5.073 | 2.282 |
| 120000000 | 32.161 | 30043968 | 22.547 | 4.993 | 19.183 | 4.729 | 18.368 | 5.654 | 21.745 | 10.882 |
| 250000000 | 44.837 | 62591560 | 29.091 | 9.825 | 29.461 | 10.277 | 33.698 | 12.086 | 44.709 | 19.809 |

At 1 million bases the pre-existing 4 MiB cache can also hold the temporary gzip
sequence, so neither mode needs another decompression. At 10/30/120/250 million,
each temporary scan recorded one gzip scan; every prepared scan recorded zero.
After reopening, window analysis and exact search also recorded zero gzip scans.
The canonical packed size is approximately 0.25 byte/base plus 24 bytes per block;
ambiguous symbols and soft masks add data and are never removed to reduce size.

Measured WASM linear memories were 16,777,216 and 161,218,560 bytes in this
single-record matrix. They are exact linear-memory sizes, not Worker heap or
whole-browser RAM. Other record counts/strand modes/masks can require more arrays;
one dense k12 UInt64 spectrum alone is 128 MiB. Exports distinguish source file
bytes, prepared payload bytes, actual cache occupancy/limit, source metadata
**estimate**, annotation stored bytes, WASM heap and retained-result estimates.

Import diagnostics separately record raw reads/hash, decoded pipeline waits,
FASTA parser work, twoBit encoding and local writes. Analysis records local-block
reads, input preparation, Core feed/finish, masks, result-summary preparation and
worker total. Native decompression CPU is not separately exposed; its pipeline
wait overlaps input reading and must not be added as an independent CPU duration.
The interface retains original completed calculation time in the section and
export metadata; visual changes do not rerun science. Technical diagnostics expose
DOM/response-to-paint timing, which does not claim asynchronous graph completion.

```sh
python explorer/tools/benchmark_local.py --repeats 2 \
  --output /tmp/explorer-local-full-matrix.json
# Optional smaller engineering run:
python explorer/tools/benchmark_local.py --sizes 1000000,10000000,30000000 \
  --repeats 2 --output /tmp/explorer-local-small.json
node explorer/tools/benchmark_masks.cjs > /tmp/explorer-mask-lookups.json
```

The independent JavaScript membership microbenchmark compares binary lookup,
sequential cursor and bit mask over the same normalized intervals. It checks equal
selected counts and distinguishes bitset preparation from scans. Packed interval
bytes are logical representations, not measured JavaScript object heap. The
cursor remains a future Core transport/kernel optimization; this release retains
the validated Core interval/bitset implementations rather than assuming WASM or
a new cursor must be faster. Repeated source decompression was the larger issue.

Final dataset-instance/header/scope/locale metadata changes do not alter packed
DNA, the Core feed or the measured storage payloads. The engineering measurements
were reused for those metadata-only edits, with targeted scientific/storage/UI
regressions rerun rather than repeating the long matrix.

## Interface

Overview and Search use compact numeric summaries for a single record, comparative
bars for multiple records, real sequence labels and bp/kb/Mb units. Display samples
are labeled. Full headers improve human labels; exact IDs/full headers are also
in analytical export metadata. The internal `user|` key is not used as a biological
name in plots/tables. Integer cards rearrange instead of breaking digits, and
frequency formatting remains bounded without changing exact exported values.
Axes use one numeric style per axis, long category/k-mer labels can rotate, and
Top excludes absent words while Full spectrum retains them. Separate-curve scaling,
structural filters, tables, exports, navigation and touch handling remain.
My genomes stays separate from the seven analytical sections. Independent imports
of identical DNA have separate stable local dataset-instance IDs and annotation
histories; content/reference fingerprints remain separate scientific identities.

## Validation and limits

- Existing 46 Genome Browser regressions passed; original browser/builder/schema
  files are unchanged.
- Explorer end-to-end/reference/release suites passed, including the 1/10/30/60 s
  feedback tests, six widths (360/390/430/768/1024/1440) and landscape, and 144
  independent phase-1 reference cases.
- Complete k1–k12 C count arrays were SHA-256 compared **inside the Worker** between
  FASTA, gzip, prepared and reopened sources; arrays were not transferred into DOM.
  IUPAC/case, per-record boundaries, arbitrary cross-block ranges, masks, windows,
  exact search, reverse sequences and prior twoBit/package regressions remain tested.
- Browser-profile restart restored genome, annotation and fingerprint. Tests cover
  OPFS, forced/actual OPFS-unavailable IndexedDB fallback, unavailable storage with
  temporary mode, quota injection, cancellation, interrupted staging, corrupt data,
  annotation-only removal and full deletion. GTF objects/attributes are compared
  against the existing importer, including multipart CDS and inferred structures.
- HTTP/file ZIP/folder workflows remain compatible. Service-worker tests reopen
  the final app URL, library, computation and Genome Map without network; request
  capture checks no genome/annotation payload uploads or implicit source rereads.
- No real ATH/ALY/human input or physical Android import was available here. Owner
  ATH observations/controls are clearly marked as supplied observations in
  [android-test-0.3.0.md](android-test-0.3.0.md), not substituted for independent tests.

Persistent browser storage can be evicted/cleared and differs by origin/profile.
Older/private/file browsers may prohibit storage or service workers; temporary
streaming and the standalone ZIP remain the fallback. Without Web Locks use one
importing tab; automatic orphan reclamation is disabled to avoid deleting another
tab's work. Huge single-chromosome models/record catalogs can still hit explicit
admissions; no arbitrary feature filtering is used to hide this. Original files
and independent backups remain necessary. My genomes persists FASTA-derived local
datasets; existing Compact packages continue to open through Data sources without
making another genome copy. Pasted snippets are temporary by default.

## Standalone release, owner update and rollback

No public deployment is performed. The ZIP contains local application/WASM/map
assets, optional app-only service worker, format/test/update docs, licenses,
VERSION.json and SHA256SUMS; scientific packages remain external. Extract and open
`explorer/index.html`. Node/Python/server software is unnecessary for normal use.
Developer tests/benchmarks require Python/Node and Playwright/Chromium.

For server-only downloading, use the immutable tag and build application assets
only; this does not compile Core or invoke genome builders:

```sh
mkdir -p /root/projects/kmeromics-map-releases/explorer-application
git clone --depth 1 --branch explorer-preview-0.3.0-20261212 \
  https://github.com/bioset-org/genome-browser.git /tmp/explorer-0.3.0-source
python3 /tmp/explorer-0.3.0-source/explorer/tools/package.py --output \
  /root/projects/kmeromics-map-releases/explorer-application/kmeromics-explorer-0.3.0-preview.zip
cd /root/projects/kmeromics-map-releases/explorer-application
sha256sum kmeromics-explorer-0.3.0-preview.zip > kmeromics-explorer-0.3.0-preview.zip.sha256
```

Alternatively transfer the delivered ZIP and SHA-256 sidecar. A server-generated
ZIP may differ in container timestamps; verify/use its own sidecar. Stage using
the previously verified helper; choose unused source/archive/release paths:

```sh
cd /root/projects/kmeromics-map-releases/explorer-application
sha256sum -c kmeromics-explorer-0.3.0-preview.zip.sha256
EXPLORER_ARCHIVE="$PWD/kmeromics-explorer-0.3.0-preview.zip"
EXPLORER_SHA=$(sha256sum "$EXPLORER_ARCHIVE" | cut -d ' ' -f 1)
EXPLORER_TOOL=/srv/kmeromics-explorer/current/deployment/release.py
sudo python3 "$EXPLORER_TOOL" status
sudo python3 "$EXPLORER_TOOL" stage --archive "$EXPLORER_ARCHIVE" \
  --sha256 "$EXPLORER_SHA" --version 0.3.0-preview
# Owner activates after reviewing staging:
sudo python3 "$EXPLORER_TOOL" activate 0.3.0-preview
curl --fail https://gmap.bioset.org/explorer/VERSION.json
curl --fail --location --output /dev/null https://gmap.bioset.org/explorer/
curl --fail --output /dev/null https://gmap.bioset.org/
```

Force-refresh Explorer; confirm 0.3.0, then perform the Android retest. Wait for the
new app-cache ready status before testing network-off operation. No Apache Alias
change or reload is required. Local data stay on the same origin during app asset
updates. No genome-map release is rebuilt or moved.

```sh
# Owner rollback if needed:
sudo python3 "$EXPLORER_TOOL" rollback
```

An older 0.2.2 app does not use My genomes; it does not erase the new library.
If rolling back, use online force-refresh so the versioned service-worker asset
cache updates to the server's files, or unregister **only the Explorer-scoped
service worker** in browser settings. Do not clear site storage if keeping local
genomes. The original Genome Browser root remains outside Explorer's service-worker
scope. First-time Apache setup is in `docs/explorer-apache-deployment.md`.
