# Kmeromics Explorer 0.3.2-preview — feature orientation

Branch `explorer-phase2`, baseline `628271ca4402148c9d5354dddc6fbf5d8930e707`.
Core remains 0.1.0 / `b42e491c6ea5d5abb6420c0087ac6297c87610b4`.
No classification criteria, monograph, reference packages, local-library format,
main, existing Genome Browser or published site were changed.

## Strand mode and populations

The new **Feature strand (5′→3′)** option uses the orientation of annotation
objects. It does not infer direction from genomic coordinates or assign unknown
orientations arbitrarily. Reference forward, reverse complement, canonical pairs
and separate forward/RC remain available with their previous behavior.

Two existing analysis populations remain distinct:

- **Individual Element Statistics:** each original object is counted independently.
  `+` uses reference DNA; `-` uses its reverse complement. Overlapping objects each
  contribute their own sequence. Alternative transcripts do not create extra gene
  loci under the existing identity policy. Unknown/mixed orientations are excluded
  and counted in diagnostics, with up to 100 example IDs and original coordinates.
- **Overview, K-mer Statistics, K-mer Distribution, Sequence Search and pooled
  Element Statistics:** unique genomic union with a resolved direction. Same-strand
  coverage is counted once. Opposing-strand overlaps are **unknown**, excluded from
  structural counts and eligible-source denominators, and reported explicitly.
  They are not removed from source annotation. These results can differ from
  independently weighted full-gene populations, including the monograph example.
- **Comparison** reuses the oriented full spectra, denominators and metadata. It
  still requires compatible k and strand policy. A mixture of feature-oriented
  and reference-forward spectra is rejected by the existing compatibility check.
- **Genome Map** keeps reference coordinates and existing tracks. Feature mode
  changes analysis, not the biological annotation or reference axis. Oriented
  feature FASTA exports use the original coordinates and object direction.

For coordinate analyses, select one positive category, optionally restricted by
NOT masks (`gene AND NOT exon`), or a positive OR (`gene OR pseudogene`). A pure
complement, ALL DNA or an intersection with several competing positive feature
anchors has no unique intrinsic feature orientation; a clear message asks for an
explicit anchor or individual Element Statistics. The object mode already has
an explicit category and supports existing Boolean masks within each object.

Unknown orientation, unknown annotation membership and conflicting orientations
are kept distinct in result metadata. Definite objects can override conservative
annotation incompleteness, as in 0.3.1, but cannot override an explicit orientation
conflict. Empty denominators remain NA. No input object is silently reoriented.

## Counting, boundaries and coordinates

No counting algorithms were copied from Core or changed there. The pinned ABI's
existing `_kcw_break` resets rolling k-mer/query state without adding a nucleotide.
A complete chromosome is never decoded just to orient an element: negative ranges
are read in reverse block order and reverse-complemented in blocks of at most
65,536 bases, preserving N, IUPAC and case through existing decoders.

For a segment `[a,b)` and k, valid *geometric* starts are `[a,b-k+1)` when `b-a>=k`.
They are formed for each original segment **before** same-strand union. The Core
then removes starts crossing ambiguous DNA. This prevents artificial starts at
adjacent genes, short overlapping features or gaps. Each start interval is read
with its required k−1 trailing bases and a Core break separates independent reads.
Composition is accumulated separately over unique oriented positions, so the
padding does not duplicate base counts. Source denominators use the original
reference range with unknown positions excluded, preserving the existing
contribution-to-source definition. Individual objects use separate Core sessions.

Window bounds remain on the original reference grid. Feature footprints are clipped
to each window before eligible starts are formed; all original counts/denominators
remain exportable. Exact search reports original genomic coordinates and genomic
orientation plus feature/relative orientation. Palindromes retain the existing
both-strand counting rule. Full coordinate export rescans with bounded queues;
it is not restricted to the 1,000-hit preview.

FASTA export in Feature mode emits **independent original feature segments**, in
annotation direction; overlapping objects are repeated and no multipart/spliced
junction is synthesized. This object-based sequence export is explicitly labeled
in headers and export metadata, and is distinct from unique-union profile tables.

## Bounds and operation feedback

All calculations stay in Workers. The existing operation indicator, cancellation,
navigation guard, memory admission, result eviction and local chunk cache remain.
Plans admit at most 50,000 objects per sequence and 32 MiB of retained orientation
metadata, with no full coordinate index. Feature-strand windows are capped at
10,000 because they need separate genomic-window evaluations. Use larger windows
or a smaller range when the bound is reached. Window evaluation can be slower than
reference-forward scanning; it does not change the underlying values.

For a large **temporary** FASTA.gz, many random feature reads would repeatedly
unzip the file. More than 32 oriented interval reads therefore asks the user to
save the genome in My genomes or reduce the range. Prepared local genomes and
Compact Schema 2 random access use their existing storage without gzip rereads.
This safeguard does not remove the ordinary temporary streaming modes.

## Original ATH check and the monograph

Original inputs are NCBI GCF_000001735.4_TAIR10.1 genomic FASTA/GFF3 from:

```
https://ftp.ncbi.nlm.nih.gov/genomes/all/GCF/000/001/735/GCF_000001735.4_TAIR10.1/GCF_000001735.4_TAIR10.1_genomic.fna.gz
https://ftp.ncbi.nlm.nih.gov/genomes/all/GCF/000/001/735/GCF_000001735.4_TAIR10.1/GCF_000001735.4_TAIR10.1_genomic.gff.gz
```

The study is exactly the five nuclear references NC_003070.9, NC_003071.7,
NC_003074.8, NC_003075.7 and NC_003076.8. Whole original gene/pseudogene spans
are used, not CDS-only intervals or duplicated transcript spans. There are
**33,056 genes and 4,843 pseudogenes = 37,899 objects**; their independently
weighted total length is **78,707,410 bp**, including **560 ambiguous bases**.
The percentage denominator is **78,706,850 canonical bases**. All these nuclear
objects have a known direction.

The independent read-only Python census gives:

| Base | Exact count, oriented objects | Percent canonical | Monograph, rounded |
|---|---:|---:|---:|
| A | 22,790,795 | 28.956558419 | 28.96 |
| T | 25,162,764 | 31.970233849 | 31.97 |
| G | 16,208,972 | 20.594105850 | 20.59 |
| C | 14,544,319 | 18.479101882 | 18.48 |

All four round to the supplied values without fitting. Gene-only oriented objects
instead give A 28.772197885%, T 32.503032058%, G 20.340119875%, C 18.384650182%.
Unoriented reference-strand gene+pseudogene objects give approximately equal A/T
and C/G. Both differences have explicit causes: population inclusion and direction.

The unique oriented union is a different population: **74,359,221 bp**, including
560 ambiguous bases, with **2,024,349 bp of opposing-strand overlap excluded**.
Its composition is A 28.902758214%, T 32.078864357%, G 20.625352573%,
C 18.393024856%. It must not be presented as a failed reproduction of the
independent-object monograph statistic or adjusted to match it.

The original historical gene list/annotation release and rounding denominator
are not supplied. Matching these rounded values supports the stated equivalence
of gene+pseudogene genomic-object scope; it does not establish byte-identical
historical inputs. Both canonical and total-base counts are retained for audit.

### Reproduce the independent check

```sh
python3 explorer/tools/check_feature_composition.py \
  --fasta /path/to/GCF_000001735.4_TAIR10.1_genomic.fna.gz \
  --gff /path/to/GCF_000001735.4_TAIR10.1_genomic.gff.gz \
  --output /outside/git/ath-feature-composition.json \
  --write-study-gff /outside/git/ath-nuclear-genes.gff3.gz
```

The optional study GFF3 contains unchanged source feature rows for the selected
nuclear genes/pseudogenes and explicit reference scopes; it is not a new research
classification. The browser validation imports this exact population, compares
all four integer base counts per chromosome/category with the independent census,
and checks the unique-union result separately. The full original GFF3 importer
was validated in 0.3.1; its all-category import is not repeated solely for a new
strand mode. No genome packages or server research calculations are rebuilt.

In the application, open ATH in My genomes, choose the five nuclear sequences,
select Feature strand, and run **individual** Element Statistics separately for
gene and pseudogene; their JSON-exported per-object base counts reproduce the object
population above. Overview with `gene OR pseudogene` deliberately shows the
unique union instead. Inspect Feature strand diagnostics and export metadata.

## Verification and delivery

Detailed evidence is recorded in `docs/measurements/explorer-0.3.2-summary.json`
and `explorer-0.3.2-ath-composition.json`. Cloud measurements are not Galaxy A52
measurements. Independent start enumeration tests cover k1–k12, both orientations,
overlapping/same/opposite/unknown directions, adjacent genes, short overlaps,
IUPAC, block reversal, masks, window coordinates, iid and full exports. Existing
Core oracle, persistence/offline, HTTP and interface regressions are retained.

```sh
python3 explorer/tools/build.py
node explorer/tests/test_feature_strand.cjs
PLAYWRIGHT_BROWSERS_PATH=/path/to/playwright-browsers \
  KMEROMICS_CORE_ROOT=/path/to/kmeromics-core-phase1 \
  python3 -m unittest discover -s explorer/tests -v
python3 -m unittest discover -s tests
python3 explorer/tools/package.py --output /outside/git/kmeromics-explorer-0.3.2-preview.zip
```

See `docs/explorer-update-0.3.2.md` for owner-run update/rollback and
`docs/android-test-0.3.2.md` for physical-device checks. No site deployment has been
performed. No new metrics, plots or analytical modules were added.

### Actual browser measurements

The real study import and analyses completed in cloud Chromium. Browser integer
base counts matched the independent Python census for the gene/pseudogene object
populations and for the unique union separately. Gene object analysis took
121.49 s, pseudogene objects 11.88 s, the full union check 175.67 s; the complete
workflow including reference preparation, study annotation and integrity checking
took 344.65 s. These were correctness measurements before the final interval-yield
batching. The final implementation was rechecked on reopened chromosome 1:
**9.55 s**, exact reference counts and **zero gzip scans**. Mobile/desktop rendering
at 390/1440 px had no page overflow. These times are not Android estimates; no
trustworthy total browser RSS peak was collected.

Final checks: all **46 Genome Browser regressions** passed (13.73 s), the existing
18 Explorer Python tests passed, the added mobile HTTP/offline UI test passed,
and nine targeted persistence/resilience/feature tests passed after final changes.
The 144 independent Core oracle cases remain unchanged. Ten Node suites include
scalar/SIMD feature parity, cancellation/clean rerun and independent start
enumeration for k1–k12; a separate Compact fixture verifies known-strand ZIP/folder
parity and the legacy full-array checks. The 5 GiB disk reserve was never disabled.
