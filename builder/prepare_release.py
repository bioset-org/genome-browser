#!/usr/bin/env python3
"""Prepare a validated full-map ZIP and versioned static tree; never deploy live."""
import argparse
import json
import os
from pathlib import Path
import shutil
import compact


def prepare(data,config,validation_report,archive,deployment):
    data=Path(data).resolve();config=Path(config).resolve();archive=Path(archive).resolve();deployment=Path(deployment).resolve()
    m=json.loads((data/'manifest.json').read_text());cfg=json.loads(config.read_text());proof=json.loads(Path(validation_report).read_text());research=Path(cfg.get('research_root','/root/projects/kmeromics')).resolve()
    if archive.exists() or deployment.exists():raise ValueError('Choose fresh archive and deployment preparation paths')
    for target in (archive,deployment):
        if target.is_relative_to(data) or data.is_relative_to(target) or target.is_relative_to(research) or target.is_relative_to(compact.HERE.parent):raise ValueError('Release outputs must be outside source data, research and Git')
    if m.get('subset') is not False or m.get('schema_version')!='2.0.0':raise ValueError('Only a complete Compact Schema 2 map can be prepared here')
    if not m.get('synthetic') and not m.get('full_build_authorization'):raise ValueError('Full scientific build authorization missing')
    if not proof.get('passed') or not proof.get('against_sources') or proof.get('errors') or proof.get('synthetic')!=m.get('synthetic'):raise ValueError('Successful independent validation of this complete map is required')
    if compact.authorization.sha(cfg)!=compact.authorization.sha(json.loads((data/'build-config.json').read_text())):raise ValueError('Release configuration differs from the full build configuration')
    if m.get('full_build_authorization') and m['full_build_authorization']['config_sha256']!=compact.authorization.sha(cfg):raise ValueError('Release configuration differs from the build authorization')
    if proof.get('manifest_sha256')!=compact.base.digest(data/'manifest.json') or proof.get('config_sha256')!=compact.authorization.sha(cfg) or proof.get('source_hashes')!=m.get('source_hashes'):raise ValueError('Full validation manifest/config/source fingerprints do not match this release')
    compact.authorization.verify_inventory(data,compact.base.digest)
    archive.parent.mkdir(parents=True,exist_ok=True);deployment.parent.mkdir(parents=True,exist_ok=True)
    if any(p.stat().st_dev!=data.parent.stat().st_dev for p in (archive.parent,deployment.parent)):raise ValueError('Prepare map, archive and deployment on the same filesystem for the shared allocation budget')
    owned=compact.storage_breakdown(data);guard=compact.resources.Guard(data.parent,max(0 if m.get('synthetic') else 5*1024**3,m.get('resource_reserve_bytes',0)),min(15*1024**3,m.get('resource_additional_budget_bytes',15*1024**3)),owned['allocated_bytes']+owned['directory_allocated_bytes'])
    guard.check();validation=data/'validation.json'
    if validation.exists() and json.loads(validation.read_text())!=proof:raise ValueError('A different validation record already exists; do not overwrite evidence')
    compact.write(validation,proof)
    # Manifest/scientific payloads stay unchanged. Add only the validation receipt
    # to the file inventory, matching the established measured-subset workflow.
    temp_sums=data/'SHA256SUMS.new'
    with temp_sums.open('x') as sums:
        for p in sorted(data.rglob('*')):
            if p.is_file() and p.name not in ('SHA256SUMS','SHA256SUMS.new'):sums.write(f'{compact.base.digest(p)}  {p.relative_to(data).as_posix()}\n')
    temp_sums.replace(data/'SHA256SUMS')
    compact.base.package(data,archive);guard.check()
    deployment.mkdir();browser=deployment/'browser';browser.mkdir()
    def copy_tree(source,target,exclude_data=False):
        for p in sorted(Path(source).rglob('*')):
            relative=p.relative_to(source)
            if exclude_data and relative.parts[0]=='data':continue
            dest=target/relative
            if p.is_dir():dest.mkdir(parents=True,exist_ok=True)
            elif p.is_file():
                dest.parent.mkdir(parents=True,exist_ok=True);guard.check(p.stat().st_size)
                # Immutable hard links save an extra package copy on this server.
                # Do not alter files in a prepared version or the original map.
                try:os.link(p,dest)
                except OSError:shutil.copyfile(p,dest)
    # App assets are copied, not linked to Git: later pulls must not alter releases.
    guard.check(sum(p.stat().st_size for directory in (compact.HERE.parent/'browser',compact.HERE.parent/'docs') for p in directory.rglob('*') if p.is_file() and not p.is_relative_to(compact.HERE.parent/'browser/data')))
    for directory,prefix in ((compact.HERE.parent/'browser',browser),(compact.HERE.parent/'docs',deployment/'docs')):
        shutil.copytree(directory,prefix,dirs_exist_ok=True,ignore=shutil.ignore_patterns('data') if prefix==browser else None)
    copy_tree(data,browser/'data')
    shutil.copyfile(compact.HERE.parent/'README.md',deployment/'README.md');shutil.copyfile(compact.HERE.parent/'LICENSE',deployment/'APPLICATION_LICENSE.txt')
    compact.write(deployment/'release.json',dict(dataset_version=m['dataset_version'],manifest_sha256=proof['manifest_sha256'],config_sha256=proof['config_sha256'],archive_sha256=compact.base.digest(archive),archive_bytes=archive.stat().st_size,full_validation_checks=proof['checks'],prepared_only=True,live_deployment_performed=False))
    guard.check()
    return dict(archive=str(archive),archive_bytes=archive.stat().st_size,static_browser_directory=str(browser),manifest_sha256=proof['manifest_sha256'],full_validation_checks=proof['checks'],live_deployment_performed=False,peak_additional_allocated_bytes=guard.peak_allocated_bytes)


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('map',type=Path);p.add_argument('--config',required=True,type=Path);p.add_argument('--validation-report',required=True,type=Path);p.add_argument('--archive',required=True,type=Path);p.add_argument('--deployment',required=True,type=Path);p.add_argument('--report',required=True,type=Path);a=p.parse_args()
    result=prepare(a.map,a.config,a.validation_report,a.archive,a.deployment);compact.write(a.report,result);print(json.dumps(result,indent=2))
