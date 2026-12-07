# Investigating the historical RepeatMasker union failure

Do not repeat the full build with its old authorization. The failed staging directory was correctly removed and no map was published. This workflow reads existing scientific sources and writes small diagnostic reports; it does not build a genome map or alter research data. The 15 GiB allocation limit, 2 GB distribution ceiling and hard 5 GiB free-space reserve remain unchanged.

## Code-level finding and remaining server check

Two existing research measurements have different definitions:

- `ml/integrate_reference_annotations.py` emits every complete RepeatMasker `.out` interval as a `repeatmasker` reference feature. Coordinates are `[begin-1,end)`. Its `annotated_map/chromosome_coverage.tsv:repeatmasker_bp` is the union of those full intervals, including any ambiguous reference positions inside them.
- `ml/build_genome_exact_repeat_atlas.py` initially sets `flags[a:b] |= RM`, then executes **`flags[x>=4]=UNKNOWN`**. This overwrites the entire flag at every non-ACGT position, clearing RM there. The `k21_repeatmasker` / `k31_repeatmasker` selectors reproduce those inherited flags. `compare_gene_distance.py` also explicitly describes N-priority repeat accounting. These are not interchangeable with raw interval coverage.

The legacy browser configuration binds the documented historical mask counts (ATH **25,845,111**, ALY **94,783,930**) to `class:repeatmasker`, the full annotation union. The source files and research code are external read-only inputs. The research-code definition difference is confirmed; the actual current server per-chromosome deltas are **not available in Cloud**. A traceback without expected/actual numbers cannot alone establish whether the entire difference is due to ambiguity, a changed snapshot or an unexpected contributing source.

The failure occurs after configured per-chromosome authority checks. With the unchanged measured configuration, these already checked annotation and raw-RM coverage against the annotation table; the later historical total can still disagree because it denotes another mask basis. The new diagnostic verifies that inference numerically rather than treating it as permission to change expectations.

No historical number, scientific input, raw interval, profile definition or classified/final-evidence coverage is automatically changed. The checked-in legacy configuration is retained. Only an explicit, successful source diagnostic may authorize a new configuration binding the mismatched historical check to the already-existing `k21_repeatmasker` metric. If the historical values do not equal that metric, the repair is refused. If there is no mismatch, the diagnostic can verify the original bindings without changing them.

## Source-only diagnostic

Run on the research server after pulling the update:

```bash
set -euo pipefail
cd /root/projects/genome-browser
git pull --ff-only origin main
GB_ROOT=/root/projects/kmeromics-map-releases
GB_FAILED_CONFIG="$GB_ROOT/reports/ath-aly-final-catalog-v1-full.json"
GB_OLD_AUTH="$GB_ROOT/reports/ath-aly-final-catalog-v1-full-authorization.json"
GB_DIAGNOSTIC="$GB_ROOT/reports/final-catalog-v1-rm-diagnostic.json"

df -h "$GB_ROOT"
/usr/bin/time -v python3 builder/diagnose_coverage.py "$GB_FAILED_CONFIG" \
  --authorization "$GB_OLD_AUTH" \
  --report "$GB_DIAGNOSTIC" \
  --tsv "$GB_ROOT/reports/final-catalog-v1-rm-diagnostic.tsv" \
  > "$GB_ROOT/reports/final-catalog-v1-rm-diagnostic.log" 2>&1
```

Use fresh report filenames if they exist. The previous authorization is used only to verify the failed configuration's identity and scientific input hashes; its old builder fingerprint is expected to be stale after this fix. A diagnostic performs no authorization bypass and starts no build.

The JSON report contains:

- Expected/actual/difference for every applicable configured authority row and historical checkpoint, and actual unions per species/chromosome and TOTAL.
- Separate annotation, raw `.out`, k21/k31 atlas, final-overlay raw-RM flag and contextual catalog-RM unions. Raw N-only and full non-ACGT intersections are reported separately; IUPAC symbols are not silently conflated with N.
- Source contributions and sums versus overall unions, so overlapping/duplicate contributions remain visible without double-counting bases. Source row counts describe input intervals, not inferred biological copy counts.
- Source/selector registration, explicit zero contributions from excluded scientific-object aliases, and confirmation that final-overlay selectors are namespaced rather than bare `repeatmasker`.
- Complete primary-chromosome authority table/reference-length checks, all scientific source hashes from the previous authorization, hashes of diagnostic inputs/tables, diagnostic builder fingerprint, measured temporary allocated bytes, RSS and elapsed time.

It uses the **same builder source mapping/view/total-membership helpers and `raw_profile` union/bin accounting**. It stores only selected numeric coordinates in a bounded SQLite scratch database, coalesces compatible sorted runs and sorts other intervals on disk. It does not retain genome sequences, create twoBit, build metadata dictionaries, export relationships, generate multiresolution packages or infer classifications from the old subset. Shared source TSVs are scanned once across species. The scientific SQLite is queried read-only for needed coordinates, without materializing attributes or copying the database. FASTA is streamed in bounded pieces, including unwrapped sequence lines, to identify ambiguity. Hash verification reads the unchanged scientific inputs; no four-hour subset validation is repeated.

Exit status **0** means `restart_eligible: true`: all relevant authority comparisons and every chromosome's explanation pass, no unwanted science/final-overlay selector contributions exist, and any historical mismatch is exactly accounted for. `repair_eligible: true` additionally means a specific binding change is proven. Status **1** means stop: inspect the JSON/TSV/log and investigate the unresolved difference, missing table data, source change, selector collision or ambiguity-policy mismatch. Do not edit expected values or manually flip eligibility flags. A JSON report showing an N-only historical match but disagreement with the exact-atlas mask is evidence for further investigation, not automatic permission to rebind it.

## How new layers are checked

The final coordinate source declares `final_evidence`, `final_residual` and `final:<group>` selectors. Merely retaining a raw `repeatmasker` flag in that overlay must not register `class:repeatmasker`. The diagnostic reports the raw flag separately and verifies no bare selector registration/contribution.

The scientific object query excludes `repeatmasker` aliases; their existing reference-feature records remain authoritative for that track. Catalog objects, family memberships and relationships remain available through alias locators, not extra copies of coverage intervals. The contextual catalog query is reported separately from the exact configured import query; it cannot become coverage just because it overlaps the genome. The diagnostic blocks restart if an unexpected scientific-object contribution contaminates the historical RM selectors, even if interval unions happen to hide duplicated contributions.

Intervals are unioned within a selector across physical source members. Duplicate/nested intervals and shared coordinates cannot increase coverage more than once. The original `classified` definition and authoritative final evidence overlay are unchanged; no alignment envelope, candidate motif or newly cataloged object is added to their coverage.

## Explicit audited correction and renewed authorization

Only after the diagnostic exits successfully:

```bash
set -euo pipefail
cd /root/projects/genome-browser
GB_ROOT=/root/projects/kmeromics-map-releases
python3 builder/authorize_full.py \
  "$GB_ROOT/reports/ath-aly-final-catalog-v1.json" \
  --validated-subset "$GB_ROOT/final-catalog-v1-subset" \
  --validated-report "$GB_ROOT/reports/final-catalog-v1-subset-measured.json" \
  --engineering-subset "$GB_ROOT/final-catalog-v1-engine-probe" \
  --engineering-report "$GB_ROOT/reports/final-catalog-v1-engine-probe.json" \
  --coverage-diagnostic "$GB_ROOT/reports/final-catalog-v1-rm-diagnostic.json" \
  --config-output "$GB_ROOT/reports/ath-aly-final-catalog-v1-full-rm-audited.json" \
  --authorization-output "$GB_ROOT/reports/ath-aly-final-catalog-v1-full-rm-audited-authorization.json" \
  > "$GB_ROOT/reports/final-catalog-v1-rm-authorization.log" 2>&1
python3 -m json.tool \
  "$GB_ROOT/reports/ath-aly-final-catalog-v1-full-rm-audited-authorization.json"
```

Keep the original measured base configuration, validated map, engineering map, reports and failed-run configuration unchanged. The new receipt audits each old/new selector binding, original numeric expectation, diagnostic fingerprint, current sources and reviewed current builder. It explicitly records `numeric_expectations_changed: false` and `raw_coverage_changed: false`. All other scientific configuration must still match the original evidence. Source or diagnostic changes invalidate the receipt. Assertions are never disabled. The old independent subset evidence and engineering measurements remain reusable because interval imports, classified/final coverage and storage encoders are unchanged.

Bare `class:repeatmasker` historical configurations now require this diagnostic before any real full restart, including the direct measurement route. Renewing authorization without `--coverage-diagnostic` is refused. The builder still performs all per-chromosome authority and historical assertions during the complete build. Errors now include species, selector, chromosome, expected, actual, signed difference and source. A failure also writes `<OUTPUT>.failure.json` with per-chromosome historical totals outside cleaned staging; existing failure evidence is retained under a unique filename rather than overwritten.

## Manual restart, validation and preparation

These commands are a manual launch; nothing below has been executed on the real server by Cloud. The script uses fresh output/log names and stops on any failure.

```bash
cat > /root/projects/kmeromics-map-releases/reports/run-final-catalog-v1-rm-audited.sh <<'BASH'
#!/usr/bin/env bash
set -euo pipefail
cd /root/projects/genome-browser
ulimit -v 6291456
GB_ROOT=/root/projects/kmeromics-map-releases
GB_CONFIG="$GB_ROOT/reports/ath-aly-final-catalog-v1-full-rm-audited.json"
GB_AUTH="$GB_ROOT/reports/ath-aly-final-catalog-v1-full-rm-audited-authorization.json"
GB_MAP="$GB_ROOT/final-catalog-v1-full-rm-audited"
GB_VALIDATION="$GB_ROOT/reports/final-catalog-v1-full-rm-audited-validation.json"

/usr/bin/time -v python3 builder/compact.py "$GB_CONFIG" "$GB_MAP" \
  --allow-full --authorization "$GB_AUTH" \
  --report "$GB_ROOT/reports/final-catalog-v1-full-rm-audited-build.json" \
  > "$GB_ROOT/reports/final-catalog-v1-full-rm-audited-build.log" 2>&1
/usr/bin/time -v python3 validation/validate_compact.py "$GB_MAP" \
  --config "$GB_CONFIG" --report "$GB_VALIDATION" \
  > "$GB_ROOT/reports/final-catalog-v1-full-rm-audited-validation.log" 2>&1
/usr/bin/time -v python3 builder/prepare_release.py "$GB_MAP" \
  --config "$GB_CONFIG" --validation-report "$GB_VALIDATION" \
  --archive "$GB_ROOT/final-catalog-v1-full-rm-audited.zip" \
  --deployment "$GB_ROOT/deployment/final-catalog-v1-full-rm-audited" \
  --report "$GB_ROOT/reports/final-catalog-v1-full-rm-audited-release.json" \
  > "$GB_ROOT/reports/final-catalog-v1-full-rm-audited-release.log" 2>&1
python3 -m zipfile -t "$GB_ROOT/final-catalog-v1-full-rm-audited.zip"
(cd "$GB_ROOT/deployment/final-catalog-v1-full-rm-audited/browser/data" \
  && sha256sum -c SHA256SUMS) \
  > "$GB_ROOT/reports/final-catalog-v1-full-rm-audited-static-checksums.log" 2>&1
BASH

# Explicit launch, only after the diagnostic and authorization above succeed.
nohup bash /root/projects/kmeromics-map-releases/reports/run-final-catalog-v1-rm-audited.sh \
  > /root/projects/kmeromics-map-releases/reports/final-catalog-v1-rm-audited-workflow.log \
  2>&1 < /dev/null &
```

Full independent scientific validation remains required before packaging. Preparation does not publish a live site. If the diagnostic fails, do not launch this script; retain and inspect the diagnostic JSON/TSV instead of spending another full build on an unexplained mismatch.
