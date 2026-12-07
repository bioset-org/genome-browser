# Genome Browser

Standalone scientific genome explorer, maintained in **bioset-org/genome-browser**. HTML/CSS/vanilla JavaScript, Canvas, Typed Arrays and native gzip decompression; no CDN, database or server-side runtime is required by the browser.

The research repository `/root/projects/kmeromics/` is an **external read-only input source**. This project does not import or modify its discovery algorithms. Generated datasets belong outside both Git checkouts, under `/root/projects/kmeromics-map-releases/` by default.

## Current workflow: measure a subset first

The earlier JSON storage estimate was unacceptable. Schema 2 replaces it with dictionary-backed binary columns, sole-copy intervals, compact search locators, numeric class profiles and family profiles calculated on demand. References use standard UCSC 2bit with N/soft masks and a lossless IUPAC supplement. See [storage audit](docs/STORAGE_AUDIT.md) and [binary format](docs/COMPACT_FORMAT.md).

**No full real build has been started.** The research-server subset passed 36,054,927 source-validation checks with no errors and used 127.4 MiB peak RSS. Its measured encoding rates project a 307.8 MB full distribution; see the [real measurement breakdown and filesystem limits](docs/COMPACT_MEASUREMENTS.md). Source datasets remain inaccessible from Codex Cloud. The complete ATH+ALY distribution target is below 1,000,000,000 bytes; it is not yet a measured achievement.

Run the [server subset commands](docs/REAL_BUILD_COMMANDS.md). They select representative windows, build only that subset, validate original intervals/metadata and decoded FASTA, and produce a report by data type, track and resolution. The report includes exact full-reference packed/mask counts and projections based on measured encoded subset bytes.

```bash
cd /root/projects/genome-browser
python3 builder/select_subset.py builder/real-ath-aly.preliminary.json \
  --output /root/projects/kmeromics-map-releases/compact-subset-regions.json
python3 builder/measure_subset.py builder/real-ath-aly.preliminary.json \
  /root/projects/kmeromics-map-releases/compact-subset-v2 \
  --regions /root/projects/kmeromics-map-releases/compact-subset-regions.json \
  --report /root/projects/kmeromics-map-releases/compact-subset-v2-measured.json
```

Create the release parent first. Existing output directories are never overwritten. Review the measured report before considering a full run. Full real builds require an explicit flag and a matching source-validated real measurement report with no unsampled tracks and projected data below 1 GB. Do not run a full build yet.

## Offline and static use

Package a validated subset using `python3 builder/build.py package DATA NEW_RELEASE.zip`. Extract and open `browser/index.html`, then select the ZIP or extracted data folder. Classic local scripts and File API support direct file:// operation without a local server. Native `DecompressionStream('gzip')` is required for compact chunks (current Chrome, Edge, Firefox and Safari).

For static hosting serve the same browser/ directory and data. Reference byte parts support Range requests and a bounded fallback on hosts returning HTTP 200. Offline uses File.slice(). A short nucleotide view never loads/decompresses a whole chromosome. DNA is requested only at nucleotide zoom or through an explicit sequence action. Reverse-complement display/export preserves ambiguity symbols and soft masking.

A reference is one standard twoBit byte stream stored as fixed byte parts, with no duplicate monolithic copy. To use UCSC tools, explicitly materialize it with `python3 builder/reference_tools.py DATA ATH /outside/git/ATH.2bit` or concatenate the zero-padded parts. The native reader parses the UCSC index and record headers. Additional IUPAC symbols require the accompanying supplement; standard twoBit alone renders those positions as N.

## Validation and development

```bash
python3 -m unittest discover -s tests -v
node --check browser/js/data.js
node --check browser/js/compact.js
node --check browser/js/sequence.js
```

Python standard library is build-time only; Node is optional test tooling. Scientific criteria and source coordinates are unchanged. Coverage uses unions; midpoint frequency and full block lengths apply only to countable original records. Evidence flags are retained once as bits, with null frequency/mean. Sparse families have no precomputed multiresolution datasets. Subset areas are explicitly missing outside measured windows, and ALY nonprimary sequences remain not analyzed.

The archived v1 format/import regression tools remain available for synthetic compatibility testing; real JSON builds are disabled. [Input provenance](docs/INPUT_DATA.md), [scope](docs/REAL_DATA_INTEGRATION.md), [commands](docs/REAL_BUILD_COMMANDS.md), [measurement limits](docs/COMPACT_MEASUREMENTS.md), and [format](docs/COMPACT_FORMAT.md) document the current resource.

Profile tiles now use indexed containers capped at 1 MiB, retaining independent gzip members and byte-range/File.slice access. [Repack the existing server subset](docs/REAL_BUILD_COMMANDS.md#repack-the-existing-measured-subset-without-rebuilding) without repeating the classification import or reference conversion. Older loose-tile schema 2 maps remain readable. The full real build remains paused.

[Touch navigation and zoom-dependent tracks](docs/MOBILE_NAVIGATION.md) documents native vertical scrolling, horizontal genome panning, pinch zoom, compact coarse-scale tracks and the Chromium regression checks. Updating the application assets requires no map rebuild.

[Distribution profiles and biological counting](docs/DISTRIBUTION_PROFILES.md) explains Count, frequency, coverage and mean length, transcript/multipart identity rules, plot presets, axis units and the profile-only enrichment of existing packages. No full genome build is needed for this update; legacy annotation counts remain unavailable until identity-aware profiles are added.

[Final SQLite integration](docs/FINAL_SQLITE_INTEGRATION.md) adds read-only scientific object/family/relationship adapters, lazy homologous-locus/library-evidence navigation and separate authoritative final evidence/residual coverage. It retains Compact Schema 2 and standalone offline operation; the database is never shipped. Start with the [reserve-aware server subset workflow](docs/REAL_BUILD_COMMANDS.md#final-sqlite-catalog-subset-first). Full builds remain paused.

For the finalized catalog storage revision, see the [bounded storage audit](docs/BOUNDED_STORAGE.md) and [targeted server benchmark commands](docs/REAL_BUILD_COMMANDS.md#bounded-storage-engineering-benchmarks). These reuse the validated subset, enforce the disk reserve and never start a full real build automatically.

The current [full ATH/ALY workflow](docs/FULL_BUILD.md) reuses existing scientific and engineering evidence with a 15 GiB allocation cap, 2 GB distribution limit and hard 5 GiB free-space reserve. It provides explicit full-build, independent validation and deployment preparation commands; nothing starts automatically.

For a historical RepeatMasker union failure, use the [source-only diagnostic and gated restart](docs/REPEATMASKER_DIAGNOSTIC.md). Raw annotation coverage and ambiguity-filtered atlas masks remain distinct; no expected number or scientific input is automatically changed.
