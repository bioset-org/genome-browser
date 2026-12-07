"""RepeatMasker ambiguity mismatch: artificial data, no full real build."""
import contextlib
import copy
import gzip
import io
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import patch
from test_compact import compact,fixture,validate


def rm_fixture(root):
    root=Path(root);cfg=fixture(root)
    rm=['species\tchromosome\tstart\tend\tfeature\tstrand\tlabel\tattributes'];authority=['species\tchromosome\tgenome_bp\trepeatmasker_bp'];overlay=['species\tchromosome\tstart\tend\trepeatmasker\taccepted']
    for s in cfg['species']:
        sp=s['id'];ch=s['analyzed_chromosomes'][0]
        for key in ('fasta',):s[key]=str(root/s[key])
        s['status_partition']['path']=str(root/s['status_partition']['path'])
        for src in s['sources']:src['path']=str(root/src['path'])
        # Duplicate/nested annotations must not double-count coverage.
        rm.extend([f'{sp}\t{ch}\t65525\t65560\trepeatmasker\t+\tRM1\tDNA/hAT',f'{sp}\t{ch}\t65525\t65560\trepeatmasker\t+\tRM2\tDNA/hAT',f'{sp}\t{ch}\t65527\t65550\trepeatmasker\t+\tRM3\tUnknown'])
        raw=root/(sp+'.out');raw.write_text(f'100 0 0 0 {ch} 65526 65560 (234440) + RM1 DNA/hAT 1 35 (0) 1\n100 0 0 0 {ch} 65528 65550 (234450) C RM3 Unknown 1 23 (0) 2\n')
        s['sources'].append(dict(id='reference-features',path=str(root/'rm.tsv'),format='tsv',coordinates='0-based-half-open',role='annotation',method='synthetic RM annotations',pipeline_version='test',columns=dict(structural_class='feature',orientation='strand')))
        s['sources'].append(dict(id='raw-repeatmasker',path=str(raw),format='repeatmasker',coordinates='1-based-inclusive',role='annotation',method='synthetic raw RM',pipeline_version='test',total_memberships=['raw_repeatmasker']))
        for k in (21,31):
            path=root/f'{sp}-k{k}.tsv'
            segments=[(0,65525,0,0),(65525,65530,1,0),(65530,65550,0,0),(65550,65560,1,0),(65560,100000,0,0),(100000,100010,0,1),(100010,300000,0,0)]
            path.write_text('species\tchromosome\tstart\tend\tRepeatMasker\town_ge2\n'+''.join(f'{sp}\t{ch}\t{a}\t{b}\t{m}\t{r}\n' for a,b,m,r in segments))
            s['sources'].append(dict(id=f'exact-k{k}',path=str(path),format='coverage_flags',coordinates='0-based-half-open',role='evidence',method='synthetic atlas masks clear N bases',pipeline_version='test',countable=False,partition=True,coverage_flags={f'k{k}_repeatmasker':['RepeatMasker'],f'k{k}_RM_or_own_ge2':['RepeatMasker','own_ge2']}))
        authority.extend([f'{sp}\t{ch}\t300000\t35',f'{sp}\tTOTAL\t300000\t35'])
        for a,b in [(0,65525),(65525,65560),(65560,300000)]:overlay.append(f'{sp}\t{ch}\t{a}\t{b}\t{int(a==65525)}\t0')
    (root/'rm.tsv').write_text('\n'.join(rm)+'\n');(root/'rm-coverage.tsv').write_text('\n'.join(authority)+'\n');(root/'final-overlay.tsv').write_text('\n'.join(overlay)+'\n')
    db=sqlite3.connect(root/'catalog.sqlite');db.execute('CREATE TABLE objects(id TEXT PRIMARY KEY,species TEXT,chromosome TEXT,start INTEGER,end INTEGER,kind TEXT)')
    for s in cfg['species']:db.execute('INSERT INTO objects VALUES(?,?,?,?,?,?)',('O'+s['id'],s['id'],s['analyzed_chromosomes'][0],65525,65560,'repeatmasker'))
    db.commit();db.close()
    for s in cfg['species']:
        s['sources'].append(dict(id='scientific-objects',path=str(root/'catalog.sqlite'),format='sqlite',coordinates='0-based-half-open',role='evidence',method='synthetic aliases excluded as in final import',pipeline_version='test',countable=False,sqlite=dict(query="SELECT id AS scientific_id,species,chromosome,start,end,kind AS structural_class FROM objects WHERE species=:species AND kind!='repeatmasker' ORDER BY id",unique_id_field='scientific_id')))
        s['sources'].append(dict(id='final-coordinate-overlay',path=str(root/'final-overlay.tsv'),format='coverage_flags',coordinates='0-based-half-open',role='evidence',method='synthetic namespaced overlay',pipeline_version='test',countable=False,partition=True,strict_flag_fields=True,final_overlay=True,coverage_flags={'final_evidence':['accepted'],'final:repeatmasker':['repeatmasker']}))
    for a in cfg['coverage_assertions']:a['path']=str(root/a['path'])
    cfg['coverage_assertions'].extend([dict(id='annotation-coverage',path=str(root/'rm-coverage.tsv'),length_column='genome_bp',columns=dict(repeatmasker_bp=dict(kind='class',label='repeatmasker'))),dict(id='raw-rm-crosscheck',path=str(root/'rm-coverage.tsv'),length_column='genome_bp',columns=dict(repeatmasker_bp=dict(kind='total',label='raw_repeatmasker')))])
    cfg['historical_assertions']=[dict(species=sp,kind='class',label=label,union_bp=bp) for sp in ('ATH','ALY') for label,bp in [('repeatmasker',15),('k21_RM_or_own_ge2',25)]]
    (root/'config.json').write_text(json.dumps(cfg));return cfg


class CoverageDiagnostic(unittest.TestCase):
 def test_reproduces_failure_without_changing_raw_coverage_or_new_tracks(self):
  with tempfile.TemporaryDirectory() as tmp,patch.dict(sys.modules,{'compact':compact}):
   root=Path(tmp);cfg=rm_fixture(root/'inputs');config=root/'inputs/config.json'
   with contextlib.redirect_stdout(io.StringIO()),self.assertRaisesRegex(ValueError,r'species=ATH.*selector=class:repeatmasker.*expected=15 actual=35 difference=\+20'):compact.build(config,root/'failed',full=True)
   self.assertFalse((root/'failed').exists());failure=json.loads((root/'failed.failure.json').read_text());self.assertEqual(failure['error']['per_chromosome'],{'NC_test.1':35})
   diag=compact.module('coverage_test','diagnose_coverage.py');sources={str(p):compact.base.digest(p) for p in (root/'inputs').iterdir() if p.is_file() and p.name!='config.json'}
   auth=root/'old-auth.json';compact.write(auth,dict(config_sha256=compact.authorization.sha(cfg),source_hashes=sources))
   before={p:compact.base.digest(p) for p in (root/'inputs').iterdir() if p.is_file()}
   report=diag.diagnose(config,root/'diagnostic.json',root/'diagnostic.tsv',auth)
   self.assertTrue(report['repair_eligible'],report);self.assertTrue(all(r['passed'] for r in report['authority_comparisons']))
   for row in report['per_chromosome']:
    self.assertEqual(row['values']['class:repeatmasker'],35);self.assertEqual(row['values']['class:k21_repeatmasker'],15);self.assertEqual(row['values']['rm_ambiguous_overlap_bp'],20)
   self.assertTrue(all(r['union_bp']==0 for r in report['source_contributions'] if r['source'].endswith('catalog.sqlite') and r['label']=='repeatmasker'))
   self.assertTrue(all(p==compact.base.digest(path) for path,p in before.items()));self.assertLess(report['peak_temporary_allocated_bytes'],5*1024**2)
   corrected=copy.deepcopy(cfg);corrected['historical_assertions']=compact.coverage_rules.verify_diagnostic(report,sources)
   self.assertEqual([h['union_bp'] for h in cfg['historical_assertions']],[h['union_bp'] for h in corrected['historical_assertions']])
   compact.write(root/'inputs/corrected.json',corrected)
   with contextlib.redirect_stdout(io.StringIO()):compact.build(root/'inputs/corrected.json',root/'corrected',full=True)
   checked=validate.validate(root/'corrected',root/'inputs/corrected.json');self.assertTrue(checked['passed'],checked)
   m=json.loads((root/'corrected/manifest.json').read_text());sid=compact.hashlib.sha256(b'class:repeatmasker').hexdigest()[:16]
   self.assertTrue(all(len([x for x in m['selectors'][sid]['members'] if m['tracks'][x['track']]['species']==sp])==1 for sp in ('ATH','ALY')))
 def test_audited_restart_authorization_reuses_evidence_and_keeps_expectations(self):
  with tempfile.TemporaryDirectory() as tmp,patch.dict(sys.modules,{'compact':compact}),patch.object(compact.authorization.shutil,'disk_usage') as usage:
   usage.return_value=type('Disk',(),{'free':39*1024**3})();root=Path(tmp);cfg=rm_fixture(root/'inputs');cfg['synthetic']=False;cfg['resources'].update(max_additional_gib=15,distribution_limit_bytes=2_000_000_000,reserve_free_gib=5);config=root/'inputs/config.json';compact.write(config,cfg)
   regions={s['id']:{s['analyzed_chromosomes'][0]:[(0,110000)]} for s in cfg['species']};regions['ALY']['CALY_extra.1']=[(0,6)]
   with contextlib.redirect_stdout(io.StringIO()):old=compact.build(config,root/'validated',regions);engine=compact.build(config,root/'engine',regions)
   old['validation']=validate.validate(root/'validated',config);self.assertTrue(old['validation']['passed'],old['validation'])
   engine.update(benchmark_kind='subset-engine-no-source-validation',source_subset=str(root/'validated'),source_manifest_sha256=old['validation']['manifest_sha256'],validation=dict(passed=False,against_sources=False,prior_source_validation=old['validation']))
   engine['projection']['workspace_plan']=compact.workspace.project([p for p in engine['storage_phases'] if 'sqlite_tables' in p],engine['source_counts'],engine['projection'],validation_temporary=old['validation']['temporary_peak_allocated_bytes'])
   compact.write(root/'validated.json',old);compact.write(root/'engine.json',engine)
   authorizer=compact.module('rm_authorizer_test','authorize_full.py')
   with self.assertRaisesRegex(ValueError,'source-only diagnostic'):authorizer.authorize(config,root/'validated',root/'validated.json',root/'engine',root/'engine.json',root/'blocked.json',root/'blocked-auth.json')
   compact.write(root/'old-full.json',cfg);compact.write(root/'old-auth.json',dict(config_sha256=compact.authorization.sha(cfg),source_hashes=old['source_hashes']))
   diag=compact.module('rm_restart_diagnostic','diagnose_coverage.py');report=diag.diagnose(root/'old-full.json',root/'diagnostic.json',authorization_path=root/'old-auth.json');self.assertTrue(report['repair_eligible'],report)
   receipt=authorizer.authorize(config,root/'validated',root/'validated.json',root/'engine',root/'engine.json',root/'restart.json',root/'restart-auth.json',root/'diagnostic.json')
   self.assertFalse(receipt['coverage_assertion_audit']['numeric_expectations_changed']);self.assertFalse(receipt['coverage_assertion_audit']['raw_coverage_changed']);self.assertFalse(receipt['full_build_started'])
   corrected=json.loads((root/'restart.json').read_text());self.assertEqual([h['union_bp'] for h in corrected['historical_assertions']],[h['union_bp'] for h in cfg['historical_assertions']])
   with contextlib.redirect_stdout(io.StringIO()):compact.build(root/'restart.json',root/'complete',full=True,authorization_path=root/'restart-auth.json')
   self.assertTrue(validate.validate(root/'complete',root/'restart.json')['passed'])
   # Re-authorizing a modified diagnostic or source cannot bypass reconciliation.
   bad=copy.deepcopy(report);bad['per_chromosome'][0]['values']['class:k21_repeatmasker']=14;bad['repair_eligible']=True
   with self.assertRaisesRegex(ValueError,'delta'):compact.coverage_rules.verify_diagnostic(bad,report['source_hashes'])
 def test_scientific_selector_collision_is_reported_and_blocks_restart(self):
  with tempfile.TemporaryDirectory() as tmp,patch.dict(sys.modules,{'compact':compact}):
   root=Path(tmp);cfg=rm_fixture(root/'inputs')
   for sp in cfg['species']:
    src=next(s for s in sp['sources'] if s['id']=='scientific-objects');src['sqlite']['query']=src['sqlite']['query'].replace(" AND kind!='repeatmasker'",'')
   db=sqlite3.connect(root/'inputs/catalog.sqlite');db.execute('UPDATE objects SET start=80000,end=80010');db.commit();db.close();compact.write(root/'inputs/config.json',cfg)
   compact.write(root/'auth.json',dict(config_sha256=compact.authorization.sha(cfg),source_hashes={str(root/'inputs/ATH.fa'):compact.base.digest(root/'inputs/ATH.fa')}))
   diag=compact.module('collision_diagnostic','diagnose_coverage.py');report=diag.diagnose(root/'inputs/config.json',root/'diagnostic.json',authorization_path=root/'auth.json')
   self.assertFalse(report['restart_eligible']);self.assertTrue(any(r['source'].endswith('catalog.sqlite') and r['kind']=='class' and r['label']=='repeatmasker' and r['union_bp']==10 for r in report['source_contributions']))
   self.assertTrue(any(not c['conditions'].get('scientific-objects:class:repeatmasker_not_contributing',True) for c in report['ambiguity_explanation']))
 def test_unexplained_change_refuses_binding_repair(self):
  with tempfile.TemporaryDirectory() as tmp,patch.dict(sys.modules,{'compact':compact}):
   root=Path(tmp);cfg=rm_fixture(root/'inputs');cfg['historical_assertions'][0]['union_bp']=14;compact.write(root/'inputs/config.json',cfg)
   diag=compact.module('coverage_negative','diagnose_coverage.py');auth=root/'auth.json';compact.write(auth,dict(config_sha256=compact.authorization.sha(cfg),source_hashes={str(root/'inputs/ATH.fa'):compact.base.digest(root/'inputs/ATH.fa')}))
   report=diag.diagnose(root/'inputs/config.json',root/'diagnostic.json',authorization_path=auth);self.assertFalse(report['repair_eligible'])
   with self.assertRaisesRegex(ValueError,'successful'):compact.coverage_rules.verify_diagnostic(report,report['source_hashes'])

if __name__=='__main__':unittest.main()
