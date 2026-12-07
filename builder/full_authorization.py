"""Reuse independently validated science and a pinned optimized-engine benchmark.

This is authorization/preflight only. It never builds a genome or edits inputs.
The full output must still pass independent source validation before release.
"""
import copy
import hashlib
import json
import math
from pathlib import Path
import shutil
import importlib.util

GIB=1024**3
BUDGET=15*GIB
DISTRIBUTION=2_000_000_000
RESERVE=5*GIB
HEADROOM=64*1024**2
# Exact builder bundles, not branch names or arbitrary historical code.
VALIDATED_V1='445dfa5bb96d93b0eff601d688195ba97071b41de81b51ab2030128c89cdf557' # e98aa6f
OPTIMIZED_V1='fefca63e8024e98698dc1742510ea0f4c2c6be4437b70b70ab9ab2436d2ea438' # ca73300
RESOURCE_KEYS={'max_additional_gib','reserve_free_gib','distribution_limit_bytes'}


def canonical(value):return json.dumps(value,ensure_ascii=True,separators=(',',':'),sort_keys=True,allow_nan=False).encode()
def sha(value):return hashlib.sha256(canonical(value)).hexdigest()
def load(path):return json.loads(Path(path).read_text())


def scientific_config(cfg):
    result=copy.deepcopy(cfg)
    for key in RESOURCE_KEYS:result.get('resources',{}).pop(key,None)
    if not result.get('resources'):result.pop('resources',None)
    return result


def require_absolute_inputs(cfg):
    paths=[]
    for species in cfg['species']:
        paths.append(species['fasta'])
        for source in species['sources']:
            paths.append(source['path'])
            if source.get('family_catalog'):paths.append(source['family_catalog'])
        for key in ('status_partition','gff_validation'):
            if species.get(key):paths.append(species[key]['path'])
    paths.extend(row['path'] for row in cfg.get('coverage_assertions',[]))
    if cfg.get('scientific_catalog'):paths.append(cfg['scientific_catalog']['path'])
    if cfg.get('final_map'):paths.extend(cfg['final_map'][key] for key in ('manifest','coverage','overlay'))
    if any(not Path(path).is_absolute() for path in paths):raise ValueError('Full authorization requires the prepared absolute-path input configuration')


def verify_inventory(root,digest):
    root=Path(root).resolve();seen=set()
    for line in (root/'SHA256SUMS').read_text().splitlines():
        checksum,name=line.split('  ',1);p=root/name
        if name in seen or not p.resolve().is_relative_to(root) or not p.is_file() or digest(p)!=checksum:raise ValueError('Evidence package checksum mismatch: '+name)
        seen.add(name)
    if seen!={p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and p.name!='SHA256SUMS'}:raise ValueError('Evidence package inventory changed')


def positive(value,name):
    if isinstance(value,bool) or not isinstance(value,(int,float)) or not math.isfinite(value) or value<=0:raise ValueError('Missing/invalid '+name)
    return value


def coverage_correction(base,cfg,digest,current_builder,expected_hashes=None):
    marker=cfg.get('coverage_assertion_audit')
    if not marker:
        if any(row.get('kind')=='class' and row.get('label')=='repeatmasker' for row in base.get('historical_assertions',[])):raise ValueError('RepeatMasker historical binding requires the source-only diagnostic before restart; use --coverage-diagnostic')
        return cfg,None
    path=Path(marker['path'])
    if digest(path)!=marker['sha256']:raise ValueError('Coverage diagnostic fingerprint changed')
    report=load(path)
    if report.get('builder_sha256')!=current_builder:raise ValueError('Coverage diagnostic code changed; rerun the lightweight diagnostic only')
    if report.get('scientific_config_sha256')!=sha(scientific_config(base)):raise ValueError('Coverage diagnostic belongs to another scientific configuration')
    if expected_hashes is not None and report.get('source_hashes')!=expected_hashes:raise ValueError('Coverage diagnostic source fingerprints differ')
    spec=importlib.util.spec_from_file_location('authorization_coverage_rules',Path(__file__).with_name('coverage_rules.py'));rules=importlib.util.module_from_spec(spec);spec.loader.exec_module(rules)
    after=rules.verify_diagnostic(report,report.get('source_hashes',{}))
    keys={(s['id'],ch) for s in base['species'] for ch in s['analyzed_chromosomes']}
    if {(r['species'],r['chromosome']) for r in report['per_chromosome']}!=keys:raise ValueError('Coverage diagnostic is not complete for all analyzed chromosomes')
    if report['before_historical_assertions']!=base.get('historical_assertions',[]) or cfg.get('historical_assertions')!=after:raise ValueError('Coverage assertion correction differs from proven bindings')
    for filename,checksum in report['checked_input_sha256'].items():
        if digest(filename)!=checksum:raise ValueError('Coverage diagnostic input changed: '+filename)
    normalized=copy.deepcopy(cfg);normalized.pop('coverage_assertion_audit');normalized['historical_assertions']=copy.deepcopy(base.get('historical_assertions',[]))
    return normalized,dict(path=str(path.resolve()),sha256=marker['sha256'],binding_changes=report['binding_changes'],numeric_expectations_changed=False,raw_coverage_changed=False)


def evaluate(base_config,full_config,validated_subset,validated_report,engineering_subset,engineering_report,current_builder,digest,output_parent):
    base=load(base_config);cfg=load(full_config) if isinstance(full_config,(str,Path)) else full_config
    old=load(validated_report);engine=load(engineering_report);m=load(Path(validated_subset)/'manifest.json');em=load(Path(engineering_subset)/'manifest.json');proof=old.get('validation',{})
    require_absolute_inputs(base);require_absolute_inputs(cfg)
    compared_cfg,coverage_audit=coverage_correction(base,cfg,digest,current_builder)
    if scientific_config(base)!=scientific_config(compared_cfg):raise ValueError('Scientific configuration changed beyond resource policy or the verified RM assertion binding')
    for report in (old,engine):
        if report.get('real_data') is not True or report.get('subset') is not True or report.get('full_build_started') is not False:raise ValueError('Matching real subset evidence required')
        if report.get('config_sha256')!=sha(base):raise ValueError('Evidence configuration fingerprint mismatch')
    if base.get('synthetic') or cfg.get('synthetic') or any(x.get('synthetic') or x.get('subset') is not True or x.get('schema_version')!='2.0.0' for x in (m,em)):raise ValueError('Real Compact Schema 2 subset evidence required')
    if old.get('builder_sha256') not in {VALIDATED_V1,OPTIMIZED_V1,current_builder}:raise ValueError('Unreviewed source-validation builder fingerprint')
    if engine.get('builder_sha256') not in {OPTIMIZED_V1,current_builder}:raise ValueError('Unreviewed optimized-engine fingerprint; this exception covers only the pinned lossless engine and current policy update')
    registry_path=Path(__file__).with_name('full_engine_compatibility.json')
    registry_sha=None
    if old.get('builder_sha256')!=current_builder or engine.get('builder_sha256')!=current_builder:
        registry=load(registry_path)
        if registry.get('current_builder_sha256')!=current_builder or old.get('builder_sha256') not in registry.get('validated_builders',[]) or engine.get('builder_sha256') not in registry.get('optimized_builders',[]):raise ValueError('Current implementation is not approved for historical evidence reuse; scientific code changes require fresh validation or a reviewed compatibility update')
        registry_sha=digest(registry_path)
    if not proof.get('passed') or not proof.get('against_sources') or proof.get('synthetic') is not False or proof.get('errors'):raise ValueError('Successful independent real source validation required')
    manifest_sha=digest(Path(validated_subset)/'manifest.json')
    if proof.get('manifest_sha256')!=manifest_sha or engine.get('source_manifest_sha256')!=manifest_sha:raise ValueError('Validated subset manifest fingerprint mismatch')
    if engine.get('benchmark_kind')!='subset-engine-no-source-validation' or engine.get('validation',{}).get('prior_source_validation')!=proof:raise ValueError('Engineering benchmark does not link the original source validation')
    if engine.get('source_subset')!=str(Path(validated_subset).resolve()):raise ValueError('Engineering benchmark references another validated subset')
    hashes=old.get('source_hashes',{})
    if not hashes or any(x.get('source_hashes')!=hashes for x in (engine,m,em)):raise ValueError('Source fingerprint inventories disagree')
    for root in (validated_subset,engineering_subset):
        verify_inventory(root,digest)
        if sha(load(Path(root)/'build-config.json'))!=sha(base):raise ValueError('Saved evidence configuration changed')
    if m['coverage_regions']!=em['coverage_regions']:raise ValueError('Engineering subset regions changed')
    fields=('track','species','source','full_records','subset_records','full_metadata_bytes','subset_metadata_bytes')
    def counts(report):return [{k:r[k] for k in fields} for r in report['source_counts']]
    if counts(old)!=counts(engine):raise ValueError('Measured source counts differ between science validation and engine probe')
    for report,manifest in ((old,m),(engine,em)):
        for row in report['source_counts']:
            if sum(c['count'] for chunks in manifest['tracks'][row['track']]['chunks'].values() for c in chunks)!=row['subset_records']:raise ValueError('Report interval counts differ from evidence package')
    projection=engine['projection'];plan=projection.get('workspace_plan',{})
    if projection.get('usable') is not True or any(projection.get(k) for k in ('unsampled_tracks','unsampled_catalog_tables','unsampled_relationship_kinds')):raise ValueError('Incomplete engineering sampling')
    if not plan.get('includes_validation') or not plan.get('sqlite_allocation_measured') or not plan.get('phases'):raise ValueError('Measured simultaneous workspace plan including validation is required')
    planned=positive(plan.get('planning_allocated_bytes'),'workspace planning allocation');distribution=positive(projection.get('total_bytes'),'distribution projection')
    resources=cfg.get('resources',{});budget=min(BUDGET,int(resources.get('max_additional_gib',15)*GIB));limit=min(DISTRIBUTION,int(resources.get('distribution_limit_bytes',DISTRIBUTION)));reserve=max(RESERVE,int(resources.get('reserve_free_gib',5)*GIB))
    if budget<=0 or limit<=0 or planned>budget or distribution>limit:raise ValueError('Measured projection exceeds the authorized 15 GiB workspace / 2 GB distribution policy')
    probe=Path(output_parent).resolve()
    while not probe.exists():probe=probe.parent
    free=shutil.disk_usage(probe).free
    if free<reserve+planned+HEADROOM:raise ValueError('Insufficient current free disk for measured planning allocation and hard 5 GiB reserve')
    # A single read per distinct scientific input verifies both prior inventories.
    if coverage_audit:coverage_correction(base,cfg,digest,current_builder,hashes)
    for filename,checksum in hashes.items():
        if not Path(filename).is_absolute() or digest(filename)!=checksum:raise ValueError('Current scientific source fingerprint mismatch: '+filename)
    evidence={name:dict(path=str(Path(path).resolve()),sha256=digest(path)) for name,path in dict(original_config=base_config,validated_report=validated_report,engineering_report=engineering_report).items()}
    return dict(version=1,kind='full-map authorization from validated science and measured lossless engine',builder_sha256=current_builder,config_sha256=sha(cfg),original_config_sha256=sha(base),scientific_config_sha256=sha(scientific_config(cfg)),
                validated_subset=str(Path(validated_subset).resolve()),engineering_subset=str(Path(engineering_subset).resolve()),validated_manifest_sha256=manifest_sha,engineering_manifest_sha256=digest(Path(engineering_subset)/'manifest.json'),
                coverage_assertion_audit=coverage_audit,compatibility_registry_sha256=registry_sha,validated_builder_sha256=old['builder_sha256'],engineering_builder_sha256=engine['builder_sha256'],evidence=evidence,source_hashes=hashes,
                workspace_planning_allocated_bytes=planned,distribution_projection_bytes=distribution,workspace_budget_bytes=budget,distribution_limit_bytes=limit,reserve_free_bytes=reserve,free_bytes_at_check=free,
                inherited_source_validation_checks=proof.get('checks'),old_workspace_eligible=plan.get('eligible'),full_build_started=False,independent_full_validation_required=True)


def verify_receipt(path,config,current_builder,digest,output_parent):
    saved=load(path)
    if saved.get('builder_sha256')!=current_builder or saved.get('config_sha256')!=sha(load(config)):raise ValueError('Authorization builder/configuration fingerprint changed; rerun authorization only')
    for info in saved['evidence'].values():
        if digest(info['path'])!=info['sha256']:raise ValueError('Authorization evidence report/config changed')
    if digest(Path(saved['engineering_subset'])/'manifest.json')!=saved['engineering_manifest_sha256']:raise ValueError('Engineering manifest changed since authorization')
    result=evaluate(saved['evidence']['original_config']['path'],config,saved['validated_subset'],saved['evidence']['validated_report']['path'],saved['engineering_subset'],saved['evidence']['engineering_report']['path'],current_builder,digest,output_parent)
    for key in ('coverage_assertion_audit','compatibility_registry_sha256','scientific_config_sha256','source_hashes','workspace_planning_allocated_bytes','distribution_projection_bytes','workspace_budget_bytes','distribution_limit_bytes','reserve_free_bytes'):
        if saved.get(key)!=result[key]:raise ValueError('Authorization content changed: '+key)
    return result
