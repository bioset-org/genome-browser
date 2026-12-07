#!/usr/bin/env python3
"""Verify existing evidence and prepare a 15 GiB/2 GB full-build authorization only."""
import argparse
import copy
import json
from pathlib import Path
import compact


def authorize(config,validated_subset,validated_report,engineering_subset,engineering_report,config_output,authorization_output,coverage_diagnostic=None):
    cfg=json.loads(Path(config).read_text());full=copy.deepcopy(cfg);root=Path(cfg.get('research_root','/root/projects/kmeromics')).resolve()
    targets=[Path(config_output).resolve(),Path(authorization_output).resolve()]
    for target in targets:
        if target.exists() or target.is_relative_to(root) or target.is_relative_to(compact.HERE.parent) or any(target.is_relative_to(Path(p).resolve()) for p in (validated_subset,engineering_subset)):raise ValueError('Choose fresh authorization/config paths outside research, Git and evidence maps')
    if targets[0]==targets[1]:raise ValueError('Configuration and authorization paths must differ')
    # Prepared real configurations use absolute paths. Keep every scientific byte
    # unchanged; relocating a relative-path config would change its input meaning.
    compact.authorization.require_absolute_inputs(cfg)
    full.setdefault('resources',{}).update(max_additional_gib=15,distribution_limit_bytes=2_000_000_000)
    full['resources']['reserve_free_gib']=max(5,full['resources'].get('reserve_free_gib',5))
    if coverage_diagnostic:
        diagnostic=json.loads(Path(coverage_diagnostic).read_text())
        full['historical_assertions']=compact.coverage_rules.verify_diagnostic(diagnostic,diagnostic.get('source_hashes',{}))
        full['coverage_assertion_audit']=dict(path=str(Path(coverage_diagnostic).resolve()),sha256=compact.base.digest(coverage_diagnostic))
    receipt=compact.authorization.evaluate(config,full,validated_subset,validated_report,engineering_subset,engineering_report,compact.builder_fingerprint(),compact.base.digest,targets[0].parent)
    for target in targets:target.parent.mkdir(parents=True,exist_ok=True)
    compact.write(targets[0],full);compact.write(targets[1],receipt)
    return receipt


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('config',type=Path);p.add_argument('--validated-subset',required=True,type=Path);p.add_argument('--validated-report',required=True,type=Path);p.add_argument('--engineering-subset',required=True,type=Path);p.add_argument('--engineering-report',required=True,type=Path);p.add_argument('--config-output',required=True,type=Path);p.add_argument('--authorization-output',required=True,type=Path);p.add_argument('--coverage-diagnostic',type=Path);a=p.parse_args()
    print(json.dumps(authorize(a.config,a.validated_subset,a.validated_report,a.engineering_subset,a.engineering_report,a.config_output,a.authorization_output,a.coverage_diagnostic),indent=2))
