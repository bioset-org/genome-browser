> A full run failed its historical RM checkpoint. Follow [the source-only investigation and audited restart commands](REPEATMASKER_DIAGNOSTIC.md) before any retry; do not rerun a full build merely to obtain coverage deltas.

> Current full-map workflow: [FULL_BUILD.md](FULL_BUILD.md) reuses the completed real subset and optimized benchmark under the 15 GiB / 2 GB policy, retaining the 5 GiB reserve. The older subset/engineering commands below remain available for diagnosis; do not rerun them solely because limits changed.

# Server commands: audit and measure a subset only

The three directories are independent:

- Browser source: `/root/projects/genome-browser/`
- External read-only research/source data: `/root/projects/kmeromics/`
- Generated releases and measurements: `/root/projects/kmeromics-map-releases/`

Do not start a full build. The retired 18–37 GB / 108 GB serialization model is not used for the compact workflow. The initial server subset has completed successfully; its [reported results and resource limits](COMPACT_MEASUREMENTS.md) are recorded. The commands below reproduce a subset measurement if needed; do not rerun solely for a documentation update. Keep the original full measurement report on the server. These commands create a representative subset and actual measurements first.

```bash
cd /root/projects/genome-browser
git pull --ff-only origin main

GB_RELEASE_ROOT=/root/projects/kmeromics-map-releases
GB_SUBSET="$GB_RELEASE_ROOT/compact-subset-v2"
GB_CONFIG=/root/projects/genome-browser/builder/real-ath-aly.preliminary.json
mkdir -p "$GB_RELEASE_ROOT/reports"

python3 builder/audit_storage.py \
  --output "$GB_RELEASE_ROOT/reports/retired-storage-model.json"

python3 builder/select_subset.py "$GB_CONFIG" \
  --output "$GB_RELEASE_ROOT/reports/compact-subset-regions.json"

(
  set -euo pipefail
  ulimit -v 4194304
  python3 builder/measure_subset.py "$GB_CONFIG" "$GB_SUBSET" \
    --regions "$GB_RELEASE_ROOT/reports/compact-subset-regions.json" \
    --report "$GB_RELEASE_ROOT/reports/compact-subset-v2-measured.json" \
    --package "$GB_SUBSET.zip" \
    > "$GB_RELEASE_ROOT/reports/compact-subset-v2.log" 2>&1

  python3 validation/validate_compact.py "$GB_SUBSET" \
    --config "$GB_CONFIG" \
    --report "$GB_RELEASE_ROOT/reports/compact-subset-v2-validation.json"

)
```

The selector combines six relative-coordinate strata per analyzed chromosome with actual repeat-rich, gene-rich, unresolved and largest-attribute windows. It includes three unplaced ALY sequences for incomplete-scope behavior. Selection is for engineering measurements, not biological inference. Change window widths/regions explicitly if a source has no sampled records or compression rates differ substantially across strata. The source files are scanned read-only; they are not modified and their research scripts are not imported or executed.

Python 3.10+ standard library is sufficient. One processing worker and small SQLite caches are used on the two-core/16 GB server. The optional 4 GiB address-space ceiling guards the subset operation. No 25 GiB reservation is imposed; actual free space is checked for small staging. Staging and a digest-only metadata census are measured next to the output. Temporary file peak is sampled at source/chunk checkpoints and is a lower bound on brief transient filesystem use, not an exact operating-system high-water measurement. Peak process RSS is measured by the OS. Reports keep these limits explicit.

Outputs:

| Artifact | Location |
|---|---|
| Subset map | `$GB_SUBSET/` |
| Offline subset application/data ZIP | `$GB_SUBSET.zip` |
| Actual category/track/resolution storage breakdown and projections | `$GB_RELEASE_ROOT/reports/compact-subset-v2-measured.json` |
| Independent source/sequence validation | `$GB_RELEASE_ROOT/reports/compact-subset-v2-validation.json` |
| Build/validation log | `$GB_RELEASE_ROOT/reports/compact-subset-v2.log` |
| Explicit regions used | `$GB_RELEASE_ROOT/reports/compact-subset-regions.json` |

Existing outputs are not overwritten; choose a new suffix for another experiment. The map contains immutable scientific data and a deterministic `validation.json`; runtime measurements live only in the external `*-measured.json`, so elapsed time/RSS do not alter scientific file checksums. Read the external report before deciding on a full build. It includes measured archive bytes and process RSS through validation/packaging, and separates actual bytes from full-map projections, identifies unsampled tracks, and reports exact full-reference core/mask costs from the FASTA census. The distribution target is below 1,000,000,000 bytes; it is not claimed achieved until measured on these real sources.

For direct UCSC tool use, explicitly materialize one reference outside Git (this extra copy is optional and is not included in the distributed map):

```bash
python3 builder/reference_tools.py "$GB_SUBSET" ATH "$GB_RELEASE_ROOT/subset-ATH.2bit"
```

No full-build command is provided here. Production full mode is explicit and requires a matching source-validated real measurement with usable sampling and projected data below 1 GB. Scientific whole-genome authority reconciliation remains a separate gate; do not publish a final map solely because an engineering projection fits. Public source-data redistribution licenses/library versions remain unverified.

For separate diagnostic stages (use a new archive filename), the equivalent commands are `python3 builder/build.py build CONFIG NEW_SUBSET`, `python3 validation/validate_compact.py SUBSET --config CONFIG --report REPORT`, and `python3 builder/build.py package SUBSET NEW_ARCHIVE.zip`. The build command remains subset-only; the measurement wrapper is preferred because it selects source-informed windows and records all stages.

## Repack the existing measured subset without rebuilding

This operation is now available. It leaves the original subset and research inputs untouched. It creates one new complete map copy; allow space for that copy and, separately, its optional ZIP. Do not run a full map build. The full-build code fingerprint has changed; the old report remains historical evidence and cannot authorize a full build with the new builder. Repacking is sufficient to measure this filesystem optimization without repeating the source census. A fresh guarded subset measurement will be required before any later full build.

```bash
cd /root/projects/genome-browser
git pull --ff-only origin main

GB_RELEASE_ROOT=/root/projects/kmeromics-map-releases
GB_CONFIG=/root/projects/genome-browser/builder/real-ath-aly.preliminary.json
GB_SOURCE="$GB_RELEASE_ROOT/compact-subset-v2"
GB_PACKED="$GB_RELEASE_ROOT/compact-subset-v2-packed"

python3 builder/profile_containers.py "$GB_SOURCE" "$GB_PACKED" \
  --report "$GB_RELEASE_ROOT/reports/compact-subset-v2-packing.json"

# Stop on validation failure; package only a successful map.
python3 validation/validate_compact.py "$GB_PACKED" --config "$GB_CONFIG" \
  --report "$GB_RELEASE_ROOT/reports/compact-subset-v2-packed-validation.json" && \
python3 builder/build.py package "$GB_PACKED" "$GB_PACKED.zip"
```

The packing report contains before/after logical and allocated bytes, directory allocation, file counts, categories and per-resolution payloads, plus packing time. It is not a full-build measurement authorization. Choose fresh output/report/archive names for another run. The validation command independently checks original source data and decoded references again; that stage may take longer than repacking. Use the ZIP's bundled updated application for testing, or open the updated `browser/index.html` and select the packed map folder/ZIP. Verify the same class/GC profiles in HTTP and offline modes before distribution.

## Update biological profiles only (no full map build)

Use this after updating the application to obtain identity-aware annotation Count/Frequency/Mean profiles. Existing structural counts and all existing coverage profiles need no full rebuild. See [the counting audit and identity policies](DISTRIBUTION_PROFILES.md). The command requires annotation files already recorded in the map, with identical checksums. It does not run the research pipeline.

```bash
cd /root/projects/genome-browser
git pull --ff-only origin main

GB_RELEASE_ROOT=/root/projects/kmeromics-map-releases
GB_CONFIG=/root/projects/genome-browser/builder/real-ath-aly.preliminary.json
GB_SOURCE="$GB_RELEASE_ROOT/compact-subset-v2-packed"
GB_PROFILE_MAP="$GB_RELEASE_ROOT/compact-subset-v2-biological-profiles"
mkdir -p "$GB_RELEASE_ROOT/reports"

python3 builder/annotation_profiles.py "$GB_SOURCE" "$GB_PROFILE_MAP" \
  --config "$GB_CONFIG" \
  --report "$GB_RELEASE_ROOT/reports/compact-subset-v2-biological-profiles.json" && \
python3 validation/validate_compact.py "$GB_PROFILE_MAP" --config "$GB_CONFIG" \
  --report "$GB_RELEASE_ROOT/reports/compact-subset-v2-biological-profiles-validation.json" && \
python3 builder/build.py package "$GB_PROFILE_MAP" "$GB_PROFILE_MAP.zip"
```

The original map, packed reference and external research inputs remain unchanged. Use new output/report/archive names on repeat runs. Processing uses one worker, a 32 MiB SQLite cache and numeric arrays for one category/chromosome/resolution at a time; complete genomes are not loaded into RAM. Allow one map copy, its optional ZIP, and a temporary SQLite table proportional to annotation rows. Actual runtime, peak RSS, visible temporary bytes, per-category storage and identity audit totals are written to the report; real-server requirements are not inferred from the artificial fixture. Validation independently scans annotation sources again. Full builds remain paused; this extension/report does not authorize one.

## Final SQLite catalog: subset first

The research input remains read-only; outputs are outside both repositories. This workflow scans/audits inputs but builds **only a representative subset**. Do not reuse an older measured report or start a full build.

```bash
cd /root/projects/genome-browser
git pull --ff-only origin main

GB_RELEASE_ROOT=/root/projects/kmeromics-map-releases
GB_FINAL_CONFIG="$GB_RELEASE_ROOT/reports/ath-aly-final-catalog-v1.json"
GB_FINAL_REGIONS="$GB_RELEASE_ROOT/reports/ath-aly-final-catalog-v1-regions.json"
GB_FINAL_SUBSET="$GB_RELEASE_ROOT/final-catalog-v1-subset"
mkdir -p "$GB_RELEASE_ROOT/reports"
df -h "$GB_RELEASE_ROOT"

# Inspect actual SQLite schema and verify the COMPLETE final overlay/totals.
python3 builder/prepare_final.py builder/real-ath-aly.preliminary.json \
  --research-root /root/projects/kmeromics \
  --output "$GB_FINAL_CONFIG" \
  > "$GB_RELEASE_ROOT/reports/final-catalog-v1-preflight.json"

# Existing coordinate/gene/repeat/residual strata, plus scientific graph strata.
python3 builder/prepare_final.py "$GB_FINAL_CONFIG" --regions \
  --output "$GB_FINAL_REGIONS"

# Single worker; 5 GiB free-space reserve is enforced from the prepared config.
(
  set -euo pipefail
  ulimit -v 4194304
  python3 builder/measure_subset.py "$GB_FINAL_CONFIG" "$GB_FINAL_SUBSET" \
    --regions "$GB_FINAL_REGIONS" \
    --report "$GB_RELEASE_ROOT/reports/final-catalog-v1-subset-measured.json" \
    --package "$GB_FINAL_SUBSET.zip" \
    > "$GB_RELEASE_ROOT/reports/final-catalog-v1-subset.log" 2>&1
)

# measure_subset already performs independent source/graph/reference validation
# and packages only on success. It records actual ZIP bytes and stage resources.
# Optional diagnostic revalidation (no rebuild; need not repeat after a pass):
# python3 validation/validate_compact.py "$GB_FINAL_SUBSET" \
#   --config "$GB_FINAL_CONFIG" \
#   --report "$GB_RELEASE_ROOT/reports/final-catalog-v1-subset-validation.json"
```

Review the preflight and measurement JSON reports and free space before creating additional copies. The final-map audit reports exact chromosome and TOTAL coverage. The measurement includes catalog index/dictionary projection components and flags unsampled graph kinds/tables. It is not a guarantee of full-build size or disk fit; the 5 GiB reserve is a hard stop. The source must not have active WAL/journal sidecars; do not have the browser builder modify/checkpoint it. Reports/configuration may be retained, but no raw databases, genomes or generated maps enter Git.

Optional annotations: if you used the biological-profile extension, preserve that functionality by running `builder/annotation_profiles.py` on the new validated subset, using the new final config and a fresh output/report/ZIP suffix, then validate and package that enriched map as in the preceding section. It copies one map and rebuilds annotation profiles only; it now honors the map's reserve. This optional stage is separate to avoid unnecessary copies on the 11 GiB server. No old input, old map or reference is deleted automatically.

For a revised physical SQLite schema, supply `--adapters /absolute/path/to/adapters.json` on the preparation command; see [canonical adapter contracts](FINAL_SQLITE_INTEGRATION.md). The same mappings are used by import, relationship export and validation. The generated report lists absent optional library tables as unavailable. Do not substitute the catalog's initial TSV snapshots for current SQLite data.

## Bounded storage engineering benchmarks

Use these commands **instead of repeating the complete scientific validation solely to measure engineering changes**. They preserve the validated map and all research inputs. They use fresh output names; do not overwrite existing releases. Run them sequentially. The scientific source remains `/root/projects/kmeromics/`; all generated files remain under `/root/projects/kmeromics-map-releases/`.

```bash
cd /root/projects/genome-browser
git pull --ff-only origin main

GB_RELEASE_ROOT=/root/projects/kmeromics-map-releases
GB_VALIDATED_SUBSET="$GB_RELEASE_ROOT/final-catalog-v1-subset"
GB_VALIDATED_REPORT="$GB_RELEASE_ROOT/reports/final-catalog-v1-subset-measured.json"
GB_FINAL_CONFIG="$GB_RELEASE_ROOT/reports/ath-aly-final-catalog-v1.json"
GB_TRANSPORT_SUBSET="$GB_RELEASE_ROOT/final-catalog-v1-dictionary-benchmark"
GB_ENGINE_SUBSET="$GB_RELEASE_ROOT/final-catalog-v1-engine-probe"
df -h "$GB_RELEASE_ROOT"

python3 builder/audit_storage.py "$GB_VALIDATED_REPORT" \
  --output "$GB_RELEASE_ROOT/reports/final-catalog-v1-workspace-audit.json"

# Dictionary-only lossless transformation; no catalog/FASTA scan or source revalidation.
# The 5 GiB reserve and 6 GiB additional-space budget are enforced.
(
  set -euo pipefail
  ulimit -v 4194304
  /usr/bin/time -v python3 builder/benchmark_storage.py "$GB_VALIDATED_SUBSET" \
    --source-report "$GB_VALIDATED_REPORT" \
    --output "$GB_TRANSPORT_SUBSET" \
    --report "$GB_RELEASE_ROOT/reports/final-catalog-v1-dictionary-benchmark.json" \
    > "$GB_RELEASE_ROOT/reports/final-catalog-v1-dictionary-benchmark.log" 2>&1
)

# Engineering build only: same scientific configuration and measured regions.
# Reads the sources, runs the new builder, records stage allocation, skips the
# long independent validation. It does not start a full build or authorize one.
(
  set -euo pipefail
  ulimit -v 4194304
  /usr/bin/time -v python3 builder/benchmark_storage.py "$GB_VALIDATED_SUBSET" \
    --source-report "$GB_VALIDATED_REPORT" \
    --config "$GB_FINAL_CONFIG" \
    --engine-probe \
    --output "$GB_ENGINE_SUBSET" \
    --report "$GB_RELEASE_ROOT/reports/final-catalog-v1-engine-probe.json" \
    > "$GB_RELEASE_ROOT/reports/final-catalog-v1-engine-probe.log" 2>&1
)
```

The existing configuration is deliberately unchanged for a comparable engine probe. It receives the new default bounded track processing, dictionary storage, graph streaming and family indexing. Future configurations from `prepare_final.py` additionally order the scientific object import by the existing region index and flush chromosome staging. No query changes or reclassification are applied to the measured inputs behind the user's back.

Inspect `projection.total_bytes`, `projection.dictionary_bytes`, `projection.catalog_dictionary_bytes`, `projection.catalog_index_bytes`, `projection.search_bytes`, `projection.workspace_plan.phases`, `projection.workspace_plan.planning_allocated_bytes`, `storage_phases`, `peak_filesystem_additional_bytes` and `peak_rss_mib` in the engine report. The dictionary report separately contains `dictionary_breakdown`, `peak_digest_stage_allocated_bytes` and `peak_additional_allocated_bytes`. A missing/ineligible workspace plan or a target above budget is a stop condition, not permission to delete scientific data. Engine-only validation remains explicitly unperformed.

Optional packaging of the **transport-equivalent** subset, after its benchmark succeeds:

```bash
python3 builder/build.py package "$GB_TRANSPORT_SUBSET" \
  "$GB_RELEASE_ROOT/final-catalog-v1-dictionary-benchmark.zip"
```

This packages the updated local application, transformed dictionary pages and original validated payloads. Its fresh `validation.json` records transport equivalence and links the old source validation; it does not pretend that the four-hour source validation ran again. Do not package the engine-only probe as a scientific release. See [BOUNDED_STORAGE.md](BOUNDED_STORAGE.md) for the exact accounting and remaining measurement limits. These commands contain no full build and delete no old maps, archives or research files.
