# Kmeromics Explorer — Phase 2E: results-first interface

Date: 2026-12-11. Application: **0.2.1-preview**. Branch: `explorer-phase2`.
Baseline: Apache preview commit `e7fccaa03c551965d613643572cba98b46beb8bd`.
Release tag: `explorer-preview-0.2.1-phase2e-20261211`.

## Scope and preservation

All seven analytical sections were reorganized around results and graphs.
The green palette, K logo, static HTML/CSS/vanilla JavaScript/Canvas architecture,
local WASM and source adapters remain. Existing source parameters, categories,
metrics, exact counters, scientific definitions, annotations, coordinate systems
and export formats remain available through primary controls or disclosures.
The published site is not deployed or changed by this work.

Kmeromics Core remains 0.1.0, commit
`b42e491c6ea5d5abb6420c0087ac6297c87610b4`. Its vendored artifact checksums are
unchanged. No C algorithms, scientific genome packages, Compact Schema 2,
twoBit references, main branch or `browser/` sources were changed. Annotation
availability, source fingerprints, canonical strand policy, missing values,
record boundaries and genomic masks retain the original definitions.

## Common interface

- Collapsed **Research context** shows dataset, selected records, k, words and
  mask. Full settings remain expandable; coordinates share a Coordinate range
  group. Task allowance and interval/bitset implementation choice are under
  **Advanced settings**. Long select values have a full wrapped value below the
  native control. Research settings persist across sections.
- One sticky horizontally scrollable navigation row replaces wrapped mobile
  navigation. Active sections remain visible and programmatic map navigation
  returns to the coordinate view. No whole-page horizontal scrolling is needed.
- Summary metrics use compact strips, not large individual cards. Technical and
  reproducibility information remains in **Technical details**, per-record or
  scientific-definition disclosures and metadata exports.
- Tables have sticky headers inside bounded scroll regions, compact 32–33 px
  tested rows, 25/50/100/200 row choices, selectable columns and navigation above
  scrolling rows. Raw numbers are retained in cell titles/data and exports;
  formatting never overwrites counters or normalized values.
- Export actions are grouped. Full exports ignore collapsed panels, row counts,
  table pages, hidden columns, selected display ranges and chart aggregation.

## Seven sections

| Section | Result-first behavior |
|---|---|
| Overview | Reference inventory and selected-population summaries are labeled separately; A/C/G/T bars, reference-length comparison, annotation availability. Composition, chromosome inventory and dataset fingerprints are expandable. Known reference metadata does not require a composition scan. |
| K-mer Statistics | Exact possible/detected/absent census; top-k-mer bars, complete small spectra, ranked frequency, metric histogram and O/E histogram. Chart selection selects a word or opens Distribution. Full spectra display at most 1,024 representatives; top views cap at 1,000. Table/filter controls follow graphs. |
| K-mer Distribution | Editable window/step, length-based recommendation, overlaid/separate/compact/heatmap views, shared/independent scales, interactive legends, viewport zoom/pan, fullscreen, touch readout and exact raw-window inspection before Map navigation. Raw table defaults to one window per row, with a detailed word-by-word mode and all original export rows. |
| Sequence Search | Compact totals, chromosome counts, orientation-aware coordinate preview, profiles and expandable exact coordinate lists. Preview caps remain explicit; full coordinate export still rescans the selected source. Optional window controls are secondary. |
| Element Statistics | Frequency and O/E histograms, unweighted means/medians/quantiles, length scatter and element counts. Histogram taps/two-tap ranges select rows; object-ID and metric filters work in Worker. Choice of already counted word is display-only. Original genomic parts, independent overlapping objects and pooled unions remain distinct. |
| Comparison | Compatible saved populations and masks, compact full-spectrum Pearson r, comparative spectra, frequency/O/E differences and scatter graphs. Sampled graphics are labeled; raw differences, correlations and provenance are expandable. Correlation interpretation is retained without a large default warning block. |
| Genome Map | Auxiliary shell hides duplicate branding and folds profile settings, tracks/categories, tools, provenance and structural details. Compare genomes, overview, guide, annotations, families, relationships, sequences, navigation and original exports remain reachable. Only the Explorer bridge changes; the working Browser sources are untouched. |

All selected chromosomes remain in analysis and exports. To avoid mounting
hundreds of canvases for fragmented assemblies, profile displays page at four
records on narrow screens and twelve on desktop. A shared y maximum is computed
from **all** raw selected windows, not just the current chart page.

## Rules for new presentation reducers

`explorer/js/views.js` runs in the existing Worker. It reads the completed C
result; it does not create counting jobs or rescan DNA. Up to eight small chart
representations are cached per result. No spectrum-sized array is transferred
to the DOM. Presentation changes cannot change source masks or denominators.

### Universe, presence and absent-word toggle

For forward/reverse/separate modes the displayed primary-array universe is
`4^k`. A representative is detected exactly when its UInt64 counter is positive.
For canonical mode it is the RC equivalence-class universe:
`(4^k + palindromes)/2`, with `palindromes = 4^(k/2)` for even k and zero for odd k.
Only representative codes are counted, avoiding unused reverse-pair slots being
reported as absent. The interface calls this **Possible RC classes**.
Separate mode retains its reverse-count columns/export; its main chart/census
is explicitly the forward array, as described in scientific details.

**Hide absent k-mers** excludes zero counters from display only. It never changes
full counters, possible/detected/absent totals, denominators, masks or exports.
When valid starts are absent, normalized values are NA even though raw counters
are zero. Missing annotation still raises an availability error.

### Top and complete spectra

Top views reuse bounded exact Worker ranking: count-based measures share count
order; O/E uses the existing C-normalized O/E values. Ties use word-code order.
Complete mode enumerates all eligible representatives in word order up to 1,024;
above that the UI offers bounded top/aggregate views rather than millions of bars.
Only top views use the editable top-N control. Rank and O/E modes explicitly fix
their metric, with the control disabled to avoid implying an unused setting.

### Ranked frequency

All displayed representatives are grouped by **exact UInt64 count**, sorted in
descending count order. A tie spans its full integer rank multiplicity. The
frequency is the existing C count/eligible-selected-start normalization.
Up to 100,000 distinct counts are admitted. If there are more than 1,000 tie
segments, rank bins show their min/max envelope; extrema are retained and the
label states the aggregation. Undefined frequency remains missing. This is a
complete ranked frequency representation, not a plotted top-N prefix.

### Histograms and object selection

Spectrum histograms use 40 equal-width bins over finite observed values.
Element histograms use the existing 30 bins. A constant-value domain is padded
for readable display. Bins are left-inclusive/right-exclusive except that the
last includes its right edge. Missing/undefined values are excluded and reported,
not put into a zero bin. A bin's count is an absolute number of representatives
or defined elements, never a genomic coverage percentage.

Histogram bin selection follows the same half-open/last-bin rule. Manual/two-tap
numeric ranges are inclusive at both ends. These filters affect only the element
list; pooled calculations, summaries and complete exports remain unchanged.
Quantiles use linear interpolation between sorted defined per-element values;
means are unweighted across defined elements, distinct from pooled frequency.

### Windows, graphs and precision

The existing per-record min/max window envelope is retained above 3,000 windows,
with bounded display resolution and an explicit label. It is not smoothing or
new scientific binning. Raw window coordinates, counts, eligibility denominators,
NA and exact values remain available in inspection/table/export. Overlapping
window queries report their multiplicity and at most 20 inspected rows, with
all rows retained for full export.

Reference axes format bp/kb/Mb without changing underlying coordinates.
Non-reference axes (word order/rank/frequency) do not use genomic units. Canvas
and vector SVG share geometry. Negative differences draw below zero; scatter
axes fit observed frequencies instead of forcing the x axis to 0–1. Legend
visibility and viewport are included in image metadata. Hidden curves do not
change the analytical source or full tabular export. PNG/SVG include visible
legends; the legacy map's SVG is still labeled as a raster wrapper.

## Automated and visual verification

All new tests use clearly labeled synthetic DNA/annotations. No real-genome
benchmark or scientific package build was started.

- Existing Genome Browser suite: **46 tests passed**; includes original data,
  profile, compact container, coverage and catalog integration checks.
- Independent pinned phase-1 oracle: **144 cases** for exact counters, strand
  modes, masks, ambiguity, eligible starts and search coordinates.
- Explorer foundation, engine, advanced/export, Worker and Compact parity Node
  suites pass; full FASTA/twoBit arrays still agree for k1/2/3/4/6/8/10/12.
- New presentation test verifies immutable counter hashes, no DNA rescans,
  histogram mass/NA, complete rank multiplicity, canonical universe, absent
  display filtering, canonical comparison paging, complete unfiltered export,
  exact overlapping-window inspection and half-open element selection.
- Chromium end-to-end tests retain file, HTTP Range/no-Range, local ZIP/folder,
  annotations, pooled/individual objects, comparison and auxiliary map checks.
- Rendered matrix: **all seven sections at 360, 390, 430, 768, 1024, 1440 px**,
  plus 844×390 landscape. Checks include body overflow, actual canvas dimensions,
  single-row navigation, collapsed context height, visible select bounds, compact
  row heights, panel-state persistence, table modes/columns, absent display,
  interactive legends, fullscreen/Escape and no analysis jobs on visual changes.
- Native Chromium touch-event sequences verify vertical page scrolling on Canvas,
  horizontal panning after zoom, two-finger pinch and cancellation/recovery.
  Original interaction unit tests also pass. This is touch emulation, **not a
  claim that physical iOS/Android hardware has been retested**.
- Screenshots cover every matrix entry, full-page mobile/desktop views of all
  seven sections, landscape and expanded context. They were visually inspected,
  revealing and fixing excessive row height, wasted grid space, duplicate map
  controls and a disclosure-state race. Data in screenshots are synthetic.

Reproduce (build once before testing):

```sh
python3 explorer/tools/build.py
node explorer/tests/test_foundation.cjs
node explorer/tests/test_engine.cjs
node explorer/tests/test_advanced.cjs
node explorer/tests/test_worker.cjs
node explorer/tests/test_views.cjs
python3 explorer/tests/make_fixture.py /tmp/explorer-fixture
node explorer/tests/test_compact.cjs /tmp/explorer-fixture
python3 -m unittest discover -s tests
# Developer workstation: Playwright/Chromium installed, pinned core checkout available.
KMEROMICS_CORE_ROOT=/path/to/pinned-core \
EXPLORER_SCREENSHOTS=/path/outside/git/explorer-phase2e-screenshots \
  python3 -m unittest discover -s explorer/tests -v
```

No new real-genome speed or RSS claims are made. Existing core measurements are
not relabeled as measurements of the new interface. New graphical work reads
bounded existing results in a Worker; whole-spectrum ranking/histograms can
still take noticeable time at k12 and remain cancellable. Browser memory limits
and existing spectrum/window/object admissions remain in force.

## Standalone release and controlled server update

The new application ZIP contains built Worker/map assets, unchanged core,
original private Browser assets, licenses, version/checksums and deployment
helpers. The separate screenshot album is not bundled into the application.
The detailed Apache runbook remains `docs/explorer-apache-deployment.md`.
**Do not run the activation commands until the owner approves deployment.**

For an approved future update, obtain the ZIP/hash, verify it and use the
checksum-verified existing/new `deployment/release.py` from a separate directory:

```sh
# Set these to the delivered archive path and its published SHA-256.
EXPLORER_ARCHIVE=/root/projects/kmeromics-map-releases/explorer-application/kmeromics-explorer-0.2.1-phase2e.zip
EXPLORER_SHA=REPLACE_WITH_DELIVERED_SHA256
EXPLORER_VERSION=0.2.1-phase2e
EXPLORER_TOOL=/path/to/checksum-verified/deployment/release.py

sudo python3 "$EXPLORER_TOOL" status
sudo python3 "$EXPLORER_TOOL" stage --archive "$EXPLORER_ARCHIVE" \
  --sha256 "$EXPLORER_SHA" --version "$EXPLORER_VERSION"
# Only after approval and successful staging:
sudo python3 "$EXPLORER_TOOL" activate "$EXPLORER_VERSION"
```

The existing Apache Include/Alias and `/explorer/` layout do not change. No
Apache reload is needed for an application-only symlink update. Check VERSION.json,
force-refresh Explorer, run the synthetic smoke scenario and confirm the original
Genome Browser root still serves the same version. Existing compatible package
URLs/ZIPs/folders remain external and unchanged; no genome rebuild is needed.
Rollback uses `sudo python3 "$EXPLORER_TOOL" rollback`, preserving both releases.
No server activation, configuration edit or public-site update was performed.
