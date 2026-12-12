# Android retest: Kmeromics Explorer 0.3.0-preview

These are owner-executed tests. No real genome or physical Android measurements
were performed in the development environment. Preserve original FASTA/GFF files.
Do not run heavy benchmark scripts on the research server while science jobs run.

1. Update only Explorer using the release runbook. Force-refresh the final app
   URL. Record Android version, browser/version, device RAM, free device storage,
   app version and Core version. Open My genomes and record backend, origin
   usage/quota and the offline-cache status. Request persistent storage if desired.
2. Select the reported ATH `GCF_000001735.4` FASTA.gz, **Save prepared genome on
   this device**, organism/assembly/name. Verify seven records and 119,668,634 nt.
   Capture import stages/time and export Technical details → performance JSON.
   My genomes must show local bytes and import date. Keep the source file.
3. Close and reopen the tab; then restart the browser. Open ATH from My genomes
   without selecting the source file. Check integrity. Turn the network off after
   the application cache reports ready; reopen the final app URL and repeat an
   analysis. Do not use a server redirect URL as the offline bookmark.
4. Select all seven records, strand **Forward reference**, mask **ALL**, and run
   k4, k8, k10, k12. Record each section's retained calculation time and export
   exact results/metadata. Prepared runs must have no additional gzip scans and
   must use local-block reads. Original import timings still describe the import,
   not another decompression. Compare the additional reported-device controls below.
5. Import the full ATH GFF3. Leave **Release cached calculations before import**
   selected to release large previous WASM spectra; its explanatory label describes
   the cache invalidation. Observe reading, parent reconstruction, element merging
   and saving. Record compressed bytes, decoded bytes, feature count, logical
   temporary storage, final stored annotation bytes and workspace **estimate**.
   Do not call that estimate measured RSS. Verify gene/transcript/exon/intron/CDS/
   UTR categories and original attributes in Genome Map details.
6. Repeat spectra and windows for `gene`, `exon`, `intron`, `cds`, and `gene AND NOT
   exon`; then repeat an identical mask and change only plot settings. Check counts,
   denominators, missing values, cancellation and no source-gzip rereads. Search
   forward/reverse/palindromic overlapping sequences. Export BED/FASTA/TSV and
   compare coordinates and reference fragments. CDS means genomic intervals here.
7. Rename ATH, reopen it, remove only annotation, and confirm DNA remains usable.
   Reimport annotation if required. Delete a disposable genome and confirm its
   library entry is gone while the original selected files are untouched.
8. With a disposable copy, cancel genome and annotation imports. Interrupted
   imports must not appear as complete; existing annotation must remain unchanged.
   For a real quota test use a separate disposable browser profile; do not fill or
   clear the main research library. Unsupported storage should leave temporary
   streaming usable, with a clear warning. Clearing site data intentionally erases
   the local library: this is not a cloud backup.
9. Check Overview/Search single-chromosome numeric summaries, multiple-chromosome
   labels, complete integer cards, k12 labels/axes, independent plot scales, mobile
   scrolling and the seven existing analytical sections. Test local ZIP/folder and
   static HTTP Compact Schema 2 inputs as before.

## Additional owner-reported ATH controls

These are supplied physical-device observations, **not newly reproduced results**.
They apply only to the stated input/assembly, all seven records, forward reference
strand, ALL mask. Eligible starts exclude ambiguity and do not cross record ends.
The original input SHA-256 must accompany any attempted reproduction.

| k | Eligible starts | Present | Absent |
|---:|---:|---:|---:|
| 4 | 119481560 | 256 | 0 |
| 8 | 119480714 | 65536 | 0 |
| 10 | 119480311 | 1047943 | 633 |
| 12 | 119479919 | 14279992 | 2497224 |

These do not replace independent synthetic/phase-1 reference validation. A different
assembly, inclusion of organellar records, masking or strand mode changes controls.
No five-primary-chromosome map statistics are substituted for this seven-record
FASTA. Report discrepancies with the input fingerprint; do not edit science to fit.

## Reproducible desktop real-input scenarios

Use a separate owner workstation with Python/Playwright/Chromium installed. The
browser application itself still requires none of those developer dependencies.
Supply real paths explicitly; no server paths are scanned or fetched implicitly.

```sh
python explorer/tools/build.py
python explorer/tools/benchmark_local.py --fasta /YOUR/ATH/GCF_000001735.4.fa.gz \
  --annotation /YOUR/ATH/annotation.gff3.gz --repeats 3 \
  --output /YOUR/reports/ath-local.json
python explorer/tools/benchmark_local.py --fasta /YOUR/ALY/reference.fa.gz \
  --annotation /YOUR/ALY/annotation.gff3.gz --repeats 3 \
  --output /YOUR/reports/aly-local.json
python explorer/tools/benchmark_local.py --fasta /YOUR/human/one-chromosome.fa.gz \
  --annotation /YOUR/human/one-chromosome.gtf.gz --repeats 3 \
  --output /YOUR/reports/human-chromosome-local.json
```

The transport benchmark labels assemblies as benchmark modes to isolate result
cache identities; these labels are not authoritative assembly versions. Preserve
real assembly/fingerprint provenance alongside the reports. Benchmark timings are
Worker calculations and end-to-end requests, not chart-completion or physical
Android RAM. Real controls above must be checked in the actual research context.
