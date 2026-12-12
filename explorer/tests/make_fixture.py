#!/usr/bin/env python3
"""Small synthetic Compact Schema 2 fixture; never invokes a scientific full build."""
import contextlib,io,json,sys,zipfile,importlib.util
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2];sys.path.insert(0,str(ROOT/'tests'))
from test_real_integration import fixture
out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True);cfg=fixture(out/'inputs');f=out/'inputs/ATH.fa';text=f.read_text();f.write_text(text.replace('A'*20,'acgtRYSWKMBDHVNnacgt',1))
# Explicit directions in this synthetic fixture exercise oriented Compact sources.
for species,strand in [('ATH','+'),('ALY','-')]:
 p=out/'inputs'/f'{species}-gene.tsv';rows=p.read_text().splitlines();p.write_text('\n'.join(row+'\t'+('orientation' if i==0 else strand)for i,row in enumerate(rows))+'\n')
spec=importlib.util.spec_from_file_location('explorer_fixture_compact',ROOT/'builder/compact.py');compact=importlib.util.module_from_spec(spec);spec.loader.exec_module(compact)
with contextlib.redirect_stdout(io.StringIO()):result=compact.build(out/'inputs/config.json',out/'map',regions={'ATH':{'NC_test.1':[(0,100000)]},'ALY':{'CALY_test.1':[(0,100000)],'CALY_extra.1':[(0,6)]}})
assert not result['full_build_started']
with zipfile.ZipFile(out/'map.zip','w',compression=zipfile.ZIP_STORED) as z:
 for p in sorted((out/'map').rglob('*')):
  if p.is_file():z.write(p,'map/'+str(p.relative_to(out/'map')))
print(json.dumps(dict(path=str(out),synthetic=True,schema='2.0.0',files=sum(p.is_file() for p in (out/'map').rglob('*')))))
