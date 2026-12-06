> Current Compact Schema 2 full-build, independent validation and static deployment preparation commands: [FULL_BUILD.md](FULL_BUILD.md). Preparation does not deploy live.

> Historical v1 implementation notes. Compact v2 is the current production architecture; use COMPACT_FORMAT.md, STORAGE_AUDIT.md and REAL_BUILD_COMMANDS.md. Retired estimates and JSON production instructions below are not current build guidance.

# Rebuild and distribution

1. Obtain the exact reviewed input inventory and checksums listed in INPUT_DATA.md. Record configuration, producer commits, libraries, assembly headers/lengths and source license permissions.
2. Make a new config for a new dataset version. Preserve old packages as research snapshots; do not silently overwrite old scientific results.
3. Run `builder/build.py build CONFIG NEW_OUTPUT`. The builder stages output and only publishes the directory when all checks pass. It never modifies source inputs.
4. Run `validation/validate.py NEW_OUTPUT --report REPORT.json`. Investigate discrepancies against original per-layer union statistics. Correct import conventions or report research disagreements; never change class criteria to force agreement.
5. Run `builder/build.py package NEW_OUTPUT RELEASE.zip`. The ZIP contains browser application, required sequence, indexed intervals/profiles/search, manifest, dataset license/attribution, documentation, version data and SHA-256 inventories. Packaging is deterministic for unchanged inputs and source assets.
6. Verify archive integrity using the standard ZIP tools and check hashes after extraction. Open browser/index.html directly; use Open package ZIP or select browser/data. For HTTP, serve that same browser directory. Select a data package explicitly over file://; browsers forbid automatic fetching of adjacent JSON files.
7. Distribute large packages through GitHub Releases or an archival repository such as Zenodo. Do not add generated genomes, interval/profile packages, archives or temporary files to Git. The local .gitignore excludes standard build/output paths. For GitHub Pages publish the browser assets and suitably sized package files through a deployment artifact, not the source branch.

Static servers should supply JSON and JS MIME types and UTF-8 text, cache immutable versioned data strongly, and serve index.html with revalidation. The browser has no dynamic API and needs no rewrites. HTTP file loading supports AbortController; a cross-origin package host needs CORS. Avoid overwriting a version path underneath a running browser.

ZIP STORE / ZIP64 is deliberately used for library-free offline random access. Builder streams large archive entries and supports ZIP64. For archives above the offline central-directory limit (1,000,000 entries / 128 MiB metadata), distribute extracted directories. Multi-package sessions remain unimplemented. A single session can compare species when they share one manifest.

Before a real release, retain browser checks in both HTTP and direct file mode; test cold navigation, chunk crossings, sequence boundaries, search, worker fallback, rapid-navigation cancellation, exports, narrow screens and both comparison panels. Measure peak memory, per-chunk bytes, total file count, build duration, cold/warm p95 navigation and ordinary-laptop responsiveness on the actual datasets. Synthetic smoke timings do not establish whole-genome performance.
