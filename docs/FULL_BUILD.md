> RepeatMasker failure/restart: use [REPEATMASKER_DIAGNOSTIC.md](REPEATMASKER_DIAGNOSTIC.md) first. Legacy historical `class:repeatmasker` bindings now require a source-only diagnostic before another real full build. The old authorization alone is insufficient.

# Full ATH/ALY map: authorize, build, validate and prepare release

The current policy is **15 GiB additional allocated workspace** (16,106,127,360 bytes), **2 GB maximum distribution** (2,000,000,000 bytes, decimal), and a **hard 5 GiB free-space reserve**, with 64 MiB write headroom. The owner reports 41 GiB free and a successful optimized-engine planning allocation of **8,681,291,418 bytes** (about 8.09 GiB). That allocation fits the new ceiling. The authorization command checks the actual reports, source files and current free space on the server; the reported number alone is not a substitute for those checks.

No full real build is started by a pull, authorization, test or deployment preparation. The commands below explicitly start it only when the operator runs them. No further storage optimization, scientific filtering or reclassification is included in this revision. Bounded staging, shared lossless dictionaries, sparse indexes, profiles, UCSC twoBit, HTTP Range and offline folder/ZIP operation are retained.

## Reusing existing evidence

Keep these existing files/directories unchanged:

- `/root/projects/kmeromics-map-releases/final-catalog-v1-subset/`
- `/root/projects/kmeromics-map-releases/reports/final-catalog-v1-subset-measured.json`
- `/root/projects/kmeromics-map-releases/final-catalog-v1-engine-probe/`
- `/root/projects/kmeromics-map-releases/reports/final-catalog-v1-engine-probe.json`
- `/root/projects/kmeromics-map-releases/reports/ath-aly-final-catalog-v1.json`

If the engineering artifacts were saved under different names, change only their two variables in the commands below. There is no need to rerun the four-hour subset validation solely because limits changed.

`authorize_full.py` performs a read-only preflight and writes a new configuration and authorization receipt. It checks:

1. The original independent validation passed against real sources, and its manifest fingerprint matches the validated subset. Both evidence packages' complete file checksums still match.
2. The optimized benchmark links that exact validation and subset; configuration fingerprints, saved configurations, selected regions, source inventories and full/selected source counts agree. The benchmark contains allocated SQLite stage measurements and a workspace plan including validation. Its old `eligible: false` under 6 GiB is retained as history, not used as a veto under 15 GiB.
3. Exact reviewed builder fingerprints match the original `e98aa6f` validated engine, the `ca73300` lossless optimized engine, or a current independently measured engine. Unknown code is refused. The checked-in `full_engine_compatibility.json` additionally pins the entire current builder bundle for reuse of those historical reports. Any later code change invalidates that approval; it cannot silently inherit old scientific validation. The registry has its own SHA-256 in the receipt to avoid a circular bundle hash. The optimized engine is not relabeled as independently source-validated.
4. Current scientific files still match **both** reports' SHA-256 inventories. All scientific configuration is unchanged; only `max_additional_gib`, `distribution_limit_bytes` and `reserve_free_gib` may differ, except for an explicitly audited historical RM selector binding proven by the source-only diagnostic. Its numeric expected value cannot change. Prepared absolute input paths are required so moving the new configuration cannot redirect inputs.
5. The measured distribution fits 2 GB, the allocated planning requirement fits 15 GiB, required source populations were sampled, and current free space can preserve the 5 GiB reserve and headroom.

The new receipt binds the current builder, full configuration, original configuration, both evidence reports, both manifests and all scientific input fingerprints. The builder repeats these checks at the explicit full-build start, including current disk space. Changed resource-only code does not require repeating scientific subset validation. Changed scientific configuration, input files, unknown engines or stale evidence are **not** automatically waived. Authorizing creates no genome data and never runs research algorithms.

The independent validation of the **new full output remains mandatory**. Reusing subset evidence authorizes a build; it does not validate unseen full-map intervals. Full validation checks the complete source intervals/metadata, exact authoritative per-chromosome coverage, original classified coverage, references, graph identities/relationships/alignment evidence and container indexes, and emits its own manifest/configuration/source fingerprints.

## 1. Pull and authorize, without starting a build

Run on the research server:

```bash
set -euo pipefail
cd /root/projects/genome-browser
git pull --ff-only origin main

GB_ROOT=/root/projects/kmeromics-map-releases
GB_BASE_CONFIG="$GB_ROOT/reports/ath-aly-final-catalog-v1.json"
GB_VALIDATED_MAP="$GB_ROOT/final-catalog-v1-subset"
GB_VALIDATED_REPORT="$GB_ROOT/reports/final-catalog-v1-subset-measured.json"
GB_ENGINE_MAP="$GB_ROOT/final-catalog-v1-engine-probe"
GB_ENGINE_REPORT="$GB_ROOT/reports/final-catalog-v1-engine-probe.json"
GB_FULL_CONFIG="$GB_ROOT/reports/ath-aly-final-catalog-v1-full.json"
GB_AUTH="$GB_ROOT/reports/ath-aly-final-catalog-v1-full-authorization.json"

mkdir -p "$GB_ROOT/reports"
df -h "$GB_ROOT"
python3 builder/authorize_full.py "$GB_BASE_CONFIG" \
  --validated-subset "$GB_VALIDATED_MAP" \
  --validated-report "$GB_VALIDATED_REPORT" \
  --engineering-subset "$GB_ENGINE_MAP" \
  --engineering-report "$GB_ENGINE_REPORT" \
  --config-output "$GB_FULL_CONFIG" \
  --authorization-output "$GB_AUTH" \
  > "$GB_ROOT/reports/final-catalog-v1-full-authorization.log" 2>&1
python3 -m json.tool "$GB_AUTH"
```

Choose fresh filenames if an authorization/configuration already exists; neither input evidence nor previous releases is overwritten. The copied configuration changes only the resource policy. It deliberately preserves the measured scientific queries and their ordering; do not regenerate it with different adapters or source selection. The receipt should show 15 GiB budget, 2 GB limit, at least 5 GiB reserve, `full_build_started: false`, and `independent_full_validation_required: true`.

The original ATH/ALY primary analysis scope remains unchanged. In particular, the complete 783-sequence ALY reference is retained while authoritative structural coverage concerns its eight analyzed primary scaffolds. Full output preserves not-analyzed sequence, assembly gaps and residual/unclassified distinctions; it does not invent classifications on unplaced sequences.

## 2. Explicit full build, then independent validation, then preparation

The exact individual operations are the three Python commands inside this script. Running the script executes them serially and stops on any error. A 6 GiB virtual-memory ceiling leaves room on the 16 GiB research server; the pipeline remains single-worker on its two CPU cores. Do not run another builder/validator/package operation concurrently. Full wall time and RSS must be measured; the subset's duration is not an exact full-run forecast.

```bash
cat > /root/projects/kmeromics-map-releases/reports/run-final-catalog-v1-full.sh <<'BASH'
#!/usr/bin/env bash
set -euo pipefail
cd /root/projects/genome-browser
ulimit -v 6291456

GB_ROOT=/root/projects/kmeromics-map-releases
GB_FULL_CONFIG="$GB_ROOT/reports/ath-aly-final-catalog-v1-full.json"
GB_AUTH="$GB_ROOT/reports/ath-aly-final-catalog-v1-full-authorization.json"
GB_FULL_MAP="$GB_ROOT/final-catalog-v1-full"
GB_BUILD_REPORT="$GB_ROOT/reports/final-catalog-v1-full-build.json"
GB_VALIDATION_REPORT="$GB_ROOT/reports/final-catalog-v1-full-validation.json"
GB_ARCHIVE="$GB_ROOT/final-catalog-v1-full.zip"
GB_PREPARED="$GB_ROOT/deployment/final-catalog-v1-full"

# No --regions: retain the complete configured map/reference scope.
/usr/bin/time -v python3 builder/compact.py "$GB_FULL_CONFIG" "$GB_FULL_MAP" \
  --allow-full --authorization "$GB_AUTH" --report "$GB_BUILD_REPORT" \
  > "$GB_ROOT/reports/final-catalog-v1-full-build.log" 2>&1

# Independent FULL scientific validation; the original subset is not rerun.
/usr/bin/time -v python3 validation/validate_compact.py "$GB_FULL_MAP" \
  --config "$GB_FULL_CONFIG" --report "$GB_VALIDATION_REPORT" \
  > "$GB_ROOT/reports/final-catalog-v1-full-validation.log" 2>&1

# Refuses failed/stale/subset validation. Adds the full validation receipt to the
# data checksum inventory, packages locally and prepares static files only.
/usr/bin/time -v python3 builder/prepare_release.py "$GB_FULL_MAP" \
  --config "$GB_FULL_CONFIG" --validation-report "$GB_VALIDATION_REPORT" \
  --archive "$GB_ARCHIVE" --deployment "$GB_PREPARED" \
  --report "$GB_ROOT/reports/final-catalog-v1-full-release.json" \
  > "$GB_ROOT/reports/final-catalog-v1-full-release.log" 2>&1

python3 -m zipfile -t "$GB_ARCHIVE" \
  > "$GB_ROOT/reports/final-catalog-v1-full-zip-test.log" 2>&1
(cd "$GB_PREPARED/browser/data" && sha256sum -c SHA256SUMS) \
  > "$GB_ROOT/reports/final-catalog-v1-full-static-checksums.log" 2>&1
BASH

# This is the explicit launch. Do not run it until ready for the full workflow.
nohup bash /root/projects/kmeromics-map-releases/reports/run-final-catalog-v1-full.sh \
  > /root/projects/kmeromics-map-releases/reports/final-catalog-v1-full-workflow.log \
  2>&1 < /dev/null &
```

Monitor the relevant stage log and free disk with `tail -f` and `df -h`. The data directory is only published from owned staging after a successful build. A failed build does not start validation; failed independent validation does not start packaging or preparation. No script deletes source data or earlier releases. After a builder-code or evidence change, generate a fresh authorization receipt; do not edit fingerprints or validation flags by hand. Current reviewed resource-only changes use the existing evidence, not another complete subset run.

## Outputs and deployment preparation

| Output | Exact location |
|---|---|
| Resource-only full configuration | `reports/ath-aly-final-catalog-v1-full.json` |
| Bound evidence authorization | `reports/ath-aly-final-catalog-v1-full-authorization.json` |
| Complete indexed map + sole packed reference | `final-catalog-v1-full/` |
| Actual build resources and reconciliation | `reports/final-catalog-v1-full-build.json` |
| Independent full scientific validation | `reports/final-catalog-v1-full-validation.json` |
| Standalone offline ZIP with updated app | `final-catalog-v1-full.zip` |
| Versioned static HTTP tree | `deployment/final-catalog-v1-full/browser/` |
| Release hashes and preparation result | `reports/final-catalog-v1-full-release.json` and `deployment/final-catalog-v1-full/release.json` |

All paths in the table are relative to `/root/projects/kmeromics-map-releases/`. Temporary builder/validation files live beside output and are reclaimed by stage/operation. The maximum runtime allocation is 15 GiB; the inherited planning figure is about 8.09 GiB, not a promised actual peak. The hard 5 GiB reserve remains enforced independently of the much larger 41 GiB currently free. Packaging checks actual distribution size against 2 GB and never drops scientific content to fit. If it exceeds that limit, preparation stops with data intact.

Preparation requires map, ZIP and static tree on the same filesystem for budget accounting. It reuses immutable data via hard links when possible, copies application assets so future Git pulls cannot alter a prepared release, and falls back to file copies as needed. Do not edit hard-linked data in either prepared or original maps. The reference sequence is not regenerated or duplicated inside interval metadata.

Serve the prepared **`browser/` directory** as the static document root, or copy/publish that directory through the existing versioned hosting deployment process. `data/` is already in the expected relative location. GitHub Pages requires a deployment artifact, not committing generated genome data into the source repository. The same tree supports static research hosting and offline files; the ZIP opens at `browser/index.html` and uses local folder/ZIP selection over `file://`. Test both that offline workflow and static HTTP loading with Range/no-Range handling before switching a live URL. The preparation tool never changes nginx/Apache, switches a live symlink, pushes a hosting artifact or publishes a GitHub Release.
