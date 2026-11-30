> For the supplied 2026-11-30 inventory, a concrete reviewed preliminary config and executable command sequence now supersede the placeholder/manual setup below: [REAL_BUILD_COMMANDS.md](REAL_BUILD_COMMANDS.md). Single-flank absence does not block that config.

# Research server handoff

The user confirmed real inputs are under `/root/projects/kmeromics/` and the server cannot be reached from Codex Cloud. Build on the server after pulling main; no real data need to enter Git.

## Discover inputs without running research algorithms

```sh
cd /root/projects/kmeromics
git pull --ff-only origin main
python3 genome_map/builder/discover_inputs.py --output /tmp/kmeromics-input-inventory.json
```

Fast mode reads at most 16 KiB of decompressed text per candidate and lists completion checkpoint paths/sizes. It does not read whole genomes, load NumPy/BioPython, import research scripts or alter source files. Default root is `/root/projects/kmeromics`; use `--root` for another checkout.

For a thorough inventory:

```sh
python3 genome_map/builder/discover_inputs.py \
  --root /root/projects/kmeromics \
  --reference-inventory --checksums \
  --output /tmp/kmeromics-input-inventory-full.json
```

This streams FASTA to record every sequence identifier, header and length and hashes complete source files. It can read many GB; schedule it with available I/O. Reports include exact absolute/relative paths, bytes, compression, detected/expected formats, columns/header samples, mtime, species, role requirements and missing inputs. File presence and header detection do not prove completed authoritative results. The sampled-MI input is explicitly flagged EXCLUDED. Checkpoint metadata need scientific review before treating a run as complete.

## Prepare a reviewed build config

1. Copy `genome_map/builder/config.example.json` beside the template, or adjust all paths when moving it. Never execute the placeholder config as though it is verified.
2. Set exact source pipeline commits/methods and approved data licenses/attribution. Set dataset version to an immutable snapshot name.
3. Compare FASTA headers and lengths to `periodicity_map/chromosome_summary.tsv`. Specify all intended chromosome accession IDs in `chromosomes`; explicitly exclude out-of-scope ALY scaffolds via the reviewed inventory. Add aliases only when independently verified. Validate ATH 119,146,348 and ALY 208,560,963 primary bp totals against the original research configuration; a mismatch stops the builder.
4. Add `expected_chromosome_lengths` as a map of exact IDs to authoritative lengths. Assembly names alone do not validate reference identity. Set `expected_sha256` on each species/reference and source when an independently recorded authoritative checksum is available; mismatches stop import.
5. Select original block sources and independent evidence; fill ALY source entries with `species_filter: ALY`. Exact-atlas flags and candidate recovery stay evidence. Do not use sampled windows as classification sources.
6. Add source-specific family/segment metadata using original row evidence or normalized TSVs. For `reference_features.tsv.gz`, use `columns: {"structural_class":"feature", "orientation":"strand"}` and role annotation. Preserve raw `attributes` and labels. Use a separately reviewed mapping for raw RepeatMasker hierarchy.
7. To import headerless `periodic_monomers.bed`, create a new normalized TSV outside Git with header `chromosome,start,end,family,label,species` (tab-delimited), followed by the six original BED columns. Set coordinates `0-based-half-open`, `species_filter`, and fixed class `periodic_monomer`. The builder never rewrites the original file.
8. Explicit flags adapters require a `flags` map from original boolean columns to evidence labels. Overlay interval counts describe partition records, not natural block counts; use original records for block-frequency interpretation.
9. Supply a complete `status` TSV source (`chromosome,start,end,structural_class`) for each chromosome, with disjoint `analyzed`, `unclassified`, `not_analyzed`, `missing_data` intervals. Do not create unclassified masks merely from absent blocks. Unclassified cannot overlap structures or unknown/gap sequence. A missing mask remains visibly not analyzed.
10. Add `expected_coverage` assertions: each is `{ "species":"ATH", "chromosome":"VERIFIED_ID", "kind":"class", "label":"periodic", "union_bp":VERIFIED_INTEGER }`. Use per-layer authoritative union statistics matching that source/version. Do not add published repeat/evidence percentages as if they were interchangeable structural coverage.

## Build, verify and distribute

```sh
python3 genome_map/builder/build.py build /path/to/reviewed-config.json /path/to/releases/ath-aly-v1
python3 genome_map/validation/validate.py /path/to/releases/ath-aly-v1 --report /tmp/ath-aly-v1-validation.json
python3 genome_map/builder/build.py package /path/to/releases/ath-aly-v1 /path/to/releases/ath-aly-v1.zip
```

Use a new output directory for each build; a failure leaves no partial map directory. The exact build config, hashes and validation report ship inside the map. Missing authority assertions are prominently recorded as NOT VERIFIED. Investigate failures in coordinate conversion, assembly identity or source versions; do not change research thresholds to make numbers agree.

For UI verification on a machine allowing browsers and local ports, install developer-only Playwright and its Chromium, then run `python3 genome_map/tests/browser_smoke.py` (or pass `--chromium /path/to/chromium`). It checks actual file:// ZIP and folder selection plus static HTTP, coordinate navigation, a chunk boundary, exact gene search, comparison, BED download and a narrow layout.

Actual whole-genome performance and release size must be measured before scientific distribution. Browser cache is bounded but dense chunks and per-family profile file counts can still be substantial. ZIP32 guards reject very large releases; use extracted-directory distribution until a larger-package format is validated. Retain real inputs/generated output outside Git; only source, docs and test generators belong in commits.
