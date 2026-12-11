# Test release on Ubuntu Apache: https://gmap.bioset.org/explorer/

Application: Kmeromics Explorer 0.2.0-preview. Release tag:
`explorer-preview-0.2.0-apache-20261211`, on `explorer-phase2`.

This runbook is for the owner to execute on the existing Ubuntu Apache host.
No production deployment has been performed from the development environment.
Only application assets are packaged: no genome build, scientific SQLite copy,
reference re-encoding or annotation changes. The core stays pinned to `b42e491`.
The working Genome Browser, its document root and its published data stay intact.

## 1. Obtain the application

Two routes are supported. The provided prebuilt ZIP is ready for offline use;
the all-server route below downloads the immutable source tag and creates the
same application layout with a small Python asset-bundling step. That step does
not compile the core and never invokes a genome builder. No Node/npm is needed.
Ubuntu needs Git, Python 3.10+ and standard command-line tools. Run as the normal
server administrator; if already root, omit `sudo` where shown.

### A. Prebuilt ZIP transfer

Download the release ZIP and its SHA-256 sidecar from the delivery message to
your workstation. Verify it there, then copy both to the server using your
existing SSH login/host (the web hostname need not be the SSH endpoint):

```sh
sha256sum -c kmeromics-explorer-0.2.0-apache-20261211.zip.sha256
scp kmeromics-explorer-0.2.0-apache-20261211.zip \
    kmeromics-explorer-0.2.0-apache-20261211.zip.sha256 \
    YOUR_EXISTING_SSH_LOGIN:/tmp/
```

On the server:

```sh
mkdir -p /root/projects/kmeromics-map-releases/explorer-application
cd /root/projects/kmeromics-map-releases/explorer-application
# Copy, rather than delete, the transferred files.
cp /tmp/kmeromics-explorer-0.2.0-apache-20261211.zip .
cp /tmp/kmeromics-explorer-0.2.0-apache-20261211.zip.sha256 .
sha256sum -c kmeromics-explorer-0.2.0-apache-20261211.zip.sha256
```

The chat file link is not a public `wget` download endpoint. No GitHub Release
asset URL is invented; use SCP or the fully server-side Git route below.

### B. Download and package entirely on the server

Use a new checkout, leaving `/root/projects/genome-browser/` on its existing
branch. Abort if the chosen new directory/output already exists; use a new
versioned name rather than overwrite it:

```sh
EXPLORER_SOURCE=/root/projects/genome-browser-explorer-apache-20261211
test ! -e "$EXPLORER_SOURCE" || exit 1
git clone --depth 1 --branch explorer-preview-0.2.0-apache-20261211 \
  https://github.com/bioset-org/genome-browser.git "$EXPLORER_SOURCE"
git -C "$EXPLORER_SOURCE" rev-parse HEAD

mkdir -p /root/projects/kmeromics-map-releases/explorer-application
cd /root/projects/kmeromics-map-releases/explorer-application
python3 "$EXPLORER_SOURCE/explorer/tools/package.py" \
  --output "$PWD/kmeromics-explorer-0.2.0-apache-20261211.zip"
sha256sum kmeromics-explorer-0.2.0-apache-20261211.zip \
  > kmeromics-explorer-0.2.0-apache-20261211.zip.sha256
```

Record the printed full Git commit and compare it with the delivered VERSION.json.
A freshly generated ZIP can differ in archive metadata/hash between machines;
its internal file checksums and pinned source/core identity are independently
checked. Use its own computed archive SHA-256 in the staging command.

## 2. Unpack the installer and stage a verified release

Continue in the release-download directory from section 1 (either route):

```sh
EXPLORER_ARCHIVE="$PWD/kmeromics-explorer-0.2.0-apache-20261211.zip"
EXPLORER_SHA=$(sha256sum "$EXPLORER_ARCHIVE" | cut -d ' ' -f 1)
EXPLORER_UNPACK="$PWD/unpacked-apache-20261211"
test ! -e "$EXPLORER_UNPACK" || exit 1
python3 -m zipfile -e "$EXPLORER_ARCHIVE" "$EXPLORER_UNPACK"
EXPLORER_APP="$EXPLORER_UNPACK/kmeromics-explorer"
(cd "$EXPLORER_APP" && sha256sum -c SHA256SUMS)
python3 -m json.tool "$EXPLORER_APP/VERSION.json"
EXPLORER_COMMIT=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["source_commit"])' "$EXPLORER_APP/VERSION.json")
EXPLORER_VERSION="0.2.0-preview-$EXPLORER_COMMIT"

sudo python3 "$EXPLORER_APP/deployment/release.py" stage \
  --archive "$EXPLORER_ARCHIVE" --sha256 "$EXPLORER_SHA" \
  --version "$EXPLORER_VERSION" --expect-commit "$EXPLORER_COMMIT"
```

The tool rechecks the ZIP SHA, every published file and required assets. It
rejects unsafe/duplicate archive paths, dirty source releases, unexpected commit,
large/non-application archives and an already existing release. Unpublished
staging is cleaned on failure. Files are mode 0644, directories 0755 for Apache.
The final release appears only after validation; no current version is changed
by `stage`. It needs roughly a few MB, not genome-map workspace.

Layout (VERSION is the value of EXPLORER_VERSION):

```text
/srv/kmeromics-explorer/
  releases/VERSION/
    explorer/index.html
    explorer/build/worker-bundle.js
    explorer/build/map.html
    browser/                         # private bundled Browser assets
    deployment/apache-explorer.conf
    deployment/release.py
    docs/
    LICENSE
    VERSION.json
    SHA256SUMS
  current -> releases/VERSION         # created at activation
  previous -> releases/OLD_VERSION    # created on a later version switch
```

All generated archives/releases stay outside Git. The research repository is
not read or written by deployment.

## 3. Identify the actual existing HTTPS virtual host

```sh
sudo apache2ctl -S
sudo apache2ctl -M
curl -fsS https://gmap.bioset.org/ -o /tmp/gmap-before-explorer.html
sha256sum /tmp/gmap-before-explorer.html
```

Identify the **existing gmap.bioset.org port-443 virtual host file** from `-S`.
Its filename is host-specific and cannot be safely guessed. Review its existing
Alias/Redirect/Rewrite rules and confirm `/explorer` is unused. Keep its TLS,
DocumentRoot, Genome Browser/data routes and current authentication unchanged.
This runbook configures the new application as publicly readable static assets;
if the host requires authentication, retain that policy for the preview as well.

Install only the new include file:

```sh
sudo install -m 0644 "$EXPLORER_APP/deployment/apache-explorer.conf" \
  /etc/apache2/explorer-preview.conf
```

Back up the identified vhost file and edit it with `sudoedit`. Add exactly this
line **inside that existing HTTPS `<VirtualHost ...:443>` block**:

```apache
Include /etc/apache2/explorer-preview.conf
```

Do not create a replacement virtual host, alter DocumentRoot, use `a2enconf`
to apply this include globally, or change the HTTP-to-HTTPS redirect. Check
whether a catch-all RewriteRule or `ProxyPass /` intercepts the prefix: the
normal Alias must be reachable. Do not blindly rewrite existing routing; if
checks reveal such a conflict, inspect that host's actual rule order first.

The supplied include is:

```apache
RedirectMatch 302 ^/explorer$ /explorer/
RedirectMatch 302 ^/explorer/$ /explorer/explorer/index.html
Alias /explorer/ /srv/kmeromics-explorer/current/
<Directory /srv/kmeromics-explorer/>
    Options -Indexes -ExecCGI -Includes +FollowSymLinks
    AllowOverride None
    DirectoryIndex index.html
    Require all granted
    <IfModule mod_headers.c>
        Header set Cache-Control "no-cache, must-revalidate"
    </IfModule>
</Directory>
```

`Require all granted` is scoped to the new application-only tree, never research
files. If inherited Directory authentication applies, adapt this new Directory
policy to retain it rather than inadvertently replace it. No CGI/PHP, API,
proxy backend, new listening port or system service is needed. The optional
Cache-Control header is scoped to Explorer; it does not unset security headers.
Keep the existing MIME mappings for JS/CSS. Blob Workers, WASM compilation and
same-origin map iframes must be permitted by any existing CSP/frame policy.
No COOP/COEP or global header change is required by this release.

The double segment `/explorer/explorer/index.html` preserves the sibling asset
layout without modifying the app. `/explorer/` is the friendly redirect. The
auxiliary map uses `/explorer/browser/`, never the live site's `/browser/`.

## 4. First activation and Apache check

```sh
sudo python3 "$EXPLORER_APP/deployment/release.py" activate "$EXPLORER_VERSION"
sudo python3 "$EXPLORER_APP/deployment/release.py" status
sudo apache2ctl configtest
```

Continue only on `Syntax OK`. If configuration validation fails, fix/remove
only the new Include line and validate again; Apache has not yet been reloaded.
Once it passes:

```sh
sudo systemctl reload apache2
```

This is a graceful reload of the existing service, not a restart and not a
scientific-process action. The release tool itself never edits/reloads Apache.

## 5. HTTP and browser verification

```sh
curl -fsSI https://gmap.bioset.org/explorer/
curl -fsSI https://gmap.bioset.org/explorer/explorer/index.html
curl -fsSI https://gmap.bioset.org/explorer/explorer/build/worker-bundle.js
curl -fsSI https://gmap.bioset.org/explorer/browser/js/profiles.js
curl -fsSI https://gmap.bioset.org/explorer/explorer/build/map.html
curl -fsS https://gmap.bioset.org/explorer/VERSION.json | python3 -m json.tool
curl -fsS https://gmap.bioset.org/ -o /tmp/gmap-after-explorer.html
cmp /tmp/gmap-before-explorer.html /tmp/gmap-after-explorer.html
```

Expect `/explorer/` to return 302 to the nested HTML entry, the assets to return
200, and the original static Browser HTML to remain byte-identical. Inspect
JS/CSS MIME types, rather than accepting an HTML fallback with status 200. If
the original homepage is dynamic, compare its actual Browser version/resources
instead of assuming a content hash will remain stable.

Open **https://gmap.bioset.org/explorer/**:

1. Click **Load synthetic example**; confirm it is labeled synthetic.
2. Calculate a k4 spectrum and selected-word distribution, then search ACGT.
3. Open Genome Map; confirm map assets stay inside `/explorer/` and no JS errors.
4. Verify TSV/FASTA export and metadata. Check the page on a phone.
5. Open the original **https://gmap.bioset.org/** in another tab and confirm its
   normal Genome Browser dataset, tracks and navigation are unchanged.

Next select an existing compatible Compact Schema 2 folder/STORE ZIP locally,
or enter the **already published, verified absolute package URL**. No package
path is guessed or moved by this runbook. Verify dataset identity/scope before
analysis; start with one small known available region and k4. The published
reference/annotations and scientific classification remain unchanged. Range
requests or the original bounded part fallback are used as before. Do not run a
full genome build, full coordinate index or heavy benchmark for this smoke test.

If a request fails, inspect its actual HTTP status and the existing Apache error
log. Do not disable authentication/CSP globally or change working Browser routes
as a blind fix. The standalone ZIP remains an independent fallback.

## 6. Update without overwriting a release

Obtain a new application ZIP and its trusted hash using a new versioned download
path. Use the new release's `deployment/release.py`; do not overwrite an existing
release directory. The following commands assume EXPLORER_NEW_ARCHIVE,
EXPLORER_NEW_SHA, EXPLORER_NEW_COMMIT and EXPLORER_NEW_VERSION have been set to the
new delivered values, and EXPLORER_NEW_TOOL is its checksum-verified release.py:

```sh
sudo python3 "$EXPLORER_NEW_TOOL" stage \
  --archive "$EXPLORER_NEW_ARCHIVE" --sha256 "$EXPLORER_NEW_SHA" \
  --version "$EXPLORER_NEW_VERSION" --expect-commit "$EXPLORER_NEW_COMMIT"
sudo python3 "$EXPLORER_NEW_TOOL" status
sudo python3 "$EXPLORER_NEW_TOOL" activate "$EXPLORER_NEW_VERSION"
sudo python3 "$EXPLORER_NEW_TOOL" status
```

`activate` revalidates the target release, records the old `current` in
`previous` and atomically replaces only the `current` symlink. Operations are
serialized with a file lock; existing releases are immutable. No Apache reload
is needed for an application-only symlink switch. Repeat section 5 and force
reload an already open Explorer tab: an old tab may retain its loaded JS until
refreshed. Genome packages are independently versioned and never switched here.

## 7. Rollback

Keep the initially checksum-verified tool in the download directory, so rollback
does not depend on importing Python code from a failed new app:

```sh
sudo python3 "$EXPLORER_APP/deployment/release.py" status
sudo python3 "$EXPLORER_APP/deployment/release.py" rollback
sudo python3 "$EXPLORER_APP/deployment/release.py" status
curl -fsS https://gmap.bioset.org/explorer/VERSION.json | python3 -m json.tool
```

Rollback verifies `previous` and atomically makes it current. The failed current
becomes previous, so both remain available for diagnosis. Reload the browser and
repeat smoke checks. Before any update there is no previous release; rollback
then correctly refuses rather than guessing a target. A known version can also
be restored explicitly with `activate VERSION`.

For a failed *first* deployment, remove only the new Include line from the HTTPS
vhost, run `apache2ctl configtest`, then gracefully reload Apache. Do not delete
application releases during investigation or touch the working Browser/data.
Old releases are retained; there is no automatic pruning or research-data deletion.

## Validation boundary

The development environment tests release checksums, staging rejection/cleanup,
permissions, atomic activation, update and rollback, and the namespace paths.
An isolated Apache smoke test, where available, uses only artificial old-site
content and the application; it is not a test of the production vhost/TLS or
real ATH/ALY performance. The owner must run the production checks above after
installing the include. No production-server connection or genome build is
performed by packaging.

### Measured development verification

The isolated check passed with Apache **2.4.71 (Debian)** and Chromium
**151.0.7922.34**. It verified configtest, namespace redirects, original-site
sentinel preservation, JS MIME, scoped no-cache headers, byte ranges, real WASM
synthetic spectrum, auxiliary map and stage/update/rollback. Unit tests also
reject corrupt/unsafe archives, unexpected commits and overwriting releases,
and check public-asset permissions under a restrictive 0077 process umask. This
is compatible Apache 2.4 configuration evidence, not a remote Ubuntu/TLS check.

Reproduce on a development workstation (do not start the isolated root-user
Apache process on the production host):

```sh
python3 -m unittest discover -s explorer/tests -p test_release.py -v
# Requires a non-root user, Apache modules, Playwright and Chromium locally:
python3 explorer/tests/apache_smoke.py --archive /path/to/application-release.zip \
  --report /tmp/explorer-apache-smoke.json
```
