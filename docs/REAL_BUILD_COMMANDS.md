# Exact server commands for the first real map

Run on the research server, not in Codex Cloud. No data transfer to GitHub is needed. Paths assume the confirmed checkout `/root/projects/kmeromics/`. Python 3.10+ standard library is sufficient. Keep the reviewed input files stable while a build runs.

## Pull and check disk/resources

```bash
cd /root/projects/kmeromics
git pull --ff-only origin main

KMER_MAP_RELEASE_ROOT=/root/projects/kmeromics-map-releases
mkdir -p "$KMER_MAP_RELEASE_ROOT/reports"

python3 genome_map/builder/plan_real.py \
  genome_map/builder/real-ath-aly.preliminary.json \
  --output-parent "$KMER_MAP_RELEASE_ROOT" \
  --scan \
  --report "$KMER_MAP_RELEASE_ROOT/reports/ath-aly-preliminary-2026-11-30-preflight.json"
```

The read-only scan can take several minutes: it counts the actual normalized/coalesced source records and estimates map, ZIP and temporary workspace sizes. It does not run a classifier. A nonzero exit means a required input is missing or free space is insufficient. The two unavailable single-flank sources and sampled windows are intentionally excluded. Initial minimum free space is 25 GiB; use a larger filesystem if the scan estimates more. Do not delete research inputs to make room. To relocate output, change KMER_MAP_RELEASE_ROOT to a suitable mounted storage path before the commands below.

The configured `resources.minimum_free_gib` is an operational guard, not a scientific criterion. If a measured/preflight-reviewed smaller map justifies another budget, edit a copy of the config and retain that copy in the release. Do not bypass the guard without checking the estimated peak workspace and archive allocation.

## Build, independently validate, then package

After preflight passes, run this sequential block. It logs each stage and exits on the first failure. The 8 GiB virtual-memory ceiling is below the server's 16 GiB RAM; only one worker/process does build work. No new classification/discovery algorithm is executed.

```bash
cd /root/projects/kmeromics
KMER_MAP_RELEASE_ROOT=/root/projects/kmeromics-map-releases
KMER_MAP_OUTPUT="$KMER_MAP_RELEASE_ROOT/ath-aly-preliminary-2026-11-30"
KMER_MAP_CONFIG=/root/projects/kmeromics/genome_map/builder/real-ath-aly.preliminary.json

(
  set -euo pipefail
  ulimit -v 8388608

  python3 genome_map/builder/build.py build \
    "$KMER_MAP_CONFIG" "$KMER_MAP_OUTPUT" \
    > "$KMER_MAP_RELEASE_ROOT/reports/ath-aly-preliminary-2026-11-30-build.log" 2>&1

  python3 genome_map/validation/validate.py "$KMER_MAP_OUTPUT" \
    --scratch-dir "$KMER_MAP_RELEASE_ROOT" \
    --report "$KMER_MAP_RELEASE_ROOT/reports/ath-aly-preliminary-2026-11-30-validation.json" \
    > "$KMER_MAP_RELEASE_ROOT/reports/ath-aly-preliminary-2026-11-30-validation.log" 2>&1

  python3 genome_map/builder/build.py package \
    "$KMER_MAP_OUTPUT" "$KMER_MAP_OUTPUT.zip" \
    > "$KMER_MAP_RELEASE_ROOT/reports/ath-aly-preliminary-2026-11-30-package.log" 2>&1
)
```

Do not launch these stages concurrently on the two-core server. A build should remain within a design target below 2 GiB RAM; this full real-data peak and duration have not yet been measured. Disk I/O and interval/file counts determine runtime, potentially several hours. The optional 8 GiB limit prevents exhausting all server memory if the estimate is wrong. Synthetic stress measurements in REAL_VALIDATION.md are not a full-genome performance guarantee.

## Output locations and checks

| Output | Location |
|---|---|
| Versioned indexed map | `/root/projects/kmeromics-map-releases/ath-aly-preliminary-2026-11-30/` |
| Standalone ZIP | Same path with `.zip` suffix |
| Original-source union reconciliation | Map directory `validation.json` |
| Independent checksum/chunk/profile/sequence validation | `reports/ath-aly-preliminary-2026-11-30-validation.json` |
| Retained exact config | Map directory `build-config.json` |
| Manifest, scope, source checksums and exclusions | Map directory `manifest.json` |
| Package checksums | Map directory `SHA256SUMS`; release ZIP additionally includes root `SHA256SUMS` |
| Failed build discrepancies, if any | `/root/projects/kmeromics-map-releases/ath-aly-preliminary-2026-11-30.failure.json` |
| Diagnostic logs and preflight estimate | `/root/projects/kmeromics-map-releases/reports/` |

The builder stages its work beside the map directory, removes temporary SQLite files on completion/failure and publishes no partial map. Existing map/ZIP paths are not overwritten. Packaging writes in a temporary sibling directory and renames only after completion; ordinary exceptions remove its partial archive. After a process kill, an abandoned map-package-* temporary directory can remain; inspect it before manual cleanup and do not treat it as a release. After a failed scientific reconciliation, inspect the failure JSON and build log before changing any configuration. Source classifications and thresholds are never automatically changed.

To verify map checksums using Linux tools:

```bash
cd /root/projects/kmeromics-map-releases/ath-aly-preliminary-2026-11-30
sha256sum -c SHA256SUMS
```

To use the release, extract the ZIP, open `browser/index.html`, and select the original ZIP or extracted browser/data folder. For static hosting, serve that same browser/ directory. ZIP64 is supported by the offline reader. Before declaring a research release ready, run actual HTTP/offline UI checks on a browser-capable workstation and confirm source-data redistribution licenses/library versions. Current packaging is an internal preliminary resource; public data redistribution is not yet cleared.
