#!/usr/bin/env python3
"""Configure finalized SQLite/overlay imports without changing existing sources."""
import argparse
import json
from pathlib import Path
import compact
import sqlite_source

EXPECTED={'ATH':dict(genome_bp=119146348,evidence_bp=108721287),'ALY':dict(genome_bp=208560963,evidence_bp=193360144)}
ALIASES=[dict(catalog_kind=feature,existing_class=feature,source_id='reference-features') for feature in ('gene','pseudogene','exon','exon_raw','cds','intron','utr','ncrna','repeatmasker','te','rm_unknown')]+[dict(catalog_kind='periodic_segment',existing_class='periodic',source_id='periodic')]
ALIASES.append(dict(catalog_kind='paired_anchor_query',existing_class='paired_flank_candidate',source_id='paired-accepted',ignore_orientation=True))
EXCLUDED=[r['catalog_kind'] for r in ALIASES]+['residual','coverage_run_exact_evidence','coverage_run_periodic','coverage_run_monomer','coverage_run_homology']


def prepare(base,output,research,adapters=None):
    previous=compact.ACTIVE_GUARD
    try:return _prepare(base,output,research,adapters)
    finally:compact.ACTIVE_GUARD=previous


def _prepare(base,output,research,adapters=None):
    base=Path(base).resolve();cfg=json.loads(base.read_text());root=Path(research).resolve();g=root/'results/genome_structure';catalog=g/'structural_objects_v1/catalog.sqlite';final=g/'structural_map_v1'
    if Path(output).resolve().is_relative_to(root):raise ValueError('Configuration output must be outside the read-only research repository')
    if cfg.get('scientific_catalog') or cfg.get('final_map'):raise ValueError('Base config already integrates a final catalog')
    parent=Path(output).resolve().parent
    while not parent.exists():parent=parent.parent
    compact.ACTIVE_GUARD=compact.resources.Guard(parent,5*1024**3);compact.ACTIVE_GUARD.check()
    schema=sqlite_source.inspect(catalog,adapters);manifest=json.loads((final/'manifest.json').read_text())
    cfg['engine']='compact';cfg['research_root']=str(root);cfg.setdefault('resources',{})['reserve_free_gib']=5
    cfg['resources']['max_additional_gib']=15
    cfg['resources']['distribution_limit_bytes']=2_000_000_000
    cfg['base_dataset_version']=cfg['dataset_version'];cfg['dataset_version']='ath-aly-structural-map-v1'
    cfg['scientific_catalog']=dict(path=str(catalog),adapters=adapters or {},expected_sha256=compact.base.digest(catalog),aliases=ALIASES,schema_inspection=schema,producer_files=dict(catalog='ml/build_structural_object_catalog.py',coordinate_map='ml/build_structural_map_v1.py',library='ml/import_structural_library_links.py'))
    cfg['final_map']=dict(overlay=str(final/'overlay.tsv.gz'),coverage=str(final/'coverage.tsv'),manifest=str(final/'manifest.json'),expected_totals=EXPECTED)
    query='SELECT id AS scientific_id,species,chromosome,start,end,kind AS structural_class,strand AS orientation,label,source AS scientific_source,attributes AS scientific_attributes FROM objects WHERE species=:species AND kind NOT IN ('+','.join("'"+s+"'" for s in EXCLUDED)+') ORDER BY chromosome,start,end,id'
    for species in cfg['species']:
        # Resolve relative old paths against the base config, never a new output parent.
        for key in ('fasta',):species[key]=str((base.parent/species[key]).resolve())
        for src in species['sources']:
            src['path']=str((base.parent/src['path']).resolve())
            if src.get('family_catalog'):src['family_catalog']=str((base.parent/src['family_catalog']).resolve())
        for key in ('status_partition','gff_validation'):
            if key in species:species[key]['path']=str((base.parent/species[key]['path']).resolve())
        species['sources'].append(dict(id='scientific-objects',path=str(catalog),format='sqlite',sqlite=dict(query=query,adapters=adapters or {},unique_id_field='scientific_id',region_order=True),role='evidence',coordinates='0-based-half-open',method='Authoritative read-only scientific object catalog; footprints are not coverage accounting',pipeline_version='structural_objects_v1',countable=False))
        flags={'final_evidence':manifest['coverage_groups'],'final_residual':['residual']}
        flags.update({'final:'+field:[field] for field in manifest['coverage_groups']})
        species['sources'].append(dict(id='final-coordinate-overlay',path=str(final/'overlay.tsv.gz'),format='coverage_flags',role='evidence',coordinates='0-based-half-open',method='Authoritative exhaustive final evidence coordinate overlay',pipeline_version=manifest['version'],species_filter=species['id'],countable=False,partition=True,strict_flag_fields=True,final_overlay=True,coverage_flags=flags))
    for assertion in cfg.get('coverage_assertions',[]):assertion['path']=str((base.parent/assertion['path']).resolve())
    # Audit the complete overlay before generating any browser map.
    audit=sqlite_source.audit(cfg,compact.base);cfg['final_map']['audited_source_sha256']=audit['source_sha256']
    compact.write(output,cfg);return dict(config=str(output),schema=schema,final_coverage=audit)


def regions(config,output,width=100000):
    from select_subset import choose
    config=Path(config).resolve();cfg=json.loads(config.read_text())
    if Path(output).resolve().is_relative_to(Path(cfg['research_root']).resolve()):raise ValueError('Region output must be outside the read-only research repository')
    result=choose(config,width)
    with sqlite_source.connect(cfg['scientific_catalog']['path'],cfg['scientific_catalog'].get('adapters')) as db:
        # One source scan, then primary-key lookups; no copied catalog/index.
        schema=cfg['scientific_catalog']['schema_inspection'];ids=[]
        pending={(r['species'],r['kind']) for r in schema['objects_by_kind']}
        for row in db.execute('SELECT id,species,kind FROM objects ORDER BY id'):
            k=row['species'],row['kind']
            if k in pending:ids.append(row['id']);pending.remove(k)
            if not pending:break
        pending={r['kind'] for r in schema['relationship_kinds']}
        for row in db.execute('SELECT id,object_a,object_b,kind FROM relationships ORDER BY id'):
            if row['kind'] in pending:ids.extend([row['object_a'],row['object_b']]);pending.remove(row['kind'])
            if not pending:break
        if schema['optional_tables']['family_alignment_evidence']:
            pending=set(schema['alignment_classes'])
            for row in db.execute('SELECT id,family_a,match_class FROM family_alignment_evidence ORDER BY id'):
                if row['match_class'] in pending:
                    member=db.execute('SELECT object_id FROM family_members WHERE family_id=? LIMIT 1',(row['family_a'],)).fetchone()
                    if member:ids.append(member[0]);pending.remove(row['match_class'])
                if not pending:break
        for identity in ids:
            row=db.execute('SELECT * FROM objects WHERE id=?',(identity,)).fetchone();sp,ch=row['species'],row['chromosome']
            species=next(s for s in cfg['species'] if s['id']==sp)
            if ch not in species['analyzed_chromosomes']:continue
            n=species['expected_chromosome_lengths'][ch];a=max(0,min(n-width,(row['start']+row['end'])//2-width//2));result[sp].setdefault(ch,[]).append((a,min(n,a+width)))
    result={sp:{ch:compact.union(ivs) for ch,ivs in chroms.items()} for sp,chroms in result.items()};compact.write(output,result);return result


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('base',type=Path);p.add_argument('--output',type=Path,required=True);p.add_argument('--research-root',type=Path,default=Path('/root/projects/kmeromics'));p.add_argument('--regions',action='store_true');p.add_argument('--adapters',type=Path);a=p.parse_args()
    print(json.dumps(regions(a.base,a.output) if a.regions else prepare(a.base,a.output,a.research_root,json.loads(a.adapters.read_text()) if a.adapters else None),indent=2))
