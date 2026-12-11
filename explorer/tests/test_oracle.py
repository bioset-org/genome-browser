"""Reuse the pinned phase-1 independent Python oracle without copying its code."""
import importlib.util,json,os,random,subprocess,unittest
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
CORE=Path(os.environ.get('KMEROMICS_CORE_ROOT',ROOT.parent/'kmeromics-core-phase1'))
class IndependentOracle(unittest.TestCase):
 def test_pinned_reference(self):
  if not (CORE/'core/tests/reference.py').exists():self.skipTest('Set KMEROMICS_CORE_ROOT to the pinned phase-1 checkout')
  revision=subprocess.check_output(['git','rev-parse','HEAD'],cwd=CORE,text=True).strip()
  self.assertEqual(revision,'b42e491c6ea5d5abb6420c0087ac6297c87610b4')
  spec=importlib.util.spec_from_file_location('phase1_oracle',CORE/'core/tests/reference.py');ref=importlib.util.module_from_spec(spec);spec.loader.exec_module(ref)
  rng=random.Random(712);sequence='AAAATATATACGT'+''.join(rng.choice('ACGTACGTNry') for _ in range(70))+'AAAA'
  cases=[dict(sequence=sequence,k=k,strand=strand,start=3,end=len(sequence)-2,mask=mask,query=query) for k in range(1,7) for strand in range(4) for mask in [None,[],[[3,20],[18,30],[45,70]]] for query in ['AAA','ATAT']]
  actual=json.loads(subprocess.check_output(['node','explorer/tests/oracle_runner.cjs'],input=json.dumps(cases),cwd=ROOT,text=True))
  for c,r in zip(cases,actual):
   seq=c['sequence'][c['start']:c['end']];expected,_=ref.calculate(seq,c['k'],c['mask'],strand=c['strand'],start=c['start'])
   self.assertEqual(list(map(int,r['counts'])),expected['counts'])
   if c['strand']==3:self.assertEqual(list(map(int,r['reverse'])),expected['reverse_counts'])
   for key in ['selected','canonical','ambiguous','source_starts','selected_starts','bases']:
    self.assertEqual(list(map(int,r['stats'][key])) if key=='bases' else int(r['stats'][key]),expected[key])
   search,matches=ref.calculate(seq,0,c['mask'],query=c['query'],start=c['start'])
   self.assertEqual([(int(x['start']),int(x['end']),x['orientation']) for x in r['matches']],[(x['start'],x['end'],x['orientation']) for x in matches])
   for key in ['source_query_starts','selected_query_starts','matches_forward','matches_reverse']:self.assertEqual(int(r['search'][key]),search[key])
if __name__=='__main__':unittest.main()
