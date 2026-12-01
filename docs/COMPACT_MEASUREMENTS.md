# Measurement status and limits

A representative real-data subset has now been built and validated on the research server. The user supplied the results below; source files and the full report remain inaccessible from Codex Cloud. No full real build has been started. The under-1 GB full distribution is a projection, not a measured achievement.

The new workflow is executable on the server and emits actual logical and allocated filesystem bytes by category, per-track interval/metadata bytes, search/index/dictionary bytes and profile bytes by resolution. Reference core/N-mask/soft-mask/IUPAC costs are counted exactly from a full streaming FASTA census while only selected reference segments are packed for the subset. The raw-value census stores only digests and byte counts for full-source uniqueness; full detailed intervals and metadata are not built during the subset pass.

Source-weighted projections use measured compressed interval/metadata-ID rates, unique-value compression rates, sparse index rates and measured genomic profile area. They do not use +1100/+800 byte padding or a generic workspace multiplier. They remain projections: gene-rich/repeat-rich/rare-family strata and metadata compressibility can differ. Tracks with no sampled records explicitly block full-build eligibility. The source-checksummed subset validation result is required by full mode; a synthetic fixture cannot authorize a real full run.

Temporary disk measurement sums visible owned staging files at checkpoints; brief unlinked SQLite temporary files or journals between samples may make this a lower bound. RSS is process high-water memory from the OS. These limitations are in the report and must not be presented as exact real-server full-build requirements. The measured server subset resources and the remaining full-build limits are recorded below.

Synthetic format tests verify UCSC header/packed golden bytes, case/N/IUPAC round trips across part boundaries, original-coordinate/metadata equality, exactly-once intervals, no family profile pyramids, Range/HTTP-200 fallback/File.slice, lazy sequence reads and reverse complements. They establish implementation behavior, not real genome scalability or browser-rendering performance. Existing cloud preview/file-protocol restrictions still prevent claiming actual UI verification here.

The inventory alone determines a 90,730,114-byte packed twoBit core across ATH and all 783 ALY sequences. Full N/soft-mask/ambiguity overhead is counted during the server subset FASTA scan; it is not guessed from a few sampled windows. The measurement report includes application assets in the complete distribution projection and identifies dictionary/index costs separately.

Allocated file blocks and directory allocation are reported separately from payload bytes because many small files consume filesystem blocks. ZIP distribution size uses payload/headers rather than filesystem block allocation. Check both values when planning local storage. Builder/config/source fingerprints prevent reusing a stale measurement to authorize a changed full build.

## Research-server subset results (reported 2026-12-01)

The supplied report records **36,054,927 checks with no errors**, source comparison enabled, synthetic=false and schema 2.0.0. The map manifest SHA-256 is `b82f2f4c0bcb989f8a4722b130faaf9c1139687fc1755b6dbf2bf22a93d46cb5`. All 22 tracks were sampled. These are reported server results; the excerpts are preserved in [`validation/real-subset-2026-12-01.json`](../validation/real-subset-2026-12-01.json), not substituted for the full fingerprint-bearing measurement report.

| Actual subset measurement | Value |
|---|---:|
| Map payload | 14,775,902 bytes |
| Application/data ZIP | 20,236,492 bytes |
| Allocated file blocks | 72,773,632 bytes |
| Allocated directories | 14,532,608 bytes |
| Total files | 15,002 |
| Peak process RSS | 127.40625 MiB |
| Sampled temporary logical peak | 255,644,174 bytes |
| Sampled temporary allocated peak | 328,171,520 bytes |
| Total build/validation/packaging time | 2,181.50 seconds (36 min 22 sec) |

### Full-map projection from measured encoding rates

MB below means 1,000,000 bytes. This is the complete map estimate, including application assets, not just reference sequence. Dictionary projection uses the full-source unique raw-value census (237,887,508 bytes) and measured subset compression. Reference costs come from the complete FASTA census, rather than a subset ratio.

| Type | Projected bytes | MB |
|---|---:|---:|
| UCSC 2bit reference and supplementary masks/indexes | 96,756,814 | 96.76 |
| Detailed interval columns | 77,211,901 | 77.21 |
| Common aggregated profiles | 47,890,434 | 47.89 |
| Search locators | 45,031,260 | 45.03 |
| Shared dictionaries | 29,594,247 | 29.59 |
| Metadata dictionary IDs | 8,087,311 | 8.09 |
| Application | 142,620 | 0.14 |
| Remaining catalogs/indexes/other (total less listed components) | 3,088,777 | 3.09 |
| **Total** | **307,803,364** | **307.80** |

The exact reference cost includes 90,730,114 packed-core bytes, 5,986,816 soft-mask bytes, 29,946 header bytes, 3,168 N-block bytes, 3,602 supplementary IUPAC bytes and 3,168 unknown-lookup-index bytes. Sequences are not duplicated in intervals or profiles.

The logical peak workspace projection is **5,037,484,107 bytes (4.69 GiB)**. This is not a measured full-build disk peak or a physical disk reservation. The subset RAM result is encouraging for the two-core/16 GB host, but cannot be advertised as a full-build RAM measurement. Runtime is also subset-only; a reliable full runtime cannot be inferred from record counts alone because census, compression and validation costs differ.

### Filesystem overhead and remaining gates

Subset payload is 14.78 MB, while files plus directories allocate 87.31 MB. Profiles account for 1,727,320 payload bytes but 57,065,472 allocated bytes (33.0 times their payload). Tiny independently compressed profile tiles dominate file-block overhead; they do not imply that the compressed distribution itself is 33 times larger. Whole-map allocation must not be estimated by multiplying every category by the subset's global allocation ratio. Large reference parts and small tiles have different occupancy.

A future storage optimization can group independently compressed profile tiles into indexed container files, retaining per-tile lazy access and offline slices. It needs a new measurement before adoption. This results-recording change leaves the builder, configuration and binary format untouched, so it does not invalidate the existing measurement's code/config fingerprints. Do not repeat the 36-minute benchmark solely for these documentation changes.

The full build remains paused. The projection meets the size target with substantial margin, but actual full ZIP bytes, physical workspace, whole-genome authoritative coverage reconciliation, and real browser UI/performance still require verification. No unsampled tracks improves the estimate; it does not establish sampling of every rare family. Keep the complete server report and its source/code/config fingerprints for the guarded full-build path. The committed excerpt intentionally cannot authorize that path.

## Synthetic implementation check (not a real-data projection)

A 50,000-record artificial annotation stress fixture passed 373877 independent checks against its source files. Its data payload was 1,196,438 bytes and its application/data ZIP was 1,449,155 bytes. Peak process RSS through build/validation/packaging was 63.54 MiB. Sampled owned staging payload peaked at 24,681,873 bytes; sampled allocated blocks peaked at 27,738,112 bytes. These are Codex Cloud measurements, not the research server.

| Synthetic data type | Bytes |
|---|---:|
| dictionaries | 245,244 |
| intervals | 231,421 |
| iupac | 94 |
| metadata | 112,510 |
| other | 68,766 |
| profiles | 3,417 |
| reference | 50,195 |
| reference-masks | 32 |
| search | 484,759 |

Per-track, filesystem allocation and resolution breakdowns are in `validation/compact-synthetic-report.json`. No generated genomes/interval files are committed. Twenty-five Python tests, native JavaScript data-access tests and JavaScript syntax checks pass. Actual browser UI rendering remains unverified in this environment.

## Profile container implementation and measured synthetic allocation

The subsequent container change implements the optimization described above. The historical real-server report remains unchanged; packed real-map allocation has not yet been measured. New builds stream tiles directly into bounded containers; existing subsets can be repacked with the commands in [REAL_BUILD_COMMANDS.md](REAL_BUILD_COMMANDS.md).

A local filesystem experiment with **15,000 artificial numeric tiles across 300 series** retained exactly **1,259,998 compressed profile bytes**. Profile file allocation fell from **61,440,000 to 1,261,568 bytes** (97.95% reduction), with **two containers** replacing 15,000 tile files. Total map file count, including the manifest, fell from 15,001 to 3. Directory allocation fell from 4,927,488 to 16,384 bytes. These are synthetic filesystem measurements, not projected real-map savings. The extra numeric index increases the manifest payload; the complete before/after totals are in [`validation/profile-container-synthetic-report.json`](../validation/profile-container-synthetic-report.json).

Python tests exercise rollover, unchanged member bytes, allocation accounting, malformed offsets and lossless migration of a source-validated fixture. Native JavaScript tests compare profile values through HTTP Range, HTTP 200 fallback, offline folders and STORE ZIP slices, and check cancellation. These are data-access tests; actual browser UI performance remains unverified here. Current tests total 27 Python cases, including the JavaScript access test invoked by the migration fixture.

The new builder fingerprint includes `profile_containers.py`. Consequently the original real-server report cannot authorize a future full build of this changed engine. Keep the full build paused, measure the existing subset repack first, and retain the old report as historical evidence.

Reproduce the synthetic filesystem experiment with `python3 tests/measure_profile_containers.py --report /tmp/profile-packing-measured.json`. Its temporary tiles are removed automatically.
