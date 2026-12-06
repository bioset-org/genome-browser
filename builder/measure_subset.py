#!/usr/bin/env python3
"""Build/validate only a representative subset, then report actual storage."""
import argparse
import importlib.util
import json
from pathlib import Path
import resource
import time
import compact

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('config',type=Path);p.add_argument('output',type=Path);p.add_argument('--regions',type=Path);p.add_argument('--report',type=Path,required=True);p.add_argument('--package',type=Path)
    a=p.parse_args();started=time.monotonic()
    if a.regions:regions=json.loads(a.regions.read_text())
    else:
        from select_subset import choose
        regions=choose(a.config)
    selection_seconds=time.monotonic()-started
    report=compact.build(a.config,a.output,regions=regions)
    report['selection_seconds']=selection_seconds;report['build_peak_rss_mib']=report['peak_rss_mib']
    spec=importlib.util.spec_from_file_location('subset_validation',Path(__file__).resolve().parents[1]/'validation/validate_compact.py');m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
    report['validation']=m.validate(a.output,a.config)
    compact.write(a.output/'validation.json',{k:v for k,v in report['validation'].items() if not k.startswith('temporary_')})
    with (a.output/'SHA256SUMS').open('w') as sums:
        for path in sorted(a.output.rglob('*')):
            if path.is_file() and path.name!='SHA256SUMS':sums.write(f'{compact.base.digest(path)}  {path.relative_to(a.output).as_posix()}\n')
    actual=compact.storage_breakdown(a.output)
    report['projection']['total_bytes']+=actual['total_bytes']-report['storage']['total_bytes'];report['storage']=actual
    report['peak_temporary_bytes']=max(report['peak_temporary_bytes'],actual['total_bytes']+report['validation']['temporary_peak_bytes'])
    if a.package and report['validation']['passed']:
        compact.base.package(a.output,a.package)
        report['subset_archive_bytes']=a.package.stat().st_size
        report['peak_temporary_bytes']=max(report['peak_temporary_bytes'],actual['total_bytes']+report['subset_archive_bytes'])
    report['peak_temporary_allocated_bytes']=max(report['peak_temporary_allocated_bytes'],actual['allocated_bytes']+actual['directory_allocated_bytes']+report['validation']['temporary_peak_allocated_bytes'],actual['allocated_bytes']+actual['directory_allocated_bytes']+(a.package.stat().st_blocks*512 if a.package and a.package.exists() else 0))
    report['projection']['workspace_plan']=compact.workspace.project([p for p in report['storage_phases'] if 'sqlite_tables' in p],report['source_counts'],report['projection'],json.loads((a.output/'manifest.json').read_text()).get('scientific_catalog',{}).get('measurement'),report['validation']['temporary_peak_allocated_bytes'])
    report['projection']['workspace_bytes']=report['projection']['workspace_plan']['planning_allocated_bytes'];report['projection']['workspace_logical_bytes']=report['projection']['workspace_bytes']
    report['peak_rss_mib']=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024
    report['total_elapsed_seconds']=time.monotonic()-started
    compact.write(a.report,report);print(json.dumps(report,indent=2))
    raise SystemExit(0 if report['validation']['passed'] else 1)
