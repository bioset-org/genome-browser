#!/usr/bin/env python3
"""Generate the preliminary real-data configuration from a read-only inventory.

Input JSON supplies metadata only, never execution instructions. Assembly scope
comes from exact FASTA header inventory; authoritative coverage is read on-server.
"""
import argparse
import hashlib
import json
from pathlib import Path
import re

G='results/genome_structure/'


def prepare(inventory,root):
    rows={r['label']:r for r in inventory['inputs']}
    for label in ('ATH sequence','ALY sequence','periodic segments','periodic monomers','draft family loci','reference features','annotation partition','annotation coverage','k21 evidence','k31 evidence','k21 summary','k31 summary','family coverage'):
        if not rows[label].get('available'):raise ValueError('Required preliminary input absent: '+label)
    root=Path(root)
    def path(label):
        relative=Path(rows[label]['relative_path'])
        if relative.is_absolute() or '..' in relative.parts:raise ValueError('Inventory source path must remain inside the research root')
        return str(root/relative)
    provenance=f"inventory checkout {inventory['repository_commit']}; original execution commit unrecorded"
    def source(label,identity,role='evidence',fmt='tsv',**kwargs):
        row=rows[label]
        result=dict(id=identity,path=path(label),format=fmt,role=role,coordinates='0-based-half-open',scope='primary',species_filter=None,
                    pipeline_version=provenance,method='Existing research result; no classification thresholds changed',**kwargs)
        if row.get('sha256'):result['expected_sha256']=row['sha256']
        return result
    cfg=dict(engine='compact',dataset_version='ath-aly-preliminary-2026-11-30',synthetic=False,
             license='RESEARCH PREVIEW: source-data redistribution permissions are unverified; this notice grants no redistribution license.',
             attribution='kmeromics preliminary research; ATH TAIR10.1 / GCF_000001735.4; ALY MN47_v2 / GCA_944990045.1; original combined-library RepeatMasker annotations. Source execution/library versions remain to be confirmed.',
             redistribution_status='not cleared for public data publication',
             inventory_provenance=dict(generated_utc=inventory['generated_utc'],repository_commit=inventory['repository_commit'],available_sources=sum(bool(r['available']) for r in inventory['inputs']),expected_sources=len(inventory['inputs'])),
             classification_basis='Release-relative known OR independent from the exhaustive annotated_overlay. Periodic, monomer and draft homology remain distinct structural layers; exact and recovery evidence never enter this classified union.',
             research_root=str(root),resources=dict(sqlite_cache_mib=32,workers=1,distribution_target_bytes=1000000000),species=[],coverage_assertions=[],historical_assertions=[],excluded_inputs=[])
    for sp,label in [('ATH','ATH sequence'),('ALY','ALY sequence')]:
        seqs=rows[label].get('reference_inventory',[])
        if not seqs:raise ValueError('Full FASTA inventory required: run discovery --reference-inventory')
        aliases={};lengths={};primary=[];display={}
        for r in seqs:
            raw=r['id'];canonical=raw.split('|')[-1] if raw.startswith('ENA|') else raw
            if canonical in lengths:raise ValueError('Duplicate reference accession')
            lengths[canonical]=r['length'];aliases[raw]=canonical;aliases[sp+'_'+canonical]=canonical
            m=re.search(r'\bcontig: (scaffold_\d+)\b',r['header'])
            if m:
                aliases[m[1]]=canonical;display[canonical]=m[1]
            if sp=='ATH' or (m and m[1] in {f'scaffold_{i}' for i in range(1,9)}):primary.append(canonical)
        analyzed=sum(lengths[c] for c in primary)
        if (len(primary),analyzed)!=((5,119146348) if sp=='ATH' else (8,208560963)):raise ValueError('Primary reference inventory mismatch')
        if sp=='ALY' and (len(lengths),sum(lengths.values()))!=(783,243772934):raise ValueError('Full ALY assembly inventory mismatch')
        s=dict(id=sp,name='Arabidopsis '+('thaliana' if sp=='ATH' else 'lyrata'),assembly='GCF_000001735.4 / TAIR10.1' if sp=='ATH' else 'GCA_944990045.1 / MN47_v2',
               fasta=path(label),aliases=aliases,expected_length=sum(lengths.values()),expected_sequence_count=len(lengths),expected_chromosome_lengths=lengths,
               analyzed_chromosomes=primary,expected_analyzed_length=analyzed,chromosome_labels=display,sources=[])
        if rows[label].get('sha256'):s['expected_sha256']=rows[label]['sha256']
        def add(src):src['species_filter']=sp;s['sources'].append(src)
        add(source('periodic segments','periodic','structure',columns=dict(family='family_id',label='segment_id'),fixed=dict(structural_class='periodic'),total_memberships=['independent_structure','classified']))
        add(source('periodic monomers','monomers','structure','bed6',family_namespace='monomers',fixed=dict(structural_class='periodic_monomer')))
        add(source('draft family loci','homology','structure',columns=dict(family='family_id'),fixed=dict(structural_class='draft_homology'),family_catalog=path('family catalog'),total_memberships=['independent_structure','classified']))
        add(source('reference features','reference-features','annotation',columns=dict(structural_class='feature',orientation='strand'),total_memberships_by_class={feature:['reference_known','classified'] for feature in ('gene','pseudogene','exon','cds','intron','utr','ncrna','repeatmasker')}))
        # Original annotation producer reconstructs transcript-aware ALY exons/introns;
        # do not replace these with a different inference from raw GFF3.
        if rows[sp+' RepeatMasker'].get('available'):
            add(source(sp+' RepeatMasker','raw-repeatmasker','annotation','repeatmasker',total_memberships=['raw_repeatmasker']))
            s['sources'][-1]['coordinates']='1-based-inclusive'
        for k in (21,31):
            fields={f'k{k}_{name}':[field] for name,field in [('valid_seed','valid_seed'),('own_ge2','own_ge2'),('own_ge10','own_ge10'),('other_ge1','other_ge1'),('other_ge2','other_ge2'),('repeatmasker','RepeatMasker'),('unknown_base','unknown_base')]}
            fields[f'k{k}_RM_or_own_ge2']=['RepeatMasker','own_ge2']
            add(source(f'k{k} evidence',f'exact-k{k}','evidence','coverage_flags',countable=False,partition=True,coverage_flags=fields))
        add(source('annotation partition','research-accounting','evidence','coverage_flags',countable=False,partition=True,
                   coverage_flags=dict(reference_known=['known'],independent_structure=['independent'],research_combined=['known','independent'])))
        # Classified totals are independently unioned from original records, not copied from this partition.
        if rows['alignment unions'].get('available'):
            for mode in ('within','cross'):
                add(source('alignment unions','alignment-'+mode,'evidence',where=dict(mode=mode),countable=False,fixed=dict(structural_class='alignment_'+mode)))
        if rows['paired recovery'].get('available') and rows['paired metadata'].get('available'):
            add(source('paired recovery','paired-union','evidence',countable=False,fixed=dict(structural_class='paired_flank_union')))
            add(source('paired metadata','paired-accepted','evidence',where=dict(accepted='1'),columns=dict(orientation='strand'),fixed=dict(structural_class='paired_flank_candidate'),target_relationship=True))
        s['gff_validation']=dict(id=sp+':original-gff',path=path(sp+' annotation'),coordinates='1-based-inclusive',pipeline_version=provenance)
        s['status_partition']=source('annotation partition','analysis-status','status');s['status_partition']['species_filter']=sp
        cfg['species'].append(s)
    def assertion(label,identity,length_column,mapping):
        cfg['coverage_assertions'].append(dict(id=identity,path=path(label),length_column=length_column,columns={col:dict(kind=kind,label=value) for col,(kind,value) in mapping.items()}))
    annotation={feature+'_bp':('class',feature) for feature in ('gene','pseudogene','exon','cds','intron','utr','ncrna','repeatmasker','te','rm_unknown')}
    annotation.update(periodic_bp=('class','periodic'),monomer_bp=('class','periodic_monomer'),homology_bp=('class','draft_homology'),
                      known_bp=('total','reference_known'),independent_bp=('total','independent_structure'),combined_bp=('total','classified'))
    assertion('annotation coverage','annotation-coverage','genome_bp',annotation)
    assertion('annotation coverage','annotation-overlay-crosscheck','genome_bp',dict(known_bp=('class','reference_known'),independent_bp=('class','independent_structure'),combined_bp=('class','research_combined')))
    assertion('annotation coverage','raw-rm-crosscheck','genome_bp',dict(repeatmasker_bp=('total','raw_repeatmasker')))
    assertion('family coverage','homology-coverage','length_bp',dict(union_mapped_bp=('class','draft_homology')))
    for k in (21,31):
        mapping={field+'_bp':('class',f'k{k}_{name}') for name,field in [('valid_seed','valid_seed'),('own_ge2','own_ge2'),('own_ge10','own_ge10'),('other_ge1','other_ge1'),('other_ge2','other_ge2'),('repeatmasker','RepeatMasker'),('unknown_base','unknown_base')]}
        assertion(f'k{k} summary',f'k{k}-coverage','total_bp',mapping)
    for sp,rm,k21 in [('ATH',25845111,35850960),('ALY',94783930,119533673)]:
        cfg['historical_assertions'].extend([dict(species=sp,kind='class',label='repeatmasker',union_bp=rm),dict(species=sp,kind='class',label='k21_RM_or_own_ge2',union_bp=k21)])
    for r in inventory['inputs']:
        if not r['available'] or r['label']=='sampled MI windows':
            cfg['excluded_inputs'].append(dict(path=str(root/r['relative_path']),status='not available; ongoing research; no negative evidence' if not r['available'] else 'sampled windows excluded from genome-wide classification'))
    return cfg

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('inventory',type=Path);p.add_argument('--root',type=Path,default=Path('/root/projects/kmeromics'));p.add_argument('--output',type=Path,required=True)
    a=p.parse_args();cfg=prepare(json.loads(a.inventory.read_text()),a.root);a.output.write_text(json.dumps(cfg,indent=2)+'\n')
