# Kmeromics Explorer — Phase 2 implementation report

Date: 2026-12-11. Application: `0.2.0-preview`. Development branch:
`explorer-phase2`. Genome Browser baseline: `d0a7f584d341847ddeee3bd4382bb4d7de4a8590`.

## 1. Scope and evidence

This is a working preliminary analytical application, not an interface mockup.
Its seven sections execute local analyses using the pinned Kmeromics Core.
The preliminary release has explicit admission limits and the limitations in
section 10; it is not a claim that all whole-genome/mobile workloads are validated.

Inputs to design were the [Explorer audit](https://github.com/bioset-org/kmeromics/blob/b42e491c6ea5d5abb6420c0087ac6297c87610b4/docs/kmeromics-explorer-audit.md)
and [Core phase-1 report](https://github.com/bioset-org/kmeromics/blob/b42e491c6ea5d5abb6420c0087ac6297c87610b4/docs/kmeromics-core-phase1.md).
The exact dependency is `bioset-org/kmeromics`, branch `core-phase1`, commit
`b42e491c6ea5d5abb6420c0087ac6297c87610b4`, Core version `0.1.0`.
Scalar and SIMD release factories were compiled with Emscripten 4.0.22 and
imported with their upstream adapter and license. `explorer/vendor/core-0.1.0/manifest.json`
records artifact checksums. No core C algorithm sources are duplicated here;
no core algorithm changes were required.

No changes were made to existing `browser/`, builder/validation code, scientific
packages, source datasets, research computations or the published site. The
application is separate at `explorer/index.html`. No genome rebuild is needed.
The application-only release contains no research sequences or annotations.

## 2. Implemented analytical sections

| Section | Actual implementation |
|---|---|
| Overview | Manifest/FASTA inventory, assembly and fingerprint, record selection, sequence/annotation scope, explicit selected-composition scan, per-record A/C/G/T/ambiguity and pooled composition. Known metadata and computed values remain separate. |
| K-mer Statistics | Exact UInt64 full spectra k1–k12 subject to admission; forward, reverse, canonical or separate arrays; selected-start frequency, source-start contribution, per-kb, iid and O/E; bounded paged tables, exact-word lookup, top/bottom ranking, frequency/O/E filters, multiword selection and full streaming export. |
| K-mer Distribution | Selected words, editable window/step, original reference coordinates; single or compact multi-record profiles, shared or explicitly independent scales, heatmap, paged raw windows, optional structural coverage context. |
| Sequence Search | Exact forward/both-strand, overlapping and palindromic hits; chosen records/range/mask, total counts, per-record totals, window profiles, capped coordinate preview, map navigation and full coordinate export by rescan. |
| Element Statistics | Union of selected category/mask versus independent original elements; original genomic multipart segments, per-element counts/denominators, histogram, length scatter, mean, median/quantiles, extremes and sortable pages. No inferred spliced transcript statistics. |
| Comparison | Two to six saved independent spectra from different datasets, records or masks; compatible k/strand enforced, comparative frequencies, O/E and differences, complete-spectrum Pearson correlation, bounded sampled display and paged tables. |
| Genome Map | Existing browser in an auxiliary shell; existing readers, annotations, references, families, catalog relations and alignment evidence remain accessible for prepared packages. Local annotation map adapter and optional computed k-mer preview track. |

All sections share one research context: dataset/fingerprint, records/range, k,
words, strand, structural expression, window/step and normalization. Module
settings are separate. Page changes preserve context; display normalization,
plot layout and axis changes reuse raw counts. Scientific results from older
parameter revisions cannot replace the current view. Comparison populations
retain their own contexts and fingerprints and can be removed independently.
Context JSON is exportable. Automatic session restoration after closing the
browser is not implemented.

## 3. Architecture and sources

`common.js` defines context, interval algebra and admission. `sources.js` adapts
local FASTA and unchanged Compact readers. `annotations.js` validates imports.
`engine.js` owns the reusable WASM instance and C jobs. `advanced.js` reduces
per-element/comparative results and supplies map RPC. `worker.js` serializes
requests, cancellation and progress. `export.js` streams with acknowledgement
backpressure. `client.js` is the UI Worker client. `plots.js` shares vector
geometry between Canvas and SVG. `map-bridge.js` supplies an auxiliary shell
without editing the existing browser. Additional future analyses can share
these context/source/mask contracts; unimplemented modules have no empty tabs.

`tools/build.py` verifies core artifact hashes and embeds local assets into a
Blob Worker source. This avoids file-origin ES-module/fetch restrictions. Both
scalar/SIMD WASM factories include their binary locally; feature detection
selects SIMD or scalar and reuses the instance. Python is build/test tooling,
not a browser runtime or required server. There are no runtime CDNs/frameworks.

### Prepared Compact Schema 2

The original manifest, indexed binary containers, dictionaries, twoBit and
supplementary masks remain unchanged. Data access supports HTTP, STORE ZIP and
folder File API. twoBit bytes and N/soft/IUPAC runs are passed in bounded chunks
through the pinned adapter's `withTwoBit`/C feed interface; the whole chromosome
is never decoded to a JS string. Original File.slice, HTTP Range and bounded
no-Range part fallback are retained. A static server without Range must serve
the package's existing bounded reference parts; a large unsplit reference
without Range fails clearly rather than downloading the whole chromosome.

Sequence availability and annotation analysis scope are independent. In
particular, the ALY assembly's additional sequences are not silently promoted
to the eight analyzed primary scaffolds. Annotations outside known exported
coverage/analysis scope are unavailable, even if DNA exists. Selectors preserve
original class/family namespaces, roles and scientific identifiers. Annotation
tracks and coverage unions are not promoted to authoritative classifications.
Original classified, final evidence, residual, missing and unclassified layers
keep their package-defined meanings. No source coverage accounting is rebuilt.

### Local FASTA, FASTA.gz and text

FASTA validation is streaming, with independent multi-record identities,
case/IUPAC preservation, length checks and incremental SHA-256 of original file
bytes. Uncompressed files have sparse byte checkpoints for random access;
DNA chunks have a bounded cache. gzip uses native streaming decompression and
rescan rather than whole-file expansion. Text entry is limited to 2 MiB;
FASTA files are the larger-input route. No local sequences are uploaded.

Local dataset identity includes assembly and reference hash; annotation imports
add file hashes, explicit alias/category policy and policy version. A compressed
and uncompressed FASTA can have different input fingerprints even when their
biological contents agree. A Compact fingerprint is SHA-256 of manifest bytes,
with original source hashes retained; it is not a new full-package verification.

## 4. Structural filters and biological identity

Available categories are manifest/import driven. Include/exclude/no-filter
controls generate explicitly grouped AND/OR/NOT expressions; arbitrary valid
expressions are editable. Interval union/intersection/subtraction preserves
original coordinates. Adjacent selected intervals may be normalized into one
continuous run; excluded or ambiguous bases and different FASTA records never
create artificial adjoining k-mers. Overlapping coverage is counted once.

Masks report source/selected lengths, coverage, continuous interval count and
actual C-computed eligible starts for the chosen k. A present empty BED category
is an empty selection. A missing category or out-of-scope annotation produces
an availability error, including under NOT; it cannot imply biological absence.
Intergenic means complement of supplied gene/pseudogene spans within declared
annotation scope, not a completeness assertion. No generic Residual DNA label
is inferred from arbitrary missing annotation.

GTF quoted attributes and GFF3 ID/Parent/percent encoding are parsed separately.
GTF/GFF3/RepeatMasker one-based closed coordinates convert to zero-based
half-open; BED already uses that convention. Aliases must be supplied explicitly.
Bounds, sequence IDs, strand and phase are checked before publishing imports.
GFF3 embedded FASTA is ignored as annotation but included in its original file
hash. Reimporting the same annotation is rejected to avoid duplicate elements.

Genes use gene IDs, not alternative transcript counts. Missing GTF gene spans
may be inferred from supplied transcript/child extents with provenance and an
incompleteness warning; the ends are not extended by biological assumptions.
Introns are gaps between exons within a transcript. Identical strand/coordinate
exons, introns and UTRs are deduplicated across transcript memberships; overlapping
nonidentical objects remain independent. CDS parts group by transcript, with
multi-parent expansion. Explicit 5′/3′ UTR labels are retained; generic UTR polarity
is derived only with CDS and strand context. Other supplied categories survive.

BED12 parts and CDS parts retain genomic gaps; they are not concatenated.
RepeatMasker fragments group by original insertion ID and strand within the
source namespace, not by repeat-family label. TE annotation uses the existing
class-prefix convention and does not prove an intact mobile element. Catalog
family membership roles are deduplicated by original scientific object ID;
object kind/provenance is retained. Catalog footprints are not asserted to be
validated repeat-copy counts. Existing `countable:false` merged coverage runs
and alignment envelopes reject individual-element mode; they remain usable
as interval-union populations. No blanket countability change was made.

Independent elements may overlap, so their totals can exceed union totals.
Per-element unweighted mean frequency is explicitly distinct from pooled
sequence frequency. Quantiles use linear interpolation over defined values;
undefined elements are counted separately.

## 5. Definitions, output and reproducibility

C owns counting, exact search, window accumulation and normalization. A valid
start requires all k consecutive canonical bases to lie within the selected
population, the same record and current analysis range. N and all other IUPAC
ambiguities break eligible runs. Soft masking preserves original case and does
not itself exclude A/C/G/T. No smoothing or biological classification is added.

For count C, selected eligible starts S, source eligible starts U and selected
genomic length L, the independent metrics are C, C/S, C/U and 1000C/L. The pinned
core computes iid probability from selected canonical mononucleotide composition
and its strand policy; O/E is (C/S)/iid. A zero denominator gives NA, not zero.
Search uses query-length starts rather than context k. iid/O/E for exact queries
longer than 12 are unavailable in the pinned core and explicitly remain NA.

Windows are reference-coordinate intervals with independently supplied size and
step, clipped to the requested range. Only words fully inside a window are
counted. Sliding windows overlap and must not be summed as independent bins.
Even nonoverlapping window counts can omit starts crossing window edges, so
agreement with global counts requires comparable valid-start definitions.
Under 100 eligible starts is flagged low support, not removed. All raw counters
and denominators are retained for export. Large displayed plots use min/max
window envelopes rather than interpolation; exact raw windows stay in tables
and exports. Visual min/max reduction is labeled.

TSV/CSV/JSON spectra, raw windows, coordinate search, elements and comparisons
are streamed. Search BED uses zero-based coordinates with comment headers.
FASTA exports each original selected continuous fragment separately and supports
reverse complement including IUPAC/case. Exports include metadata in JSON,
comment headers or an accompanying metadata sidecar: application/core versions
and revision, source fingerprint/assembly, context/mask, ranges, strand,
normalization, size/step, counters/denominators and timing details. Multi-population
exports include all population contexts. PNG/SVG graphs have metadata sidecars.
Analytical SVG contains vector paths/text/rectangles; the unchanged legacy map's
SVG wrapper is clearly labeled as a raster wrapper, not editable vector geometry.

## 6. Memory, cancellation and mobile behavior

All DNA work and imports execute in a Worker. Work is serialized, with bounded
chunks, yield points, cancellation/progress, one reusable core instance and
stale-result guards. Cached results are evicted unless pinned for comparison.
Masks are reused (up to 16 MiB logical); reference byte cache is 8 MiB, ordinary
package cache 8 MiB, local decoded DNA cache 4 MiB. Local annotation import has
a 64 MiB logical workspace allowance, FASTA metadata 8 MiB. These are admission
estimates, not guarantees about browser RSS or JS object overhead.

One dense k12 UInt64 array is 128 MiB. Pooled scans can require two arrays;
separate strands double counter storage. Working-memory controls allow
32–448 MiB. Refusals suggest reducing k, scope, window/words or pinned populations.
A grown WASM linear heap may remain allocated for reuse. The app does not claim
that k12 is safe on every phone. Dataset metadata also has a 128 MiB loading/import
admission, with at most six resident datasets. Admission reserves each source's
bounded caches as well; reload to release sources if necessary.

Tables page at most 200 rows, ranked traversal is limited to top/bottom 10,000;
word-order traversal and streaming export cover the full spectrum. Window output
is admitted up to 100,000 rows and a 32 MiB logical allowance. Coordinate preview
is at most 1,000 hits; complete counts are retained and export rescans all hits.
Per-element mode admits 50,000 objects and 64 MiB logical result size;
admission additionally reserves a 96 MiB result/detail workspace. Selected
word count is at most 16. Large fallback downloads use 8 MiB acknowledged parts;
where available File System Access streams directly to disk. Concatenate parts
in order; partial cancelled downloads are not complete analyses.

Responsive layout has no required horizontal body scroll; wide tables scroll
inside their containers. Canvas uses the existing direction-lock/pinch handler
and `touch-action:pan-y`: vertical gestures can scroll the page and horizontal
ones navigate graphs. Axes use width-aware ticks. The tests check 390 px width,
file/HTTP operation and absence of JS errors. These checks do not replace manual
touch testing on physical iOS/Android hardware.

## 7. Validation performed

All fixtures were synthetic and built outside Git; no scientific full build ran.

- Existing Genome Browser Python regression suite: **46 tests passed**. This also
  invokes existing JS scientific data/profile/catalog integration tests.
- Explorer foundation, real-WASM engine, advanced reducer/export, Worker and
  Compact parity Node suites passed.
- Independent pinned phase-1 Python oracle: **144 cases** (k1–k6, four strand
  policies, full/empty/overlapping masks, palindromic/nonpalindromic queries),
  checking complete arrays, source/selected starts, composition and coordinates.
- Complete scalar/SIMD counter parity and cancellation after progress, clean
  rerun and bounded-memory rejection passed in actual Workers.
- Full UInt64-array hashes for **k1, k2, k3, k4, k6, k8, k10, k12** agreed between
  FASTA and Compact twoBit on a 100,000-bp synthetic region, including N/IUPAC,
  soft masks; window/annotation/family/scope and ZIP/folder agreement passed.
- Chromium: **three end-to-end scenarios passed**, covering direct file and HTTP,
  prepared HTTP Range/no-Range and offline ZIP/folder parity, local sequence,
  annotations, pooled/individual elements, comparison, real SVG and original map
  with dynamic k-mer preview. Context persistence and mobile width were checked.

Commands are in `explorer/README.md`. The upstream independent oracle is loaded
from its pinned checkout rather than copied. A source-byte FASTA hash is not
mistaken for a scientific assertion that different packaging is different DNA.

## 8. Measured performance — synthetic only

Raw repeated measurements are summarized in
`docs/measurements/explorer-phase2-synthetic.json`. Chromium 151.0.7922.34 on the
cloud Linux workstation scanned a synthetic 300,000-bp FASTA and analyzed one
100,000-bp, largely mononucleotide region; three repeats, forward, ALL mask,
10-kb windows/steps, one selected word and query ACGTACGT. Initial source load
was **196 ms**. These tiny/cached/easy data do not predict whole-genome speed.

| k | Selection audit ms | Full spectrum ms | Windows ms | Search ms |
|---|---:|---:|---:|---:|
| 4 | 2.1 | 1.8 | 4.6 | 4.7 |
| 6 | 1.9 | 1.7 | 3.8 | 4.1 |
| 8 | 1.9 | 1.8 | 4.1 | 3.6 |
| 10 | 2.0 | 2.2 | 4.0 | 4.0 |
| 12 | 2.0 | 7.0 | 5.3 | 3.5 |

Values are median observed Worker round trips, with output cache dropped between
measured scans and source/mask caches retained. Separate immediate cache-hit
round trips, C prepare/compute/mask timings and observed linear heap are in JSON.
Largest observed WASM heap was **161,218,560 bytes**; this is not process RSS.
Main-thread 20-ms heartbeat: mean 20.00 ms, maximum 36.5 ms across 54 samples.
No browser JS/RSS estimate is fabricated where a reliable API was unavailable.

The accompanying JS membership microbenchmark compares binary search, bitset and
sequential interval cursor over 1,000 intervals and 1,000,000 positions, three
repeats with identical results. Bitset payload is 125,000 bytes versus 16,000
bytes of numeric interval payload before JS overhead. Timings are retained in
JSON. This is membership-only evidence, not C/JS DNA throughput. Production uses
the pinned core's normalized intervals or optional bitset. A C sequential cursor
is not implemented in that pinned release; changing the core requires a separate
agreed research-repository branch. No unsupported WASM speed advantage is claimed.

## 9. Reproducible real-genome test plan

No real ATH/ALY package or human chromosome is accessible here. There are **no
real-genome timing or RAM measurements** in this report. Run opt-in workstation
commands below after obtaining the existing validated package/FASTA. The tool
opens the local app in Chromium, never starts a map build, measures three repeats
for k4/6/8/10/12, separates prepare/mask/C compute/wall/cache times and records
main-thread heartbeat and observed WASM heap. Errors remain explicit report rows.
It writes reports outside Git and includes fingerprints and exact range context.

Use a separate workstation while scientific calculations continue on the server:

```sh
cd /path/to/genome-browser
git fetch origin
git switch explorer-phase2
python -m venv /tmp/explorer-test-venv
. /tmp/explorer-test-venv/bin/activate
pip install playwright
python -m playwright install chromium
python explorer/tools/build.py

# Prepared package: specify actual manifest record keys, not guessed aliases.
python explorer/tools/benchmark.py --folder /data/validated-ath-aly-map \
  --record 'ATH|NC_003070.9' --end 1000000 --expression ALL \
  --output /data/explorer-reports/ath-chr1-1mb.json
python explorer/tools/benchmark.py --folder /data/validated-ath-aly-map \
  --record 'ALY|EXACT_ACCESSION_FROM_MANIFEST' --end 1000000 \
  --output /data/explorer-reports/aly-primary-1mb.json

# One human chromosome, separate FASTA record; use the actual assembly metadata.
python explorer/tools/benchmark.py --fasta /data/human-chromosome.fa \
  --assembly 'EXACT_HUMAN_ASSEMBLY_VERSION' \
  --end 1000000 --output /data/explorer-reports/human-chr-1mb.json

# User FASTA plus transcript-aware optional annotation and a genuine mask.
python explorer/tools/benchmark.py --fasta /data/custom.fa --assembly 'EXACT_CUSTOM_ASSEMBLY_VERSION' \
  --annotation /data/custom.gff3 --expression gene --end 1000000 \
  --output /data/explorer-reports/custom-gene-1mb.json
```

Begin with 1 Mb, inspect admission/timings, then omit `--end` for the selected
whole chromosome if appropriate. Repeat `--record` for multiple prepared records;
local keys are `user|FASTA_ID`. Include all required keys explicitly; default is
the first selected sequence, not an implied whole genome. `--url` tests static
HTTP independently. Repeat with gene/exon/intron/repeat selectors from that
manifest and negative/compound masks; do not use missing layers as empty ones.
Run all k values with `--memory-mib 448`, and separately test safe refusal at
64/128 MiB. Record device RAM/browser/OS and use browser/process tools for actual
RSS if available; do not equate the linear heap with total process memory.

## 10. Known limitations and remaining validation

- Real ATH/ALY/human workloads and physical iOS/Android touch gestures have not
  been measured here. Chromium checks and synthetic measurements are labeled.
- Annotation import is resident and bounded, not a disk-backed annotation index.
  Very large annotations require chromosome-specific files/prepared packages.
  FASTA.gz rescans can be expensive for many random per-element requests; prefer
  uncompressed FASTA or prepared twoBit. No whole coordinate index is built.
- Separate forward/reverse arrays are supported in full spectra. Window/element
  and comparison modes require forward, reverse or canonical; they explicitly
  reject separate-array mode rather than silently dropping reverse results.
- Spliced mature-transcript reconstruction, inexact search and proposed future
  distance/periodicity/information/spatial analyses are not implemented.
- Individual elements from original annotation are supported; category counts
  cannot be recovered from premerged coverage-only annotations. Catalog object
  footprints remain footprints, not inferred biological copy units.
- Full large-output windows and individual-element tables have explicit bounds;
  increase step/reduce scope or selected words. A full unlimited external-sort
  ranking of k12 is not implemented; use word-order streaming export.
- The dynamic Genome Map track uses at most 1,000 current computed preview
  windows and labels truncation. Full analytical plots/table/export remain
  independent. It is not a persistent multiresolution scientific dataset.
- Very old browsers without WASM, Blob Workers or streaming gzip decompression
  are not supported. HTTP packages require permitted same-origin/CORS serving.
  Offline ZIP uses the existing STORE archive format; extract other ZIPs and
  open the folder. No service worker or automatic upload is involved.

These limitations are explicit rather than placeholder sections or silently
changed scientific semantics. Existing research results and algorithms remain
untouched; subsequent work can extend the shared analytical contracts.

### 0.3.1-preview: resilient real annotations

See [the 0.3.1 report](kmeromics-explorer-0.3.1.md) for the exact original ATH
trans-splicing/circular-coordinate diagnosis, full GFF3 import measurements,
quality journals, three-valued masks, operation guards and compatibility notes.
The unmasked reopened real ATH k4/k8/k10/k12 controls match the owner's values.
This remains an application-only branch release, with no production deployment.

### 0.3.2-preview: Feature strand (5′→3′)

See [the orientation report](kmeromics-explorer-0.3.2.md) for object versus union
semantics, original ATH gene+pseudogene reproduction, tests and owner-run update.
Core, local/reference data formats, main and the deployed site remain unchanged.
