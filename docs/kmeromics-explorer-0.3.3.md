# Kmeromics Explorer 0.3.3-preview

## Individual element performance

Cloud Chromium, prepared local TAIR10.1, five nuclear chromosomes, 33,056
gene objects, k = 1, A/C/G/T, ALL, 448 MiB allowance. The GFF study extract
includes pseudogenes as a separate category. Only gene was selected. These
are full genomic intervals with overlaps counted independently. Organelles
and pseudogenes were outside this benchmark. The original seven-record FASTA
and GFF3 have the same SHA-256 values as in the [previous study](kmeromics-explorer-0.3.2.md).

| Strand | 0.3.2 HTTP (s) | 0.3.3 HTTP runs (s) | 0.3.3 offline (s) |
|---|---:|---:|---:|
| Feature | 116.77 | 7.41, 8.65 | 12.29 |
| Reference forward | 128.89 | 11.47, 6.87 | 12.72 |

Elapsed time includes the Worker request and response. Import, checksum
verification of results and UI plotting are outside the timed region.
Each result was dropped before the next call. HTTP used local loopback and
offline used file URLs with networking disabled. Runs shared hardware with
other tests. This small sample shows the effect of scheduling under variable
load. No physical phone was timed here.

An instrumented wrapper around E.tick on the baseline reference-forward
run recorded 108.97 s awaiting cooperative yields out of 128.89 s. This run
started with the timer reset after the feature run. WASM feed took 2.33 s.
The old loop awaited a zero-delay timer after every block, including every
short gene. It also sent one progress message per object. The preliminary
hypothesis about redundant composition passes concerned pooled analyses.
Those passes were never part of this individual workflow.

## Changes and limits

- Check elapsed time at object and block boundaries. Yield after about 32 ms
  of work, including in partial annotation denominator scans. Rate-limit
  progress to about 10 updates per second plus chromosome endpoints.
  Cancellation remains cooperative. A long I/O or WASM call can delay it.
- Use binary search over disjoint normalized mask runs, omit redundant
  full-interval masks and keep empty selections explicit. When uncertainty
  lies outside the object, retain original denominator fields without a
  second read. Unknown positions inside the span still trigger the quality pass.
- Select intersecting ambiguity, soft-mask and IUPAC runs directly in the
  existing prepared block. The unchanged decoder receives absolute run
  coordinates. The existing 4 MiB cache and stored file formats are unchanged.
- Keep one Core session per object, including overlapping genes and multipart
  masks, for every k. There is no special k1 counting algorithm. Pooled analysis,
  normalization, export precision, the WASM core and published packages are unchanged.
- Metadata timings include element_lookup_ms, element_loop_ms, element_yield_ms,
  element_yields and element_summary_ms. Loop time includes reads, yields and
  computation. These fields overlap. Local block reads remain significant.
  Large temporary FASTA files should still be saved to My genomes.

## Checks

The [measurements](measurements/explorer-0.3.3-elements.json) record identical
per-mode SHA-256 digests across versions for the ordered arrays of start, end,
strand, stats and k-mer rows of every gene. The independent Python reference
agrees with the feature totals A 19,621,560, C 12,537,642, G 13,871,199 and
T 22,165,849. Ten ambiguous positions were excluded from canonical counts.

19 Explorer Python tests passed, including 144 pinned oracle cases, HTTP,
offline, library restart, Compact packages and release lifecycle. Ten Node
suites passed. Added checks exercise partial and empty masks, cancellation,
rerun, original denominators, read counts and ranged twoBit metadata.

## Reproduction

Use the NCBI files linked in the previous study. From the repository root
with Node, Python Playwright and Chromium installed, run the following.
Keep the resulting files outside Git. The offline harness uses an ephemeral
browser context. To compare a previous release, pass its extracted
kmeromics-explorer directory as --root.

```sh
python3 explorer/tools/build.py
python3 explorer/tools/check_feature_composition.py \
  --fasta /tmp/ath.fna.gz --gff /tmp/ath.gff.gz --output /tmp/check.json \
  --write-study-gff /tmp/nuclear-genes.gff3.gz
python3 explorer/tests/benchmark_elements.py /tmp/ath.fna.gz \
  /tmp/nuclear-genes.gff3.gz --repeats 2
python3 -m unittest discover -s explorer/tests -p 'test_*.py'
node explorer/tests/test_feature_strand.cjs
node explorer/tests/test_local_codec.cjs
```

See [owner update, rollback and Galaxy A52 checklist](explorer-update-0.3.3.md).
