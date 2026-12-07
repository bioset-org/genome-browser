> Historical v1 implementation notes. Compact v2 is the current production architecture; use COMPACT_FORMAT.md, STORAGE_AUDIT.md and REAL_BUILD_COMMANDS.md. Retired estimates and JSON production instructions below are not current build guidance.

> 2026-11-30 update: real-data configuration, full ALY scope reconciliation, streaming builder/validator and ZIP64 support are now implemented. The snapshot below records the initial implementation; see REAL_DATA_INTEGRATION.md, REAL_BUILD_COMMANDS.md and REAL_VALIDATION.md for current status. Real inputs remain server-local, so actual union reconciliation awaits the documented server run.

# Progress and release gates

Implementation snapshot: 2026-11-29, based on main `b2f9e3bc6d013c9845cae38e516066ae9cdd57a0`. Scope is isolated under genome_map. Real research data remain at `/root/projects/kmeromics/` on the bioinformatics server, inaccessible from Codex Cloud. The user directed implementation with scripts/docs and synthetic fixtures, followed by server-side execution after pulling GitHub changes.

| Stage | Implemented | Remaining verification or work |
|---|---|---|
| 1. Audit | Producer scripts and research reports inspected; exact missing-path inventory, coordinate/assembly caveats, source layers and server discovery tool documented | Run discovery on server, verify full taxonomy/families and completed authoritative runs |
| 2. Model and builder | Version 1.0.0 schema, explicit adapters/aliases, source hashes, original evidence, stable IDs, disk-backed ingestion, versioned staged output | Review real-source config and original block semantics |
| 3. Integration/validation | Reference/GFF/RM import, status masks, crossing blocks, interval-union reconciliation, independent validator, authority assertions | Real reference identity, all species chromosomes, authoritative union statistics and discrepancies |
| 4. Standalone browser | Canvas engine, direct coordinates, minimap, wheel zoom/pan, lazy access, track registration/visibility/order, evidence/details/sequence | Actual visual/browser verification is blocked in this cloud environment |
| 5. Profiles/navigation | Five binned resolutions, coverage/frequency/mean, genes/GC/unclassified/total selectors, step plots, overlays/separate curves, tooltips, cache/abort guards | Real-data file count, dense-region memory and ordinary-laptop performance; sliding windows not implemented |
| 6. Comparison/export | Independent panels, whole-genome composition, relative-position aid, family selectors; BED/TSV/FASTA/PNG and raster-wrapper SVG | No synteny links without validated inputs; editable vector and composite export deferred |
| 7. Packaging/deployment | Deterministic ZIP32 STORE with local browser, sequence/data/docs/licenses/hashes; same package via HTTP or File API | Real-data licenses and release size; ZIP64/multi-package sessions deferred; no hosted service deployed |
| 8. Tests/docs | Eight Python tests, pure JS data-layer integration, schema validation, independent package validation, optional real-browser smoke script, server handoff guide | Actual HTTP/file browser execution and real-genome scale benchmarks |

## Verification evidence

- Eight Python tests passed: union/midpoint/mean math, inclusive-coordinate conversion, deterministic rebuild/archive, corruption detection, failed authority assertions, duplicate/unknown-contig rejection, crossing N runs, unclassified overlap rejection and read-only discovery.
- Independent validator passed **137,069 checks** on the synthetic two-species/four-contig map. No authoritative coverage assertions were supplied; scientific coverage status is explicitly **NOT VERIFIED**.
- Pure JavaScript data-layer tests passed folder/ZIP/mocked-HTTP equality, cross-chunk deduplication and N run identity, sequence slicing, exact gene search, SHA-256 fallback without secure-context WebCrypto, profile access, abort behavior, query/cache limits. Mocked HTTP is not an actual browser or hosting test.
- JavaScript syntax and Python compilation checked. JSON Schema contracts checked against the generated manifest, intervals and structural profile tiles.
- Managed `sites-preview start` failed with `listen EPERM ... 127.0.0.1:4173`. Cloud Browser explicitly rejects the `file://` protocol. A local headless browser attempt was also sandbox-blocked. No browser-mode success, screenshot QA or whole-genome performance is claimed. `tests/browser_smoke.py` is provided for an environment permitting actual browser and loopback operation.

## Scientific constraints retained

No sampled windows were promoted to genome-wide classifications. No thresholds or discovery algorithms were changed. Exact, periodic, draft homology and flank candidates remain distinguishable. Overlaps/nesting are retained; coverage uses interval unions. Missing, unanalyzed, explicit unclassified and unknown assembly sequence remain distinguishable. Gene annotations are display inputs. GC is supplementary. Relative chromosome position implies no biological correspondence. Synthetic outputs are labeled and kept outside tracked research data.

## Release acceptance

Before distributing a real scientific release: run server discovery, review the config/provenance/licenses, reconcile authoritative totals, inspect and document discrepancies, execute the supplied UI smoke test in both modes, visually inspect exports and measure dense-region/whole-genome performance. Do not call the evolving research taxonomy final. Do not treat this synthetic validation as a real ATH/ALY integration result.


## Distribution profiles and interface update

Implemented Count (absolute original elements/window), exact per-Mb frequency and explicit missing/unsupported values. Audited countable:false coverage flags/accounting/alignment/recovery unions and retained those restrictions. Added optional identity-aware biological profiles for annotation genes, shared transcript parts, multipart CDS/ncRNA and RepeatMasker insertion-ID groups, without modifying stored structural records, reference sequence or scientific classifications. The profile-only enrichment checks source hashes and requires exact agreement with existing valid-bin coverage; generic validation checks the added tiles against original annotation identities.

Added adjacent profile controls, four category-aware presets, an interactive per-panel legend with mobile-accessible counting rules, numeric y axes with units, adaptive nonoverlapping coordinate labels and above-lane mobile track captions. Preserved arbitrary category selection, comparison, native vertical touch scrolling, horizontal pan, pinch and desktop mouse behavior. Existing packages remain readable; identity-aware annotation counts require the selective update documented in DISTRIBUTION_PROFILES.md, while structural Count and the UI require only updated application assets.

Validation: 28 Python cases pass, including independently specified isoform/multipart/storage-boundary/RepeatMasker expectations and old/enriched JavaScript access. Node semantics/interaction checks pass. Headless Chromium exercises mobile controls, presets, interactive legends, scale units, actual rendered coordinate-label bounds, missing-count explanation, scrolling/pinch/cancel, restored tracks and desktop drag/wheel. Real-server enrichment and physical mobile-device checks remain pending. No full real build has been run.

## Final SQLite integration

Added configurable read-only SQLite source adapters and canonical family/relationship views, reuse of existing Compact interval/metadata encoders, strict source-identity aliases, shared-dictionary scientific O/F/R/A IDs, bounded compressed graph containers and lazy navigation between loci, members and library alignment evidence. Source SQLite stays external and is rejected from packages. Added separate final evidence/residual overlay tracks and complete per-chromosome/TOTAL accounting against source tables, including the ATH 108721287/119146348 and ALY 193360144/208560963 expectations. Original classified memberships, annotations, reference inventories/twoBit and existing UI remain intact. Added reserve-aware staging/reference/validation/packaging and source-informed subset commands. Cloud verification is artificial; real-server schema/resource/coverage integration must be confirmed by the new subset workflow. No full real build has been run.

## 2026-12-06 — bounded storage implementation

The reported real final-catalog subset passed 70,706,624 checks; its source results are unchanged. Audited the unsupported 21.25 GB blanket workspace extrapolation. Implemented streaming/shared lossless dictionary pages, digest-only temporary indexes, bounded interval staging and reclamation, interval-chunk profile generation, direct indexed relationship export, numeric library staging, sparse shared family coordinates, phase allocation projections, and 6 GiB additional-space/5 GiB reserve guards. Added source-validation-linked transport repacking and build-only resource benchmarks, format documentation and exact server commands. Local synthetic tests cover preserved metadata/coverage/relationships/references, old/new package access, storage cleanup and budgets. Real revised resource measurements are pending server execution; no full real build was started and no research data were modified.

Verification for this revision: 37 Python tests passed, including the Node data-access/codec regressions; headless Chromium passed scientific selection, case-insensitive scientific search, relationships/family alignment navigation, mobile vertical scroll/pan/pinch/cancel, compact track restoration, desktop drag/wheel and GC. These checks use artificial data only. Real benchmark reports remain pending on the research server.

## 2026-12-06 — full scientific map authorization policy

Owner reports the optimized real engine benchmark completed with 8,681,291,418 bytes planning allocation and 41 GiB server free space. Updated caps to 15 GiB additional allocation and 2 GB distribution, preserving the hard 5 GiB reserve and all storage/scientific algorithms. Implemented evidence-linked authorization using the original validated subset, optimized benchmark, exact reviewed builder fingerprints, unchanged scientific configuration and current source hashes. Added full output configuration/source fingerprints to independent validation and validated ZIP/static release preparation. Exact serial/nohup server commands are in FULL_BUILD.md. Real evidence verification and full execution remain server-side manual operations; Cloud has not started a full real build.

Verification: all 42 automated tests passed, including historical-engine evidence reuse, rejection of changed code/config/source fingerprints, authorization without automatic execution, resource limits, and an end-to-end artificial full build with independent validation and ZIP/static preparation. CLI help and documented shell syntax passed. No real full genome build or live deployment was executed in Cloud.

## 2026-12-07 — historical RepeatMasker discrepancy

Owner reports a full-build stop at the historical RM assertion, unpublished output and cleaned staging, with 39 GiB free. Found the code-level difference between full RM annotation intervals and ambiguity-filtered atlas flags; real current per-chromosome deltas require the server diagnostic. Added source-only union/table/FASTA/collision diagnostics, a regression reproducing the ambiguity mismatch, explicit diagnostic-gated assertion-binding repair with unchanged numeric expectations, and source-fingerprint-bound reauthorization/restart instructions. All classification/aggregation definitions and research inputs remain unchanged. No full real build was restarted.

Verification for this fix: all 46 automated tests passed. New artificial cases reproduce the historical failure after valid authority checks, prove raw union 35 bp versus ambiguity-filtered 15 bp with 20 bp overlap, retain duplicate/nested intervals without double-counting, detect contaminating scientific selectors, refuse unexplained corrections and complete the diagnostic-bound authorization/full-validation path. CLI and documented shell syntax passed; those server commands were not executed. Actual real-data differences remain to be read from the server diagnostic.
