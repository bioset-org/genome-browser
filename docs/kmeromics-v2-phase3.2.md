# KMeromics v2 · Phase 3.2 · NCBI RefSeq

Extract the application ZIP and open `explorer/v2.html`. To reuse an existing
library, open the updated app on the same origin in the same browser profile.
Never clear site data as an update step.

1. Open **Genomes → Download from NCBI RefSeq**.
2. Choose one of ten featured assemblies, or search by scientific name,
   numeric NCBI Taxonomy ID or a versioned RefSeq accession. For example,
   `Arabidopsis thaliana`, `3702` and `GCF_000001735.4` identify TAIR10.1.
3. Select a result. Review the accession, approximate assembly size,
   compressed file sizes when available and estimated browser storage.
   Leave **Include gene annotation** checked to import the matching GFF3.
4. Choose **Download and import**. Keep the tab active on mobile. You can
   cancel with the global progress control. Overview opens on success. Check
   **Annotations and reports** for missing records or incomplete annotation.
5. Reopen the assembly from the local library. To add the GFF3 later to a
   sequence-only RefSeq import, select the same accession in the catalogue
   and choose **Import annotation**.

## Scope, privacy and data integrity

The featured list is bundled. Opening Genomes does not contact NCBI. Searches
send the entered public search term to the NCBI Datasets v2 API, with a next
page for large result sets. Selecting a result checks public HTTPS file URLs
on ftp.ncbi.nlm.nih.gov. No local sequences, files or sample data are sent.
Downloads require network access and CORS. Computation, storage and analysis
of saved genomes work locally. The service worker does not cache NCBI files.

Both files use the same versioned GCF accession and assembly name. The Worker
streams the genome through the existing gzip and two-bit preparation pipeline.
It then streams GFF3 through the existing resilient importer. The prepared
genome and its annotation are separate atomic publications. A failed or
cancelled second step leaves the verified sequence import available for retry.
A retry restarts the unfinished file. Byte-range resume is not provided.
Local source fingerprints are computed during import. They identify the data
read, without providing independent verification against a remote checksum.
The local manifest records the accession, source URLs and optional report
metadata. NCBI may update annotation files for the same assembly accession.
The application does not overwrite existing annotations. Duplicate detection
uses the accession stored by this importer, not names of manually uploaded files.

Search uses exact NCBI taxon resolution rather than fuzzy input completion.
The importer uses the standard RefSeq directory layout. Some assemblies lack
GFF3 or use exceptional paths. If a HEAD response is unavailable, a size may
be unknown and the GET can still be attempted. Local file import is retained.
Large annotations and genomes can exceed browser memory or disk quotas.
The storage check is a lower bound for packed bases. Masks, indexes, annotation
staging and projections need additional space. RefSeq does not imply
compatibility with a different assembly of the same species. In particular,
Arabidopsis lyrata RefSeq GCF_000004255.2 is distinct from the research
assembly MN47_v2, GCA_944990045.1.

## Verification

- HTTP header checks returned 200 and allowed cross-origin reads for both
  files of all ten featured accessions. This does not test complete import of
  each large assembly.
- Real Chromium import of Saccharomyces cerevisiae S288C, GCF_000146045.2,
  R64, opened Overview with 17 references, 12,157,105 bp, 27,133 imported
  objects and 25 categories. Local integrity verification passed. The NCBI
  primary assembly length shown before download was 12,071,326 bp. Overview
  includes the mitochondrial sequence too.
- The test environment uses an HTTPS intermediary untrusted by Chromium.
  Only the isolated live browser tests ignored its certificate error. The
  distributed application uses normal browser TLS verification.
- Automated fixtures cover RefSeq filtering, pagination, matching assembly
  paths, sequence-only loading, cancellation, failed GFF3 retry, duplicate
  prevention and reopening offline. No physical Android benchmark was run.

Run from a checkout with Python, Playwright and Chromium installed.

```sh
python explorer/tools/build.py
python -m unittest discover -s explorer/tests -p 'test_refseq.py' -v
python -m unittest discover -s explorer/tests -p 'test_*.py' -v
```

See [Apache staging and rollback](kmeromics-v2-phase1.md#owner-run-apache-staging-and-rollback).
If using a Content Security Policy, allow connections to
`https://api.ncbi.nlm.nih.gov` and `https://ftp.ncbi.nlm.nih.gov` for this
Explorer installation. No server proxy or new database is required.
