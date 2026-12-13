# KMeromics v2 · K-mers on saved samples

Open **explorer/v2.html**. Save a selection under Sequences or Genes.
Choose **K-mers** in the main navigation for current sample versions, or open
a specific revision through **My samples → Open → K-mers**. Select k from
1 through 12, choose the orientation and press **Calculate spectrum**.
Use Previous, Next or the page number and Go. Export full TSV writes all
4^k rows in A/C/G/T lexicographic order, including absent words, with a JSON
metadata line and a separate metadata file. Large exports can require multiple
downloads when direct file writing is unavailable.

## Scope and calculation

The Worker reads an immutable membership revision from IndexedDB. The source
must match the reference fingerprint and assembly. Prepared genomes can be
reopened directly from the local library. Reopen temporary FASTA or Compact
sources first. Later filters and annotation changes do not recalculate
membership. An empty sample cannot launch a calculation.

Each element contributes independently, including overlaps between elements.
Each stored segment contributes only its own contiguous reference bases.
The module calls the pinned C/WASM Core 0.1.0 (b42e491) once per spectrum.
It streams blocks through the existing feature reader and resets the rolling
state at every segment boundary with kc_job_break. Internal storage blocks
do not interrupt a word. There is no splicing, union across elements or
canonical strand folding. Reference uses genomic order for every member.
Feature strand uses genomic order for plus and reverse complement for minus.
Unoriented genes are counted as excluded. Reference sequences lack a feature
orientation. The feature option is therefore disabled for Sequences.

Frequency is the absolute count divided by the sum of eligible starts over
all contributing segments. Each uninterrupted A/C/G/T run of length n
contributes max(0, n − k + 1) starts. Case is ignored. Ambiguities break
runs. Zero starts gives NA frequencies, zero counts and 4^k absent words.
Display precision is seven significant digits. TSV uses full JS numeric
precision and includes exact counts and the denominator.

The Worker holds one active dense UInt64 array in WASM for paging and export.
No spectrum is stored in IndexedDB, OPFS or the previous analysis cache.
Changing parameters, leaving the module or starting another run releases
the job. Repeating the same request recomputes it. The WASM allocator may
retain capacity after free. The table mounts at most 50 rows. The existing
Analysis modules and the pinned Core have separate, unchanged scientific logic.

## Reproduction

Use a disposable browser profile and the original NCBI GCF_000001735.4
TAIR10.1 files listed in [the reference report](kmeromics-explorer-0.3.2.md).
Run on a local test machine from the repository root. Benchmark dependencies
are Python, Playwright Chromium, psutil and NumPy. No remote service is needed.

```sh
python3 explorer/tools/build.py
python3 explorer/tests/test_sample_spectrum.py
profile=$(mktemp -d)
python3 explorer/tools/benchmark_samples.py /tmp/sample-runs.json --profile "$profile" \
  --inputs /path/to/ath.fna.gz /path/to/ath.gff.gz
python3 explorer/tools/verify_sample_spectra.py /path/to/ath.fna.gz /path/to/ath.gff.gz /tmp/sample-runs.json
```

Omit --inputs only for a test profile already containing this prepared genome
as its first library entry. Use the same local file path and profile. The
benchmark adds two new samples. The [release guide](kmeromics-v2-phase1.md)
covers installation, verification and rollback. Keep the same browser origin
to preserve the library and sample revisions.

## Real-data measurements

Offline headless Chromium on shared Linux infrastructure. One fresh browser
per row, saved genome and saved samples, ascending k, no preceding WASM heap.
The first population comprises the five nuclear chromosomes in reference
order (119,146,348 bp). The second uses the 33,056 explicit GFF3 gene
objects on those chromosomes (68,196,260 bp) in feature orientation. This
excludes inferred spans, pseudogenes and organelles. The full source
annotation was partial. These results describe the selected elements only.

All 14 complete arrays matched an independent NumPy implementation reading
the original FASTA and GFF3. The comparison used SHA-256 over the little-endian
UInt64 counts in word order, total eligible starts and nonzero bins. An earlier
run sharing one browser also gave identical counts. Timing excludes import,
selection, export and the test-only checksum. See [raw measurements](measurements/kmeromics-v2-sample-kmers.json).

| Sample | k | Prepare ms | Core ms | Summary ms | Display ms | Wall s | Peak RSS MiB | Eligible starts | Detected | Absent |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| sequences | 1 | 3715 | 2016 | 0 | 25 | 5.758 | 168 | 118960141 | 4 | 0 |
| sequences | 2 | 3481 | 1921 | 0 | 28 | 5.431 | 170 | 118959782 | 16 | 0 |
| sequences | 4 | 3309 | 1818 | 0 | 23 | 5.152 | 173 | 118959280 | 256 | 0 |
| sequences | 6 | 4790 | 2165 | 0 | 25 | 6.989 | 169 | 118958850 | 4096 | 0 |
| sequences | 8 | 2502 | 1713 | 1 | 25 | 4.245 | 168 | 118958442 | 65536 | 0 |
| sequences | 10 | 2549 | 3601 | 5 | 26 | 6.184 | 178 | 118958043 | 1047819 | 757 |
| sequences | 12 | 4134 | 13428 | 141 | 27 | 17.734 | 303 | 118957655 | 14252745 | 2524471 |
| genes | 1 | 5227 | 968 | 0 | 24 | 6.229 | 241 | 68196250 | 4 | 0 |
| genes | 2 | 5157 | 1004 | 0 | 33 | 6.203 | 241 | 68163184 | 16 | 0 |
| genes | 4 | 5162 | 990 | 0 | 30 | 6.185 | 242 | 68097054 | 256 | 0 |
| genes | 6 | 4931 | 988 | 0 | 22 | 5.943 | 243 | 68030926 | 4096 | 0 |
| genes | 8 | 5240 | 1103 | 1 | 28 | 6.384 | 240 | 67964798 | 65536 | 0 |
| genes | 10 | 5211 | 2890 | 4 | 23 | 8.131 | 250 | 67898672 | 1046099 | 2477 |
| genes | 12 | 5601 | 6672 | 137 | 20 | 12.439 | 379 | 67832546 | 13004723 | 3772493 |

Preparation is residual Worker elapsed time, including sample lookup, library
access, decoding, reverse complementation, transfers into WASM, progress
and scheduling. Core is allocation plus feed and finish calls. Summary is
the nonzero-bin scan. Display approximates the time from response to the
second animation frame, including first-page rendering. Wall time includes
request and response overhead. Rounded zero milliseconds can be sub-ms.

Peak RSS sums resident memory of Chromium renderer processes sampled every
10 ms during the operation. This includes JS, WASM and other renderer
allocations. Sampling can miss short peaks and shared pages can be counted
more than once. Initial RSS and WASM sizes are reported separately in JSON.
These are observations on a shared machine, not Android measurements or
minimum device requirements. Other local tests overlapped some runs.

For small k, reading and preparing many independent ranges dominates gene
analysis. These timings do not isolate the reverse complement from range
access. For k12 the 128 MiB counter array and updates across a large address
space are likely pressure points. Core time rises sharply. First-page
rendering is a small part of wall time. The benchmark does not establish
cache miss rates. No counting algorithm or storage layout was changed.
