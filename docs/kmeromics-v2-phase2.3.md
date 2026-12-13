# KMeromics v2 · Phase 2.3 · Interactive charts

Open **explorer/v2.html**. Choose a genome, element type and module. This
application-only release uses the [existing selection model](kmeromics-v2-phase2.2.md)
and [pooled spectrum](kmeromics-v2-sample-kmers.md). The application,
including the charts, also runs from a fully extracted ZIP without a network.

## Inspecting and selecting

- Tap a mark or focus it and press Enter. The readout displays the exact
  identity, value and applicable denominator. Inspection alone never commits
  a filter. For individual sequences use Include, Exclude or Only this sequence.
  Grey means excluded by ID. Original reference IDs remain in the readout.
- On a categorical page, use the checkbox or the readout action to change
  the pending selection. Press **Apply filter** to commit. The bars show
  proportions before this property, with the other restrictions applied.
  Checked values combine by OR and properties by AND. Search and pages of
  24 retain checked values off screen. Clearing every checkbox and applying
  selects nothing. Clear filter removes the restriction.
- On a histogram, **Use interval** sets inclusive bp bounds. **Extend range**
  takes the contiguous span including the current range and the inspected
  interval. It preserves an open end. Grey bins are outside the current
  bounds and amber bins overlap them partially. Other bins are inside.
- **Chart settings → Update chart** changes the display only. The selected
  summary on Overview uses the current filters. Histograms use the population
  before the length filter within each group, including manual restrictions.
  Zooming the display does not reduce this percentage denominator. The Length
  page also reports descriptive statistics before its own filter.
- Use **Fit width** for an overview and **Enlarge** for wider touch targets
  and all tick labels. Wide plots scroll within the chart.

## Rendering and units

The shared renderer in explorer/js/charts.js uses accessible HTML buttons,
CSS and an SVG line. Each view supplies labels, values, units, axis captions,
optional active state and explicit actions. Data points retain the precision
of the source. Numeric axis labels and table frequencies are rounded for
display. No chart interpolates additional observations.

Sequences are grouped by type. Automatic mode uses horizontal individual
lengths up to 20 per group, otherwise a histogram. Individual bars include
manually deselected references to allow reselection. Manual individual
mode pages at 20. Each group has a separately labelled maximum. On a
log scale an individual bar runs from 1 bp to its length. The genome
header provides recognizable chromosome and organelle labels when present.

Gene length defaults to logarithmic bins. Automatic bin count is twice the
cube root of the number of elements rounded up, bounded to 4–60. Manual
counts are 1–100. Bin edges are equally spaced in linear or logarithmic
length between the inclusive lower bound and one past the inclusive upper
bound. Edges are rounded to the nearest integer and duplicates are coalesced.
Labels show lower edges. Inspection shows both inclusive integer limits.
The last bin includes the upper bound. The chart displays counts per bin
or shares of the full pre-length group, not probability density per bp.

## K-mers

The table and plots use the same live WASM counts. The denominator is
eligible starts. Undefined frequencies display as NA. Absolute, fractional
and percentage units do not change the underlying data. Export full TSV
always retains the original complete alphabetical schema and metadata.

Full spectra are available for k1–k4. Heatmap rows are prefixes of length
floor(k/2), columns are the remaining suffixes, both in A/C/G/T order.
The matrices are 4×4, 4×16 and 16×16. The linear colour scale spans zero to
the largest displayed value. Line segments follow the labelled word order
and do not imply proximity on the genome.

For k5–k12 choose 1–256 words by detected rank, by one-based alphabetical
start and count, or by a comma/space separated list of unique words. Top and
least frequent exclude absent words. Requested words and ranges retain zeros.
The full table remains accessible in 50-row pages. Sorting by count and by
frequency uses the same order because all words share one denominator.
Ties are alphabetical. When starts are zero all frequencies are undefined.

The Worker uses repeated passes over the active UInt64 counters to locate
the two requested boundary ranks. It refines only the corresponding count
buckets, reusing 65,536 UInt32 entries (256 KiB). A final pass resolves
ties by word code. Only the requested codes are sorted. Deep pages need no
growing index. Sorting costs time proportional to the number of counters
per pass. Presentation changes never read DNA, store spectra or add a result
cache. A new calculation still starts a new job.

## Measurement and verification

One offline Chromium 151 run on shared Linux infrastructure, original
GCF_000001735.4 TAIR10.1 genome, seven references, 119,668,634 bp, reference
orientation. All seven presentation changes used one k12 calculation.
Eligible starts 119,479,919, detected 14,279,992, absent 2,497,224.
[Raw timings and operation trace](measurements/kmeromics-v2-phase2.3.json).

| Action | End-to-end ms | Peak renderer RSS MiB |
|---|---:|---:|
| k12 | 12938.3 | 320.1 |
| Descending | 812.5 | 314.2 |
| Top | 810.8 | 316.4 |
| Least | 809.2 | 319.1 |
| Range | 44.4 | 319.8 |
| Line | 29.6 | 320.5 |
| Percent | 30.3 | 320.9 |
| Specified | 30.0 | 321.1 |

Times include browser automation, waiting for marks and two animation frames.
RSS samples every 10 ms include the live 128 MiB spectrum, WASM capacity,
JS and other renderer allocations. Peaks may miss short allocations or
double-count shared pages. Chart measurements share a process. These figures
are observations, not isolated chart costs or Android measurements.

Real-data layout checks used all seven references (five nuclear and two
organellar) and the available gene annotation. Browser touch emulation used
360, 390, 430, 768, 1024 and 1440 CSS pixels. Synthetic tests check 10,000
scaffolds, log and linear intervals, zoom, explicit application, empty sets,
large categories, k1–k4 plots and exports, ties and high UInt64 counts.

From a checkout with Node, Python Playwright Chromium and psutil installed:

```sh
python3 explorer/tools/build.py
node explorer/tests/test_charts.cjs
python3 explorer/tests/test_charts.py -v
python3 -m unittest discover -s explorer/tests -p 'test_*.py' -v
python3 explorer/tools/package.py --output /tmp/kmeromics-v2-phase2.3.zip
```

For real-data benchmarking, prepare a disposable Chromium profile with
TAIR10.1 as the first saved genome at the same local file URL, then run

```sh
python3 explorer/tools/benchmark_charts.py /path/to/test-profile /tmp/chart-run.json
```

[Apache staging and rollback](kmeromics-v2-phase1.md#owner-run-apache-staging-and-rollback)
use the existing release helper. Do not clear the library when updating.

### Progress feedback

Within a stage and sequence the Worker sends changed whole percentages at most
every 250 ms, with immediate updates on transitions and completion. Unknown
totals use a 500 ms interval. The elapsed display updates once a second.
Cancellation checks, scientific counters and detailed timings retain their
original precision. Run `node explorer/tests/test_progress.cjs` to replay a
synthetic stream of 1,001 updates at 100 ms intervals (101 messages delivered).
This measures message reduction only.
