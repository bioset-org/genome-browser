> Current execution instructions: [FULL_BUILD.md](FULL_BUILD.md). The original subset validation and optimized benchmark can now authorize a full build at 15 GiB / 2 GB while retaining 5 GiB free. Earlier subset-only gates and measurements below are historical.

# Final structural map: read-only SQLite integration

## Inputs and audited contracts

The browser source remains `/root/projects/genome-browser/`; generated releases/reports remain `/root/projects/kmeromics-map-releases/`. The external research repository `/root/projects/kmeromics/` is read-only. No research algorithm/module is imported or executed.

| Authoritative input, relative to research root | Purpose |
|---|---|
| `results/genome_structure/structural_objects_v1/catalog.sqlite` | Scientific objects, namespaces, memberships, relationships and imported library evidence; SQLite is authoritative over initial TSV snapshots. |
| `results/genome_structure/structural_map_v1/overlay.tsv.gz` | Complete zero-based, half-open coordinate partition and all original flags; sole authority for final evidence/residual coverage. |
| `results/genome_structure/structural_map_v1/coverage.tsv` | Exact chromosome and TOTAL genome/covered/residual bp assertions. |
| `results/genome_structure/structural_map_v1/manifest.json` | Primary reference lengths, flag schema and accepted coverage groups. |

These real inputs are unavailable in Codex Cloud. Integration was implemented against the research producers read from GitHub, and artificial fixtures matching their contracts:

- `ml/build_structural_object_catalog.py`, blob `f78ed32a6ead2c8840024c53d5fe730c5d36bcd9`.
- `ml/build_structural_map_v1.py`, blob `26708ea80709b4d689e960dd4aaf2ef7f1f612c7`.
- `ml/import_structural_library_links.py`, blob `e9ed172d72a2e2877d2d1947b1a7037736db8690`.

The server preparation command inspects actual SQLite columns and counts, checks optional tables, scans the complete overlay, and freezes SHA-256 fingerprints. Schema or coverage discrepancies fail instead of silently choosing another input. It does not copy the database. WAL/journal sidecars are rejected: the source owner must provide a quiescent, checkpointed catalog; the browser builder never checkpoints or changes it.

Required canonical tables:

- `objects(id,species,chromosome,start,end,kind,strand,label,source,attributes)`.
- `families(id,namespace,label,attributes)`.
- `family_members(family_id,object_id,role)`.
- `relationships(id,object_a,object_b,kind,orientation,source,attributes)`.

Optional tables, validated when present:

- `family_alignment_evidence(id,family_a,family_b,query_seed,target,identity,alignment_length,query_start,query_end,subject_start,subject_end,orientation,query_fraction,subject_fraction,evalue,bitscore,match_class,attributes)`.
- `library_references(target,family_id,library,original_header,length)`.
- `cluster_library_status(family_id,best_class,attributes)`.
- `catalog_imports(name,manifest)`.

Missing optional evidence tables are recorded as unavailable, not zero hits. Catalog import manifests retain provenance of later library imports; the initial catalog TSV exports are not substituted for the current SQLite contents.

## Existing builder and data model

`prepare_final.py` extends the existing preliminary build configuration, preserving old sources, reference FASTAs, annotations, original total memberships, assertions and namespaces. The regular Compact builder imports new source rows via `format: sqlite` and the existing dictionary/interval encoders. It retains standard UCSC twoBit references, sparse family profiles, numeric multiresolution tiles and independent gzip containers. No browser SQLite runtime, server API, CDN or backend dependency is added.

SQLite opens as `mode=ro&immutable=1`, with query-only connections, trusted schema disabled, 8 MiB read caches and no mmap. Object adapters use one SELECT with a `:species` parameter and stable ID ordering. Normal column mappings/fixed values remain available. Core coordinates are zero-based half-open; existing explicit chromosome aliases are retained. The final manifest must exactly match the analyzed primary inventory, not the complete ALY FASTA inventory. All 783 ALY reference sequences remain in the reference model; the 775 sequences outside the eight analyzed primary scaffolds stay not analyzed.

The new import covers protein homology, organelle alignment spans, single-anchor query/target loci, inverted arms, Rfam hits, potential noncanonical motifs and other catalog kinds such as repeat seeds and within/cross homologous loci. No scientific acceptance filter or score threshold is recomputed. Candidate tiers and confidence metrics remain in original object/relationship attributes. E-values, identity, bitscores and tiers are not converted into invented probabilities. New catalog footprints are coverage-only by default because a locus envelope/hit is not necessarily a resolved biological counting unit.

### Configurable adapters

The default schema works without adapter views. For revised physical table names/columns, pass `--adapters FILE.json` during preparation. Each key is a canonical table name and its value supplies a read-only SELECT. These in-memory TEMP views are created before query-only mode is enabled; the main database remains immutable/read-only throughout. They never write schema/indexes to the research database. Example:

```json
{
  "family_members": {
    "query": "SELECT family_key AS family_id, locus_key AS object_id, membership_role AS role FROM main.memberships_v2"
  },
  "relationships": {
    "query": "SELECT edge_id AS id, source_object AS object_a, target_object AS object_b, edge_kind AS kind, orientation, source, attributes FROM main.edges_v2"
  }
}
```

Required canonical columns must still be supplied. A query's source-specific coordinate conversion must be explicit; the default objects are already zero-based. Prefer views over existing indexed columns, without unbounded sorts. The preparer installs the same adapter definitions in both the object importer and graph exporter/validator, preventing divergent interpretations. `scientific_catalog.aliases` is also configurable. Manually edited configurations must retain source fingerprints and use the same adapter definitions in `sources[].sqlite.adapters` and `scientific_catalog.adapters`.

### Object identity and duplicate prevention

Catalog O/F/R/A identifiers are preserved exactly. Existing record locators remain internal; they do not replace scientific IDs. Stable object IDs and family IDs are searchable. Scientific family selectors are keyed and queried by stable F identifiers, independently of display-label punctuation or coincident legacy names. Namespaced family labels remain distinct: CD-HIT seed clusters, periodic families, Rfam, protein references, organelle references and library entries are not merged or declared equivalent.

Catalog reference annotations and periodic segments are aliased to existing original records only when their declared source/class, coordinates, label and orientation match; retained GFF attribute strings are checked where available. Paired-anchor query loci can reuse old accepted paired-flank query records through an explicit alias rule. Here catalog strand `.` is not an assertion about locus orientation, while the old field records relative alignment orientation; relationship orientation is preserved separately. No arbitrary overlap-based deduplication occurs. A declared alias that overlaps measured scope but has no exact original record stops the build for investigation, rather than silently dropping or merging it. Alias mappings are validated against original coordinates. Other relationship targets are imported as distinct evidence objects where they were not previously represented.

Overlay-derived coverage runs and residual accounting objects are not imported as duplicate biological blocks. Their coordinate accounting is retained directly from the final overlay. Original alignment unions and all original structural/annotation sources remain present. An out-of-subset relationship/family target gets a validated contextual header, rather than fabricated detailed intervals or sequences; its unavailable outgoing relationships are explicitly labeled not exported.

### Coverage semantics

The original `classified` total stays based on its existing known/independent memberships. New objects have no memberships in it. Separate selectors/tracks expose:

- `final_evidence`: OR of exactly `manifest.coverage_groups`.
- `final_residual`: the source residual flag, required to equal the complement of that OR.
- `final:<group>`: separate namespaced accepted flags, avoiding collisions with descriptive object footprints.

Every complete source chromosome must partition `[0,length)` without gaps or overlaps. All flags must be Boolean and match the manifest fields. Every per-chromosome genome/evidence/residual total and each species TOTAL must equal `coverage.tsv` exactly. Required real TOTALs are:

| Species | Final evidence bp | Analyzed primary bp | Residual bp |
|---|---:|---:|---:|
| ATH | 108,721,287 | 119,146,348 | 10,425,061 |
| ALY | 193,360,144 | 208,560,963 | 15,200,819 |

The audit runs even for a subset, but its complete-source totals are not presented as measurements of the subset itself. Whole-genome overview identifies them as authoritative primary-sequence overlay totals. Detailed subset bins remain missing outside measured areas. Neither organelle alignment envelopes, potential motifs, overlapping objects nor library alignments increase these totals. Coverage/flags for old classified sources are not rewritten. Old single-flank exclusions refer to those old raw imports, not negative evidence against the new SQLite single-anchor records.

## Lazy indexed graph metadata

`manifest.scientific_catalog` is an optional Compact Schema 2 extension, not another map format. Older packages work with the updated reader. Updated packages require the bundled updated reader for scientific graph navigation.

- Existing shared labels/values dictionaries hold stable IDs, namespaces, provenance, raw attributes and edge records.
- `catalog/containers/*.bin` uses the same bounded 1 MiB independent-member writer as profile containers. No small per-object files are created.
- Object, family and internal-record alias indexes are SHA-256-sharded numeric pages, containing `(label_id,value_id)` Uint32 pairs.
- Object payloads reference existing core locators when present. Only referenced contextual objects without stored core records carry their own coordinates.
- Relationship pages are Uint32 references to shared dictionary edge records, retained once even when both endpoints expose them. Original edge IDs, direction/orientation and evidence remain available.
- Membership pages contain `(object_id_label,role_label)` pairs. Alignment pages reference shared complete source alignment records. Full original family namespaces/IDs and library headers/status are preserved.

The main canvas does not fetch graph metadata. Selection loads identity mappings, then explicit buttons load relationships, members or alignments in pages of up to 50 displayed records from bounded 4096-record binary pages. A contextual endpoint can navigate by validated coordinates while the subset correctly shows missing detailed data. HTTP Range, bounded no-Range fallback, offline File.slice folders and STORE ZIPs share the same reader/cache. Sequences still come directly from twoBit only at nucleotide zoom or explicit export. Block TSV adds a scientific-identifiers column for catalog-enabled maps.

Direct alignment evidence is not proof of family equivalence, orthology or synteny. Library references retain their own namespaces and original headers. Context-only family metadata reports membership unavailable when it was not exported, rather than reporting zero members.

## Disk reserve, measurement and validation

Generated files stay outside Git and the research repository. The prepared configuration sets a **5 GiB free-space reserve**, with a further 64 MiB write headroom. Existing working/census SQLite databases, reference packing, gzip writes, container appends, validation, optional annotation-profile enrichment and archive preflight enforce that budget. A reserve-triggered SQL interruption is reported and staging is removed; research inputs and completed prior releases remain unchanged. Periodic graph commits limit temporary journal growth, and staging connections close before cleanup on failure. Temporary relationship postings and their uniqueness/measurement keys use shared integer IDs rather than repeated O/R identifier strings. No source database backup, VACUUM, copied raw catalog or uncompressed TSV export is staged. The configured ordered unique scientific-ID field uses a streaming byte counter instead of a per-ID disk census entry; stable ascending TEXT IDs are checked, and species queries partition the canonical globally unique object-ID namespace. Other metadata retains the existing digest-only census. Potential scalar-value collisions across unrelated source namespaces can conservatively affect projection, not scientific records. The source database is explicitly forbidden in distributable packages.

On a server with about 11 GiB free, at most about 6 GiB is available to this operation before its reserve/headroom checks stop further writes. This is a ceiling, not a predicted requirement. Processing is single-worker, with a 32 MiB working SQLite cache, 8 MiB source/census caches and bounded dictionary/container pages. Validation reuses its existing imported-row index for new scientific locators and a bounded 128 MiB core cache for legacy aliases, avoiding repeated whole-chunk decompression. Actual server RAM, elapsed time, logical/allocated temporary peaks, file counts and bytes by category/resolution come from a new representative subset measurement. The older 307.8 MB projection predates this graph and cannot authorize this build.

Source-kind inventories and representative selection use bounded streaming counters/early indexed scans rather than whole-table GROUP BY sort buffers. The source-informed subset adds representative object kinds, relationship kinds and family alignment classes to existing gene/repeat/residual strata. Complete graph metadata is exported for selected objects and selected families, including necessary context; no edges are silently capped to meet disk limits. Large families/dense alignment loci can increase the subset. Full-map projections report measured catalog index rates and metadata compression weighted by exact full/exported attribute byte counts. Unsampled relationship kinds or nonempty catalog tables invalidate full-build eligibility. Degree distribution and metadata compressibility can vary: projections are not guarantees, and allocated filesystem use is separate from logical payload.

Validation checks the complete authoritative overlay against tables/totals, original interval/metadata provenance, standard reference decoding, scientific aliases, namespaces, membership roles, relationship/score equality, direct family alignment records, missing endpoints and exact container occupancy. Optional evidence availability is recorded. Source fingerprints must remain unchanged. Real integration acceptance is pending the server subset report; Cloud has not read the real catalog or run a full build.

## Server workflow

Use [the exact subset-only commands](REAL_BUILD_COMMANDS.md#final-sqlite-catalog-subset-first). No full-build command is supplied. A later full build is also refused when its measured logical workspace already exceeds free space after the reserve/headroom. Builder and validation code fingerprints are part of the measurement gate. A later full build still requires explicit authorization and a matching real source-validated measurement with usable sampling and projection below the existing distribution gate; this work never launches one.

## Verification performed

Artificial SQLite/overlay fixtures cover all six new evidence types, existing gene/periodic aliases, cross-species/out-of-subset targets, overlapping arm objects, raw scores, separate family namespaces and imported library alignment metadata. Tests confirm a 3 kb organelle envelope contributes only the source overlay's 100 bp, and candidate motifs add zero accepted evidence. Existing classified coverage remains unchanged. Read-only writes/WAL rejection, configurable views, reserve refusal and SQLite publication rejection are tested. Browser-data tests pass HTTP Range/no-Range, offline folders/ZIPs, lazy loading and cancellation. Headless Chromium checks scientific selection, ID search, homologous-locus navigation, family members/library alignments and the existing mobile/profile/desktop interactions. Physical mobile devices and real-server resource/performance remain unverified.


The current synthetic measurement is archived at `validation/final-sqlite-synthetic-report.json` and is explicitly not a real-data size forecast. The server reports are required before resource or full-build feasibility conclusions. Reproduce core/graph correctness with `python3 -m unittest discover -s tests -q`; `node tests/test_catalog_access.cjs ARTIFICIAL_MAP ARTIFICIAL_ZIP` exercises package access. Optional `node tests/test_catalog_browser.cjs ARTIFICIAL_MAP` uses development Playwright/Chromium and only local artificial data.

## Bounded storage revision after the successful real subset

The owner has now reported 70,706,624 checks with zero errors for the real final-catalog subset. Its measured output was 96,577,860 bytes, build RSS 422.67 MiB and peak allocated temporary use 1,419,202,560 bytes. The previous 21.25 GB full-workspace estimate used a blanket stage multiplier and is retired. The old graph export description above is superseded where staging is concerned: relationship pages now stream directly from read-only source indexes; raw metadata is never staged in dictionary SQLite; interval staging is released per track/chromosome; completed census/graph/search storage is reclaimed; family search shares one coordinate index. Scientific contracts remain unchanged.

[Bounded storage audit and representation](BOUNDED_STORAGE.md) documents the exact changes, simultaneous allocation forecast, hard 6 GiB additional-space budget, 5 GiB reserve, and targeted benchmarks that reuse the existing scientific validation. Real revised compression and peak workspace remain to be measured on the server. These benchmarks never start or authorize a full build.
