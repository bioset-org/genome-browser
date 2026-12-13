# KMeromics v2 · Phase 2.2

Open explorer/v2.html, open a genome, select Sequences or Genes and choose a module.

## Navigation and filters

Use **Genomes → Open → Genes → Length** to define inclusive bounds. Apply
the filter, then switch to **Strand** or **Biotype**. The property page shows
the distribution among elements passing the other restrictions, including
any inherited sequence selection. The selected count reflects the applied
filter. Checkboxes preview the effect of the next application. Use **Apply
filter** before switching pages. **Clear filter** removes only that property.

- Values within one category are combined with OR. Properties are combined
  with AND. Uncheck all and apply to select none. Unknown values remain
  selectable. Large lists use search and pages of 24 values. Check all and
  Uncheck all affect all values across search results and pages.
- Sequence type uses assembly metadata. Sequences without a recognized type
  are Unclassified. Genes inherit membership through their reference keys.
  Genes never restrict Sequences. Each type retains its own applied filters
  for this dataset in the open tab. Reload resets live filters.
- Select individual rows or groups from the overview or Individual selection.
  Select all matches explicitly fixes their IDs. Clear manual selection
  removes the ID restriction. Sorting and pagination do not change membership.
- Use the active filter links to edit a restriction at its owner. Switching
  element type keeps compatible modules. Incompatible properties return to
  the target type's overview. Element URL fragments are
  `#genome/<source>/<type>[/<module>]`. They identify views, not frozen filters.
- **Export element list** exports the current membership and applied criteria.
  Use **Create sample** only when a persistent, versioned copy is wanted.
  Existing sample revisions, comparisons and set operations are unchanged.

## K-mers

Choose K-mers in the element menu to use the current selection directly.
The module sends identifiers, coordinates, segments and strand to the Worker.
It verifies the reference, dataset fingerprint and assembly. No temporary
sample is published. The existing spectrum metadata uses version 0 with
a current- prefix and a SHA-256 digest of dataset fingerprint, type and
ordered input members. For exact reuse save the selection or export its
element list as well. Changing views or parameters releases the live result.
The compatible k is retained. Sequences use reference orientation and the
previous gene orientation is restored on return.

For frozen membership use **My samples → Open → K-mers**. Legacy sample links
still work. Both paths enter the same [pooled calculation](kmeromics-v2-sample-kmers.md)
with the same WASM binary, denominator, paging and TSV schema. No persistent
spectra or result cache were added.

## Verification

Offline Chromium, NCBI GCF_000001735.4 TAIR10.1, five nuclear chromosomes.
With Genes → Length ≥ 4,000 bp and Evidence → Annotated, the live selection and
a new frozen revision both contained 3,287 genes (18,535,942 bp). Feature
strand k4 yielded 18,526,069 eligible starts. All 256 rows including frequencies
matched exactly. The underlying library's partial annotation warning remains
visible. The test measures equivalence of the two paths for available objects.

The browser checks include combinations of properties, inherited references,
explicit empty selection, switching types, no sample creation on direct analysis,
frozen sample independence, ID and name glob matching, a 32-value category,
10,000 references and existing library and analysis workflows. Layout and
overflow checks used 360, 390, 430, 768, 1024 and 1440 CSS pixels. Mobile
screenshots are browser emulation, not physical Android tests.

Run from the repository root after installing Python Playwright and Chromium.

```sh
python3 explorer/tools/build.py
python3 -m unittest discover -s explorer/tests -p 'test_*.py' -v
node explorer/tests/test_samples.cjs
python3 explorer/tools/package.py --output /tmp/kmeromics-v2-phase2.2.zip
```

For the full JS test list, server staging and rollback see the
[release instructions](kmeromics-v2-phase1.md#owner-run-apache-staging-and-rollback).
Preserve the origin and browser profile when updating.
