> Policy update: current ceilings are **15 GiB additional workspace / 2 GB distribution**, with the same hard **5 GiB reserve**. The 6 GiB/1 GB discussion below records the earlier engineering target and its audit. Bounded/lossless optimizations remain unchanged. Use [FULL_BUILD.md](FULL_BUILD.md) to authorize the complete map from existing evidence without repeating subset validation.

# Bounded storage for the final ATH/ALY catalog

## Observed result and audit

The research-server result supplied by the project owner is accepted as the baseline: 70,706,624 independent checks, no errors; map 96,577,860 bytes; STORE ZIP 97,657,876 bytes; build RSS 422.67 MiB; peak temporary allocated storage 1,419,202,560 bytes; building 1,854 seconds, complete workflow 13,595 seconds. There were no unsampled tracks, catalog tables or relationship kinds. The actual report and scientific sources are on the research server, not in this checkout.

The previous full forecast was **1,225,778,403 bytes** of distribution and **21,254,679,323 bytes** of workspace. Neither was a measured full build. Dictionary forecasts were 347,564,345 ordinary bytes and 395,569,725 catalog bytes: together **743,134,070 bytes**, about 61% of the distribution forecast. Catalog indexes (85,303,035) and search indexes (92,103,996) were another 177,407,031 bytes. Other projected components were 305,237,302 bytes. Getting below decimal 1 GB requires saving at least 225,778,404 bytes across these components; no real compression saving is claimed before measuring it.

The exact retired workspace formula in `compact.py` was:

```text
R = full source record count / selected source record count
M = full raw evidence bytes / selected raw evidence bytes
C = measured FULL-source digest census size
S = measured subset output payload size
P = sampled peak staging-directory payload size (including output)
D = projected full output payload size
workspace = max(ceil(max(0, P - S - C) * max(R,M)) + C + D, 2*D)
```

`P` was a sampled peak, **not cumulative I/O**. However, scaling all residual stage bytes by one factor did not model their lifetimes, allocation, distinct keys or source populations. `D` was then added in full. Thus 21.25 GB is not evidence that this amount must coexist. The old report has no table-by-table phase history; exact historical table costs cannot be recovered from the summary alone. `audit_storage.py REPORT` reconstructs its inputs, factor and contribution from the actual report without a build. Its older `--legacy-report` interface remains supported.

There were also real, avoidable simultaneous allocations:

| Stage data | Previous lifetime/cost | Updated lifetime/cost |
|---|---|---|
| Dictionary raw JSON + two SQLite indexes | Raw values stayed in SQLite until final emission; also present in output | Append final gzip pages as values arrive; SQLite stores only a SHA-256 key and integer ID in one WITHOUT ROWID index |
| Interval cores/metadata + sort index | All species/tracks retained through graph and profile generation | Emit one track, validate its exact aliases, delete its staging rows and reclaim pages; prepared region-ordered SQLite imports flush each chromosome |
| Graph attributes | Catalog scanned read-only, but raw values retained by the dictionary; library rows copied into temporary BLOBs | Stream source attributes directly to the same output dictionary; library staging contains only numeric value references |
| Relationship endpoint staging | A temporary edge-ID/value row for each selected endpoint | Query existing read-only endpoint indexes and emit bounded relationship pages immediately; store only page handles until object headers are emitted |
| Source-size census | Digest database retained after source scanning | Save the exact result and remove its database before graph export |
| Profile generation | Required retained interval staging and SQL sorting | Merge already emitted core chunks; preserve interval union, midpoint and full-length rules |
| Scientific object search | Scientific ID locators duplicated in global search and catalog indexes | One existing object index serves both metadata and case-insensitive ID search; scientific spelling is retained |
| Scientific family search | Two full posting lists per family: ID and namespace label | One sparse `(track, chromosome index, physical row)` list per family; both search names and on-demand profiles use it |
| Finished graph/search stages | Tables stayed allocated to completion | Drop completed tables and run incremental page reclamation before the next stage; no copying VACUUM |
| ZIP | Can be mistaken for another build intermediate | Separate stage after building/validation; output and one STORE archive coexist |

No scientific SQLite file is attached for writing, backed up, copied into a release or modified. Stable source IDs, raw attributes, confidence lexemes, family namespaces, membership roles, endpoint direction, alignment evidence and contextual locations remain available. No coverage rules or classifications change. Accepted coverage continues to come exclusively from the final overlay, separately from original classified coverage and candidate objects. Reference twoBit/masks/IUPAC bytes and lazy sequence access are unchanged.

## Shared dictionary representation

The optional `dictionary_codecs.values` extension remains within Compact Schema 2. It factors repeated JSON/GFF structure into shared templates and scalar atoms. It preserves original JSON whitespace, escapes, numeric spelling and GFF strings exactly. Native object values reconstruct as objects. Canonical unsigned 32-bit integer tokens use immediate numeric references. Exact strings already in the labels pool use label references. JSON string tokens that equal an earlier ordinary metadata value can reference that existing value, including GFF attributes nested in catalog provenance; there is no second copy. References to values are backward-only.

The output has independently gzipped dictionary pages, with the existing manifest ID ranges. They load lazily in the same bounded browser cache. Existing unencoded dictionaries remain readable. Distribute the updated application with new packages; an old application does not implement the new optional codec. No external JavaScript library, SQLite runtime, API or new map architecture is introduced. See [COMPACT_FORMAT.md](COMPACT_FORMAT.md).

Compression is data dependent. Unique evidence cannot be removed to meet a size goal. An artificial 20,000-object exercise reduced its value dictionaries from 535,469 to 525,172 bytes; this small example is **not a real-genome forecast** and does not establish the required saving. The real targeted benchmark reports its actual shared-pool breakdown and revised distribution estimate.

## Allocation model and enforced limits

New build reports contain `storage_phases`: track/chromosome staging, completed interval stages, graph staging/completion, profiles, and search completion. At explicit stage boundaries SQLite `dbstat` reports allocated bytes by live table/index, alongside journal/census and output allocation. Manifest/dictionary/chunk/selector index growth and checksum listings are projected separately rather than holding the subset manifest size constant. Table rates use their own source populations: interval records, ordinary unique metadata, catalog objects/families/relationships/members. Region-ordered interval staging uses the exact full largest-chromosome record count. The census is already a full-source measurement and is not multiplied by a subset ratio.

`projection.workspace_plan` takes the **maximum** of live output plus stage tables/census/journal, output plus validation staging, and output plus STORE ZIP. It does not sum discarded stages. It includes 64 MiB headroom and a 25% engineering allocation margin. Using all projected output at every build phase is explicit conservative overlap. This is a measured-rate forecast, not a mathematical upper bound on unseen graph degree or compressibility. Missing `dbstat`, missing validation allocation or unsampled source populations prevents full-build eligibility. The old blanket 21.25 GB extrapolation is retired.

`resource_guard.py` enforces both:

- At least **5 GiB free**, plus 64 MiB write headroom for real final configurations.
- At most **6 GiB additional allocated filesystem space**, including output, scratch and write headroom. The filesystem free-space delta includes journals, sort spill and unlinked open temporary files; released stage allocations become available again. Competing writers also consume this budget. Run workflows sequentially on the output filesystem.

Checks run before explicit writes/container appends and through SQLite progress callbacks. SQLite staging caches remain 32 MiB plus 8 MiB source/census caches, one worker; dictionaries use bounded buffers/caches. Actual peak RSS remains a server measurement. Validation and packaging charge the existing output allocation before allocating scratch/archive. Packaging preflights the complete archive. The filesystem-delta high-water measurement complements checkpoint file allocation, which can miss brief or unlinked transients. A limit abort removes owned build staging and never deletes source data or earlier releases. Partial benchmark outputs are retained for diagnosis and never count as a validated release.

## Targeted measurements, without another four-hour validation

[Exact commands](REAL_BUILD_COMMANDS.md#bounded-storage-engineering-benchmarks) reuse the existing report and subset. They never start a full build.

1. **Dictionary transport benchmark**: verify the old subset checksums and matching successful source-validation manifest fingerprint; repack only dictionaries, preserving all value IDs; compare **every** original/reconstructed value; retain other payload files byte-for-byte. Unchanged files are hard-linked when possible or copied; never edited through a link. Write a fresh manifest/checksums/transport-validation record. It reads subset evidence, not the reference FASTAs or catalog. It reports new ordinary/catalog dictionary bytes, memory, staging allocation and a revised distribution projection. Existing index projections remain inherited, so it does not claim the additional family-index savings.
2. **Current engine probe**: rebuild only the same subset/configuration/regions through the updated builder, recording actual table/stage allocations, output and RSS. Skip the expensive independent scientific validation. Its validation field explicitly says **not performed**. It checks source fingerprints against the old validated report. Workspace planning uses the previous same-source validation allocation when present, clearly marked as an inherited estimate. It does not certify new scientific correctness or authorize a full build. If the old report lacks validation allocation, the plan remains incomplete.

These are distinct experiments; neither sets `full_build_eligible`. The transport output can be tested in the bundled browser or packaged, since every scientific value and unchanged payload has been verified against the validated subset. The engine-only output must not be published as a validated scientific release. The next decision is based on the two reports: actual distribution savings, largest simultaneous stage and remaining headroom. If either target fails, optimize that measured component before requesting a full run. No real updated full-map size, memory peak or disk fit is asserted from Cloud.

For a later acceptance run, `measure_subset.py` still provides full independent source validation and optional packaging, sequentially. Full building remains explicitly gated by a matching builder/config/source fingerprint, source validation, usable sampling, a distribution projection below 1,000,000,000 bytes, a complete eligible workspace plan, free disk after the reserve, and an explicit full-build flag. No full-build command is supplied here.
