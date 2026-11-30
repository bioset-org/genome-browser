"""Meaningful interval invariants and reproducible package integration tests."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod);return mod
b=load('builder',ROOT/'builder/build.py');demo=load('demo',ROOT/'builder/demo.py');v=load('validator',ROOT/'validation/validate.py')

class Intervals(unittest.TestCase):
    def test_union_and_midpoints(self):
        rows=[dict(start=0,end=10),dict(start=5,end=15),dict(start=6,end=7),dict(start=20,end=21)]
        bins=b.profile(rows,31,10)
        self.assertEqual([r['covered_bp'] for r in bins],[10,5,1,0])
        self.assertEqual([r['count'] for r in bins],[2,1,1,0])
        self.assertEqual(bins[0]['mean_length'],5.5)
        self.assertIsNone(bins[-1]['mean_length'])
        self.assertEqual(bins[2]['mean_length'],1)
    def test_closed_coordinate_conversion(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);(root/'ref.fa').write_text('>chr1\nACGTACGTAA\n');(root/'a.gff').write_text('chr1\ttest\tgene\t1\t1\t.\t-\t.\tID=one\n')
            cfg=dict(dataset_version='test',license='test',attribution='test',species=[dict(id='ATH',name='test',assembly='test',fasta='ref.fa',sources=[dict(id='gff',path='a.gff',format='gff3',role='annotation',method='test',pipeline_version='test')])])
            (root/'config.json').write_text(json.dumps(cfg));b.build(root/'config.json',root/'out')
            rows=json.loads((root/'out/ATH/chr1/blocks/0.json').read_text());self.assertEqual((rows[0]['start'],rows[0]['end']),(0,1));self.assertEqual(rows[0]['orientation'],'-')
    def test_package_validation_and_reproducibility(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);demo.generate(root/'inputs')
            for name in ['one','two']:b.build(root/'inputs/config.json',root/name)
            self.assertTrue(v.validate(root/'one')['passed'])
            self.assertEqual((root/'one/SHA256SUMS').read_text(),(root/'two/SHA256SUMS').read_text())
            b.package(root/'one',root/'one.zip');b.package(root/'two',root/'two.zip')
            self.assertEqual(b.digest(root/'one.zip'),b.digest(root/'two.zip'))
            target=root/'one/ATH/chr1/blocks/0.json';target.write_text('[]')
            self.assertFalse(v.validate(root/'one')['passed'])
    def test_duplicate_and_authority_fail_closed(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);demo.generate(root/'inputs');p=root/'inputs/config.json';cfg=json.loads(p.read_text())
            cfg['expected_coverage']=[dict(species='ATH',chromosome='chr1',kind='class',label='periodic',union_bp=1)]
            p.write_text(json.dumps(cfg))
            with self.assertRaisesRegex(ValueError,'coverage discrepancy'):b.build(p,root/'bad')
            self.assertFalse((root/'bad').exists())
            cfg.pop('expected_coverage');p.write_text(json.dumps(cfg));rows=root/'inputs/ATH.tsv'
            text=rows.read_text();rows.write_text(text+text.splitlines()[1]+'\n')
            with self.assertRaisesRegex(ValueError,'Duplicate'):b.build(p,root/'duplicate')
            self.assertFalse((root/'duplicate').exists())
    def test_unknown_chromosome_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);demo.generate(root/'inputs');f=root/'inputs/ATH.tsv';f.write_text(f.read_text().replace('chr1','unknown'))
            with self.assertRaisesRegex(ValueError,'Unknown chromosome'):b.build(root/'inputs/config.json',root/'bad')


class DiscoveryAndStatus(unittest.TestCase):
    def test_read_only_discovery(self):
        discover=load('discovery',ROOT/'builder/discover_inputs.py')
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);path=root/'results/repeats/thaliana/genome.fasta';path.parent.mkdir(parents=True);path.write_text('>NC_test.1 chromosome 1\nACGTN\n')
            before=path.read_bytes();report=discover.discover(root,checksums=True,reference_inventory=True)
            row=next(r for r in report['inputs'] if r['label']=='ATH sequence')
            self.assertEqual(row['total_sequence_bp'],5);self.assertEqual(row['detected_format'],'fasta')
            self.assertEqual(len(row['sha256']),64);self.assertEqual(path.read_bytes(),before)
            self.assertTrue(report['missing_required'])
    def test_unclassified_cannot_overlap_structure(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);demo.generate(root/'inputs');p=root/'inputs/ATH-status.tsv'
            p.write_text(p.read_text().replace('\tanalyzed\n','\tunclassified\n'))
            with self.assertRaisesRegex(ValueError,'Unclassified interval overlaps'):b.build(root/'inputs/config.json',root/'bad')
    def test_n_runs_preserved_across_chunks(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);demo.generate(root/'inputs');b.build(root/'inputs/config.json',root/'out')
            for i in [0,1]:
                rows=json.loads((root/f'out/ATH/chr1/blocks/{i}.json').read_text())
                gap=next(r for r in rows if r['role']=='gap')
                self.assertEqual((gap['start'],gap['end']),(65530,65550))

if __name__=='__main__':unittest.main()
