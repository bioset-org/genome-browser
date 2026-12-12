# Android acceptance: 0.3.1-preview

Use the same origin `https://gmap.bioset.org/explorer/` after the owner updates it.
Keep the standalone ZIP as a fallback. Do not clear site data or remove a genome.
These steps are a checklist, not measurements from a physical phone.

1. On Samsung Galaxy A52, record Chrome/Android versions, site version, storage
   usage/quota and Task allowance. Confirm the existing 0.3.0 ATH genome opens
   without selecting or decompressing its original FASTA.gz. Reference: seven
   sequences, 119,668,634 bp, GCF_000001735.4.
2. Run an unmasked forward-strand spectrum; select all seven sequences. Additional
   reference controls from the owner's earlier physical test are:

   | k | Eligible starts | Detected | Absent |
   |---|---:|---:|---:|
   | 4 | 119481560 | 256 | 0 |
   | 8 | 119480714 | 65536 | 0 |
   | 10 | 119480311 | 1047943 | 633 |
   | 12 | 119479919 | 14279992 | 2497224 |

   These supplement the independent oracle; they do not replace it. Record total
   and component times and confirm gzip scans stay zero for prepared sequences.
3. In Overview, expand Optional gene and repeat annotation. Choose the original
   RefSeq GFF.gz and **Resilient**. Keep Release cached calculations checked.
   Record elapsed time and each phase. Repeated launch must be disabled.
4. Verify Partial annotation imported, 710,747 source feature records, and the
   source-specific issue report. Inspect `rna-DA397_mgp34` at source line 708794;
   its unresolved source coordinates are preserved, not repaired. Inspect accepted
   circular/trans-spliced parts on mitochondrion and chloroplast. All five nuclear
   chromosomes must remain analyzable.
5. Open View issues; filter by reference, category and error code; page forward and
   back. Inspect raw rows, parents, strand, coordinates, line, decision and impact.
   Export complete TSV and JSON. Filtering/paging must not truncate full exports.
6. Compare `gene`, `NOT gene`, `gene AND NOT exon`, and `ALL` on affected versus
   unaffected references. Partial masks must expose unknown length and excluded
   positions; unavailable starts give NA. `NOT` must never turn unknown into absent.
7. Close/reopen the tab and browser, then open My genomes. The reference, annotation,
   quality journal and fingerprints should remain available. Check integrity;
   test offline after the application cache is ready. Confirm no source re-upload.
8. Repeat import with **Strict** in a separate local genome or different test
   annotation. The unresolved contradiction must fail with useful diagnostics;
   previous published annotation must remain intact. A legitimate trans-spliced
   fixture without contradictions is allowed in Strict.
9. During import or k12 computation: switch analytic sections, scroll, inspect the
   fixed progress bar, open a link in another tab, attempt a same-tab external link
   and choose Stay on page. Attempt reload/back/close after user interaction:
   standard browser warnings are expected where Android permits them. Cancel and
   verify no warning remains afterward. Android can kill a process without an
   event; interrupted staging must be reclaimed at next open.
10. Test corrupt gzip, missing parent, one malformed organelle row, cancellation and
    insufficient storage using copies/test fixtures. Do not deliberately exhaust
    device storage with the research genome. Previously saved reference/annotation
    must survive failure. A quota failure may also prevent saving the full journal;
    an error and bounded issue preview must still be shown.
11. Remove annotation from a disposable copy; quality reports should disappear but
    the prepared FASTA remains analyzable. Delete the disposable copy and confirm
    no changes to the original dataset or user's files.

Record outcomes, screenshots and actual timings separately from cloud test reports.
