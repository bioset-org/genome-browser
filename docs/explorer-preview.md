# Kmeromics Explorer: alternative preview and isolated server deployment

Status: instructions only, 2026-12-11. Nothing in this guide has been deployed
on the research/public server. Main and the published Genome Browser stay intact.
The owner reported `401 Sign in required` from the authenticated Cloud preview.
The methods below do not depend on that preview's authentication. No platform
login settings, cookies or access controls need to be changed.

## 1. Recommended immediate preview: extracted application ZIP

Use the existing application release `kmeromics-explorer-0.2.0-preview.zip`:

- Application commit: `7b4540f69962d3bc71e8aac731d791437af011f9`.
- Size: 235,648 bytes.
- SHA-256: `e18424569fd199d9546cedb7e274d89cfe86d7500037ccfc49eb62680fce8ff9`.
- Core: `b42e491c6ea5d5abb6420c0087ac6297c87610b4`, version 0.1.0.
- No scientific genomes or annotations are included.

Extract the entire ZIP, preserving its directory structure. Open
`kmeromics-explorer/explorer/index.html` in a modern desktop Chromium browser.
Do not open the HTML inside the ZIP without extraction. Click **Load synthetic
example** to try the interface, or choose a local Compact Schema 2 package/FASTA.
No server, login or Python runtime is required for this file-mode route.
The application ZIP is extracted; an existing genome package ZIP can be selected
from the application using **Open package ZIP**.

If downloads from the chat are unavailable, obtain exactly the same application
source through GitHub on your own computer (Git and Python are build tools only):

```sh
git clone --branch explorer-phase2 https://github.com/bioset-org/genome-browser.git genome-browser-preview
git -C genome-browser-preview switch --detach 7b4540f69962d3bc71e8aac731d791437af011f9
cd genome-browser-preview
python3 explorer/tools/build.py
# Now open explorer/index.html directly in the browser.
```

On Windows, use `py -3` instead of `python3` if appropriate for your installation.
No npm installation or compilation of the core is needed; pinned WASM artifacts
are already in the repository. A newly regenerated archive can differ in ZIP
metadata/hash; verify its own SHA256SUMS and VERSION.json rather than assigning
it the historical archive hash above.

## 2. Local HTTP preview on your own computer

This is useful when the browser/OS restricts opening local HTML, or when testing
normal HTTP loading. From the directory containing **both** `explorer/` and
`browser/`, run:

```sh
# Linux/macOS; use another free port if 8765 is already occupied.
python3 -m http.server 8765 --bind 127.0.0.1
```

Windows PowerShell equivalent:

```powershell
py -3 -m http.server 8765 --bind 127.0.0.1
```

Open `http://127.0.0.1:8765/explorer/index.html` **on that same computer**.
The loopback-only binding is intentional; stop with Ctrl+C. No Cloud proxy or
platform sign-in is involved. Local FASTA and annotation content stays on the
device. This is a preview server, not the production hosting recommendation.

## 3. Future server layout, entirely under /explorer/

All commands in sections 3–7 are a deployment plan for later execution by the
owner after deployment approval. They have not been run on the server. They do
not modify research data or build genome maps, and require no application backend.
Choose the section matching the server's actual web server; do not install or
replace a web server just for this application.

Keep a private application copy of the original Browser assets:

```text
/srv/kmeromics-explorer/
  releases/
    7b4540f/
      application/
        browser/                # private assets, not the live site
        explorer/
          index.html
          css/
          js/
          build/worker-bundle.js
          build/map.html
          vendor/
        docs/
        LICENSE
        VERSION.json
        SHA256SUMS
  current -> releases/7b4540f/application
```

Public URL mapping:

```text
/explorer/                          -> redirect to /explorer/explorer/index.html
/explorer/explorer/index.html       -> current/explorer/index.html
/explorer/explorer/build/map.html   -> current/explorer/build/map.html
/explorer/browser/...               -> current/browser/...
```

The repeated `explorer` segment in the entry URL is deliberate: it preserves the
unmodified application's sibling directory layout. The friendly `/explorer/`
entry point redirects to it. In particular, `../browser/...` from the application
and `../../browser/` from its map shell resolve **inside `/explorer/`**, not to the
live site's `/browser/`. Do not copy only `explorer/` into the document root or
alias it alone to `/explorer/`; that breaks the auxiliary map/resource isolation.
No application code or core algorithms need to change for this arrangement.

## 4. Prepare a release without changing the working checkout

If the existing application ZIP is already on the server, skip the worktree and
packaging commands and use that verified ZIP. Otherwise, prepare a separate
worktree from the pinned application commit. These are lightweight asset
packaging operations, not a full/subset scientific map build or performance test:

```sh
git -C /root/projects/genome-browser fetch origin explorer-phase2
git -C /root/projects/genome-browser worktree add --detach \
  /root/projects/genome-browser-explorer-preview \
  7b4540f69962d3bc71e8aac731d791437af011f9

mkdir -p /root/projects/kmeromics-map-releases/explorer-preview
python3 /root/projects/genome-browser-explorer-preview/explorer/tools/package.py \
  --output /root/projects/kmeromics-map-releases/explorer-preview/explorer-7b4540f.zip
```

Use a new versioned path if that worktree or output already exists. The original
checkout's branch, scientific builder configuration and `/root/projects/kmeromics/`
are not changed. The published directory contains only packaged static assets,
never a Git checkout or the research directory. The web server must not serve
anything below `/root/projects/` directly.

Unpack and verify in a dedicated release directory:

```sh
EXPLORER_ARCHIVE=/root/projects/kmeromics-map-releases/explorer-preview/explorer-7b4540f.zip
EXPLORER_RELEASE=/srv/kmeromics-explorer/releases/7b4540f

# Abort if this versioned release path already exists; do not overwrite a release.
test ! -e "$EXPLORER_RELEASE" || exit 1
sudo install -d -m 0755 /srv/kmeromics-explorer/releases
sudo install -d -m 0755 "$EXPLORER_RELEASE"
# zipfile extraction creates a kmeromics-explorer wrapper directory.
sudo python3 -m zipfile -e "$EXPLORER_ARCHIVE" "$EXPLORER_RELEASE"
sudo mv "$EXPLORER_RELEASE/kmeromics-explorer" "$EXPLORER_RELEASE/application"
cd "$EXPLORER_RELEASE/application"
sha256sum -c SHA256SUMS
python3 -m json.tool VERSION.json
# Make this dedicated public application release readable by the web server.
# Do not apply this command to research data or any parent project directory.
sudo chmod -R a+rX "$EXPLORER_RELEASE"
```

For this extraction command the serving target is
`/srv/kmeromics-explorer/releases/7b4540f/application/` (the extra `application`
wrapper preserves the ZIP layout). Accordingly, for the **first deployment**, once
checks pass and approval is given:

```sh
# First deployment only: abort if current already exists, including a symlink.
test ! -e /srv/kmeromics-explorer/current && test ! -L /srv/kmeromics-explorer/current || exit 1
sudo ln -s releases/7b4540f/application /srv/kmeromics-explorer/current
```

Do not run the symlink/configuration/reload steps merely to prepare instructions.

## 5. Nginx example: additions to the existing HTTPS virtual host only

Inspect the actual virtual-host configuration and existing `/explorer` routes
first. If that prefix is already in use, resolve that conflict before deployment.
Keep all existing Genome Browser locations, document root, TLS, authentication,
package aliases and headers. Add these locations **inside the matching existing
server block**, not as a replacement configuration:

```nginx
location = /explorer {
    return 302 /explorer/;
}
location = /explorer/ {
    return 302 /explorer/explorer/index.html;
}
location ^~ /explorer/ {
    alias /srv/kmeromics-explorer/current/;
    autoindex off;
    expires -1;
}
```

Trailing slashes on the prefix and alias are significant. `expires -1` generates
no-cache response headers for revalidation while switching preview releases; it
does not replace inherited `add_header` security policies.
Keep the host's MIME mapping for `.js` and `.css`. The current release embeds
WASM in local JS and does not need a separate `.wasm` URL or COOP/COEP headers.
Native Nginx static delivery supports byte ranges without a backend.

Before a later approved reload:

```sh
sudo nginx -t
# Execute only after configuration review and deployment approval:
sudo systemctl reload nginx
```

Do not overwrite a whole configuration file, redirect the root URL, add a global
SPA fallback, or restart scientific processes. The `^~` prefix keeps existing
regex locations from taking over the isolated static asset subtree. Review
inherited headers/authentication: existing CSP must permit Blob Workers, same-origin
iframes and WASM compilation for this application; do not disable global security
headers or authentication to fix a preview. Existing frame policies must allow
the same-origin auxiliary map.

## 6. Apache 2.4 alternative

Use this only if Apache is the actual serving application. Add within the
existing virtual host, using its approved configuration mechanism:

```apache
RedirectMatch 302 ^/explorer$ /explorer/
RedirectMatch 302 ^/explorer/$ /explorer/explorer/index.html
Alias /explorer/ /srv/kmeromics-explorer/current/
<Directory /srv/kmeromics-explorer/>
    Options -Indexes +FollowSymLinks
    AllowOverride None
    Require all granted
</Directory>
```

Retain site-level authentication and review how the Directory authorization
interacts with it before activation; this example is for an intended publicly
readable application-only directory. Add preview-specific authentication if the
preview is to remain private. Do not relax access to research/data directories.
Run the distribution's configuration check (`apachectl configtest` or
`apache2ctl configtest`) before an approved graceful reload. Do not apply the
Nginx and Apache alternatives indiscriminately.

## 7. Data, smoke checks and rollback

Do not include or copy genome data just to preview the UI. **Load synthetic
example**, select a user's local package/FASTA, or enter the absolute URL of an
already published, validated Compact Schema 2 package. The exact existing package
URL must be verified on the server; no `/data/` route is assumed here. Package
source/version/scope remains unchanged. HTTP Range support is desirable; hosts
without Range need the existing bounded reference-part fallback. Do not alter
package formats, reference files or classifications for deployment.

After a later approved activation, replace `YOUR_BROWSER_HOST` below with the
actual HTTPS host. These are verification requests, not instructions to change
the existing root route:

```sh
curl -I https://YOUR_BROWSER_HOST/explorer/
curl -I https://YOUR_BROWSER_HOST/explorer/explorer/index.html
curl -I https://YOUR_BROWSER_HOST/explorer/explorer/build/worker-bundle.js
curl -I https://YOUR_BROWSER_HOST/explorer/browser/js/profiles.js
curl -I https://YOUR_BROWSER_HOST/explorer/explorer/build/map.html
```

Expected: entry redirects to the nested entry page; entry JS/CSS/map assets
return 200 with appropriate MIME types. Verify the original Genome Browser URL
still loads with its existing dataset/version and routes. In a browser:

1. Open `/explorer/`, load the explicitly labeled synthetic example.
2. Calculate a k4 spectrum, distribution and exact sequence search.
3. Open Genome Map and check its assets remain below `/explorer/`.
4. Select a local scientific package, inspect dataset identity and annotation scope.
5. Confirm no local sequence uploads and no external CDN requests; export a small
   TSV/FASTA and check metadata. Repeat on a phone if mobile access is needed.

For a future update, unpack/check a new version alongside the current release;
record the old symlink target and switch only `current` to the validated new
release atomically. Example, **after separate approval**, using a unique temporary
link name and a new existing release directory:

```sh
readlink /srv/kmeromics-explorer/current
sudo ln -s releases/NEW_VERSION/application /srv/kmeromics-explorer/current.next
sudo mv -Tf /srv/kmeromics-explorer/current.next /srv/kmeromics-explorer/current
```

If checks fail, use the same atomic mechanism with the recorded previous target.
Do not overwrite/delete previous releases during troubleshooting. On a failed
first deployment, remove only the newly added `/explorer` virtual-host locations,
validate configuration and reload; leave application files for investigation.
No existing Genome Browser files, scientific results or main branch need changing.

## 8. What has actually been checked here

The original application archive was previously verified after extraction:
37 file checksums passed, no HTTP requests were needed in file mode, and a
synthetic spectrum ran successfully. Existing Explorer tests also cover HTTP,
o-Range fallback, local ZIP/folder and the auxiliary map. This guide's namespace
layout is checked separately using a temporary local prefix and URL resolution.
The production host, its web-server configuration/authentication and a real
`/explorer/` activation have **not** been inspected or tested remotely.
