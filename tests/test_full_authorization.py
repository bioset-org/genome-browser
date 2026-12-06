"""Policy/evidence tests using tiny artificial genomes, never research-server data."""
import contextlib
import copy
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import sys
from test_compact import compact,validate
from test_sqlite_integration import final_fixture


class FullAuthorization(unittest.TestCase):
 @classmethod
 def setUpClass(cls):
  cls.temp=tempfile.TemporaryDirectory();cls.root=Path(cls.temp.name);cfg=final_fixture(cls.root/'inputs');cfg['synthetic']=False
  for s in cfg['species']:
   s['fasta']=str(cls.root/'inputs'/s['fasta'])
   for key in ('status_partition','gff_validation'):
    if s.get(key):s[key]['path']=str(cls.root/'inputs'/s[key]['path'])
  for row in cfg.get('coverage_assertions',[]):row['path']=str(cls.root/'inputs'/row['path'])
  cls.config=cls.root/'inputs/config.json';cls.config.write_text(json.dumps(cfg))
  regions={'ATH':{'NC_test.1':[(0,100000)]},'ALY':{'CALY_test.1':[(0,100000)],'CALY_extra.1':[(0,6)]}}
  with contextlib.redirect_stdout(io.StringIO()):
   old=compact.build(cls.config,cls.root/'validated',regions);engine=compact.build(cls.config,cls.root/'engine',regions)
  old['validation']=validate.validate(cls.root/'validated',cls.config)
  assert old['validation']['passed'],old['validation']
  engine.update(benchmark_kind='subset-engine-no-source-validation',source_subset=str(cls.root/'validated'),source_manifest_sha256=old['validation']['manifest_sha256'],validation=dict(passed=False,against_sources=False,prior_source_validation=old['validation']))
  engine['projection']['total_bytes']=1_225_778_403
  engine['projection']['workspace_plan']=dict(planning_allocated_bytes=8_681_291_418,eligible=False,budget_bytes=6*1024**3,includes_validation=True,sqlite_allocation_measured=True,phases=engine['storage_phases'])
  compact.write(cls.root/'validated-report.json',old);compact.write(cls.root/'engine-report.json',engine)
  cls.old=old;cls.engine=engine
  with patch.dict(sys.modules,{'compact':compact}):
   cls.authorizer=compact.module('test_full_authorizer','authorize_full.py');cls.release=compact.module('test_full_release','prepare_release.py')
 @classmethod
 def tearDownClass(cls):cls.temp.cleanup()
 def authorize(self,name='full'):
  # Large free-space value tests policy/evidence, not actual GB allocations.
  with patch.object(compact.authorization.shutil,'disk_usage') as usage:
   usage.return_value=type('Disk',(),{'free':41*1024**3})()
   return self.authorizer.authorize(self.config,self.root/'validated',self.root/'validated-report.json',self.root/'engine',self.root/'engine-report.json',self.root/(name+'.json'),self.root/(name+'-authorization.json'))
 def test_reuses_validated_science_and_old_ineligible_engine_plan(self):
  with patch.object(compact,'build',side_effect=AssertionError('Authorization must not start a build')):receipt=self.authorize('reuse')
  full=json.loads((self.root/'reuse.json').read_text());original=json.loads(self.config.read_text())
  self.assertEqual(compact.authorization.scientific_config(full),compact.authorization.scientific_config(original));self.assertEqual(full['resources']['max_additional_gib'],15);self.assertEqual(full['resources']['distribution_limit_bytes'],2_000_000_000)
  self.assertEqual(receipt['workspace_planning_allocated_bytes'],8_681_291_418);self.assertFalse(receipt['old_workspace_eligible']);self.assertFalse(receipt['full_build_started']);self.assertTrue(receipt['independent_full_validation_required'])
  self.assertEqual(self.engine['validation']['passed'],False);self.assertEqual(receipt['inherited_source_validation_checks'],self.old['validation']['checks'])
 def test_pinned_prior_builders_are_supported_without_revalidating_subset(self):
  old=copy.deepcopy(self.old);engine=copy.deepcopy(self.engine)
  old['builder_sha256']=compact.authorization.VALIDATED_V1;engine['builder_sha256']=compact.authorization.OPTIMIZED_V1
  compact.write(self.root/'pinned-valid.json',old);compact.write(self.root/'pinned-engine.json',engine)
  full=copy.deepcopy(json.loads(self.config.read_text()));full.setdefault('resources',{}).update(max_additional_gib=15,distribution_limit_bytes=2_000_000_000)
  with patch.object(compact.authorization.shutil,'disk_usage') as usage:
   usage.return_value=type('Disk',(),{'free':41*1024**3})()
   receipt=compact.authorization.evaluate(self.config,full,self.root/'validated',self.root/'pinned-valid.json',self.root/'engine',self.root/'pinned-engine.json',compact.builder_fingerprint(),compact.base.digest,self.root)
  self.assertEqual(receipt['engineering_builder_sha256'],compact.authorization.OPTIMIZED_V1)
  self.assertEqual(receipt['validated_builder_sha256'],compact.authorization.VALIDATED_V1)
  with self.assertRaisesRegex(ValueError,'not approved'):
   compact.authorization.evaluate(self.config,full,self.root/'validated',self.root/'pinned-valid.json',self.root/'engine',self.root/'pinned-engine.json','changed-implementation',compact.base.digest,self.root)
 def test_source_configuration_builder_and_sampling_changes_fail_closed(self):
  base=json.loads(self.config.read_text());full=copy.deepcopy(base);full.setdefault('resources',{}).update(max_additional_gib=15,distribution_limit_bytes=2_000_000_000)
  def evaluate():
   with patch.object(compact.authorization.shutil,'disk_usage') as usage:
    usage.return_value=type('Disk',(),{'free':41*1024**3})()
    return compact.authorization.evaluate(self.config,full,self.root/'validated',self.root/'validated-report.json',self.root/'engine',self.root/'engine-bad.json',compact.builder_fingerprint(),compact.base.digest,self.root)
  for change,pattern in [(lambda e:e.update(builder_sha256='wrong'),'engine fingerprint'),(lambda e:e['projection'].update(unsampled_tracks=['absent']),'sampling'),(lambda e:e['projection'].update(total_bytes=2_000_000_001),'exceeds'),(lambda e:e['projection']['workspace_plan'].update(planning_allocated_bytes=15*1024**3+1),'exceeds'),(lambda e:e.update(config_sha256='changed'),'configuration'),(lambda e:e.update(source_manifest_sha256='changed'),'manifest')]:
   bad=copy.deepcopy(self.engine);change(bad);compact.write(self.root/'engine-bad.json',bad)
   with self.assertRaisesRegex(ValueError,pattern):evaluate()
  compact.write(self.root/'engine-bad.json',self.engine);full['species'][0]['assembly']='different'
  with self.assertRaisesRegex(ValueError,'Scientific configuration'):evaluate()
  full=copy.deepcopy(base);full.setdefault('resources',{}).update(max_additional_gib=15,distribution_limit_bytes=2_000_000_000)
  source=Path(next(iter(self.engine['source_hashes'])));original=source.read_bytes()
  try:
   source.write_bytes(original+b'\n')
   with self.assertRaisesRegex(ValueError,'source fingerprint'):evaluate()
  finally:source.write_bytes(original)
 def test_authorized_artificial_full_build_validation_and_release_preparation(self):
  self.authorize('complete');config=self.root/'complete.json';auth=self.root/'complete-authorization.json';output=self.root/'complete-map'
  with patch.object(compact.authorization.shutil,'disk_usage') as usage:
   usage.return_value=type('Disk',(),{'free':41*1024**3})()
   with contextlib.redirect_stdout(io.StringIO()):report=compact.build(config,output,full=True,authorization_path=auth)
   checked=validate.validate(output,config)
   self.assertTrue(checked['passed'],checked);compact.write(self.root/'full-validation.json',checked)
   stale=copy.deepcopy(checked);stale['config_sha256']='wrong';compact.write(self.root/'stale-validation.json',stale)
   with self.assertRaisesRegex(ValueError,'fingerprints'):self.release.prepare(output,config,self.root/'stale-validation.json',self.root/'bad.zip',self.root/'bad-deployment')
   self.assertFalse((self.root/'bad.zip').exists())
   result=self.release.prepare(output,config,self.root/'full-validation.json',self.root/'full.zip',self.root/'deployment')
  m=json.loads((output/'manifest.json').read_text());self.assertFalse(m['subset']);self.assertEqual(m['resource_additional_budget_bytes'],15*1024**3);self.assertEqual(m['resource_reserve_bytes'],5*1024**3);self.assertTrue(report['full_build_started'])
  self.assertFalse(result['live_deployment_performed']);self.assertTrue((self.root/'deployment/browser/data/manifest.json').exists());self.assertTrue((self.root/'deployment/browser/index.html').exists());self.assertTrue((self.root/'full.zip').exists())
  self.assertEqual(json.loads((self.root/'deployment/browser/data/manifest.json').read_text()),m)
 def test_authorization_receipt_tampering_and_low_free_space_rejected(self):
  self.authorize('tamper');config=self.root/'tamper.json';path=self.root/'tamper-authorization.json';saved=json.loads(path.read_text());saved['workspace_planning_allocated_bytes']=1;compact.write(path,saved)
  with patch.object(compact.authorization.shutil,'disk_usage') as usage:
   usage.return_value=type('Disk',(),{'free':41*1024**3})()
   with self.assertRaisesRegex(ValueError,'content changed'):compact.authorization.verify_receipt(path,config,compact.builder_fingerprint(),compact.base.digest,self.root)
   usage.return_value.free=10*1024**3
   with self.assertRaisesRegex(ValueError,'free disk'):compact.authorization.verify_receipt(path,config,compact.builder_fingerprint(),compact.base.digest,self.root)

if __name__=='__main__':unittest.main()
