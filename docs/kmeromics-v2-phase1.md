# KMeromics v2 — Phase 1

Built on Explorer 0.3.3-preview (e0f50da), in explorer-phase2. Start at
**explorer/v2.html**. The classic application remains at explorer/index.html.
Both share the same C/WASM 0.1.0 binaries, Worker, reference sources,
annotation importer, library and analytical UI. No scientific packages or
genome files are distributed in this build.

## Use

Extract the complete ZIP and open explorer/v2.html directly. For a source
checkout, first run `python3 explorer/tools/build.py` from the repository root.
This generates the Worker bundle, v2 entry and offline asset manifest. There is
no build tool or server requirement for the extracted app.

Use Genomes to open a prepared genome, import FASTA, paste DNA or choose a
Compact package. Open **Annotations and reports** to reach the existing
annotation importer. Choose Sequences or Genes in the genome menu. Apply
filters before saving. Names and IDs accept case-insensitive substrings or
whole-string glob patterns with * and ?. Length bounds include both endpoints.
A group checkbox action applies to the entire matching group across pages.
Clear manual selection removes the ID restriction. Reset clears the current
type's controls. The Genes link to Sequences edits the parent selection.

Create sample freezes the current membership. My samples opens the latest
version. The version selector can inspect and export older versions. Edit
allows removing members or adding others from a matching loaded catalog.
Open the corresponding genome and element type first to make additions
available. Rename and Edit create revisions. Duplicate creates a new ID.
Delete removes all revisions of one sample. Genome deletion leaves metadata
snapshots available for descriptive comparison, without access to missing DNA.

Use My samples → Set operations to save the union, intersection or A minus B.
Comparison accepts two or more latest revisions across assemblies and types.
The separate Comparison within Analysis remains the original k-mer comparison.
The original analysis controls keep their own explicit sequence scope and mask.
Saving or selecting a sample does not implicitly change a k-mer analysis.

## Contracts and scientific scope

- **Genome** is an existing source descriptor with assembly, reference and
  dataset fingerprints. Library descriptors are read without schema migration.
  URL fragments identify sections, sources, types, analysis pages and revisions.
  A saved genome can be reopened on reload. Temporary sources require reopening.
- **Element** records contain the reference, qualified key, source ID, span,
  segments where available and properties. Coordinates are zero-based and
  half-open. Gene length is the genomic span end minus start, including introns.
  Totals sum independent objects, including overlaps. They are not union coverage.
  Compact reference lengths refer to the assembly even in a partial package.
- **Properties, relations and modules** are described in js/samples.js. Types
  supply the navigation label and parent key. Sequences classify metadata locally.
  The gene adapter in js/elements.js resolves existing annotation objects in the
  Worker. It caches up to eight decoded attribute pages per catalog request.
  The UI keeps one current gene catalog. Adding a new category requires its data
  adapter, property columns and filter rules. The menu is generated from types.
  The module registry connects summary, length distribution and set operations.
- **Membership** is independent of sorting and paging. Null IDs mean no manual
  constraint, a full list fixes an explicit selection and [] means select none.
  An unmatched predicate remains a predicate. A child tests membership in the
  selected parent keys. No empty result becomes an unrestricted set. Each source
  fingerprint has separate live filters for each type in the current tab.
- **Sample** stores properties and coordinates, criteria, assembly, annotation
  file hashes if available, dataset fingerprint, parent revision references,
  dates and statistics. No reference DNA blocks are copied. IndexedDB database
  kmeromics-samples-v1 contains heads and versions. A read-write transaction
  checks the previous revision and publishes both records atomically. The TSV
  starts with JSON metadata. Sample versions are local to a browser origin and
  profile. A file URL, another hostname and another browser may have separate
  storage. Clearing site data can remove everything. Export important lists.
- **Identity** requires the same dataset fingerprint, assembly and element type.
  Reference keys include their source species or local namespace. Gene keys use
  the reference key, importer-qualified object ID and orientation. Only element
  identity is implemented in the matching registry. Different genomes may be
  compared descriptively. No orthology or species-specificity is inferred.
- **Statistics** use all selected objects. Empty means and medians are undefined.
  Length histograms share an integer width of ceil((largest length + 1) / 10)
  with a minimum of 1 bp. Endpoints on screen are inclusive. Labels show counts,
  bar widths show within-sample proportions. Unknown strand is retained.

## Verification and limits

Chromium checks used the original NCBI GCF_000001735.4_TAIR10.1 FASTA and
complete GFF3 linked in [the 0.3.2 report](kmeromics-explorer-0.3.2.md).
The seven references total 119,668,634 bp. The prior resilient importer reports
partial annotation. The catalog returned 38,289 gene-category objects, including
inferred spans. The first measured catalog read took 6.214 seconds in cloud
Chromium with IndexedDB. The five nuclear chromosomes contain 37,885 such
objects. Of those, 4,829 are inferred by the existing importer from related
features. These spans are not equivalent to explicit gene or pseudogene rows.
Use Evidence → Annotated for direct gene records. No importer criteria changed.

| Five nuclear chromosomes, explicit gene rows | Count | Total bp | Median bp |
| --- | ---: | ---: | ---: |
| All lengths | 33,056 | 68,196,260 | 1,807 |
| At least 4,000 bp | 3,287 | 18,535,942 | 5,017 |

Independent verification filtered the original GFF3 by the five nuclear accessions
and exact type gene, computing end minus start plus one on source coordinates.
Counts, sums and medians matched the two saved browser samples. Missing
annotation is reported separately. A partial source cannot establish biological
absence. Filters only describe available objects. Sequence groups depend on
recognizable headers and IDs. Unclassified records require manual review.
Biotypes are shown as Unknown when the source lacks a recognized attribute.
The prepared gene catalog and individual sample revisions are materialized as
metadata in memory. Tables render 25, 50 or 100 rows per group. This release
targets tens of thousands of objects. It has no disk-backed query engine for
millions of objects. Compact source admission limits still apply. No physical
Android measurements were made for this release.

The test workflow covered an actual 0.3.3 ZIP served locally, restart at the
same origin with v2, opening the previous annotation without reimport, reloading
the gene URL and calculating a WASM spectrum. Content-hashed asset URLs prevent
reuse of the classic script after upgrade. The offline tests cover 10,000
synthetic scaffolds, chromosome and scaffold gene selections, independent
filters, empty sets, set operations, editing and earlier revisions, TSV export,
mixed-genome/mixed-type comparison and browser restart. The real-data views
were checked at 360, 390, 768 and 1440 CSS pixels. Comparison also ran at 430
and 1024. Screenshot captures use 390 and 1440 pixels.

Run locally with Node, Python Playwright, Chromium and the phase-1 Core checkout
available at ../kmeromics-core-phase1 for the independent oracle.

```sh
python3 explorer/tools/build.py
python3 -m unittest discover -s explorer/tests -p 'test_*.py' -v
for name in foundation engine advanced views worker source_feedback local_codec resource_ui annotation_quality feature_strand samples
do
  node "explorer/tests/test_${name}.cjs" || exit 1
done
python3 explorer/tools/package.py --output /tmp/kmeromics-v2-phase1.zip
```

## Owner-run Apache staging and rollback

No site has been updated. These commands assume the existing /explorer/ alias to
/srv/kmeromics-explorer/current/ and a previously activated release. Copy the
delivered ZIP and checksum to the directory below. Use a trusted checkout of the
existing release helper. Verify the printed version and source commit before
activation. Staging leaves the current release active.

```sh
set -eu
cd /root/projects/kmeromics-map-releases/explorer-application
archive=kmeromics-v2-phase1.zip
sha256sum -c "$archive.sha256"
helper=/root/projects/genome-browser/explorer/deploy/release.py
root=/srv/kmeromics-explorer
sudo python3 "$helper" --root "$root" status
sudo python3 "$helper" --root "$root" stage --archive "$PWD/$archive" \
  --sha256 "$(sha256sum "$archive" | cut -d' ' -f1)" --version kmeromics-v2-phase1
test -f "$root/releases/kmeromics-v2-phase1/explorer/v2.html"
cat "$root/releases/kmeromics-v2-phase1/VERSION.json"
```

Only after approval, in the same shell, switch the Explorer application alias.
This switches all assets under that alias. The Genome Browser document root
and research package paths are separate. No Apache reconfiguration is required.

```sh
sudo python3 "$helper" --root "$root" activate kmeromics-v2-phase1
curl -fsS https://gmap.bioset.org/explorer/explorer/v2.html | grep 'KMeromics v2'
curl -fsS https://gmap.bioset.org/explorer/explorer/index.html -o /dev/null
```

The existing redirect at /explorer/ still opens classic Explorer. Use
https://gmap.bioset.org/explorer/explorer/v2.html for this preview. Verify the
library and run a synthetic test. Preserve the previous release directory.

```sh
sudo python3 "$helper" --root "$root" rollback
sudo python3 "$helper" --root "$root" status
```

Reopen the classic URL online after rollback. Do not clear site data. Earlier
versions do not read the separate samples database.
