# Measurement status and limits

No representative real-data subset has been built in Codex Cloud: `/root/projects/kmeromics/` is not reachable from this environment. No full real build has been started. No real output size, full-map memory figure or under-1 GB achievement is asserted.

The new workflow is executable on the server and emits actual logical and allocated filesystem bytes by category, per-track interval/metadata bytes, search/index/dictionary bytes and profile bytes by resolution. Reference core/N-mask/soft-mask/IUPAC costs are counted exactly from a full streaming FASTA census while only selected reference segments are packed for the subset. The raw-value census stores only digests and byte counts for full-source uniqueness; full detailed intervals and metadata are not built during the subset pass.

Source-weighted projections use measured compressed interval/metadata-ID rates, unique-value compression rates, sparse index rates and measured genomic profile area. They do not use +1100/+800 byte padding or a generic workspace multiplier. They remain projections: gene-rich/repeat-rich/rare-family strata and metadata compressibility can differ. Tracks with no sampled records explicitly block full-build eligibility. The source-checksummed subset validation result is required by full mode; a synthetic fixture cannot authorize a real full run.

Temporary disk measurement sums visible owned staging files at checkpoints; brief unlinked SQLite temporary files or journals between samples may make this a lower bound. RSS is process high-water memory from the OS. These limitations are in the report and must not be presented as exact real-server full-build requirements. Full resource budgets must be reviewed after the real report is available.

Synthetic format tests verify UCSC header/packed golden bytes, case/N/IUPAC round trips across part boundaries, original-coordinate/metadata equality, exactly-once intervals, no family profile pyramids, Range/HTTP-200 fallback/File.slice, lazy sequence reads and reverse complements. They establish implementation behavior, not real genome scalability or browser-rendering performance. Existing cloud preview/file-protocol restrictions still prevent claiming actual UI verification here.

The inventory alone determines a 90,730,114-byte packed twoBit core across ATH and all 783 ALY sequences. Full N/soft-mask/ambiguity overhead is counted during the server subset FASTA scan; it is not guessed from a few sampled windows. The measurement report includes application assets in the complete distribution projection and identifies dictionary/index costs separately.

Allocated file blocks and directory allocation are reported separately from payload bytes because many small files consume filesystem blocks. ZIP distribution size uses payload/headers rather than filesystem block allocation. Check both values when planning local storage. Builder/config/source fingerprints prevent reusing a stale measurement to authorize a changed full build.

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
