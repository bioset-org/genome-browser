#!/usr/bin/env python3
"""Read-only input/resource preflight; optional streaming size estimate."""
import argparse
import importlib.util
import json
import math
from pathlib import Path
import shutil


def plan(config,output_parent,scan=False):
    config=Path(config).resolve();cfg=json.loads(config.read_text());parent=Path(output_parent).resolve()
    if cfg.get('engine')=='compact':
        return dict(dataset_version=cfg['dataset_version'],ready=False,full_build_started=False,estimates=None,message='Fixed serialization estimates are retired. Run builder/measure_subset.py CONFIG SUBSET_OUTPUT --report REPORT to obtain actual per-type/per-track/per-resolution bytes and source-weighted projections.',input_root=cfg.get('research_root','/root/projects/kmeromics'),output_parent=str(parent))
    probe=parent
    while not probe.exists():probe=probe.parent
    available=shutil.disk_usage(probe).free
    paths={};missing=[]
    def add(source):
        p=(config.parent/source['path']).resolve()
        if not p.is_file():
            if not source.get('optional'):missing.append(str(p))
            return
        paths[str(p)]=p.stat().st_size
    for s in cfg['species']:
        add(dict(path=s['fasta']))
        for src in s['sources']:
            add(src)
            if src.get('family_catalog'):add(dict(path=src['family_catalog']))
        add(s['status_partition'])
        if s.get('gff_validation'):add(s['gff_validation'])
    for src in cfg['coverage_assertions']:add(src)
    reserve=cfg.get('resources',{}).get('minimum_free_gib',25)*1024**3
    report=dict(config=str(config),dataset_version=cfg['dataset_version'],output_parent=str(parent),
                input_files=len(paths),input_bytes=sum(paths.values()),missing_required=sorted(set(missing)),
                free_bytes=available,minimum_free_bytes=reserve,ready=not missing and available>=reserve,
                memory=dict(sqlite_cache_mib=64,workers=1,target_peak_gib='under 2; real-data measurement pending',recommended_virtual_memory_limit_gib=8),
                scope=[dict(species=s['id'],assembly_sequences=s['expected_sequence_count'],assembly_bp=s['expected_length'],analyzed_sequences=len(s['analyzed_chromosomes']),analyzed_bp=s['expected_analyzed_length'],not_analyzed_bp=s['expected_length']-s['expected_analyzed_length']) for s in cfg['species']],
                excluded_inputs=cfg.get('excluded_inputs',[]),license_status=cfg.get('redistribution_status','not specified'),
                notes=['Size ranges are planning estimates, not measured real-output sizes. No classifier is run.',
                       'Build is serial; run validation and packaging sequentially, not concurrently.',
                       'Builder scratch is created beside the final map and removed on success/failure.',
                       'Packaging needs a second map-sized allocation; keep at least 1 GiB emergency headroom.'])
    if scan and not missing:
        spec=importlib.util.spec_from_file_location('map_disk_plan',Path(__file__).with_name('disk_build.py'));disk=importlib.util.module_from_spec(spec);spec.loader.exec_module(disk)
        total_records=serialized=chunk_serialized=0;counts=[]
        for s in cfg['species']:
            primary=set(s['analyzed_chromosomes']);aliases=s['aliases']
            for src in s['sources']:
                p=(config.parent/src['path']).resolve()
                if not p.is_file():continue
                count=0
                for row in disk.normalized_rows(src,p):
                    ch=aliases.get(row['chromosome'],row['chromosome'])
                    if ch not in primary:continue
                    a,b=int(row['start']),int(row['end'])
                    if src['coordinates']=='1-based-inclusive':a-=1
                    copies=(b-1)//65536-a//65536+1
                    # Conservatively charge normalized fields/provenance and optional family metadata.
                    size=len(json.dumps(row).encode())+1100+(800 if src.get('family_catalog') else 0)
                    serialized+=size;chunk_serialized+=size*copies;count+=1
                counts.append(dict(species=s['id'],source=src['id'],normalized_records=count));total_records+=count
        reference=sum(s['expected_length'] for s in cfg['species'])
        # Status/search/sparse profiles depend on actual topology. Report broad bounds.
        map_lower=reference+chunk_serialized
        map_upper=reference+2*chunk_serialized+1024**3
        workspace=max(4*serialized+map_upper,2*map_upper)+1024**3
        report['streaming_estimate']=dict(normalized_source_records=total_records,source_counts=counts,
            estimated_map_bytes_range=[map_lower,map_upper],estimated_zip_bytes_range=[map_lower,map_upper],
            estimated_peak_workspace_bytes=workspace,ready_with_estimate=available>=max(reserve,workspace),
            caveat='Conservative modeled serialized bytes; not an exact forecast. Status/search/profile topology and filesystem inode overhead vary.')
        report['ready']=report['ready'] and report['streaming_estimate']['ready_with_estimate']
    return report

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('config',type=Path);p.add_argument('--output-parent',type=Path,required=True);p.add_argument('--scan',action='store_true');p.add_argument('--report',type=Path)
    args=p.parse_args();result=plan(args.config,args.output_parent,args.scan);text=json.dumps(result,indent=2)+'\n'
    if args.report:args.report.write_text(text)
    print(text,end='');raise SystemExit(0 if result['ready'] else 1)
