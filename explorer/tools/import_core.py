#!/usr/bin/env python3
"""Import pinned release artifacts, never C algorithm sources."""
import argparse,hashlib,json,shutil,subprocess
from pathlib import Path
REV='b42e491c6ea5d5abb6420c0087ac6297c87610b4'
p=argparse.ArgumentParser();p.add_argument('checkout',type=Path);a=p.parse_args();root=Path(__file__).resolve().parents[1];src=a.checkout.resolve()
if subprocess.check_output(['git','rev-parse','HEAD'],cwd=src,text=True).strip()!=REV:raise SystemExit('Expected exact pinned core commit '+REV)
files={'scalar.js':'core/build/wasm/kmeromics.js','simd.js':'core/build/wasm-simd/kmeromics.js','adapter.js':'core/wasm/adapter.js','LICENSE':'core/LICENSE'};dest=root/'vendor/core-0.1.0';dest.mkdir(parents=True,exist_ok=True);checks={}
for name,path in files.items():
 data=(src/path).read_bytes();(dest/name).write_bytes(data);checks[name]=dict(sha256=hashlib.sha256(data).hexdigest(),bytes=len(data),upstream=path)
(dest/'manifest.json').write_text(json.dumps(dict(version='0.1.0',repository='bioset-org/kmeromics',commit=REV,toolchain='Emscripten 4.0.22, Release C17',files=checks),indent=2)+'\n')
print(dest)
