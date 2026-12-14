#!/usr/bin/env python3
"""Build an application-only offline ZIP. Scientific packages remain external."""
import argparse
import hashlib
import json
import subprocess
import sys
import re
import zipfile
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--output', type=Path, required=True)
a = p.parse_args()
out = a.output.resolve()
if out.is_relative_to(ROOT):
    p.error('Keep generated releases outside the Git checkout')
if out.exists():
    p.error('Output already exists; choose a new versioned archive path')
subprocess.run([sys.executable, str(ROOT/'explorer/tools/build.py')], check=True)
paths = []
for directory in ['browser', 'explorer/css', 'explorer/js', 'explorer/vendor', 'explorer/build', 'docs/measurements']:
    paths.extend(f for f in (ROOT/directory).rglob('*') if f.is_file())
paths.extend(ROOT/n for n in ['LICENSE', 'explorer/v2.html', 'docs/kmeromics-v2-phase1.md','docs/kmeromics-v2-sample-kmers.md','docs/kmeromics-v2-phase2.2.md','docs/kmeromics-v2-phase2.3.md','docs/kmeromics-v2-phase3.1.md','docs/kmeromics-v2-phase3.2.md', 'explorer/index.html', 'explorer/service-worker.js', 'explorer/README.md', 'docs/kmeromics-explorer-phase2.md', 'docs/explorer-preview.md', 'docs/explorer-apache-deployment.md', 'docs/kmeromics-explorer-phase2e.md', 'docs/kmeromics-explorer-0.2.2.md', 'docs/kmeromics-explorer-0.3.0.md', 'docs/kmeromics-local-storage.md', 'docs/android-test-0.3.0.md', 'docs/kmeromics-explorer-0.3.1.md', 'docs/android-test-0.3.1.md', 'docs/explorer-update-0.3.1.md', 'docs/kmeromics-explorer-0.3.2.md', 'docs/explorer-update-0.3.2.md', 'docs/android-test-0.3.2.md', 'docs/kmeromics-explorer-0.3.3.md', 'docs/explorer-update-0.3.3.md'])
deploy = sorted((ROOT/'explorer/deploy').glob('*'))
paths.extend(f for f in deploy if f.is_file() and f.suffix in {'.py','.conf'})
def archive_name(f):
    return 'deployment/'+f.name if f.parent==ROOT/'explorer/deploy' else str(f.relative_to(ROOT))
checks = {archive_name(f):hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(paths)}
version = dict(application='Kmeromics Explorer',version='kmeromics-v2-phase3.2',entrypoint='explorer/v2.html',explorer_version=re.search(r'E.VERSION\s*=\s*[\"\']([^\"\']+)',(ROOT/'explorer/js/common.js').read_text()).group(1),source_commit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),core=json.loads((ROOT/'explorer/vendor/core-0.1.0/manifest.json').read_text()),source_dirty=bool(subprocess.check_output(['git','status','--porcelain'],cwd=ROOT,text=True).strip()),contains_scientific_data=False)
extras={
    'VERSION.json':json.dumps(version,indent=2)+'\n',
    'START-HERE.txt':'Extract this archive, then open explorer/v2.html for KMeromics v2. Classic Explorer remains at explorer/index.html. No server is required. Select your existing Compact Schema 2 package ZIP/folder or FASTA. No genome data are included. See explorer/README.md and docs/kmeromics-explorer-phase2.md. The original Genome Browser remains at browser/index.html.\n',
}
checks.update({name:hashlib.sha256(value.encode()).hexdigest() for name,value in extras.items()})
out.parent.mkdir(parents=True,exist_ok=True)
with zipfile.ZipFile(out,'w',compression=zipfile.ZIP_DEFLATED,compresslevel=9) as z:
    for f in sorted(paths):
        z.write(f,'kmeromics-explorer/'+archive_name(f))
    for name,value in extras.items():
        z.writestr('kmeromics-explorer/'+name,value)
    z.writestr('kmeromics-explorer/SHA256SUMS',''.join(f'{h}  {n}\n' for n,h in sorted(checks.items())))
print(json.dumps(dict(archive=str(out),bytes=out.stat().st_size,sha256=hashlib.sha256(out.read_bytes()).hexdigest(),files=len(paths),scientific_data_included=False),indent=2))
