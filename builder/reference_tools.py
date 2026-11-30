#!/usr/bin/env python3
"""Materialize standard UCSC twoBit from sole-copy byte parts on request."""
import argparse
import json
from pathlib import Path
import shutil
import struct

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('map',type=Path);p.add_argument('species');p.add_argument('output',type=Path);a=p.parse_args()
    m=json.loads((a.map/'manifest.json').read_text());d=m['references'][a.species]
    if a.output.exists():raise SystemExit('Output already exists')
    if a.output.resolve().is_relative_to(Path('/root/projects/kmeromics')):raise SystemExit('Research source repository is read-only')
    with a.output.open('wb') as out:
        for part in sorted((a.map/d['parts']).glob('*.part')):
            with part.open('rb') as f:shutil.copyfileobj(f,out,1024*1024)
    with a.output.open('rb') as f:
        if struct.unpack('>I',f.read(4))[0]!=0x1a412743:raise SystemExit('Invalid twoBit signature')
    if a.output.stat().st_size!=d['size']:raise SystemExit('Materialized length mismatch')
    print(f'Wrote standard UCSC twoBit: {a.output}')
