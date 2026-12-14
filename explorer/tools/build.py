#!/usr/bin/env python3
"""Bundle local Worker assets for HTTP/file://; keep the existing browser untouched."""
from pathlib import Path
import hashlib,json
root=Path(__file__).resolve().parents[2];app=root/'explorer';out=app/'build';out.mkdir(exist_ok=True)
vendor=app/'vendor/core-0.1.0';manifest=json.loads((vendor/'manifest.json').read_text())
for name,row in manifest['files'].items():
 if hashlib.sha256((vendor/name).read_bytes()).hexdigest()!=row['sha256']:raise SystemExit('Core artifact checksum mismatch: '+name)
parts=['var window=globalThis;']
for file,name in [('scalar.js','KmeromicsScalar'),('simd.js','KmeromicsSIMD')]:parts.extend([(vendor/file).read_text(),f'globalThis.{name}=KmeromicsCore;'])
parts.append((vendor/'adapter.js').read_text())
for path in ['browser/js/profiles.js','browser/js/sequence.js','browser/js/catalog.js','browser/js/compact.js','browser/js/data.js','explorer/js/common.js','explorer/js/hash.js','explorer/js/sources.js','explorer/js/library.js','explorer/js/annotations.js','explorer/js/annotation-quality.js','explorer/js/local-annotations.js','explorer/js/engine.js','explorer/js/advanced.js','explorer/js/feature-strand.js','explorer/js/export.js','explorer/js/views.js','explorer/js/elements.js','explorer/js/samples.js','explorer/js/sample-spectrum.js','explorer/js/spectrum-order.js','explorer/js/refseq.js','explorer/js/worker.js']:
 p=root/path
 if p.exists():parts.append(p.read_text())
(out/'worker-bundle.js').write_text('globalThis.ExplorerWorkerSource='+json.dumps('\n'.join(parts))+';\n')
html=(root/'browser/index.html').read_text().replace('<head>','<head><base href="../../browser/">').replace('</body>','<script src="../explorer/js/map-bridge.js"></script></body>')
(out/'map.html').write_text(html)
print(out)

# A second entry point shares the original import and analysis controls.
v2=(app/'index.html').read_text().replace('<title>Kmeromics Explorer</title>', '<title>KMeromics v2</title>\n    <link rel="stylesheet" href="css/v2.css" /><link rel="stylesheet" href="css/charts.css" />').replace('<body>', '<body class="v2">').replace('<script src="js/app.js"></script>', '<script src="js/app.js"></script>\n    <script src="js/samples.js"></script>\n    <script src="js/charts.js"></script>\n    <script src="js/refseq.js"></script>\n    <script src="js/v2.js"></script>')
# Version static requests when the same origin previously served classic assets.
# Query strings preserve relative paths and are ignored by the offline cache.
import re
v2=re.sub(r'(src|href)="([.\w/-]+\.(?:js|css))"', lambda m:
          m[1]+'="'+m[2]+'?v='+hashlib.sha256((app/m[2]).read_bytes()).hexdigest()[:12]+'"',v2)
(app/'v2.html').write_text(v2)
assets=['index.html','v2.html','service-worker.js','build/offline-assets.js']
for directory in ['css','js','build']:
 assets.extend(str(p.relative_to(app)) for p in (app/directory).rglob('*') if p.is_file() and p.name!='offline-assets.js')
assets.extend('../'+str(p.relative_to(root)) for p in (root/'browser').rglob('*') if p.is_file())
fingerprint=hashlib.sha256(''.join(hashlib.sha256((app/path).read_bytes()).hexdigest() for path in sorted(set(assets)) if path!='build/offline-assets.js').encode()).hexdigest()[:20]
(out/'offline-assets.js').write_text('self.EXPLORER_BUILD='+json.dumps(fingerprint)+';self.EXPLORER_ASSETS='+json.dumps(sorted(set(assets)))+';\n')
