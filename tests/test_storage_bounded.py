"""Storage engineering regressions; all data are artificial."""
import contextlib
import gzip
import io
import json
from pathlib import Path
import sqlite3
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from test_compact import compact,fixture,validate


class Dictionaries(unittest.TestCase):
 def test_lossless_templates_shared_labels_values_and_page_boundaries(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);db=sqlite3.connect(root/'index.sqlite');store=compact.store
   with patch.object(store,'PAGE_BYTES',128):
    labels=store.Pool(db,'labels',root);labels.intern('scientific:α');atoms=store.Pool(db,'json_atoms',root);templates=store.Pool(db,'json_templates',root);values=store.Pool(db,'values',root,codec=store.Templates(templates,atoms,labels));values.codec.values=values
    data=[None,'scientific:α','ID=gene1;Name=alpha%20beta;Parent=tx1',
          ' {"attributes":"ID=gene1;Name=alpha%20beta;Parent=tx1", "n":"4294967295", "small":0, "next":4294967296, "zero":-0.0, "float":1.2300e-008, "escaped":"a\\/b", "unicode":"\\u03b1", "truth":true} ',
          {'arrays':[0,1,4294967295,4294967296,-0.0,True,None],'name':'scientific:α'},
          'ID=;Name=;Parent=','ID=gene2','{"n":"01","signed":"-1","escape":"\\\\\\\""}']
    ids=[values.intern(v) for v in data]
    for n in range(30):ids.append(values.intern({'position':n,'full_scientific_identifier':f'O{n:032x}'}));data.append({'position':n,'full_scientific_identifier':f'O{n:032x}'})
    m={'dictionaries':{p.name:p.emit() for p in (labels,values,atoms,templates)},'dictionary_codecs':{'values':dict(codec='lossless-json-template-v1',templates='json_templates',atoms='json_atoms')}}
    reader=store.Reader(root,m)
    for identifier,value in zip(ids,data):self.assertEqual(compact.json_bytes(reader.value('values',identifier)),compact.json_bytes(value))
    raw=[v for page in values.pages for v in json.loads(gzip.decompress((root/page[2]).read_bytes()))]
    self.assertEqual(raw[ids[1]],[3,1]);self.assertTrue(any(isinstance(ref,list) and ref[0]=='V' for ref in raw[ids[3]][2:]))
    self.assertNotIn('value',[r[1] for r in db.execute('PRAGMA table_info("values")')]);self.assertEqual(db.execute('SELECT max(length(digest)) FROM "values"').fetchone()[0],32)
    self.assertGreater(len(values.pages),2)
    if shutil.which('node'):
     (root/'manifest.json').write_text(json.dumps(m));(root/'expected.json').write_text(json.dumps(list(zip(ids,data))))
     subprocess.run(['node',str(compact.HERE.parent/'tests/test_dictionary_codec.cjs'),str(root)],check=True)
   db.close()

class Budget(unittest.TestCase):
 def test_allocated_budget_reserve_and_released_space(self):
  free=41*1024**3
  with patch.object(compact.resources.shutil,'disk_usage') as usage:
   usage.return_value=type('Disk',(),{'free':free})();guard=compact.resources.Guard('/tmp',5*1024**3)
   usage.return_value.free=free-15*1024**3
   with self.assertRaisesRegex(ValueError,'allocated disk budget'):guard.check()
   usage.return_value.free=free-1024**3;guard.check()
   usage.return_value.free=5*1024**3
   with self.assertRaisesRegex(ValueError,'reserve'):guard.check()
 def test_simultaneous_peak_not_sum_of_discarded_stages(self):
  scan=[dict(track=0,full_records=100,subset_records=10)]
  p={'total_bytes':1000,'dictionary_census':dict(full_unique_raw_bytes=100,subset_unique_raw_bytes=10)}
  phases=[dict(phase='stage-a',sqlite_tables={'postings':100},files={}),dict(phase='stage-b',sqlite_tables={'postings':200},files={})]
  result=compact.workspace.project(phases,scan,p,validation_temporary=50)
  self.assertEqual(result['peak_simultaneous_bytes'],max(3000,2*1000+1024*1024)+64*1024**2)
  self.assertTrue(result['eligible']);self.assertFalse(compact.workspace.project(phases,scan,p)['eligible'])
  self.assertFalse(compact.workspace.project([dict(phase='missing',files={})],scan,p,validation_temporary=50)['eligible'])

class BoundedBuild(unittest.TestCase):
 def test_region_ordered_source_flushes_chromosomes_and_releases_tracks(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);cfg=fixture(root/'inputs');db=sqlite3.connect(root/'objects.sqlite');db.execute('CREATE TABLE objects(id TEXT PRIMARY KEY,species TEXT,chromosome TEXT,start INTEGER,end INTEGER)')
   db.executemany('INSERT INTO objects VALUES(?,?,?,?,?)',[('B','ALY','CALY_extra.1',1,5),('A','ALY','CALY_test.1',10,15)]);db.commit();db.close()
   s=cfg['species'][1];s['analyzed_chromosomes'].append('CALY_extra.1');s['expected_analyzed_length']+=6
   s['sources'].append(dict(id='test-ordered',path=str(root/'objects.sqlite'),format='sqlite',sqlite=dict(query='SELECT id AS scientific_id,species,chromosome,start,end FROM objects WHERE species=:species ORDER BY chromosome,start,end,id',unique_id_field='scientific_id',region_order=True),coordinates='0-based-half-open',role='evidence',method='artificial',pipeline_version='test',countable=False))
   (root/'inputs/config.json').write_text(json.dumps(cfg))
   with contextlib.redirect_stdout(io.StringIO()):report=compact.build(root/'inputs/config.json',root/'map',{'ALY':{'CALY_test.1':[(0,100000)],'CALY_extra.1':[(0,6)]},'ATH':{'NC_test.1':[(0,100000)]}})
   result=validate.validate(root/'map',root/'inputs/config.json');self.assertTrue(result['passed'],result)
   phases=report['storage_phases'];self.assertTrue(any(p['phase'].startswith('chromosome-staged:') for p in phases))
   self.assertTrue(all(p.get('staged_records',0)<=1 for p in phases if p.get('track')==len(json.loads((root/'map/manifest.json').read_text())['tracks'])-1))
   last=next(p for p in phases if p['phase']=='search-complete');self.assertNotIn('records',last['sqlite_tables']);self.assertNotIn('values',last['sqlite_tables'])
   self.assertIsNone(compact.ACTIVE_GUARD)


class Benchmark(unittest.TestCase):
 def test_existing_validated_subset_transport_equivalence_and_engine_probe(self):
  import sys
  with tempfile.TemporaryDirectory() as tmp,patch.dict(sys.modules,{'compact':compact}):
   from test_sqlite_integration import final_fixture
   root=Path(tmp);final_fixture(root/'inputs')
   with contextlib.redirect_stdout(io.StringIO()):old=compact.build(root/'inputs/config.json',root/'map',{'ATH':{'NC_test.1':[(0,100000)]},'ALY':{'CALY_test.1':[(0,100000)],'CALY_extra.1':[(0,6)]}})
   old['validation']=validate.validate(root/'map',root/'inputs/config.json');self.assertTrue(old['validation']['passed'])
   compact.write(root/'old.json',old);module=compact.module('benchmark_test','benchmark_storage.py');before=compact.base.digest(root/'map/manifest.json')
   result=module.benchmark(root/'map',root/'old.json',root/'repacked',root/'repacked-report.json')
   self.assertEqual(before,compact.base.digest(root/'map/manifest.json'));self.assertTrue(result['validation']['passed']);self.assertFalse(result['validation']['against_sources']);self.assertFalse(result['full_build_eligible'])
   checked=validate.validate(root/'repacked',root/'inputs/config.json');self.assertTrue(checked['passed'],checked)
   with contextlib.redirect_stdout(io.StringIO()):probe=module.benchmark(root/'map',root/'old.json',root/'probe',root/'probe.json',True,config=root/'inputs/config.json')
   self.assertFalse(probe['validation']['passed']);self.assertFalse(probe['full_build_started']);self.assertTrue(probe['projection']['workspace_plan']['includes_validation']);self.assertFalse(probe['full_build_eligible'])

if __name__=='__main__':unittest.main()
