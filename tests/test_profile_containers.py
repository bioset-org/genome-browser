"""Lossless packing, index corruption, legacy reads and shared browser paths."""
import contextlib
import gzip
import io
import json
from pathlib import Path
import shutil
import struct
import subprocess
import tempfile
import unittest
from test_compact import compact, validate, fixture, ROOT

class Containers(unittest.TestCase):
 def test_rollover_lossless_indexes_and_allocation(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);m={'profiles':{'class':{'ATH':{'chr1':{'1000':list(range(600))}}}}};original={}
   for tile in range(600):
    path=root/f'profiles/class/ATH/chr1/1000/{tile}.bin.gz';path.parent.mkdir(parents=True,exist_ok=True)
    data=gzip.compress(struct.pack('<II',1,1000)+struct.pack('<IIQB',tile,1,20,1),mtime=0);path.write_bytes(data);original[tile]=data
   before=compact.storage_breakdown(root);r=compact.profiles.pack(root,m,1024);compact.profiles.validate_index(root,m)
   self.assertGreater(r['containers'],1);self.assertLess(r['containers'],600)
   for tile,data in original.items():self.assertEqual(data,compact.profiles.compressed(root,m,'class','ATH','chr1',1000,tile))
   compact.write(root/'manifest.json',m);after=compact.storage_breakdown(root)
   self.assertEqual(before['resolutions'],after['resolutions']);self.assertEqual(before['categories']['profiles'],after['categories']['profiles'])
   self.assertLess(after['allocated_categories']['profiles'],before['allocated_categories']['profiles'])
   m['profile_storage']['series']['class/ATH/chr1/1000'][0][2]+=1
   with self.assertRaises((ValueError,gzip.BadGzipFile)):compact.profiles.validate_index(root,m)

 def test_repack_existing_map_and_javascript_modes(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);fixture(root/'inputs')
   with contextlib.redirect_stdout(io.StringIO()):compact.build(root/'inputs/config.json',root/'map')
   m=json.loads((root/'map/manifest.json').read_text());storage=m['profile_storage']
   # Restore the legacy loose-tile representation to exercise server migration.
   for key,entries in storage['series'].items():
    sid,sp,ch,w=key.split('/')
    for tile,*_ in entries:
     data=compact.profiles.compressed(root/'map',m,sid,sp,ch,w,tile)
     p=root/f'map/profiles/{key}/{tile}.bin.gz';p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
   shutil.rmtree(root/'map/profiles/containers');del m['profile_storage'];compact.write(root/'map/manifest.json',m)
   with (root/'map/SHA256SUMS').open('w') as f:
    for p in sorted((root/'map').rglob('*')):
     if p.is_file() and p.name!='SHA256SUMS':f.write(f'{compact.base.digest(p)}  {p.relative_to(root/"map").as_posix()}\n')
   original=(root/'map/SHA256SUMS').read_bytes()
   self.assertTrue(validate.validate(root/'map',root/'inputs/config.json')['passed'])
   # Import by the CLI's path to exercise the same independent entry point.
   subprocess.run(['python3',str(ROOT/'builder/profile_containers.py'),str(root/'map'),str(root/'packed'),'--report',str(root/'packing.json')],check=True,stdout=subprocess.DEVNULL)
   self.assertEqual(original,(root/'map/SHA256SUMS').read_bytes())
   self.assertTrue(validate.validate(root/'packed',root/'inputs/config.json')['passed'])
   for path in (root/'map').rglob('*'):
    relative=path.relative_to(root/'map')
    if path.is_file() and relative.parts[0]!='profiles' and path.name not in ('manifest.json','SHA256SUMS','validation.json'):
     self.assertEqual(path.read_bytes(),(root/'packed'/relative).read_bytes())
   compact.base.package(root/'packed',root/'packed.zip')
   if shutil.which('node'):
    subprocess.run(['node',str(ROOT/'tests/test_compact_access.cjs'),str(root/'packed'),str(root/'packed.zip')],check=True)
   with self.assertRaises(ValueError):compact.profiles.repack(root/'map',root/'map/subdir',root/'report.json')
