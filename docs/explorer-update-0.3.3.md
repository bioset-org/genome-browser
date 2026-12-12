# Owner-run update and rollback: 0.3.3-preview

No deployment has been performed. The existing Apache `/explorer/` alias and
`/srv/kmeromics-explorer/current` release structure are reused. Do not touch the
Genome Browser document root or rebuild genome packages. Keep the same scheme,
host and port so IndexedDB/OPFS data stay on the same origin. Do not clear browser
site data; doing so deletes the local library.

## Download and prepare

Use a separate immutable-tag checkout, not the production/research checkout:

```sh
set -eu
EXPLORER_TAG=0.3.3-preview
EXPLORER_SOURCE=/root/projects/genome-browser-explorer-0.3.3
EXPLORER_RELEASES=/root/projects/kmeromics-map-releases/explorer-application
test ! -e "$EXPLORER_SOURCE"
git clone --depth 1 --branch "$EXPLORER_TAG" \
  https://github.com/bioset-org/genome-browser.git "$EXPLORER_SOURCE"
git -C "$EXPLORER_SOURCE" rev-parse HEAD
mkdir -p "$EXPLORER_RELEASES"
python3 "$EXPLORER_SOURCE/explorer/tools/package.py" \
  --output "$EXPLORER_RELEASES/kmeromics-explorer-0.3.3-preview.zip"
cd "$EXPLORER_RELEASES"
sha256sum kmeromics-explorer-0.3.3-preview.zip \
  > kmeromics-explorer-0.3.3-preview.zip.sha256
sha256sum -c kmeromics-explorer-0.3.3-preview.zip.sha256
```

Alternatively copy the delivered ZIP and SHA-256 sidecar here with your existing
SCP connection and verify them. A source-built ZIP may have different ZIP entry
metadata and archive SHA; its source commit and internal file checksums must match
the selected tag. No public GitHub Release download URL is assumed.

Stage only (checksum verification, safe extraction, no activation):

```sh
EXPLORER_ARCHIVE="$EXPLORER_RELEASES/kmeromics-explorer-0.3.3-preview.zip"
EXPLORER_SHA=$(sha256sum "$EXPLORER_ARCHIVE" | cut -d' ' -f1)
sudo python3 "$EXPLORER_SOURCE/explorer/deploy/release.py" \
  --root /srv/kmeromics-explorer stage \
  --archive "$EXPLORER_ARCHIVE" --sha256 "$EXPLORER_SHA" \
  --version 0.3.3-preview \
  --expect-commit "$(git -C "$EXPLORER_SOURCE" rev-parse HEAD)"
sudo python3 "$EXPLORER_SOURCE/explorer/deploy/release.py" \
  --root /srv/kmeromics-explorer status
```

Stage refuses an existing release name. It does not configure/restart Apache.
Inspect `VERSION.json` and the printed release paths before activation.

## Activate after review

```sh
sudo python3 "$EXPLORER_SOURCE/explorer/deploy/release.py" \
  --root /srv/kmeromics-explorer activate 0.3.3-preview
curl --fail --silent --show-error https://gmap.bioset.org/explorer/ -o /tmp/explorer-0.3.3.html
curl --fail --silent --show-error https://gmap.bioset.org/explorer/js/common.js \
  | python3 -c 'import sys; s=sys.stdin.read(); assert "0.3.3-preview" in s; print("Application version confirmed")'
curl --fail --silent --show-error https://gmap.bioset.org/explorer/build/worker-bundle.js -o /dev/null
```

Reload Explorer online after activation so the application-only service-worker
cache can update. Close old Explorer tabs and reopen if the old version remains
active. Do not clear storage or unregister/delete user databases. Run the synthetic
example first, then open an existing local genome and perform the Android checklist.
No source DNA or annotations are sent to Apache.

## Rollback

```sh
sudo python3 "$EXPLORER_SOURCE/explorer/deploy/release.py" \
  --root /srv/kmeromics-explorer rollback
sudo python3 "$EXPLORER_SOURCE/explorer/deploy/release.py" \
  --root /srv/kmeromics-explorer status
```

Keep both release directories and reload online to refresh cached application assets.
Rollback changes application assets only. Existing sequence/annotation formats and
fingerprints are unchanged, so FASTA does not require reimport. Rollback to 0.3.2 preserves Feature strand and local annotations.

## Galaxy A52 check

1. Reopen your existing TAIR10.1 entry in My genomes. Confirm version 0.3.3-preview.
2. Select the five nuclear references and leave Structural filters at ALL.
   Set k to 1 and select A, C, G, T. In Element Statistics choose individual
   objects and gene. Keep pseudogenes separate.
3. Run Feature strand and then reference forward. Record elapsed times and
   export the technical metadata for each. Repeat after reloading and reopening
   the local genome to avoid cached results. Compare totals with the report for
   the same source annotation. Repeat with your original selection if different.
4. Check cancellation during a run, then rerun. Confirm progress ends, the
   local genome still opens and completed results are unchanged. No new FASTA
   import is required. Report any time spent after progress reaches 100%.
