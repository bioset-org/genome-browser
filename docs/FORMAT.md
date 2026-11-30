> Historical v1 implementation notes. Compact v2 is the current production architecture; use COMPACT_FORMAT.md, STORAGE_AUDIT.md and REAL_BUILD_COMMANDS.md. Retired estimates and JSON production instructions below are not current build guidance.

# Genome map formats 1.0.0 and 1.1.0

All genomic intervals, viewport fields and tabular exports use **zero-based, half-open** coordinates. Length = end − start. GFF3 and RepeatMasker adapters subtract one from the inclusive start only. Reverse strand changes orientation, never coordinate ordering. Reference sequence exports retain reference-forward orientation.

## Manifest and records

`manifest.json` declares schema_version, dataset_version, synthetic flag, coordinate_system, species assemblies, chromosome lengths, source hashes and provenance, selectors, chromosome statistics, profile rules, sequence/chunk sizes and searchable shards. Major incompatible changes require a new schema major version; this browser explicitly accepts 1.0.0 and 1.1.0. Additional evidence fields remain extensible. `schema/` contains JSON Schema contracts.

Each block has stable content-derived ID; species; chromosome; start; end; structural_class; nullable subclass and namespaced family; orientation; nullable confidence in [0,1]; role; label; method; source_dataset; pipeline_version; evidence; and optional established relationships. Family namespaces distinguish independent source catalogs. `UNRESOLVED` is retained in raw evidence but not promoted to a family ID. Missing confidence is null, never fabricated. Original imported row fields are preserved in evidence, including source coordinate conventions declared in the manifest.

Annotations and evidence do not automatically contribute to total classified coverage: only explicitly declared `structure` records do. Import roles are a research integration decision recorded in config, not a browser inference. Source intervals retain their exact extents; overlay partitions must not be confused with biological block boundaries or block frequencies. Original block tables are preferred for block-count metrics.

Status masks use `analyzed`, `unclassified`, `missing_data`, `not_analyzed`. If supplied, they must form a complete, disjoint chromosome partition. `analyzed` describes analysis availability, not an assigned structural class. Explicit unclassified intervals must not overlap established structure records or unknown sequence. Absence of a mask is reported as not analyzed, never unclassified. N runs are `unknown_sequence` with role gap, not inferred physical assembly gaps. Verified assembly gaps can be imported separately. Classification and missing-data masks remain independent so evidence can exist in a region without a complete classification analysis.

## Chunk queries

`<species>/<chromosome>/blocks/<chunk>.json` contains all records intersecting that 65,536 bp chunk, with original uncut coordinates. Crossing blocks repeat in every intersected chunk; clients deduplicate by ID. The manifest lists nonempty chunks. Records within chunks are coordinate sorted. Sequence is upper-case IUPAC ASCII in same-size `.txt` chunks. Only required files are read; no whole-genome arrays are downloaded.

JSON preserves raw nested metadata and makes this first format inspectable. Sequence ASCII is already compact and random-accessible. Binary interval encoding is deferred until real-data benchmarks establish a need; package versioning permits it later. Each detailed query is limited to 1 Mb. Text cache budget is 24 MiB with a conservative four-byte character charge; parsed viewport data and worker arrays add overhead beyond this cache budget. High-density individual chunks can exceed ordinary memory: real release acceptance requires measuring them, not claiming unlimited scalability.

## Profiles

`<species>/<chromosome>/profiles/<selector>/<window>/<tile>.json` stores 128 contiguous bins per tile. Window/step sizes are 1,000, 10,000, 100,000, 500,000, 1,000,000 bp. These are non-overlapping bins, not sliding windows. Terminal bins use actual remaining chromosome length.

- Coverage = 100 × length of interval union within the bin / actual bin bp. Gaps remain in the denominator. Overlapping/nested records count each base once within a selector.
- Frequency = number of full blocks with midpoint in [bin start,bin end) × 1,000,000 / actual bin bp. Midpoint = (start+end)/2, without premature integer rounding.
- Mean length = mean **full** end−start of those same midpoint-assigned blocks. Empty bins have null, rendered/exported as missing, not zero.
- Total classified coverage unions all structure-role records. It excludes annotations and evidence by default. Subclass and family selectors use the same rules.
- Gene density is the gene selector coverage or midpoint frequency. Unclassified fraction requires explicit unclassified source masks. GC is supplementary: 100 × (G+C)/(A+C+G+T); no callable bases yields null. GC bins retain numerator/denominator counts.

The browser uses exact step plots, never splines, smoothing or interpolated peaks. Curves are overlaid or vertically aligned. Stacking is intentionally unavailable because no imported taxonomy has been validated as mutually exclusive. Automatic resolution aims at approximately five pixels per bin; overfine manual requests exceeding 65 tiles are rejected with an actionable message.

## Search and packaging

Search uses exact case-insensitive identifiers, classes and namespaced families. SHA-256 of lower-case UTF-8 term chooses a two-hex-digit shard; shards have 256-record pages. Results are capped at 200 with a visible limit. Prefix or fuzzy search is not claimed. File and ZIP access use the same paths as HTTP access.

Builder releases use deterministic ZIP with STORE entries and ZIP64 when needed, enabling range-like File.slice reads without decompression dependencies. Offline ZIP reader indexes the central directory and reads selected entries only. Externally compressed ZIPs must be extracted and loaded as a folder. ZIP64 sizes, entry counts and offsets are supported. Offline archive indexing is capped at 1,000,000 entries / 128 MiB directory metadata; use an extracted folder above that bound. Arbitrary compressed ZIP import is not supported.

`SHA256SUMS` lists every data file except itself. Release ZIP adds application/docs hashes. Builder and independent validator verify data integrity; browser reads are not a substitute for release checksum verification. Source provenance and applicable data license/attribution ship in manifest and LICENSE.txt.

## Version 1.1 streaming extension

The disk engine retains the same coordinate/selector/metric contracts. `block_pages` maps chunk numbers to page counts; files are `blocks/<chunk>/<page>.json`, each bounded by 512 records / about 1 MiB. `profile_tiles[selector][window]` lists stored tile numbers. Omitted tiles are zero coverage/count, null mean and either zero frequency for countable source records or null frequency for coverage-only categories. Unknown/non-analyzed source availability is explicit status, not inferred from sparse zeros.

Blocks declare `countable`, explicit `totals` memberships and optional gene search aliases. Coverage-only flag runs retain source-line ranges and source checksums instead of duplicating every underlying bitmask row. No count/mean is assigned to those union runs. Family/source record intervals stay intact. Total accounting unions can include explicit known reference annotation sources, as defined by the real config; annotations remain separate from discovery. The manifest carries assembly versus primary analyzed lengths and per-contig analysis_scope. Version 1.0 packages retain their original dense tile/single-file chunk rules.
