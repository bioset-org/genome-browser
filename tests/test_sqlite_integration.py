"""Artificial catalog/overlay integration; no real-data build or SQLite export."""
import contextlib
import gzip
import io
import json
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from test_compact import compact,validate,fixture,ROOT


def final_fixture(root):
    cfg=fixture(root);root=Path(root);catalog=root/'catalog.sqlite';db=sqlite3.connect(catalog)
    db.executescript('''CREATE TABLE objects(id TEXT PRIMARY KEY,species TEXT,chromosome TEXT,start INTEGER,end INTEGER,kind TEXT,strand TEXT,label TEXT,source TEXT,attributes TEXT) WITHOUT ROWID;
    CREATE TABLE families(id TEXT PRIMARY KEY,namespace TEXT,label TEXT,attributes TEXT) WITHOUT ROWID;
    CREATE TABLE family_members(family_id TEXT,object_id TEXT,role TEXT,PRIMARY KEY(family_id,object_id,role)) WITHOUT ROWID;
    CREATE TABLE relationships(id TEXT PRIMARY KEY,object_a TEXT,object_b TEXT,kind TEXT,orientation TEXT,source TEXT,attributes TEXT) WITHOUT ROWID;
    CREATE INDEX rel_a ON relationships(object_a);CREATE INDEX rel_b ON relationships(object_b);CREATE INDEX fm_obj ON family_members(object_id);
    CREATE TABLE family_alignment_evidence(id TEXT PRIMARY KEY,family_a TEXT,family_b TEXT,query_seed TEXT,target TEXT,identity REAL,alignment_length INTEGER,query_start INTEGER,query_end INTEGER,subject_start INTEGER,subject_end INTEGER,orientation TEXT,query_fraction REAL,subject_fraction REAL,evalue REAL,bitscore REAL,match_class TEXT,attributes TEXT);
    CREATE TABLE catalog_imports(name TEXT PRIMARY KEY,manifest TEXT);
    CREATE TABLE library_references(target TEXT PRIMARY KEY,family_id TEXT,library TEXT,original_header TEXT,length INTEGER);
    CREATE TABLE cluster_library_status(family_id TEXT PRIMARY KEY,best_class TEXT,attributes TEXT);
    ''')
    def obj(id,sp,a,b,kind,label='',strand='.',attrs=None):
        ch='NC_test.1' if sp=='ATH' else 'CALY_test.1';db.execute('INSERT INTO objects VALUES(?,?,?,?,?,?,?,?,?,?)',(id,sp,ch,a,b,kind,strand,label,'synthetic-catalog',json.dumps(attrs or {})))
    obj('Ogene','ATH',1000,2000,'gene','ATH_gene');obj('Operiodic','ATH',70000,72000,'periodic_segment','ATH_periodic')
    for sp in ('ATH','ALY'):
        obj('Oprotein'+sp,sp,90000,91000,'protein_homology','protein1','+',{'bitscore':99.5,'evalue':1e-8})
        obj('Oorganelle'+sp,sp,92000,95000,'organelle_alignment_span','mitochondrion','+',{'aligned_bp':100,'envelope_bp':3000})
        obj('Osingle'+sp,sp,93000,94000,'single_anchor_query')
        obj('Oir1'+sp,sp,95000,95050,'inverted_arm');obj('Oir2'+sp,sp,95050,95100,'inverted_arm')
        obj('Orfam'+sp,sp,96000,96050,'rfam_hit','RF00001','-',{'score':42,'evalue':1e-5})
        obj('Omotif'+sp,sp,97000,98000,'potential_G4',attrs={'candidate':True})
        db.execute('INSERT INTO relationships VALUES(?,?,?,?,?,?,?)',('Rir'+sp,'Oir1'+sp,'Oir2'+sp,'inverted_repeat','-','IR',json.dumps({'tier':'main','matches':48})))
    obj('Otarget','ALY',150000,151000,'single_anchor_target')
    db.execute('INSERT INTO relationships VALUES(?,?,?,?,?,?,?)',('Rcross','OsingleATH','Otarget','single_anchor','+','accepted',json.dumps({'identity':97.1})))
    for id,ns,label in [('Fseed','CDHIT_primary_seed','cluster1'),('Fprotein','protein_reference','protein1'),('Flibrary','library_entry_Dfam','entry1')]:db.execute('INSERT INTO families VALUES(?,?,?,?)',(id,ns,label,json.dumps({'provisional':True})))
    for f,o,r in [('Fseed','Operiodic','representative'),('Fseed','Otarget','member'),('Fprotein','OproteinATH','homology_hit'),('Fprotein','OproteinALY','homology_hit')]:db.execute('INSERT INTO family_members VALUES(?,?,?)',(f,o,r))
    db.execute('INSERT INTO family_alignment_evidence VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',('A1','Fseed','Flibrary','seed1','entry1',95.,80,0,80,10,90,'+',.8,.7,1e-20,120.,'partial',json.dumps({'raw':'unchanged'})))
    db.execute('INSERT INTO catalog_imports VALUES(?,?)',('library_comparison_v1',json.dumps({'accepted_hits.tsv.gz':'synthetic-sha'})))
    db.execute('INSERT INTO library_references VALUES(?,?,?,?,?)',('entry1','Flibrary','Dfam','entry1 original header',100))
    db.execute('INSERT INTO cluster_library_status VALUES(?,?,?)',('Fseed','partial',json.dumps({'best_class':'partial'})));db.commit();db.close()
    groups=['known','independent','protein_homology','nupt','single_flank','ir_main','rfam'];fields=groups+['previous_structural','potential_G4','residual']
    boundaries=sorted({0,1000,2000,70000,72000,80000,81000,90000,91000,92000,92100,93000,94000,95000,95100,96000,96050,97000,98000,300000})
    records=[];coverage=[]
    for sp,ch in [('ATH','NC_test.1'),('ALY','CALY_test.1')]:
        covered=0
        for a,b in zip(boundaries,boundaries[1:]):
            flags=dict(known=int(1000<=a<2000),independent=int(70000<=a<72000 or 80000<=a<81000),protein_homology=int(90000<=a<91000),nupt=int(92000<=a<92100),single_flank=int(93000<=a<94000),ir_main=int(95000<=a<95100),rfam=int(96000<=a<96050),potential_G4=int(97000<=a<98000))
            flags['previous_structural']=int(flags['known'] or flags['independent']);flags['residual']=int(not any(flags[k] for k in groups));covered+=(b-a)*(1-flags['residual'])
            records.append([sp,ch,a,b,*[flags[k] for k in fields]])
        assert covered==6250
        coverage.extend([[sp,ch,300000,covered,300000-covered],[sp,'TOTAL',300000,covered,300000-covered]])
    with gzip.open(root/'overlay.tsv.gz','wt') as f:
        f.write('\t'.join(['species','chromosome','start','end',*fields])+'\n')
        for row in records:f.write('\t'.join(map(str,row))+'\n')
    (root/'coverage.tsv').write_text('species\tchromosome\tgenome_bp\tcovered_bp\tresidual_bp\n'+'\n'.join('\t'.join(map(str,row)) for row in coverage)+'\n')
    (root/'final-manifest.json').write_text(json.dumps(dict(version='synthetic-final',coordinate_system='0-based half-open',coverage_groups=groups,fields=fields,chromosomes=[dict(species=sp,chromosome=ch,length=300000) for sp,ch in [('ATH','NC_test.1'),('ALY','CALY_test.1')]])))
    cfg['final_map']=dict(manifest=str(root/'final-manifest.json'),overlay=str(root/'overlay.tsv.gz'),coverage=str(root/'coverage.tsv'),expected_totals={sp:dict(genome_bp=300000,evidence_bp=6250) for sp in ('ATH','ALY')})
    cfg['scientific_catalog']=dict(path=str(catalog),aliases=[dict(catalog_kind='gene',existing_class='gene',source_id='gene'),dict(catalog_kind='periodic_segment',existing_class='periodic',source_id='periodic')])
    for s in cfg['species']:
        # Absolute paths keep the existing research fixture independent of output.
        for src in s['sources']:src['path']=str(root/src['path'])
        s['sources'].append(dict(id='scientific-objects',path=str(catalog),format='sqlite',sqlite=dict(unique_id_field='scientific_id',query="SELECT id AS scientific_id,species,chromosome,start,end,kind AS structural_class,strand AS orientation,label,source AS scientific_source,attributes AS scientific_attributes FROM objects WHERE species=:species AND kind NOT IN ('gene','periodic_segment') ORDER BY id"),role='evidence',coordinates='0-based-half-open',method='synthetic scientific objects',pipeline_version='test',countable=False))
        s['sources'].append(dict(id='final-coordinate-overlay',path=str(root/'overlay.tsv.gz'),format='coverage_flags',role='evidence',coordinates='0-based-half-open',method='synthetic overlay',pipeline_version='test',species_filter=s['id'],countable=False,partition=True,strict_flag_fields=True,final_overlay=True,coverage_flags=dict(final_evidence=groups,final_residual=['residual'])))
    (root/'config.json').write_text(json.dumps(cfg));return cfg


class SQLiteIntegration(unittest.TestCase):
 def test_readonly_catalog_aliases_relations_final_coverage_and_offline(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);cfg=final_fixture(root/'inputs');catalog=root/'inputs/catalog.sqlite';before=compact.base.digest(catalog)
   with compact.sqlite_source.connect(catalog) as db:
    with self.assertRaises(sqlite3.OperationalError):db.execute("DELETE FROM objects")
   regions={'ATH':{'NC_test.1':[(0,100000)]},'ALY':{'CALY_test.1':[(0,100000)],'CALY_extra.1':[(0,6)]}}
   with contextlib.redirect_stdout(io.StringIO()):report=compact.build(root/'inputs/config.json',root/'map',regions)
   self.assertEqual(before,compact.base.digest(catalog));self.assertFalse(report['full_build_started'])
   m=json.loads((root/'map/manifest.json').read_text());self.assertEqual(m['scientific_catalog']['alias_records'],2)
   self.assertGreater(report['projection']['dictionary_census']['ordered_sqlite_id_raw_bytes'],0);self.assertIn('catalog_index_bytes',report['projection']);self.assertEqual(m['final_map_audit']['checks'][0]['evidence_bp'],6250)
   checked=validate.validate(root/'map',root/'inputs/config.json');self.assertTrue(checked['passed'],checked)
   self.assertFalse(any(p.suffix=='.sqlite' for p in (root/'map').rglob('*')))
   compact.base.package(root/'map',root/'map.zip')
   if shutil.which('node'):subprocess.run(['node',str(ROOT/'tests/test_catalog_access.cjs'),str(root/'map'),str(root/'map.zip')],check=True)
   (root/'inputs/coverage.tsv').write_text((root/'inputs/coverage.tsv').read_text().replace('6250','6251'))
   with self.assertRaisesRegex(ValueError,'coverage discrepancy'):compact.sqlite_source.audit(cfg,compact.base)
 def test_custom_readonly_adapters_and_schema_failures(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);cfg=final_fixture(root/'inputs');path=root/'inputs/catalog.sqlite'
   adapters={'objects':{'query':'SELECT id,species,chromosome,start,end,kind,strand,label,source,attributes FROM main.objects'}}
   schema=compact.sqlite_source.inspect(path,adapters);self.assertIn('objects',schema['tables'])
   query=dict(sqlite=dict(query='SELECT * FROM objects WHERE species=:species ORDER BY id',adapters=adapters))
   records=list(compact.sqlite_source.rows(query,path,'ATH'));self.assertTrue(records);self.assertTrue(all(row['species']=='ATH' for _,row in records))
   with self.assertRaisesRegex(ValueError,'read-only SELECT'):list(compact.sqlite_source.rows(dict(sqlite=dict(query='DELETE FROM objects')),path,'ATH'))
   Path(str(path)+'-wal').write_bytes(b'active')
   with self.assertRaisesRegex(ValueError,'WAL'):compact.sqlite_source.connect(path)
   Path(str(path)+'-wal').unlink()
   # An alignment envelope cannot be used to repair a wrong authoritative total.
   cfg['final_map']['expected_totals']['ATH']['evidence_bp']+=1
   with self.assertRaisesRegex(ValueError,'species total'):compact.sqlite_source.audit(cfg,compact.base)
 def test_prepared_config_preserves_sources_and_complete_totals(self):
  import sys
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);cfg=final_fixture(root/'inputs');base=json.loads(json.dumps(cfg));base.pop('final_map');base.pop('scientific_catalog')
   for species in base['species']:species['sources']=species['sources'][:-2]
   (root/'inputs/base.json').write_text(json.dumps(base))
   research=root/'external-research';objects=research/'results/genome_structure/structural_objects_v1';final=objects.parent/'structural_map_v1';objects.mkdir(parents=True);final.mkdir()
   shutil.copy2(root/'inputs/catalog.sqlite',objects/'catalog.sqlite')
   for before,after in [('overlay.tsv.gz','overlay.tsv.gz'),('coverage.tsv','coverage.tsv'),('final-manifest.json','manifest.json')]:shutil.copy2(root/'inputs'/before,final/after)
   with patch.dict(sys.modules,{'compact':compact,'sqlite_source':compact.sqlite_source}):
    preparer=compact.module('prepare_final_test','prepare_final.py')
    with patch.object(preparer,'EXPECTED',cfg['final_map']['expected_totals']),patch.object(compact.resources.Guard,'check'):
     result=preparer.prepare(root/'inputs/base.json',root/'prepared.json',research)
   prepared=json.loads((root/'prepared.json').read_text());self.assertEqual(prepared['resources']['reserve_free_gib'],5)
   for before,after in zip(base['species'],prepared['species']):
    self.assertEqual([s['id'] for s in before['sources']],[s['id'] for s in after['sources'][:-2]])
    self.assertEqual(before['expected_chromosome_lengths'],after['expected_chromosome_lengths'])
    self.assertEqual(before['analyzed_chromosomes'],after['analyzed_chromosomes'])
   self.assertEqual(len(result['final_coverage']['checks']),4)
   prepared['research_root']=str(root/'inputs');(root/'inputs/guard-config.json').write_text(json.dumps(prepared))
   with self.assertRaisesRegex(ValueError,'read-only research'):compact.build(root/'inputs/guard-config.json',root/'inputs/must-not-be-created/map')
   self.assertFalse((root/'inputs/must-not-be-created').exists())
 def test_reserve_rejection_and_database_publication_rejection(self):
  with tempfile.TemporaryDirectory() as tmp:
   root=Path(tmp);guard=compact.resources.Guard(root,5*1024**3)
   with patch.object(compact.resources.shutil,'disk_usage',return_value=shutil._ntuple_diskusage(10*1024**3,5*1024**3,5*1024**3)):
    with self.assertRaisesRegex(ValueError,'Disk reserve'):guard.check()
   (root/'manifest.json').write_text('{}');(root/'secret.sqlite').write_text('not publishable')
   with self.assertRaisesRegex(ValueError,'databases must not'):compact.base.package(root,root.parent/'forbidden-test.zip')
