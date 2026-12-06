# Compact format 2.0.0

Zero-based half-open coordinates throughout. Original inclusive sources convert once; original row-coordinate values are reconstructed using source convention. Full original non-coordinate metadata is dictionary-coded and retained. No classification threshold, family identity, orientation or source evidence criterion is changed.

## One physical interval

`intervals/<track>/<chrom>/<chunk>.bin.gz` is an independent gzip member. Decompressed data are:

- 16-byte little-endian header: ASCII GBI2; Uint32 record count; Uint32 column count (=10); Uint32 metadata field count.
- Ten column-major Uint32 arrays: start, end, original source ordinal, class label ID, subclass label ID, family label ID, display label ID, orientation code, evidence flag bits, explicit total-union membership bits.
- One Float64 confidence array; NaN denotes unavailable, never a fabricated score.

A row costs 48 uncompressed core bytes, typically much less after gzip. Each interval is stored once, including intervals crossing any number of viewport or genomic boundaries. A chunk index stores first/last start, max end, count and row base. Queries include every chunk whose first start precedes viewport end and max end exceeds viewport start. Original full endpoints are never clipped in storage.

`metadata/<track>/<chrom>/<chunk>.bin.gz` has Uint32 row/field counts followed by column-major Uint32 shared-value IDs. Field names are stored once per track. Own start/end are not duplicated. Boolean evidence fields and state codes reconstruct from typed flag bits. Values are JSON-typed so strings, numbers, arrays and missing values remain distinguishable.

Dictionary pages are independent gzip JSON arrays with ID-range indexes. Repeated values appear once globally in their typed pool. Pages target 256 KiB raw, except a single larger legitimate metadata value. Parser fields are capped at 64 million characters, not Python's inadequate 128 KiB default; no memory is allocated merely by setting that cap. Source paths and parser failures include context. Metadata/catalogs load only after selection/export, not for drawing a track.

## Profiles and indexes

Common class/explicit aggregate profiles use `profiles/<selector>/<species>/<chrom>/<window>/<tile>.bin.gz`, 256 bins per tile: Uint32 n/window header; Uint32 union-covered bp; Uint32 midpoint count; Uint64 full-length sum; Uint8 validity per bin. Coverage = covered/actual bin bp; frequency = count per Mb; mean = full-length sum/count. Empty means are null. Coverage-only evidence and mixed aggregate unions have null frequency. No smoothing/interpolation is applied.

Family and subclass pyramids are never emitted. Their exact viewport profiles use shared postings and full original coordinates, including blocks whose midpoint is outside the viewport but whose bases overlap it. Postings contain term ID, track ID, chromosome inventory ID and row ID as Uint32, with no repeated coordinate/string metadata.

GC tiles contain exact Uint32 G+C and callable A+C+G+T counts plus validity, using callable bases as denominator. GC is supplementary, not a structure proxy. Outside measured subset bins, values are missing rather than zeros; terminal bins use actual length. All class/total bins in a subset must be fully sampled to be valid. Subset composition uses fully measured 1 kb bins and never claims whole-genome fractions.

## Standard UCSC reference

The core is a standard UCSC twoBit v0 byte stream: signature 0x1A412743, version, sequence index, per-sequence length/N blocks/mask blocks/reserved field and packed TCAG (00/01/10/11), most significant base first. The writer emits big-endian; the JavaScript reader detects byte order, parses the UCSC index and verifies record headers.

To avoid a duplicate monolithic file solely for no-Range hosts, transport stores that exact byte stream in zero-padded fixed 1 MiB `.part` files. Concatenating them produces the interoperable `.2bit` file. Range hosts return only requested part bytes. A server ignoring Range transfers at most one part; the reader caches at most four fallback parts. Offline access slices the selected File objects. No whole chromosome is loaded or decompressed to draw 1,000 bases.

N blocks and lower-case soft-mask blocks are standard twoBit arrays. Additional IUPAC symbols are N in the standard core and restored through a sidecar: Uint32 count, Uint32 starts, Uint32 sizes, Uint8 symbols. Soft masks restore original case after ambiguity restoration. Ambiguity supplements are independently addressable chunks of at most 256 runs. A compact N-block lookup index supports structural/gap tracks without fetching packed DNA. It duplicates only mask coordinates, not nucleotides. Mask directories skip to relevant 256-run pages for sequence reads.

The sole packed reference is not gzip-compressed, permitting byte access. Interval/metadata/profile/dictionary chunks are independently gzip-compressed with native browser DecompressionStream; no external decompressor is downloaded. Reverse complements preserve case and all IUPAC complements; coordinates always remain reference-forward half-open coordinates even when sequence presentation reverses.

A subset reference contains standard named subsequences `accession:start-end`, retaining original coordinate mappings in the manifest; unavailable flanking sequence is never filled with invented N. Full reference records use original canonical accessions. Each selected sequence segment is validated against original FASTA case, masks and ambiguity through decoded SHA-256 hashes and a second independent FASTA stream.

The provided full-reference inventory implies exactly **90,730,114 packed nucleotide bytes** (ATH 29,786,589; ALY 60,943,525), before masks, headers and ambiguity supplements. The server subset pass independently checks complete FASTA accession/length inventories and counts full mask costs; this is not a claim that the actual full map has been built.

## Indexed profile containers (`indexed-gzip-v1` extension)

New schema 2.0.0 maps set `profile_storage.format` to `indexed-gzip-v1`. The current reader also accepts older schema 2 maps containing loose `.bin.gz` tiles. Use the updated application with packed maps; older applications cannot resolve this extension.

Each `profiles/containers/000000.bin` file contains concatenated **independent gzip members**, each retaining exactly one tile's original compressed bytes and numeric layout. Container size is capped at 1 MiB; a member never crosses containers. This is concatenation of standard gzip members with an external index, not one gzip stream that requires decompressing earlier members.

The manifest's `profile_storage.parts` array contains `{path,size}` descriptors. `profile_storage.series["selector/species/chromosome/window"]` contains sorted numeric `[tile,part_index,byte_offset,compressed_length]` entries. GC uses selector `gc`. Existing `profiles` arrays retain the sparse tile inventory; no family/subclass pyramid is added. Per-resolution byte accounting sums member lengths even when resolutions share a container. The index lives in the manifest, avoiding a separate small index file for every series.

The reader binary-searches the series, requests precisely the member's byte range and inflates only that member into Typed Arrays. Folder and STORE ZIP access use File.slice(). HTTP Range is preferred; hosts returning HTTP 200 transfer at most one 1 MiB container, with the shared four-part fallback cache. Inflated members use the existing bounded 24 MiB cache. Abort signals apply to member reads and decompression. Reference access is unchanged.

New builds write compressed tiles directly into containers without first creating thousands of loose temporary tiles. The repacker copies an existing map to a new directory, verifies source checksums, packs unchanged bytes, verifies every member against the original, removes the copied stale validation report and regenerates file checksums. It does not rerun classification, metadata census or reference conversion. Independent source validation is still required before packaging. The validator checks container bounds, exact nonoverlapping occupancy, sorted tile indexes, sparse inventories, numeric shapes and existing source-derived profile values.

## Optional scientific catalog indexes

`scientific_catalog` extends schema 2.0.0 with shared-dictionary scientific IDs and paged object/family/alias metadata, using the same independent gzip member containers and byte-slice access. Numeric index pages contain Uint32 `(label_id,value_id)` pairs; relationship/alignment pages contain shared value IDs; membership pages contain `(object_label_id,role_label_id)` pairs. Core locators avoid storing a second detailed interval for catalog objects already represented. Context-only targets carry validated coordinates without claiming detailed subset data. See [the full contract](FINAL_SQLITE_INTEGRATION.md). `final_map_audit` records complete-source overlay/table agreement, separately from subset statistics and the unchanged original classified totals. `resource_reserve_bytes` carries the reserve through validation and packaging. Old maps do not require these optional fields.

## Lossless shared dictionary templates (optional)

New bounded builders set:

```json
{"dictionary_codecs":{"values":{"codec":"lossless-json-template-v1","templates":"json_templates","atoms":"json_atoms"}}}
```

The same independently gzipped JSON-array pages and `[first,end,path]` ID ranges remain in `dictionaries`. Labels, atoms and templates are unencoded pools. Legacy packages without `dictionary_codecs` retain their original interpretation. The updated browser and Python validator decode either form lazily. Bundle the updated application with encoded packages.

An encoded value is one of:

| Record | Decoded result |
|---|---|
| `[0,value]` | Literal scalar/string |
| `[3,label_id]` | Exact shared label string |
| `[1,template_id,...refs]` | Original JSON **text**, preserving its lexical form |
| `[2,template_id,...refs]` | Native JSON object/array |
| `[4,template_id,...atom_ids]` | Original delimiter string, such as GFF attributes |

Templates contain `refs.length + 1` literal strings, including field names, punctuation, whitespace and original escaping of keys. JSON refs are raw-token atom IDs, `['L',label_id]` for exact canonical JSON label strings, or `['V',earlier_value_id]` for a canonical string already in ordinary metadata. Value references are backward-only. Canonical unsigned 32-bit numeric tokens use `-(2*n+1)`; quoted canonical decimal integers use `-(2*n+2)`. Other numbers/escapes remain raw atoms. GFF refs are exact raw substrings; no percent decoding, delimiter rewriting or field sorting occurs. Native values follow the existing canonical JSON representation. JSON text, including large integer and confidence/e-value spellings, is never normalized by a parse/stringify cycle.

SQLite staging stores SHA-256 identities and integer IDs, not raw dictionary BLOBs. Final pages are emitted append-only as the dictionary grows, with approximately 256 KiB target uncompressed pages (a single larger evidence value remains intact). Shared ordinary and catalog pools are flushed at the phase boundary, allowing actual compressed incremental bytes to be measured instead of allocating total compression by a raw-size fraction. See [BOUNDED_STORAGE.md](BOUNDED_STORAGE.md).

New scientific family details may include `coordinate_pages`: existing indexed-gzip catalog members containing flat Uint32 `(track_id,chromosome_inventory_index,physical_row_id)` triples, unique within the family. Both stable family IDs and namespace-label searches resolve to that one sparse list; older packages continue to use ordinary search postings. Membership-role pages and alignment evidence are retained separately and unchanged. The list is validated exactly against the exported member objects' validated locators, including aliases, without counting context-only objects as physical intervals. It does not introduce family density pyramids or new coverage assumptions.

Scientific catalog descriptors may set `object_index_casefold` and `object_search`. Only the object-index shard key is computed from the lower-case ID; its dictionary key retains the exact original scientific ID. Exact metadata lookup still compares the original ID. Case-insensitive search scans that same bounded shard for all matching identities and uses their physical locators, without a second global posting list. Older descriptors retain their original SHA-256 shard and search conventions. No ID or scientific namespace is rewritten.
