"""Scaled, artificial replicas of real source shapes; no research results."""
import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[1]
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
base=load('base_real',ROOT/'builder/build.py')
validator=load('validate_real',ROOT/'validation/validate.py')


def fixture(root):
    root=Path(root);root.mkdir(parents=True,exist_ok=True)
    species=[];partitions=['species\tchromosome\tstart\tend\tknown\tindependent']
    summaries=['species\tchromosome\tlength\tknown\tindependent\tcombined']
    for sp,canonical in [('ATH','NC_test.1'),('ALY','CALY_test.1')]:
        raw=canonical if sp=='ATH' else 'ENA|CALY_test|CALY_test.1'
        seq='A'*65530+'N'*20+'CGTA'*58612+'GT';assert len(seq)==300000
        extra='>ENA|CALY_extra|CALY_extra.1 unplaced\nACGTNN\n' if sp=='ALY' else ''
        (root/f'{sp}.fa').write_text(f'>{raw}\n{seq}\n'+extra)
        aliases={raw:canonical,sp+'_'+canonical:canonical}
        lengths={canonical:300000}
        if extra:aliases['ENA|CALY_extra|CALY_extra.1']='CALY_extra.1';lengths['CALY_extra.1']=6
        sources=[]
        def src(identity,role,filename,**options):
            value=dict(id=identity,path=filename,role=role,format='tsv',coordinates='0-based-half-open',method='artificial fixture',pipeline_version='test',scope='primary',species_filter=sp,**options);sources.append(value);return value
        for identity,cls,a,b in [('periodic','periodic',70000,72000),('monomer','periodic_monomer',70100,70200),('homology','draft_homology',80000,81000),('gene','gene',1000,2000)]:
            (root/f'{sp}-{identity}.tsv').write_text(f'species\tchromosome\tstart\tend\tstructural_class\tfamily\tlabel\n{sp}\t{canonical}\t{a}\t{b}\t{cls}\tF01\t{sp}_{identity}\n')
            totals=['reference_known','classified'] if cls=='gene' else ['independent_structure','classified'] if cls!='periodic_monomer' else []
            src(identity,'annotation' if cls=='gene' else 'structure',f'{sp}-{identity}.tsv',total_memberships=totals)
        intervals=[(0,1000,0,0),(1000,2000,1,0),(2000,70000,0,0),(70000,72000,0,1),(72000,80000,0,0),(80000,81000,0,1),(81000,300000,0,0)]
        for a,b,k,i in intervals:partitions.append(f'{sp}\t{canonical}\t{a}\t{b}\t{k}\t{i}')
        src('accounting','evidence','partition.tsv',format_override='unused')
        sources[-1].pop('format_override');sources[-1].update(format='coverage_flags',partition=True,countable=False,coverage_flags=dict(reference_known=['known'],independent_structure=['independent'],research_combined=['known','independent']))
        src('missing-single','evidence','not-yet-created.tsv.gz',optional=True)
        summaries.append(f'{sp}\t{canonical}\t300000\t1000\t3000\t4000');summaries.append(f'{sp}\tTOTAL\t300000\t1000\t3000\t4000')
        species.append(dict(id=sp,name='synthetic '+sp,assembly='synthetic',fasta=f'{sp}.fa',aliases=aliases,expected_length=sum(lengths.values()),expected_analyzed_length=300000,
                            expected_chromosome_lengths=lengths,expected_sequence_count=len(lengths),analyzed_chromosomes=[canonical],sources=sources,
                            status_partition=dict(id='status',path='partition.tsv',pipeline_version='test')))
    (root/'partition.tsv').write_text('\n'.join(partitions)+'\n');(root/'summary.tsv').write_text('\n'.join(summaries)+'\n')
    cfg=dict(engine='disk',dataset_version='synthetic-real-adapters',synthetic=True,license='CC0 synthetic',attribution='artificial fixture',resources=dict(minimum_free_gib=0),species=species,
             coverage_assertions=[dict(id='summary',path='summary.tsv',length_column='length',columns={key:dict(kind='total',label=label) for key,label in [('known','reference_known'),('independent','independent_structure'),('combined','classified')]})])
    (root/'config.json').write_text(json.dumps(cfg,indent=2)+'\n');return cfg


class RealIntegration(unittest.TestCase):
    def test_checked_inventory_config(self):
        cfg=json.loads((ROOT/'builder/real-ath-aly.preliminary.json').read_text())
        ath,aly=cfg['species'];self.assertEqual(ath['expected_length'],119146348)
        self.assertEqual(len(aly['expected_chromosome_lengths']),783);self.assertEqual(len(aly['analyzed_chromosomes']),8)
        self.assertEqual(aly['expected_length']-aly['expected_analyzed_length'],35211971)
        self.assertIn('CALYLY010000112.1',aly['analyzed_chromosomes'])
        self.assertNotIn('CALYLY010000002.1',aly['analyzed_chromosomes'])
        self.assertEqual(aly['aliases']['ENA|CALYLY010000112|CALYLY010000112.1'],'CALYLY010000112.1')
        self.assertTrue(all('single_flank' not in src['path'] for sp in cfg['species'] for src in sp['sources']))
    def test_streamed_build_and_independent_validation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);fixture(root/'inputs')
            with contextlib.redirect_stdout(io.StringIO()):m=base.build(root/'inputs/config.json',root/'map')
            self.assertEqual(m['schema_version'],'1.1.0');self.assertTrue(validator.validate(root/'map')['passed'])
            with contextlib.redirect_stdout(io.StringIO()):base.build(root/'inputs/config.json',root/'map-copy')
            self.assertEqual((root/'map/SHA256SUMS').read_text(),(root/'map-copy/SHA256SUMS').read_text())
            aly=next(s for s in m['species'] if s['id']=='ALY');extra=next(c for c in aly['chromosomes'] if c['id']=='CALY_extra.1')
            self.assertEqual(extra['analysis_scope'],'not analyzed');self.assertEqual(aly['not_analyzed_length'],6)
            rows=json.loads((root/'map/ALY/CALY_extra.1/blocks/0/0.json').read_text())
            self.assertEqual({r['structural_class'] for r in rows},{'not_analyzed','unknown_sequence'})
            stat=json.loads((root/'map/validation.json').read_text());self.assertEqual(len(stat['reconciliations']),12)
            self.assertTrue(all(r['passed'] for r in stat['reconciliations']));self.assertEqual(len(stat['exclusions']),2)
            (root/'map/ALY/CALY_extra.1/sequence/0.txt').write_text('CCCCCC')
            self.assertFalse(validator.validate(root/'map')['passed'])
    def test_failed_coverage_leaves_report_and_no_map(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);fixture(root/'inputs');p=root/'inputs/summary.tsv';p.write_text(p.read_text().replace('\t4000','\t4001'))
            with contextlib.redirect_stdout(io.StringIO()),self.assertRaisesRegex(ValueError,'coverage discrepancies'):base.build(root/'inputs/config.json',root/'map')
            self.assertFalse((root/'map').exists());report=json.loads((root/'map.failure.json').read_text())
            self.assertFalse(report['passed']);self.assertTrue(report['discrepancies'])
    def test_native_monomer_bed_and_unsorted_flag_rejection(self):
        disk=load('disk_adapter_test',ROOT/'builder/disk_build.py')
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);p=root/'monomer.bed';p.write_text('NC_test.1\t0\t10\tPMF1\tSEG1\tATH\n')
            self.assertEqual(list(disk.normalized_rows(dict(format='bed6',species_filter='ATH'),p))[0]['family'],'PMF1')
            p.write_text('species\tchromosome\tstart\tend\town\nATH\tNC_test.1\t1\t3\t1\n')
            with self.assertRaisesRegex(ValueError,'noncontiguous'):list(disk.normalized_rows(dict(format='coverage_flags',partition=True,species_filter='ATH',coverage_flags=dict(own=['own'])),p))


class RealNativeInputs(unittest.TestCase):
    def test_repeatmasker_ena_alias_and_orientation(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);cfg=fixture(root/'inputs');s=cfg['species'][1]
            (root/'inputs/aly.out').write_text('20 0 0 0 ENA|CALY_test|CALY_test.1 1 1 (299999) C TEST LTR/Gypsy (4) 2 1 1\n')
            s['sources'].append(dict(id='rm-native',path='aly.out',role='annotation',format='repeatmasker',coordinates='1-based-inclusive',scope='primary',method='synthetic RM record',pipeline_version='test'))
            (root/'inputs/config.json').write_text(json.dumps(cfg))
            with contextlib.redirect_stdout(io.StringIO()):base.build(root/'inputs/config.json',root/'map')
            records=json.loads((root/'map/ALY/CALY_test.1/blocks/0/0.json').read_text());r=next(r for r in records if r['source_dataset']=='rm-native')
            self.assertEqual((r['start'],r['end'],r['orientation']),(0,1,'-'));self.assertEqual((r['structural_class'],r['subclass']),('LTR','Gypsy'))
            self.assertIsNone(r['confidence']);self.assertTrue(validator.validate(root/'map')['passed'])
    def test_read_only_preflight_does_not_require_optional_single(self):
        planner=load('real_planner',ROOT/'builder/plan_real.py')
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);fixture(root/'inputs')
            result=planner.plan(root/'inputs/config.json',root/'output')
            self.assertTrue(result['ready']);self.assertEqual(result['missing_required'],[])
            self.assertFalse((root/'output').exists())
    def test_discovery_does_not_mislabel_nine_column_partition(self):
        discover=load('discovery_format',ROOT/'builder/discover_inputs.py')
        with tempfile.TemporaryDirectory() as tmp:
            path=Path(tmp)/'partition.tsv';path.write_text('species\tchromosome\tstart\tend\tperiodic\tassigned\tunresolved\tmonomer\thomology\nATH\tNC_test.1\t0\t100\t1\t1\t0\t1\t0\n')
            self.assertEqual(discover.inspect(path,'tsv')['detected_format'],'tabular')
    def test_missing_single_pair_is_not_a_required_dependency(self):
        import gzip
        discover=load('discovery_optional',ROOT/'builder/discover_inputs.py')
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);relative='results/genome_structure/residual_single_flank_mass/accepted.tsv.gz'
            self.assertNotIn(relative,discover.discover(root)['missing_required'])
            union=root/'results/genome_structure/residual_single_flank_mass/candidate_union.tsv.gz';union.parent.mkdir(parents=True)
            with gzip.open(union,'wt') as f:f.write('species\tchromosome\tstart\tend\n')
            self.assertIn(relative,discover.discover(root)['missing_required'])
    def test_archive_has_fixed_timestamp_and_rejects_overwrite(self):
        import zipfile
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp);fixture(root/'inputs')
            with contextlib.redirect_stdout(io.StringIO()):base.build(root/'inputs/config.json',root/'map')
            base.package(root/'map',root/'map.zip')
            with zipfile.ZipFile(root/'map.zip') as z:self.assertEqual(z.getinfo('SHA256SUMS').date_time,(2020,1,1,0,0,0))
            with self.assertRaisesRegex(ValueError,'Archive output exists'):base.package(root/'map',root/'map.zip')

if __name__=='__main__':unittest.main()
