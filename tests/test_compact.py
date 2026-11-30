"""Small scientific format/sequence fixtures, never real-data size claims."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import struct
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[1]
def load(name,path):
 s=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(s);s.loader.exec_module(m);return m
compact=load('compact_test',ROOT/'builder/compact.py');validate=load('compact_check',ROOT/'validation/validate_compact.py')
from test_real_integration import fixture

class TwoBit(unittest.TestCase):
 def test_standard_encoding_and_mask_iupac_roundtrip(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);sequence='TCAGacgtNNnnRrYySsWwKkMmBbDdHhVvACG'
   (root/'in.fa').write_text('>chr1\n'+sequence[:7]+'\n'+sequence[7:]+'\n')
   d=compact.two.write_segments(root/'in.fa',{}, {'chr1':[(0,len(sequence))]},root/'reference/a.2bit.parts',root)
   d.pop('_gc');reader=compact.two.Reader(root,d);name=next(iter(d['sequences']))
   self.assertEqual(reader.read(name,0,len(sequence)),sequence)
   for a in range(len(sequence)):
    self.assertEqual(reader.read(name,a,min(len(sequence),a+5)),sequence[a:a+5])
   info=d['sequences'][name];self.assertEqual(reader.range(info['packed_offset'],info['packed_offset']+1),bytes([0x1b]))
   self.assertEqual(struct.unpack('>IIII',reader.range(0,16)),(0x1a412743,0,1,0))
 def test_parts_boundaries(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);sequence=('AcgTNNry'*2000)+'G';(root/'in.fa').write_text('>chr1\n'+sequence+'\n')
   previous=compact.two.PART;compact.two.PART=256
   try:d=compact.two.write_segments(root/'in.fa',{}, {'chr1':[(0,len(sequence))]},root/'r/parts',root)
   finally:compact.two.PART=previous
   d.pop('_gc');r=compact.two.Reader(root,d);name=next(iter(d['sequences']))
   self.assertGreater(d['size'],256);self.assertEqual(r.read(name,511,1513),sequence[511:1513])

class Compact(unittest.TestCase):
 def test_columns_dictionaries_single_storage_and_source_validation(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);cfg=fixture(root/'inputs')
   # Exercise soft masking and all ambiguity symbols on real source shapes.
   p=root/'inputs/ATH.fa';text=p.read_text();p.write_text(text.replace('A'*20,'acgtRYSWKMBDHVNnacgt',1))
   with contextlib.redirect_stdout(io.StringIO()):r=compact.build(root/'inputs/config.json',root/'map',regions={'ATH':{'NC_test.1':[(0,100000)]},'ALY':{'CALY_test.1':[(0,100000)],'CALY_extra.1':[(0,6)]}})
   self.assertFalse(r['full_build_started']);self.assertEqual(r['storage']['categories'].get('family-profiles',0),0)
   result=validate.validate(root/'map',root/'inputs/config.json');self.assertTrue(result['passed'],result)
   m=json.loads((root/'map/manifest.json').read_text());self.assertEqual(m['schema_version'],'2.0.0')
   for t in m['tracks']:
    seen=set()
    for chunks in t['chunks'].values():
     for chunk in chunks:
      self.assertEqual(chunk['row_base'],len(seen));seen.update(range(chunk['row_base'],chunk['row_base']+chunk['count']))
   self.assertLess(r['storage']['total_bytes'],2_000_000)
 def test_native_gff_preserves_phase_and_score(self):
  with tempfile.TemporaryDirectory() as tmp:
   p=Path(tmp)/'in.gff';p.write_text('##gff-version 3\nchr1\tsource\tCDS\t1\t6\t12.5\t-\t2\tID=cds1;Parent=tx1\n')
   ordinal,row=next(compact.read_rows({'format':'gff3'},p,'ATH'))
   self.assertEqual((ordinal,row['start'],row['end'],row['feature_type'],row['phase'],row['score']),(2,'1','6','CDS','2','12.5'))
 def test_real_full_build_requires_real_matching_validated_measurement(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);cfg=fixture(root/'inputs');cfg['synthetic']=False;(root/'inputs/config.json').write_text(json.dumps(cfg))
   with self.assertRaisesRegex(ValueError,'Full build disabled'):compact.build(root/'inputs/config.json',root/'map',full=True)
   self.assertFalse((root/'map').exists())

if __name__=='__main__':unittest.main()
