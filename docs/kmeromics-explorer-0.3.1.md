# Kmeromics Explorer 0.3.1-preview

Branch: `explorer-phase2`. Baseline: `bdfcdcf50a917219302f582d5b4448ad8c5dd5f0`.
This is an application-only update. Main, Genome Browser, published Apache site,
Core 0.1.0 and scientific packages are unchanged.

## Real ATH failure diagnosis

Original NCBI GCF_000001735.4_TAIR10.1 inputs were downloaded and inspected in the
cloud development environment, not on the research server:

- `GCF_000001735.4_TAIR10.1_genomic.fna.gz`: 37,482,399 bytes,
  SHA-256 `a182f3c71662973dc636cacd7722588c9bbe3c8ea6ce62b1bae7dac940545d47`.
- `GCF_000001735.4_TAIR10.1_genomic.gff.gz`: 22,213,077 bytes,
  SHA-256 `d6a3aa3c00df97cf0a458608572fbe721424a4740e64e9ddef9398c4eef7db5f`.
- Seven FASTA records, 119,668,634 bp; 710,747 GFF3 feature records.

The old raw-ID IndexedDB index required identical reference **and strand** for all
parts. Its generic conflict message incorrectly said “across sequences” for a
strand mismatch, and was also used for an IndexedDB abort with no specific error.
Six IDs reproduce that assertion; none changes reference:

| Original ID | Reference | Feature | Source lines | Orientations |
|---|---|---|---|---|
| gene-DA397_mgp34 | NC_037304.1 | gene / nad1 | 708791–708793 | −, ?, ? |
| cds-YP_009472104.2 | NC_037304.1 | CDS / nad1 | 708800–708804 | −, +, +, +, + |
| gene-DA397_mgp31 | NC_037304.1 | gene / nad2 | 709068–709069 | +, − |
| cds-YP_009472107.2 | NC_037304.1 | CDS / nad2 | 709076–709080 | +, +, −, −, − |
| gene-ArthCp047 | NC_000932.1 | gene / rps12 | 710504–710505 | −, + |
| cds-NP_051038.1 | NC_000932.1 | CDS / rps12 | 710510–710512 | −, +, + |

These source rows explicitly declare `exception=trans-splicing` (sometimes with
RNA editing) and `part`. They are not evidence that organelles should be excluded.
Their original parts, orientations, phases, IDs and attributes are retained. No
mature spliced sequence or intron across a trans-splicing gap is invented.

A separate coordinate issue exists: line **708794**, mRNA `rna-DA397_mgp34`,
Parent `gene-DA397_mgp34`, NC_037304.1, 1-based **450745..234132**, strand `?`.
Start exceeds end and the 367,808-bp reference length. There is no unique valid
interval under the supported circular-coordinate convention. Resilient mode
quarantines this connected nad1 group, preserves its raw rows in the issue journal
and marks structural membership conservatively unknown. It does not rewrite the
coordinates or infer a biological deletion. Strict mode reports the contradiction.

Six other rows exceed ordinary reference bounds but have interpretable circular
virtual coordinates (including nad2 and nad5). Their explicitly circular reference
is required before modulo projection/splitting. Original virtual coordinates remain
in `sourceParts` and journal raw rows. This follows NCBI's documented
[origin-spanning features](https://www.ncbi.nlm.nih.gov/datasets/docs/v2/reference-docs/file-formats/annotation-files/about-ncbi-gff3/#origin-spanning-features).
The same document describes `exception=trans-splicing` and discontinuous features.
Coordinates, attributes, parents and exact lines are in the accompanying audit JSON.

Reproduce without modifying either source:

```bash
cd /root/projects/genome-browser
git switch explorer-phase2
python3 explorer/tools/audit_annotation.py \
  --fasta /path/to/GCF_000001735.4_TAIR10.1_genomic.fna.gz \
  --gff /path/to/GCF_000001735.4_TAIR10.1_genomic.gff.gz \
  --workspace /path/to/temporary-workspace \
  --output /path/to/ath-annotation-audit.json
```

This tool uses a temporary SQLite index and bounded reads. It is an independent
identity/coordinate census, not a replacement for browser import validation.

## Resilient import architecture

- Default **Resilient** and optional **Strict** use the same format-aware QA.
  Identical rows are represented once and retained in diagnostics. Ordinary valid
  rows continue through the existing biological reducer; scientific reconstruction
  algorithms have not been replaced.
- Read/gzip/decode once to bounded disk staging by reference; input may be interleaved.
  Validate the complete reference graph before deciding that a parent is absent.
  Detect invalid rows, reference mismatches, type/strand contradictions, missing
  parents and cycles. GTF's explicit gene/transcript attributes can supply identities
  when separate parent rows are legitimately omitted.
- Source-file namespace + reference + original feature identity distinguish internal
  objects. Original scientific identifiers and parents are never silently renamed.
  Repeated BED names are labels, not an assertion of global feature identity.
- An unresolved component is quarantined together with dependent records. Other
  components, references and all unmasked reference analysis remain available.
  Explicit discontinuous parts bypass unsupported transcript inference, retaining
  per-part evidence. Unknown strand is not guessed.
- Full attributes remain separate from coordinates. The old per-record global
  raw-ID get/put index is removed. Final reducer objects stream directly into
  category buffers of at most 512 objects, rather than accumulating a second full
  chromosome output. QA graphs are released after their filtered source is read.
  Stage files are reclaimed reference by reference. These are storage/lifetime
  changes, not a claim that all browser RAM fits within the model estimate.
- Journals are independently compressed dictionary pages (128 issues or about
  128 KiB before compression), indexed by code/reference/category. UI pages at most
  25 issues; Worker requests cap at 200. Exports stream all pages with backpressure.
- Successful annotation, quality summary and payload checksums publish atomically
  through the owner catalog. Strict/fatal/cancelled imports preserve the previous
  annotation and fingerprint. Failure journals are attached separately when storage
  remains writable. A storage failure can also prevent journal persistence; the
  returned error then includes a bounded preview and journal failure reason.
- Temporary analysis remains available, with a bounded in-memory QA/diagnostic
  admission. Larger annotations should use My genomes. No genomic data leave the
  device, and source files are never changed.

Counts distinguish read/accepted/excluded source records from reconstructed
objects. Normalization counts overlap accepted records for explicit-part handling;
identical duplicate rows are counted normalized, not accepted again. Issue-entry
counts and per-reference/category distributions can exceed problematic-row counts
because one row may have several diagnoses. A failed report's accepted count means
validated staging records, **not published objects**; `published` is false.

## Unknown structural membership

Each expression evaluates **true, false, unknown** using strong Kleene logic:
NOT swaps true/false and preserves unknown; AND is false if either operand is
known false; OR is true if either is known true. Definite positive annotations
remain usable even inside conservative uncertainty regions. Missing categories
and unannotated references/ranges are unknown, never automatically false.

Quarantined positions and uncertain derived categories are recorded in persistent
quality summaries. Bad coordinates can require whole-reference/category uncertainty.
An unknown reference cannot be mapped safely, so its category is conservatively
uncertain across the dataset. No unsupported biological correspondence is inferred.

Only true intervals enter the counting mask. When an expression has unknown
positions, an additional bounded scalar/SIMD Core session scans **known** intervals
to calculate eligible-source starts. It uses a one-word counter rather than a second
dense k12 spectrum. Counts, selected starts and iid composition use the original
session. Overall, window, search and individual-element source denominators exclude
unknown positions and starts crossing them; original raw denominators remain in
result/export metadata. This extra pass is required only for partial masks and is
separately identified in progress. A prepared genome does not re-decompress gzip.

Missing selected/source denominators produce NA, not artificial zero frequency.
`ALL` remains the whole reference, irrespective of annotation quality. Generic
intergenic DNA is an annotation-defined complement, not a completeness claim.

## Long-operation protection

A `beforeunload` handler exists only while work is active. Modern browsers control
its wording and may require prior user activation. Same-tab application links use
Stay on page / Leave page. New-tab and modified clicks remain available. Switching
analytical sections retains work and the fixed global progress bar. Completion,
cancellation and failure remove the guard. Android process termination may deliver
no event: the staging recovery/catalog mechanism remains essential.

## Compatibility, tests and limits

The local database remains `kmeromics-explorer-local-v1`, version 1 / `local-1`.
0.3.0 sequence blocks are unchanged: existing FASTA does **not** require reimport.
Old annotations without quality reports retain their recorded availability scope;
the update cannot retrospectively diagnose a source file not imported under QA.
Reimporting annotation is optional and does not require replacing reference DNA.

Tests and measured real-import results are recorded in
`docs/measurements/explorer-0.3.1-summary.json`. Cloud Chromium measurements are not
Samsung Galaxy A52 results. Physical Android acceptance still needs the checklist
in `docs/android-test-0.3.1.md`. No claim of arbitrary malformed-file recovery:
unreadable/compressed corrupt/quota/I/O/internal-integrity failures are fatal.
Unresolvable special-part reconstruction remains explicitly incomplete.

## Reproduce tests and release

```bash
python3 explorer/tools/build.py
node explorer/tests/test_annotation_quality.cjs
PLAYWRIGHT_BROWSERS_PATH=/path/to/playwright-browsers \
  KMEROMICS_CORE_ROOT=/path/to/kmeromics-core-phase1 \
  python3 -m unittest discover -s explorer/tests -v
python3 -m unittest discover -s tests
python3 explorer/tools/package.py --output /outside/checkout/kmeromics-explorer-0.3.1-preview.zip
sha256sum /outside/checkout/kmeromics-explorer-0.3.1-preview.zip
```

No full scientific package build or server benchmark is required for this update.
Deployment preparation/rollback commands are in `docs/explorer-update-0.3.1.md`;
they are for the owner to execute, and have not been run on the published server.

## Measured original ATH import and reopen

The complete original GFF3 was imported successfully in cloud Chromium:

- 710,747 source records; 710,729 accepted, 18 excluded (one unresolved nad1
  connected group), 17 dependent records, 55 normalized records, 73 issue entries.
- 492,416 reconstructed/preserved objects. No nuclear feature was quarantined.
  Valid mitochondrial and chloroplast annotations remain available.
- Annotation processing: **204.93 seconds**; reducer time **119.17 seconds**.
  Initial reference preparation was about **25.5 seconds** in this environment.
  These are cloud results, not a speed comparison with the owner's Android run.
- Decoded GFF3: **456,064,451 bytes**; stored annotation payload **51,841,897 bytes**.
  Peak staged text **472,299,569 logical bytes**; simultaneous staged/output payload
  **485,782,348 logical bytes**. These exclude filesystem/browser database overhead.
- After browser restart, full k4/k8/k10/k12 eligible starts and detected/absent
  censuses matched all four owner-provided ATH controls exactly. Each prepared
  analysis reported **zero gzip scans**. All five nuclear gene masks were complete;
  reference/annotation checksum integrity passed.
- No trustworthy total import RSS peak was captured. Catalog bytes/model estimates
  must not be represented as total device memory. Physical Android import/memory
  acceptance remains outstanding.

Regression evidence includes 18 Explorer Python tests (HTTP/offline, local storage,
scientific oracle, layout, progress, update/rollback, resilient failures/navigation),
144 independent oracle cases, nine Node suites and 22 focused format/truth fixtures.
An additional eight persistence/resilience tests passed after final diagnostics
refinements. The measurement JSON states the precise scope of these checks.

All **46 existing Genome Browser regressions** passed after reclaiming this task’s
disposable real-data test staging. The 5 GiB reserve guard was preserved.
The real quality-report layout was also rendered at 390 and 1440 px without page
overflow.
