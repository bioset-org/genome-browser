# Android acceptance: Feature strand, 0.3.2-preview

Use the same origin after the owner updates `/explorer/`. Do not clear browser
site data: existing My genomes references and annotations should reopen directly.
This is a physical-device checklist; cloud results are reported separately.

1. Record Android/Chrome version and Task allowance. Open the saved ATH genome
   without selecting FASTA.gz again. Confirm all existing strand modes remain.
2. In Research context select **Feature strand (5′→3′)**. Confirm the full value is
   readable at smartphone width and remains selected after section navigation.
3. Select the five nuclear sequences and `gene OR pseudogene`. Overview should
   explain the unique-union population. Compute composition; inspect diagnostics:
   opposite directions overlap and are excluded, so these percentages deliberately
   differ from the monograph's independent objects. Check the coordinate range and
   excluded-base intervals in exported metadata.
4. In Element Statistics choose **Individual objects**, category gene, mask ALL,
   Feature strand. Repeat with pseudogene. Full JSON exports retain each object's
   genomic coordinates, strand, base counts and eligible starts. Sum the five
   nuclear populations: 37,899 objects, 78,707,410 bp, 78,706,850 canonical bp;
   A=22,790,795, T=25,162,764, G=16,208,972, C=14,544,319. Their percentages round
   to A=28.96%, T=31.97%, G=20.59%, C=18.48%. Do not substitute union output.
5. On a small fixture `AAAATTTT`, annotate `[0,4)` plus and `[4,8)` minus. For k2,
   the union has 6 AA occurrences and 8 oriented A bases; no seventh AA is created
   at the independent-feature boundary. Individual mode also reports 3 per object.
6. Add overlapping same-strand and opposite-strand features; union counts shared
   compatible starts once, objects independently, conflicting union positions as
   unknown. Add a `.`/`?` direction; its source data stay saved while strand-mode
   diagnostics count the excluded object without inventing a direction.
7. Try `gene AND NOT exon` (one explicit feature anchor), then `NOT gene` and
   `gene AND exon`. Unsupported/no-unique-anchor masks must give a visible message,
   not a silent fallback to reference forward. Individual mode supplies its own
   object category and still permits Boolean masks within that category.
8. Check K-mer Statistics, genomic windows and exact search. Search a negative
   feature; map hits must retain original reference coordinates and genomic strand.
   Both-strand and palindrome options retain their documented meaning. Export full
   JSON/BED hits and window TSV; paging/preview limits must not truncate exports.
9. Export FASTA: negative feature segments must be reverse-complemented, each
   original segment separate, with N/IUPAC/case preserved. Object FASTA export is
   explicitly labeled; it repeats overlapping objects, unlike union profile tables.
10. Compare two compatible feature-oriented spectra. Existing checks should reject
    mixed strand policies. Open Genome Map: its reference coordinates/tracks and
    data remain unchanged. No new scientific graph/module is expected.
11. During a long run switch sections, scroll, cancel and test the active-operation
    navigation guard. Reopen the genome offline and run again. Prepared genomes
    must report zero gzip scans. Large temporary FASTA.gz feature scans may ask for
    My genomes preparation to avoid repeated decompression; ordinary streaming
    modes still work.

Record actual timings/observations separately. Do not interpret cloud desktop
measurements as results on Samsung Galaxy A52. Do not rebuild scientific packages
or start server research jobs to execute this checklist.
