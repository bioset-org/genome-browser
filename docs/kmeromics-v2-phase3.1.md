# KMeromics v2 · Phase 3.1

Open `explorer/v2.html` from the extracted application. In the same browser
profile and origin, open an existing local FASTA with GFF3 or GTF. Select an
element category and a property or K-mers. Browser storage belongs to the
origin. Extracting a ZIP does not give a file URL access to an HTTPS library.
For the existing Apache installation see the [staging and rollback
commands](kmeromics-v2-phase1.md#owner-run-apache-staging-and-rollback).
The archive contains no reference or personal data.

## Counting and filtering

The common type registry supplies category menus, property modules, selection,
versioned samples, set operations, comparison and export. The catalogue reader
uses accepted annotation objects. Sequence selection uses the actual reference
key. Gene and transcript filters use file-scoped identifiers, reference keys
and strand. Multiple compatible parents are alternatives, with at least one
surviving path required. A child filter cannot change a parent or a sibling.
No ancestry is inferred from a coordinate overlap. Empty selections stay empty.

- Transcripts count one file-scoped transcript ID per reference. The projection
  includes the importer's transcript models, primary transcripts and RNA types,
  including noncoding RNA. Inferred models are labelled. Length is the sum of
  the exon chain. A missing or conflicting chain has unknown length. Genomic
  span uses the feature endpoints. Counts of exons and intervening gaps are
  available for resolved chains.
- Exons count distinct annotated intervals per source, reference and strand.
  Introns count unique positive gaps between consecutive exons of the same
  resolved transcript. Neither is weighted by transcript multiplicity. The
  rank is one-based in transcription order. The table and TSV retain all
  transcript/rank pairs. The ordinal filter accepts any applicable rank on a
  surviving path. Category shares for different ranks can overlap.
- CDS counts one chain per transcript. Its ordered segments retain their phase.
  Phase is never used to trim sequence. Separate isoforms can share segments.
  Multiple independent translations on one transcript are not distinguished by
  the original importer. Overlapping CDS parts are flagged and not concatenated.
- Each UTR counts one spliced chain per side per transcript, or an explicitly
  typed unassigned interval when no parent is available. Typed records take
  precedence. A generic UTR needs unambiguous polarity. Reconstruction clips
  the exon chain outside the CDS, respecting strand. It requires resolved exons,
  a contiguous coding region in exon space and no partial or exceptional
  annotation flags. GTF without explicit UTR is conservatively left unresolved
  when the stopping convention is unclear. No UTR is inferred without CDS.
- Coordinates are zero-based and half-open. For origin crossings, use the
  ordered segment lists, including spanSegments, rather than subtracting the
  wrapped end from the start. Ambiguous trans-splicing is retained for review
  and excluded from sequence analysis. Unassigned features cannot pass an
  active transcript filter. No result is evidence of biological absence.

K-mers uses the same pooled WASM session for selections and saved samples.
Spliced mode feeds consecutive parts of one object without a break. Genomic
mode uses its span. Feature strand reverses both segment order and the
orientation of each part for negative-strand objects. Unknown orientation is
excluded in that mode. Independent objects always break the rolling word.
Ambiguities interrupt words as before. Counts use eligible starts. The result
and export metadata identify representation, strand and exclusions. Sequence
and gene samples retain their earlier independent segment policy.

## Storage and limitations

On first access the Worker projects related properties together, one reference
at a time. It reads verified attribute pages, including source CDS coordinates
and phase, and writes six separate disposable gzip projections per annotated
reference to IndexedDB under the existing annotation container. Cache keys
include the projection revision and source fingerprint. A digest mismatch or
missing projection triggers reconstruction. Quota failure leaves the current
result available with a warning. The application retains the current category
and resolves necessary ancestors on demand. No spectrum is saved. Temporary
imports keep phase in a Worker-local weak map. Existing genome, annotation and
sample stores require no schema migration.

Large individual chromosomes and large selected categories can still use
significant memory. The Worker returns a category's rows to the UI and only
renders one page at a time. The timings below are desktop measurements, not
Android memory or speed guarantees. Legacy Compact packages without the local
relationship model retain their original browser and gene analysis. This
preview requires a local annotation for the six new catalogues. Previous
releases cannot display new sample kinds. Keep them in the current release
when testing rollback.

## TAIR10.1 audit

The input was the full NCBI GCF_000001735.4_TAIR10.1 RefSeq assembly (seven
references) and original genomic GFF3. The application read a copy of a
previously imported Chromium library. The independent Python checker read
the compressed originals directly.

| Input suffix | SHA-256 |
|---|---|
| genomic.fna.gz | a182f3c71662973dc636cacd7722588c9bbe3c8ea6ce62b1bae7dac940545d47 |
| genomic.gff.gz | d6a3aa3c00df97cf0a458608572fbe721424a4740e64e9ddef9398c4eef7db5f |

| Category | Rows | Known length, bp | Reconstructed | Unknown length | Warm read, s |
|---|---:|---:|---:|---:|---:|
| Transcripts | 60,333 | 99,873,388 | 0 | 3 | 0.589 |
| Exons | 203,349 | 75,490,024 | 0 | 0 | 4.102 |
| Introns | 136,346 | 24,046,141 | 136,346 | 0 | 1.856 |
| CDS | 48,264 | 62,667,323 | 0 | 3 | 0.569 |
| 5′ UTR | 40,424 | 9,872,732 | 40,399 | 0 | 0.299 |
| 3′ UTR | 40,422 | 12,877,011 | 40,399 | 0 | 0.298 |

Times are single offline Chromium calls including Worker transfer, excluding
rendering. Cold transcript access including all six projections took 52.13 s
and wrote 26,739,251 compressed bytes including digests. Each warm read used
seven cached reference shards and wrote zero bytes. The full spliced CDS
feature-strand k2 run took 7.890 s in the Worker (48,261 usable objects,
62,619,040 eligible starts). This is one measurement on a shared host.

### Differences and uncertainty

1. The raw mitochondrial mRNA rna-DA397_mgp34 on NC_037304.1 has coordinates
   450745..234132. The earlier resilient import quarantined this invalid group.
   Of 203,354 unique raw exon intervals, five are absent from the stored
   annotation. The checker requires the exact difference to be this group's
   exon coordinates. The transcript and its CDS are not rebuilt from rejected
   rows. No coordinate repair is assumed.
2. The three accepted trans-splicing cases rna-DA397_mgp31, rna-ArthCp047
   and rna-ArthCp001 have no trusted linear chain. No gap is inferred across
   their parts. Two have unknown strand. The circular rna-DA397_mgp37 uses
   virtual coordinates across the origin before normalization. A first-pass
   physical-coordinate sort produced a false gap, which the independent
   comparison exposed and the final projection corrects.
3. Nine exon objects lacked a resolved transcript link before coordinate
   deduplication. All 25 explicit 5′ and 23 explicit 3′ UTRs are mitochondrial
   and unassigned. They remain separately visible. For 7,781 CDS models per
   side, the UTR could not be inferred conservatively. Zero-length flanks
   do not generate rows.
4. The checker compared strand and physical segments for all six categories,
   including CDS phases. All accepted sets matched after accounting for the
   five quarantined exon intervals. Independent FASTA extraction and Python
   dinucleotide counting matched all 16 counts for the first 100 objects on
   each strand per category and separately for the full usable CDS set.
   This does not validate every k or every transcript annotation.

## Reproduction

Run from the repository root with Python, Playwright and Chromium. The audit
is optional. Use an isolated copy of a closed offline Chromium test profile
containing only the imported reference and original GFF3. The output folder
must not exist. The checker is specific to this assembly and runs outside
the application. Keep its intermediate files outside Git.

```sh
python explorer/tools/build.py
python -m unittest discover -s explorer/tests -p 'test_*.py' -v
node explorer/tests/test_samples.cjs
node explorer/tests/test_worker.cjs
python explorer/tests/project_associated_ath.py /tmp/ath-profile-copy /tmp/ath-projection
python explorer/tests/check_associated_ath.py /tmp/ath.fna.gz /tmp/ath.gff.gz /tmp/ath-projection
```

The offline synthetic test covers both strands, shared exons, alternative
transcripts, partial and noncoding records, phase, explicit and inferred UTR,
spliced and genomic k2, inheritance, independent sibling filters, set
operations and temporary versus prepared CDS. Screenshots were captured at
390 and 1440 CSS pixels in Chromium. No physical phone was measured.

The final discovery run passed 31 tests in 129.451 seconds. Node sample-model
and Worker cancellation, recovery, scalar/SIMD parity and memory tests also
passed. See the [measured rows and counts](measurements/kmeromics-v2-phase3.1.json).
