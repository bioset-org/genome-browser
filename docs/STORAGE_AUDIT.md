# Storage architecture audit

For the later finalized SQLite catalog and its 21.25 GB workspace forecast, see [the bounded storage audit](BOUNDED_STORAGE.md). The 108 GB estimator discussed below predates that integration.

The reported 18–37 GB map / 108 GB workspace estimates arose from the retired `plan_real.py` model, not actual output measurements. Small compressed inputs can legitimately expand, but fixed serialization padding is not an acceptable engineering forecast for this resource.

## Exact old cost model

For **each expanded normalized row**:

```
row_charge = len(json.dumps(row)) + 1100 + (800 if family_catalog else 0)
copies = floor((end-1)/65536) - floor(start/65536) + 1
serialized = sum(row_charge)
chunk_serialized = sum(row_charge * copies)
lower = ASCII_reference_bp + chunk_serialized
upper = ASCII_reference_bp + 2*chunk_serialized + 1 GiB
workspace = max(4*serialized + upper, 2*upper) + 1 GiB
```

Thus every million rows acquired 1.1 GB of invented padding before actual JSON, 0.8 GB more for catalog-linked rows, further crossing-chunk multiplication and a fourfold workspace multiplier. These charges were deliberately conservative, but the resulting 108 GB is not measured temporary disk use. `builder/audit_storage.py --legacy-report REPORT.json` exposes the old calculation without launching a build.

## Real structural causes of expansion

| Type | Old representation | Replacement |
|---|---|---|
| Detail intervals | Coordinates, 64-character IDs, role, species, source/method/version and raw fields in every JSON object | One sorted row of little-endian coordinate/identifier columns; stable source ordinal; provenance once per source track |
| Chunk crossings | Entire record repeated in each genomic chunk | Record-count chunks, each row stored once; first/last start and max-end lookup bounds find crossing intervals |
| Evidence flags | One source partition expanded into multiple independent interval records | One physical partition with a bitset; selectors are views of bits; original flags/state reconstruct exactly |
| Family metadata | Catalog JSON embedded in every locus | One shared catalog and dictionary references |
| Metadata | Repeated keys/strings per row | One field schema per track; dictionary-coded columns; shared compressed value pages; metadata loads on selection |
| Search | Strings, species, chromosome, genomic coordinates and hashes copied into postings | Four Uint32 locators: term dictionary ID, track ID, chromosome inventory ID, row ID |
| Profiles | Five JSON profile pyramids per selector/chromosome; v1.1 omitted wholly empty tiles but still materialized dense arrays and stored 128-bin JSON tiles | Compressed numeric class/aggregate tiles only; family/subclass profiles computed from postings and sole-copy intervals |
| Reference | One ASCII byte per base; uppercasing lost soft mask | Standard UCSC 2bit, four bases per byte; N and soft-mask blocks; supplementary ambiguity runs |
| Temporary work | JSON plus repeated member/chunk/search tables | Compact SQLite integer/BLOB rows plus dictionary text, small caches, and a digest-only metadata census |

Schema 2 does not duplicate detailed records at zoom levels. It never inserts reference sequences into metadata, tracks or profile tiles. Reverse-complement sequences are computed after a bounded coordinate fetch, not stored again.

## Replacement projection

The server measurement report contains actual encoded/compressed bytes, source row counts, selected row counts and unique metadata byte counts. Each track's interval and metadata-ID bytes scale by its observed row sampling rate. Shared value dictionary bytes scale by a digest-only full-input census of unique value bytes, not raw repeated JSON sizes; label/search costs use observed index rates. Common profiles scale separately by measured genomic area. Full twoBit packed bytes, N blocks, soft masks and ambiguity counts come from a complete streaming FASTA census and are exact format costs, not sample assumptions.

The temporary-space projection separates the already-complete digest census from subset-only staging before scaling. No fixed per-record +1100/+800 padding or generic 4× multiplier remains. The report still identifies assumptions: unseen families/classes, unrepresentative metadata compressibility and sparse/dense differences can affect projections. A source with records but zero sampled hits is flagged as unsampled and blocks full-build eligibility. The sub-1 GB target cannot be declared met without the real report.
