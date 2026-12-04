# Distribution profiles and biological counting audit

## Metrics and missingness

- **Count:** absolute number of original elements whose midpoint belongs to a nonoverlapping window, `[start,end)`.
- **Frequency:** Count × 1,000,000 / actual window length in bp (including the shorter terminal window and unknown reference bases).
- **Coverage:** union of original covered bases / actual window length × 100. Overlaps within a category are counted once; categories can overlap each other and are not stacked.
- **Mean length:** mean full element length among elements assigned by midpoint. No elements means NA, not a zero-length element. For multipart CDS or RepeatMasker groups, length is the union of original segments, excluding gaps between segments; midpoint uses the outer genomic endpoints. A midpoint may therefore lie between segments.

An empty measured bin has Count=0 and Frequency=0. Unmeasured bins, absent species/category data and unsupported counting units have Count/Frequency/Mean=NA. Coverage-only evidence does not become a zero-count curve. Incomplete subset bins remain missing, even when some original elements overlap them. Each requested bin is represented explicitly in browser results and TSV exports. Tooltip values retain their numeric precision; plotted curves remain unsmoothed step profiles.

## Why `countable:false` is retained

Audit of `builder/prepare_real.py`, `builder/real-ath-aly.preliminary.json` and the external research producer `ml/integrate_reference_annotations.py` found:

| Layer | Counting decision |
|---|---|
| Periodic segments, monomers, draft family loci | Original records retained once in compact storage; Count/Frequency/Mean already encoded, now exposed with Count. These units are structural segments/monomers/loci, not inferred gene copies. |
| k21/k31 coverage flags | Keep `countable:false`: rows are runs of Boolean evidence, not k-mer copies or biological elements. |
| Research annotation/accounting partitions | Keep `countable:false`: boundaries reflect combinations of flags, not element identities. |
| Within/cross alignment unions | Keep `countable:false`: merged coverage cannot recover original alignment/event counts. |
| Paired-flank union | Keep `countable:false`: union intervals are not recovery events. |
| Accepted paired-flank candidate records | Existing source-record counts remain explicitly candidate evidence counts, separate from established classifications. |
| Explicit total unions | Coverage only: overlapping classes have no common element identity; totals are not summed counts. |
| Reference annotation rows | Previously defaulted to countable, but raw row counts can duplicate shared transcript parts and split multipart CDS. Existing coverage is usable; biological counts are withheld until the profile-only update below. |
| Raw RepeatMasker matches | Raw rows may be fragments of the same insertion ID. Fragment counts are not substituted for insertion counts. Family/subclass counting remains unavailable unless an identity-aware profile is present; sparse coverage remains usable. |

No `countable:false` source has been mechanically enabled. Original detailed records, flags, scientific classes, source evidence and research algorithms remain unchanged.

## Biological identity rules (extension version 1)

The optional `manifest.biological_profiles` stores policies, source checksums, identity-count audit totals, sparse tile inventories and an independent `indexed-gzip-v1` container index. It reuses the existing numeric tile layout; no reference or detailed interval format changes. Existing generic profiles remain available for provenance and coverage reconciliation.

| Category | Element identity |
|---|---|
| Gene / pseudogene | GFF gene ID, with retained source label or explicit coordinate fallback when absent. mRNA rows are never included. Repeated IDs with identical spans count once; conflicting spans for one ID stop the update for investigation. The research `gene` category includes pseudogenes; the separate pseudogene category overlaps it. |
| Exon / raw exon / intron / UTR | Unique chromosome, strand and endpoints within that category. Shared isoform intervals and duplicate explicit/inferred intervals with identical bounds count once. Different boundaries remain distinct; overlapping intervals are not arbitrarily merged into a new element. Raw and reconstructed ALY exons remain separate categories. UTR counts refer to annotated intervals, not automatically reconstructed whole transcript UTRs. |
| CDS / ncRNA | Original feature ID when present; coordinate/strand fallback otherwise. Multipart records sharing an ID are one element, with segment-union length. Different CDS isoform IDs remain distinct; the builder does not invent a canonical isoform. |
| RepeatMasker, TE, unknown repeat, raw RM classes | Original RepeatMasker insertion-ID groups per chromosome and strand. TE membership uses the existing producer's DNA/LINE/SINE/LTR/RC/Retroposon taxonomy and must reproduce original TE coverage. These are annotated insertion groups, not claims of intact transposons. Missing insertion identities do not cause a fallback to fragment counts. |
| Tandem organization | Existing periodic segments and monomers retain their separate original identities and lengths; they are not combined into a new scientific repeat classification. |

The update streams complete annotation sources through a disk-backed SQLite table, grouping one identity at a time. It scans all parts of an element even if only one part intersects a measured subset. Original storage chunks and zoom levels never define counting units. It emits only windows/chromosomes already in the map's analyzed/measured scope. No dense per-family pyramids are added.

Every valid updated coverage bin must exactly equal the existing map's class coverage; a discrepancy stops the operation. The source files must match checksums recorded by the map. Sources are read-only; no research modules are executed. The generic validator reimports source identities and compares every emitted numeric tile, in addition to checking original source records/reference decoding and container occupancy. Its temporary-disk report includes the annotation validation database.

## UI behavior

Profile metric, window, layout, presets and a category-selection shortcut are next to the plots. Every panel has a colored legend directly above its canvas; click a legend item to hide/show that curve while retaining category selection. An NA/coverage-only badge and explanatory title identify unsupported metrics. Vertical axes show numeric ticks and units (%; elements/window; elements/Mb; bp). Coordinate label count uses measured text widths. Mobile track names sit above the lanes, with a narrow numeric-axis gutter and full-width interval lanes; gestures remain native vertical scroll / horizontal pan / genomic pinch.

Presets select only categories actually present: **Gene distribution** (genes/pseudogenes, Count), **Gene structure** (exon/intron/CDS/UTR, Coverage), **Repeat distribution** (TE/repeatmasker/periodic/monomers, Coverage), **Structural organization** (periodic/monomers/draft homology, Coverage). Existing categories and arbitrary combinations of up to six class/subclass/family/total profiles remain selectable. A preset never manufactures missing categories or relationships; Count in a legacy annotation package shows NA and explains the required update. Settings apply to both comparison panels, whose coordinates remain independent.

## Existing package: what needs rebuilding?

The new UI, scales, legend, presets and Count for verified original structural records require only updated application assets. Annotation coverage also works immediately. Existing packages are readable, but their old annotation Count/Frequency/Mean values are not silently relabeled as biological counts.

For identity-aware annotation counts, use the **profile-only enrichment command** in [REAL_BUILD_COMMANDS.md](REAL_BUILD_COMMANDS.md#update-biological-profiles-only-no-full-map-build). It copies the existing map, scans only its annotation sources, adds profiles, verifies unchanged coverage and refreshes manifest/checksums. It does not regenerate genomes, structural blocks, classification results or search/dictionary datasets. A fresh output map and optional ZIP remain outside Git. Use the updated application when opening the enriched map; older clients do not recognize this optional extension. Full genome builds remain paused.

## Checks and limits

The synthetic identity fixture has duplicate gene records, alternative mRNA rows, shared exon/intron/UTR intervals, multipart and repeated CDS records, a gene crossing a 65,536-bp storage boundary, and fragmented RepeatMasker insertion IDs. Independently specified expected counts/lengths are checked. Tests assert exact frequency denominators, missing versus zero, unchanged original interval/metadata/reference/search/dictionary files, matching coverage, source-checksum rejection and browser decoding of both old and enriched packages.

Run `python3 -m unittest discover -s tests -q`, `node tests/test_profiles.cjs`, `node tests/test_interaction.cjs`, and optionally `node tests/test_mobile_browser.cjs` (development Playwright/Chromium only). The browser test exercises mobile controls/presets/legend toggling, plotted scale units, nonoverlapping coordinate labels, missing-count explanation, gestures and desktop mouse behavior using artificial data. Real-server enrichment and physical iOS/Android checks have not been run in Codex Cloud. No real full build was started.
