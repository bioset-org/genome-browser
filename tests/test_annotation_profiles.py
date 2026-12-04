"""Independent expected biological counts: isoforms, multipart IDs and unions."""
import contextlib
import io
import json
from pathlib import Path
import shutil
import struct
import gzip
import subprocess
import tempfile
import unittest
from test_compact import compact,validate,fixture,ROOT,load
annotation=load('annotation_profile_test',ROOT/'builder/annotation_profiles.py')

class BiologicalProfiles(unittest.TestCase):
 def test_identity_aware_extension_preserves_original_map(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);cfg=fixture(root/'inputs')
   rows=[]
   def add(a,b,kind,label,attributes=''):
    rows.append(f'ATH\tNC_test.1\t{a}\t{b}\t{kind}\tF01\t{label}\t{attributes}\t+')
   add(1000,2000,'gene','G1','ID=G1');add(1000,2000,'gene','G1','ID=G1');add(5000,5200,'gene','G2','ID=G2')
   add(60000,70000,'gene','G3','ID=G3')
   add(1000,2000,'mrna','tx1','ID=tx1;Parent=G1');add(1000,2000,'mrna','tx2','ID=tx2;Parent=G1')
   add(1100,1200,'exon','E1','ID=E1;Parent=tx1');add(1100,1200,'exon','E2','ID=E2;Parent=tx2');add(5100,5150,'exon','E3','ID=E3')
   add(1200,1500,'intron','tx1');add(1200,1500,'intron','tx2')
   add(1000,1100,'cds','C1','ID=C1');add(1900,2000,'cds','C1','ID=C1');add(1000,1100,'cds','C1','ID=C1');add(5100,5150,'cds','C2','ID=C2')
   add(1000,1050,'utr','tx1');add(1000,1050,'utr','tx2')
   for a,b in [(10000,10100),(10400,10500),(11000,11100)]:
    add(a,b,'te','rep','DNA/hAT');add(a,b,'repeatmasker','rep','DNA/hAT')
   (root/'inputs/ATH-gene.tsv').write_text('species\tchromosome\tstart\tend\tstructural_class\tfamily\tlabel\tattributes\torientation\n'+'\n'.join(rows)+'\n')
   (root/'inputs/rm.out').write_text('\n'.join(f'100 0.1 0 0 NC_test.1 {a+1} {b} (0) + rep DNA/hAT 1 100 (0) {id}' for a,b,id in [(10000,10100,1),(10400,10500,1),(11000,11100,2)])+'\n')
   cfg['species'][0]['sources'].append(dict(id='raw-repeatmasker',role='annotation',path='rm.out',format='repeatmasker',coordinates='1-based-inclusive',method='synthetic',pipeline_version='test'))
   (root/'inputs/config.json').write_text(json.dumps(cfg))
   regions={'ATH':{'NC_test.1':[(0,100000)]},'ALY':{'CALY_test.1':[(0,100000)],'CALY_extra.1':[(0,6)]}}
   with contextlib.redirect_stdout(io.StringIO()):compact.build(root/'inputs/config.json',root/'original',regions)
   before=(root/'original/SHA256SUMS').read_bytes()
   result=annotation.enrich(root/'original',root/'enhanced',root/'inputs/config.json',root/'report.json')
   self.assertEqual(before,(root/'original/SHA256SUMS').read_bytes());self.assertIn('all valid bins agree',result['coverage_reconciliation'])
   checked=validate.validate(root/'enhanced',root/'inputs/config.json');self.assertTrue(checked['passed'],checked)
   m=json.loads((root/'enhanced/manifest.json').read_text());bio=m['biological_profiles']
   def bin(kind,start):
    sid=next(sid for sid,s in m['selectors'].items() if s['kind']=='class' and s['label']==kind)
    raw=gzip.decompress(compact.profiles.compressed(root/'enhanced',bio,sid,'ATH','NC_test.1',1000,0));n=struct.unpack_from('<I',raw)[0];i=start//1000
    return struct.unpack_from('<I',raw,8+i*4)[0],struct.unpack_from('<I',raw,8+n*4+i*4)[0],struct.unpack_from('<Q',raw,8+n*8+i*8)[0]
   self.assertEqual(bin('gene',1000),(1000,1,1000));self.assertEqual(bin('gene',5000),(200,1,200));self.assertEqual(bin('gene',65000),(1000,1,10000))
   self.assertEqual(bin('exon',1000),(100,1,100));self.assertEqual(bin('intron',1000),(300,1,300))
   self.assertEqual(bin('cds',1000),(200,1,200));self.assertEqual(bin('utr',1000),(50,1,50))
   self.assertEqual(bin('te',10000),(200,1,200));self.assertEqual(bin('te',11000),(100,1,100))
   for directory in ('intervals','metadata','reference','search','dictionaries'):
    for p in (root/'original'/directory).rglob('*'):
     if p.is_file():self.assertEqual(p.read_bytes(),(root/'enhanced'/p.relative_to(root/'original')).read_bytes())
   if shutil.which('node'):subprocess.run(['node',str(ROOT/'tests/test_profiles.cjs'),str(root/'original'),str(root/'enhanced')],check=True)
   # A corrupt source identity never gets silently accepted as a new analysis.
   (root/'inputs/ATH-gene.tsv').write_text('changed')
   with self.assertRaisesRegex(ValueError,'differs from map'):annotation.enrich(root/'original',root/'bad',root/'inputs/config.json',root/'bad-report.json')
