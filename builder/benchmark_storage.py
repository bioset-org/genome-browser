#!/usr/bin/env python3
"""Engineering measurements using a previously source-validated real subset.

Default: lossless dictionary repacking, with every value checked and all other
payload files unchanged. --engine-probe: rerun only subset building (not the
expensive independent source validation), measuring the new stage lifetimes.
Neither mode authorizes or starts a full build.
"""
import argparse
import copy
import gzip
import json
import math
import os
from pathlib import Path
import resource
import shutil
import sqlite3
import tempfile
import time
import compact


def verify(root):
    expected=set()
    for line in (root/'SHA256SUMS').read_text().splitlines():
        sha,name=line.split('  ',1);p=root/name
        if not p.resolve().is_relative_to(root.resolve()) or not p.is_file() or compact.base.digest(p)!=sha:raise ValueError('Validated subset checksum mismatch: '+name)
        expected.add(name)
    if expected!={p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and p.name!='SHA256SUMS'}:raise ValueError('Validated subset file inventory differs')


def checksums(root):
    with (root/'SHA256SUMS').open('x') as f:
        for p in sorted(root.rglob('*')):
            if p.is_file() and p.name!='SHA256SUMS':f.write(f'{compact.base.digest(p)}  {p.relative_to(root).as_posix()}\n')


def benchmark(source,measurement,output,report_path,engine_probe=False,package=None,config=None):
    if engine_probe and package:raise ValueError('Engine-only probe is not independently validated; package the transport-equivalent benchmark instead')
    started=time.monotonic();source=Path(source).resolve();output=Path(output).resolve();old=json.loads(Path(measurement).read_text());m=json.loads((source/'manifest.json').read_text())
    if output.exists() or Path(report_path).exists() or (package and Path(package).exists()):raise ValueError('Output/report/archive exists; choose fresh paths')
    cfg_root=Path(json.loads((source/'build-config.json').read_text()).get('research_root','/root/projects/kmeromics')).resolve()
    for target in [output,Path(report_path).resolve(),*([Path(package).resolve()] if package else [])]:
        if target.is_relative_to(source) or source.is_relative_to(target) or target.is_relative_to(compact.HERE.parent) or target.is_relative_to(cfg_root):raise ValueError('Keep benchmark outputs outside the source subset, Git and read-only research tree')
    if Path(report_path).resolve().is_relative_to(output):raise ValueError('Report must be outside the map')
    if output.is_relative_to(compact.HERE.parent) or output.is_relative_to(Path('/root/projects/kmeromics')):raise ValueError('Outputs must stay outside Git and read-only research data')
    proof=old.get('validation',{})
    if not proof.get('passed') or not proof.get('against_sources') or proof.get('manifest_sha256')!=compact.base.digest(source/'manifest.json'):raise ValueError('Matching source-validated subset measurement required')
    if not m.get('subset'):raise ValueError('Benchmark requires a representative subset, never a full build')
    verify(source)
    output.parent.mkdir(parents=True,exist_ok=True);guard=compact.resources.Guard(output.parent,max(5*1024**3,m.get('resource_reserve_bytes',0)))
    guard.check();peak=0;stage_peak=0;phases=[]
    if engine_probe:
        # Identical inputs/regions, no research algorithm, no scientific validation.
        build_config=Path(config).resolve() if config else source/'build-config.json'
        cfg=json.loads(build_config.read_text())
        if not config and any(not Path(s['fasta']).is_absolute() or any(not Path(src['path']).is_absolute() for src in s['sources']) for s in cfg['species']):raise ValueError('Cached config has relative input paths; pass --config ORIGINAL_CONFIG')
        if compact.hashlib.sha256(compact.json_bytes(cfg)).hexdigest()!=old['config_sha256']:raise ValueError('Engine benchmark requires the identical measured scientific configuration')
        report=compact.build(build_config,output,regions=m['coverage_regions'])
        if report['source_hashes']!=old['source_hashes']:raise ValueError('Source fingerprints changed; do not inherit old engineering rates')
        report['validation']=dict(passed=False,against_sources=False,status='not repeated: engineering build only',prior_source_validation=proof)
        prior_temp=proof.get('temporary_peak_allocated_bytes')
        report['projection']['workspace_plan']=compact.workspace.project([p for p in report['storage_phases'] if 'sqlite_tables' in p],report['source_counts'],report['projection'],json.loads((output/'manifest.json').read_text()).get('scientific_catalog',{}).get('measurement'),prior_temp)
        report['projection']['workspace_bytes']=report['projection']['workspace_plan']['planning_allocated_bytes'];report['projection']['workspace_logical_bytes']=report['projection']['workspace_bytes']
        report['projection']['workspace_plan']['validation_basis']='Prior same-source/same-region subset allocation, extrapolated; new complete validation not performed'
        report['full_build_eligible']=False
    else:
        with tempfile.TemporaryDirectory(prefix='dictionary-benchmark-',dir=output.parent) as scratch:
            db=sqlite3.connect(Path(scratch)/'digests.sqlite');db.execute('PRAGMA cache_size=-8192');db.execute('PRAGMA temp_store=FILE');guard.watch(db)
            try:
                output.mkdir();reader=compact.store.Reader(source,m)
                # Link immutable bytes where possible. Never write through a link.
                for p in source.rglob('*'):
                    if not p.is_file():continue
                    name=p.relative_to(source)
                    if name.as_posix() in ('manifest.json','SHA256SUMS','validation.json') or (name.parts[0]=='dictionaries' and name.parts[1]!='labels'):continue
                    target=output/name;target.parent.mkdir(parents=True,exist_ok=True);guard.check(p.stat().st_size)
                    try:os.link(p,target)
                    except OSError:shutil.copyfile(p,target)
                db.execute('CREATE TABLE label_lookup(digest BLOB PRIMARY KEY,id INTEGER) WITHOUT ROWID')
                for first,end,path in m['dictionaries']['labels']:
                    for i,value in enumerate(json.loads(gzip.decompress((source/path).read_bytes())),first):db.execute('INSERT INTO label_lookup VALUES(?,?)',(compact.hashlib.sha256(compact.json_bytes(value)).digest(),i))
                class Labels:
                    def find(self,value):
                        row=db.execute('SELECT id FROM label_lookup WHERE digest=?',(compact.hashlib.sha256(compact.json_bytes(value)).digest(),)).fetchone();return row[0] if row else None
                    def get(self,index):return reader.value('labels',index)
                atoms=compact.store.Pool(db,'json_atoms',output,guard);templates=compact.store.Pool(db,'json_templates',output,guard);values=compact.store.Pool(db,'values',output,guard,compact.store.Templates(templates,atoms,Labels()));values.codec.values=values
                raw_total=sum(len(compact.json_bytes(value)) for first,end,path in m['dictionaries']['values'] for value in (reader.value('values',i) for i in range(first,end)))
                catalog_raw=m.get('scientific_catalog',{}).get('measurement',{}).get('new_dictionary_raw_bytes',0);boundary=raw_total-catalog_raw;raw=0;core_bytes=None;count=0
                def usage(phase):
                    nonlocal peak,stage_peak
                    db.commit();allocated=sum(p.stat().st_blocks*512 for p in Path(scratch).rglob('*'));stage_peak=max(stage_peak,allocated);peak=max(peak,guard.check());phases.append(dict(phase=phase,digest_index_allocated_bytes=allocated,additional_allocated_bytes=guard.check()))
                def dictionary_bytes():return sum(p.stat().st_size for name in ('values','json_atoms','json_templates') for p in (output/'dictionaries'/name).rglob('*') if p.is_file())
                for first,end,path in m['dictionaries']['values']:
                    for i in range(first,end):
                        value=reader.value('values',i)
                        if i==0:
                            if value is not None:raise ValueError('Compact dictionary ID zero must be null')
                        elif values.intern(value)!=i:raise ValueError('Original dictionary has duplicate/noncanonical value IDs; lossless repacking requires stable unique IDs')
                        raw+=len(compact.json_bytes(value));count+=1
                        if raw==boundary:
                            for pool in (values,templates,atoms):pool.flush()
                            core_bytes=dictionary_bytes();usage('ordinary-dictionary-complete')
                        if count%4096==0:usage('dictionary-page')
                for pool in (values,templates,atoms):pool.flush()
                if core_bytes is None:
                    if not catalog_raw:core_bytes=dictionary_bytes()
                    else:raise ValueError('Catalog dictionary census does not align with original value IDs')
                new=copy.deepcopy(m);new['dictionaries']={'labels':m['dictionaries']['labels'],'values':values.pages,'json_templates':templates.pages,'json_atoms':atoms.pages}
                new['dictionary_codecs']={'values':dict(codec='lossless-json-template-v1',templates='json_templates',atoms='json_atoms')}
                new['resource_reserve_bytes']=guard.reserve;new['resource_additional_budget_bytes']=guard.budget
                newreader=compact.store.Reader(output,new)
                for first,end,path in m['dictionaries']['values']:
                    for i in range(first,end):
                        if compact.json_bytes(newreader.value('values',i))!=compact.json_bytes(reader.value('values',i)):raise ValueError('Lossless dictionary equivalence failed at ID '+str(i))
                usage('all-values-compared');compact.write(output/'manifest.json',new)
                compact.write(output/'validation.json',dict(passed=True,against_sources=False,kind='lossless dictionary transport equivalence',values_compared=count,prior_source_validation=proof,source_manifest_sha256=compact.base.digest(source/'manifest.json'),manifest_sha256=compact.base.digest(output/'manifest.json')))
                checksums(output);storage=compact.storage_breakdown(output);projection=copy.deepcopy(old['projection'])
                rows=old['source_counts'];ratio=sum(r['full_records'] for r in rows)/max(1,sum(r['subset_records'] for r in rows));label_bytes=sum((source/p[2]).stat().st_size for p in m['dictionaries']['labels'])
                full_raw=projection['dictionary_census']['full_unique_raw_bytes'];projection['dictionary_bytes']=math.ceil(core_bytes*full_raw/max(1,boundary)+label_bytes*ratio)
                graph=m.get('scientific_catalog',{}).get('measurement',{});attribute_ratio=sum(v['attribute_bytes'] for v in graph.get('full',{}).values())/max(1,sum(v['attribute_bytes'] for v in graph.get('exported',{}).values()))
                if graph:projection['catalog_dictionary_bytes']=math.ceil((dictionary_bytes()-core_bytes)*attribute_ratio)
                assets=compact.HERE.parent;application_bytes=sum(p.stat().st_size for directory in (assets/'browser',assets/'docs') for p in directory.rglob('*') if p.is_file() and not p.is_relative_to(assets/'browser/data'))+(assets/'README.md').stat().st_size+(assets/'LICENSE').stat().st_size
                projection['total_bytes']=application_bytes-old['projection']['application_bytes']+old['projection']['total_bytes']-old['projection']['dictionary_bytes']-old['projection'].get('catalog_dictionary_bytes',0)+projection['dictionary_bytes']+projection.get('catalog_dictionary_bytes',0)
                projection['application_bytes']=application_bytes
                for key in ('workspace_bytes','workspace_logical_bytes','workspace_plan'):projection.pop(key,None)
                projection['workspace_status']='Not projected from repacking. Run --engine-probe to measure current builder stage allocation.'
                projection['method']='Measured lossless value/template/atom compressed bytes split at exact ordinary/catalog raw census boundary; unchanged index/detail/profile/reference projections inherited from source-validated report'
                report=dict(storage=storage,projection=projection,validation=dict(passed=True,against_sources=False,kind='transport equivalence',values_compared=count,prior_source_validation=proof),full_build_eligible=False,storage_phases=phases,peak_additional_allocated_bytes=peak,peak_digest_stage_allocated_bytes=stage_peak,
                            dictionary_breakdown=dict(ordinary_values_templates_atoms_bytes=core_bytes,catalog_incremental_values_templates_atoms_bytes=dictionary_bytes()-core_bytes,labels_bytes=label_bytes,shared_with_labels=True))
            finally:db.close()
    report.update(benchmark_kind='subset-engine-no-source-validation' if engine_probe else 'lossless-dictionary-repacking',source_subset=str(source),source_measurement=str(measurement),source_manifest_sha256=compact.base.digest(source/'manifest.json'),full_build_started=False,elapsed_seconds=time.monotonic()-started,peak_rss_mib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024)
    if package:
        compact.base.package(output,package);report['archive_bytes']=Path(package).stat().st_size;guard.check();report['peak_additional_allocated_bytes']=guard.peak_allocated_bytes
    report['elapsed_seconds']=time.monotonic()-started
    guard.check(len(compact.json_bytes(report)));compact.write(report_path,report);return report


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('subset',type=Path);p.add_argument('--source-report',required=True,type=Path);p.add_argument('--output',required=True,type=Path);p.add_argument('--report',required=True,type=Path);p.add_argument('--engine-probe',action='store_true');p.add_argument('--config',type=Path);p.add_argument('--package',type=Path);a=p.parse_args()
    print(json.dumps(benchmark(a.subset,a.source_report,a.output,a.report,a.engine_probe,a.package,a.config),indent=2))
