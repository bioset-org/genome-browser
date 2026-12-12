# Kmeromics Explorer local storage, version 1

Application: 0.3.0-preview. These are private browser caches, **not a new Genome
Map distribution schema**. Compact Schema 2, UCSC twoBit files, indexed containers
and reference readers remain unchanged. Core is pinned to 0.1.0 / `b42e491`.

## Origin and backend

The IndexedDB database `kmeromics-explorer-local-v1` contains a catalog and a
key/value payload fallback. OPFS directory `kmeromics-explorer-v1` is preferred
for binary payloads; IndexedDB blobs are used if OPFS is unavailable. Availability
is tested rather than assumed from protocol. HTTPS and localhost normally allow
these APIs; `file://`, private mode and browser policies can restrict them. A
failed storage probe leaves temporary FASTA streaming available. Browser storage
is specific to the origin, browser profile and device. Changing hostname,
protocol or port does not transfer a library. Keep original inputs and backups.

`StorageManager.estimate()` reports origin usage/quota, which includes other app
storage on the same origin. Library bytes are logical stored file sizes; the web
platform does not expose filesystem allocated blocks or exact JavaScript object
RSS. The persistent-storage button calls `navigator.storage.persist()` from a
user gesture. A grant reduces automatic eviction risk; it is not a backup or a
promise against browser/device cleanup.

Catalogs have `schema_version: local-1`. Genomes receive random private storage
IDs. Stored dataset-instance IDs include that private ID, so independent imports
of the same reference can retain different annotation histories without overwriting
one another in memory. A separate referenceSourceId and fingerprints retain the
existing SHA-256 identities. Canonical metadata key ordering uses binary string
order, independent of browser locale. Instance IDs remain stable across reopening.
Names and organism labels do not alter scientific identity. Source bytes are
hashed before optional gzip decompression. For URLs, the bytes exposed by Fetch
are hashed; HTTP Content-Encoding may already have been decoded by the browser.

## Atomic publication and recovery

A new import first writes a `staging` catalog marker. Sequence files and their
hashes are written incrementally; a `ready` owning catalog is published last.
Cancellation/quota/errors remove incomplete payloads. The original selected file
is never modified or deleted. Unfinished imports are not listed as genomes.

Annotation generations use separate payload IDs and stages. The existing genome
catalog is replaced only after all rows, parents and bounds have passed. An
annotation failure retains the old genome/annotation catalog. Recovery retains
payloads referenced by a ready owner and removes unreferenced temporary payloads.
Deletion is marked before reclamation; annotation removal publishes the reduced
catalog before reclaiming old generations. Web Locks serialize catalog mutations
and cleanup across tabs where available. On browsers without Web Locks, use one
importing tab; simultaneous writers are not a tested configuration. Automatic abandoned-stage
reclamation is disabled without Web Locks to protect other active tabs; normal
cancellation still removes its own staging. On such older browsers, interrupted
orphans may require clearing origin storage, which also removes saved genomes.

The integrity operation checks the catalog's schema, sequence inventory,
coordinates/count of block entries, fingerprint consistency, file lengths and
SHA-256 checksums. Every reference block is also hash checked when first read
into the bounded cache. A missing/corrupt source is an error, not empty DNA or
zero annotation coverage. Reimport is the recovery route for corrupt/evicted data.

## Sequence blocks: KPL1

A standard monolithic twoBit requires sequence names, lengths and record offsets
in its leading index before all records have been parsed. A private independently
writable block is more suitable for one-pass gzip import and IndexedDB blobs.
The private representation therefore stores **the UCSC two-bit base encoding**
and mask information per 65,536-base block, plus an owning catalog. It is not
advertised as a standalone UCSC `.2bit` file. No counting algorithms are copied.
Blocks are transported directly into the pinned Core's existing `withTwoBit` /
`kc_decode_twobit` interface and fed into the same calculation session.

All integer header/mask fields are little endian UInt32:

| Offset | Field |
|---:|---|
| 0 | magic `0x314c504b` (bytes `KPL1`) |
| 4 | number of bases |
| 8 | packed-byte length, ceil(bases/4) |
| 12 | unknown-run count |
| 16 | soft-mask-run count |
| 20 | supplementary IUPAC-run count |
| 24 | packed bases, UCSC high bits first: T=00, C=01, A=10, G=11 |
| after bases | unknown `[start,end]` pairs, UInt32, block local |
| next | soft-mask `[start,end]` pairs, UInt32, block local |
| next | IUPAC `[start,end,uppercase ASCII code]` triples, UInt32 |

Intervals are zero based, half open. N/noncanonical bases are covered by unknown
runs; additional IUPAC runs restore their exact symbols. Soft masks restore case,
including ambiguous letters. Tail padding is never treated as sequence. Range
reads slice packed bytes at floor(start/4) and pass baseOffset=start mod 4; run
coordinates are translated back to reference coordinates. Record boundaries are
never joined. Full original FASTA headers, exact IDs, lengths and assembly labels
remain in the catalog. No complete decoded FASTA or chromosome is retained.

Files are `seq/<record-index>-<block-index>.bin`. The decoded representation is
never a second persistent full FASTA. Reference blocks are not gzip-compressed:
packing already gives a 0.25-byte core and random access is cheap. Masks can make
an ambiguity-rich block substantially larger; no symbols are discarded to meet a
size target. The reference cache is bounded to 4 MiB per opened local source.

## Annotation staging and typed coordinate shards

Compressed input is split into at most 4 KiB writes before native decompression.
A single large Blob.stream chunk must not expand into an unbounded decoded queue.
Raw browser read chunks are implementation dependent and measured separately.

The file is read/decompressed once into bounded, interleaved chromosome staging
batches. Input order may be arbitrary. A temporary disk ID index validates parent
relationships across chromosomes without a genome-wide resident object map.
Original line ordinals and original file hash are retained, so anonymous IDs and
file namespaces do not change due to partitioning.

The existing importer interprets GFF3/GTF/BED/RepeatMasker semantics one chromosome
at a time. Detailed text is externalized into independently compressed dictionary
batches (up to 256 rows or approximately 512 KiB of text before compression;
a single legal long row can exceed that target). Only identity/parent fields
and small references stay in the reconstruction model. Parsed rows are released
as the unchanged biological identity reducer consumes them. Temporary chromosome
text and ID lookup entries are reclaimed. The existing genomic interval policy,
shared exon identity, multipart CDS, alternative transcripts and inferred introns
remain; explicit and inferred transcript objects are also retained and marked.
This is genomic sequence analysis, not mature/spliced-transcript reconstruction.

Each primary biological object is persisted once. Aliases for RepeatMasker
families and mobile-element categories are resolved at query time. Parent IDs,
member IDs, phases, orientation, original attributes, score/source columns and
full source rows are retained in lazy metadata. No lower-confidence category is
silently promoted and no missing annotation becomes negative evidence.

Coordinate shard layout, little endian:

- UInt32 object count and UInt32 total segment count (8 bytes).
- Per object: Float64 start/end and UInt32 segment offset/count (24 bytes).
- Per segment: Float64 start/end (16 bytes).

Float64 stores all accepted JavaScript safe integer coordinates exactly. Category
and chromosome IDs belong to the small shard catalog, rather than every record.
Each shard has at most 512 objects and an envelope for range rejection. Metadata
and attributes use shared string dictionaries plus numeric references; gzip is
applied independently to each small payload where CompressionStream is available.
Record availability is explicit: annotation only applies to feature-bearing or
GFF3-declared sequences; `##sequence-region` bounds are retained. Requests outside
a known scope fail as missing annotation rather than returning zero coverage.
An explicitly empty BED category remains defined empty.

All payload hashes refer to stored bytes. The format explicitly records whether
compression was used. A dictionary node `{"$": index}` denotes a string, while
other objects/arrays retain structure. Original attribute strings live separately
from coordinates and are parsed for detailed display only.

Ordinary category masks read **only typed coordinates/segments**, normalize
interval unions and then use the existing Core mask API. Less frequent family
queries inspect bounded metadata shards. Mask results are cached by fingerprint,
range and expression. The existing Core interval/bitset modes are retained; a
JavaScript cursor microbenchmark does not justify replacing scientific Core code.

## Application offline cache

An optional service worker caches a fixed allowlist of application assets only,
scoped to the Explorer directory. It does not cache FASTA URLs, genome packages,
annotations or arbitrary fetch responses. After its ready message, the final
Explorer URL can be reopened without a network, including the auxiliary map.
The server's short `/explorer/` redirect can still require a network: bookmark
the final application URL. `file://` standalone ZIPs use local assets and never
register a service worker. Updating app assets does not migrate/delete the library.

## 0.3.1 annotation-quality extension

`local-1` and the database version remain unchanged. Optional `annotationReports`
contain status/counters, source-file references, unknown-category interval unions
and paged `annotation_issues` descriptors. Issue pages use the existing compressed
shared-string codec and checksummed payload containers. Original raw rows, source
line ordinals and decisions are preserved. `sourceParts` retain original per-part
coordinates/strand/phase for discontinuous/circular features. Coordinates in `.core`
remain reference zero-based half-open intervals. Failed journals live in separate
`q_` payload containers referenced by owner files; they do not alter the scientific
annotation fingerprint. Removing annotations also removes their journals.
See [0.3.1 semantics and limitations](kmeromics-explorer-0.3.1.md).
