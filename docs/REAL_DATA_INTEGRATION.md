# First real-data integration: 2026-11-30

## Evidence received and limits

The user supplied `kmeromics-input-inventory.json`, generated on the server at 2026-11-30 08:52 UTC from checkout `6fa37a4f96ec14160150724de147eca27b3c67e7`. It lists 29 available sources out of 31 expected entries, with reference sequence inventories. The raw inventory is not a command source and is not committed. Uploaded inventory SHA-256: `e9eea72e6652285826fb5d94ded02eb4bf758f779175ba6b8c875ffa057c5f61`. Real sequence/interval files remain on the research server and cannot be read in Codex Cloud. This change prepares and tests their integration; no real coverage reconciliation is claimed before the server build executes.

The generated configuration is `builder/real-ath-aly.preliminary.json`. Recreate it from a later inventory with `builder/prepare_real.py INVENTORY --root /root/projects/kmeromics --output NEW_CONFIG`. This generator consumes metadata only and validates the expected primary inventory. Producer code is available at the inventory checkout; original execution commits and exact repeat-library/tool versions were not recorded in the inventory and are explicitly marked unknown. File mtimes do not establish scientific authority. The initial inventory heuristic mislabeled the nine-column structural TSV partition as GFF3; its header and producer establish zero-based TSV, and the discovery heuristic is corrected in this update. Conditional metadata requirements now activate only when their corresponding evidence source exists, so two missing single-flank files do not produce a false mandatory dependency.

## Exact reference scope

| Scope | Sequences | Nucleotides |
|---|---:|---:|
| ATH nuclear FASTA, analyzed | 5 | 119,146,348 |
| ALY complete FASTA | 783 | 243,772,934 |
| ALY analyzed primary scaffolds | 8 | 208,560,963 |
| ALY outside the analyzed scope | 775 | 35,211,971 |
| Complete distributable sequence scope | 788 | 362,919,282 |

All 783 ALY sequences are retained with reference sequence and unknown-base tracks. The 775 nonprimary sequences are explicitly not analyzed; absence of structural records there is not a negative classification. Whole-assembly and primary-scaffold denominators are separate manifest fields and appear in the genome overview. No short/low-signal contig is dropped from the full reference.

| ALY scaffold | Canonical accession | Length |
|---|---|---:|
| scaffold_1 | CALYLY010000001.1 | 30,414,682 |
| scaffold_2 | CALYLY010000112.1 | 23,953,832 |
| scaffold_3 | CALYLY010000223.1 | 26,017,537 |
| scaffold_4 | CALYLY010000334.1 | 24,426,032 |
| scaffold_5 | CALYLY010000445.1 | 24,241,940 |
| scaffold_6 | CALYLY010000556.1 | 25,389,057 |
| scaffold_7 | CALYLY010000667.1 | 29,631,576 |
| scaffold_8 | CALYLY010000762.1 | 24,486,307 |

The eight analyzed sequences are **not the first eight FASTA entries**. For example CALYLY010000002.1 is scaffold_10, not scaffold_2. Explicit aliases map full `ENA|…|accession.version` FASTA/RepeatMasker IDs to inventory-confirmed accessions. Scaffold display names are taken from those exact headers. Accepted paired-recovery query IDs such as `ALY_CALYLY010000001.1` and `ATH_NC_003070.9` use explicit aliases; their source/target lengths and coordinates are checked after both assemblies load. No accession version is stripped and no chromosome correspondence is inferred.

## Layer integration and counting semantics

- Original periodic family segments, reconstructed monomer BED6 records and draft homology family loci retain their original coordinates, overlapping/nested extents, source IDs, family identifiers and evidence. These are operational research layers, not final biological TE annotations. Periodic segment and monomer family namespaces differ to prevent mixing two representations in family block counts; original PMF identifiers remain in evidence. Draft family catalog detection/censoring/support metadata accompany each mapped locus.
- `annotated_map/reference_features.tsv.gz` supplies reference genes, reconstructed exons/introns, CDS, UTR, noncoding features and original annotation layers. It preserves the existing producer's transcript-aware ALY reconstruction. The builder does not recompute introns or change discovery methods. Original GFF sequence-region declarations are separately checked against primary accession lengths.
- Original RepeatMasker `.out` files provide raw class/subclass/repeat-name tracks and full hit metadata. Their coordinates alone convert from one-based inclusive to zero-based half-open. Research TSVs/BEDs are already zero-based half-open, including reference_features; they are never converted twice. Raw strand C normalizes to minus without reversing coordinates. RepeatMasker hits and merged homology loci are not claimed to be intact TE copy counts.
- All seven flags in each complete k21/k31 evidence atlas are imported independently, plus RM-or-own-ge2 union profiles. Adjacent positive partitions for each flag become coordinate-exact union runs, retaining source-line bounds, flag names, source checksum and method. These are coverage-only evidence: frequency and mean length are null. They are never counted as discovered biological blocks. Complete partition extents and boolean flags are checked even where all flags are zero.
- Within/cross uncovered alignment unions, accepted paired-flank metadata and their query coordinate unions are independent candidate evidence. Accepted target links retain coordinates/orientation as candidate alignment evidence, not orthology. The coverage-overlay and exact-overlay files are redundant derived partitions; original layers plus authoritative summaries are used instead of importing duplicate representations as additional blocks. Available catalogs/consensus FASTAs are provenance resources, not extra genome-wide coverage.
- Single-flank `candidate_union.tsv.gz` and `accepted.tsv.gz` are unavailable ongoing research. They are explicitly excluded from the config and manifest, never represented by empty negative tracks. Their absence does not block this preliminary release. Sampled MI windows remain excluded regardless of availability.

## Classified, unclassified, unknown and not analyzed

The release-relative accounting definition follows the existing exhaustive `annotated_overlay.tsv.gz`: `known OR independent`. It does not turn exact seeds or candidate recovery into established classes. The builder independently recomputes known coverage from the original gene/pseudogene/exon/CDS/intron/UTR/ncRNA/RepeatMasker features, and independent coverage from original periodic and homology spans. The total classified selector unions those original sources once, and must match the producer's combined statistic. Role annotations remain annotations; inclusion in this explicit accounting union does not make them sequence-discovery input.

On analyzed primary sequences, an explicit `known=0 AND independent=0` partition is unresolved/unclassified **relative to this research snapshot**. Unknown reference bases are split into the independent unknown_sequence track and excluded from genuinely unclassified bp. The report records `research_neither_bp = unclassified_bp + unknown_in_neither_bp` rather than silently comparing different denominators. Status `analyzed` means analysis availability; unknown sequence may have that availability status without being classified. Every primary chromosome must have a complete disjoint status partition. Nonprimary ALY sequences have not_analyzed status throughout. Unknown IUPAC/N sequence is not asserted to be a physically validated assembly gap.

## Authoritative union reconciliation

The inventory contains bounded header samples, not complete research statistics. At server execution the builder reads all rows of:

- `annotated_map/chromosome_coverage.tsv`: every reference feature union, periodic/monomer/homology unions, independently recomputed known/independent/combined unions, and source-overlay accounting crosschecks.
- `repeat_family_crossmap/genome_coverage.tsv`: original mapped homology union per primary chromosome.
- `exact_atlas/k21/summary.tsv` and `k31/summary.tsv`: all seven evidence-flag unions, matching primary lengths, and available species TOTAL rows.

The 13 primary accession/length keys must match exactly in every authority table. Complete ALY assembly totals must never replace primary-scaffold denominators. Historical documented checkpoints are separately enforced: RM unions ATH 25,845,111 / ALY 94,783,930 bp; k21 RM-or-own-ge2 unions ATH 35,850,960 / ALY 119,533,673 bp. A changed research snapshot can legitimately disagree, but the build then stops and writes `<OUTPUT>.failure.json` with expected/actual discrepancies. It does not adjust classifications or publish a misleading map. Investigate assembly identity, source versions, source semantics and producer updates, then explicitly document/review any changed authority assertion.

## Resource model

The `disk` engine is single-process. SQLite uses a 64 MiB page cache, disk temporary storage and no mmap. Interval/chunk/search membership and duplicate checks live on disk. At most one bounded block page (512 records / approximately 1 MiB), one selector/window's uint64 profile arrays and reference chunks are materialized at once. Dense genomic chunks split into pages. Sparse zero-profile tiles are omitted; the browser reconstructs zeros with null means. Coverage-only evidence also has null frequency. This prevents artificial peaks and avoids enormous dense per-family profile output.

The reference portion is at least 362,919,282 bytes (~346 MiB), plus small text-chunk overhead. Data-dependent interval/evidence and family profile sizes are unknown until server scanning. Provision **25 GiB free** for the initial run. A planning allowance of **2–8 GiB for the map and a similar-sized STORE ZIP**, with temporary SQLite/index space during building, is provisional, not a measured promise. Large evidence catalogs may exceed it. `plan_real.py --scan` streams actual normalized source rows to produce a more conservative size range before a build; it runs no discovery/classification. The builder checks initial free space and stops below a 1 GiB emergency floor. Packaging checks its complete archive size plus 1 GiB headroom.

Target peak working RAM is below 2 GiB; use an 8 GiB virtual-memory ceiling as an additional guard on this 16 GiB server, leaving headroom for the OS and other research. This is a design budget, not a measured full-data peak. Run build, validation and packaging sequentially. On two cores a first run may take tens of minutes to several hours; actual rows, storage speed and family file counts determine duration. No GPU, NumPy, BioPython or extra bioinformatics tools are required for this builder.

ZIP STORE now supports ZIP64 (more than 65,535 files or offsets above 4 GiB) with streaming writes and offline central-directory reads. Browser archive indexing is limited to 1,000,000 entries / 128 MiB of directory metadata; use an extracted folder beyond that limit. Browser text cache remains 24 MiB plus parsed viewport/manifest/ZIP-index overhead. Source-code tests exercise ZIP64 offsets and a >65,535-entry directory; actual browser rendering remains a separate release check.
