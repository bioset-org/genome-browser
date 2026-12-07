#!/usr/bin/env python3
"""Source-only RepeatMasker union diagnostic. No genome map or reference packing.

Compare complete RM annotations with ambiguity-filtered exact-atlas RM flags.
Uses builder normalization/membership rules and raw_profile union/bin accounting.
"""
import argparse
from collections import defaultdict
import csv
import gzip
import json
from pathlib import Path
import re
import resource
import sqlite3
import tempfile
import time
import compact

TARGETS={('class','repeatmasker'),('total','raw_repeatmasker'),('class','k21_repeatmasker'),('class','k31_repeatmasker'),('class','k21_RM_or_own_ge2'),('class','k31_RM_or_own_ge2')}
AUX={label:('audit',label) for label in ('ambiguous_reference','n_reference','final_overlay_repeatmasker','catalog_repeatmasker')}


def fasta_ambiguity(path,species,emit,emit_n=None):
    """Bounded lines also handle unwrapped chromosomes; no whole-genome buffer."""
    key=None;position=0;run=None;run_n=None;seen={};aliases=species.get('aliases',{});lengths=species['expected_chromosome_lengths'];primary=set(species['analyzed_chromosomes'])
    def close():
        nonlocal run,run_n
        if key is not None:
            if run is not None:emit(key,run,position);run=None
            if run_n is not None and emit_n:emit_n(key,run_n,position);run_n=None
            if position!=lengths[key]:raise ValueError('Reference length differs: '+key)
            seen[key]=position
    with compact.base.opened(path) as f:
        at_start=True
        while True:
            part=f.readline(65536)
            if not part:break
            if at_start and part.startswith('>'):
                close()
                if not part.endswith('\n'):raise ValueError('FASTA header exceeds diagnostic limit')
                raw=part[1:].split()[0];key=aliases.get(raw,raw)
                if key not in lengths or key in seen:raise ValueError('Unknown/duplicate reference identifier: '+raw)
                position=0
            else:
                if key is None:raise ValueError('Sequence before FASTA header')
                text=part.strip()
                if key in primary:
                    for i,char in enumerate(text):
                        if emit_n:
                            if char in 'Nn':
                                if run_n is None:run_n=position+i
                            elif run_n is not None:emit_n(key,run_n,position+i);run_n=None
                        if char not in 'ACGTacgt':
                            if run is None:run=position+i
                        elif run is not None:emit(key,run,position+i);run=None
                position+=len(text)
            at_start=part.endswith('\n')
        close()
    if seen!=lengths:raise ValueError('Complete reference inventory differs')


def diagnose(config,report_path,tsv_path=None,authorization_path=None):
    started=time.monotonic();config=Path(config).resolve();cfg=json.loads(config.read_text());parent=config.parent;report_path=Path(report_path).resolve();research=Path(cfg.get('research_root','/root/projects/kmeromics')).resolve()
    for target in [report_path,*([Path(tsv_path).resolve()] if tsv_path else [])]:
        if target.exists() or target.is_relative_to(research) or target.is_relative_to(compact.HERE.parent):raise ValueError('Choose fresh reports outside research and Git')
    report_path.parent.mkdir(parents=True,exist_ok=True)
    old_auth=json.loads(Path(authorization_path).read_text()) if authorization_path else None
    if old_auth and old_auth['config_sha256']!=compact.authorization.sha(cfg):raise ValueError('Diagnostic config differs from supplied authorization')
    checked={};issues=[];contributions=[];registration=[];expected=[];track_keys={};source_rows=defaultdict(int);staged_peak=0
    def fingerprint(path):
        path=Path(path).resolve();checked[str(path)]=compact.base.digest(path)
    for authority in cfg.get('coverage_assertions',[]):
        columns={k:v for k,v in authority['columns'].items() if (v['kind'],v['label']) in TARGETS}
        if not columns:continue
        path=(parent/authority['path']).resolve();fingerprint(path)
        table_seen=set()
        inventory={(s['id'],ch):s['expected_chromosome_lengths'][ch] for s in cfg['species'] for ch in s['analyzed_chromosomes']}
        with compact.base.opened(path) as f:
            for row in compact.base.tsv_rows(f,path):
                key=(row['species'],row['chromosome'])
                if key in table_seen:issues.append('Duplicate authority row '+authority['id']+' '+str(key))
                table_seen.add(key)
                if row['chromosome']=='TOTAL':
                    sp=next((s for s in cfg['species'] if s['id']==row['species']),None)
                    if sp is None or int(row[authority['length_column']])!=sum(sp['expected_chromosome_lengths'][c] for c in sp['analyzed_chromosomes']):issues.append('Authority primary TOTAL length mismatch '+authority['id']+' '+str(key))
                if row['chromosome']!='TOTAL' and (key not in inventory or int(row[authority['length_column']])!=inventory[key]):issues.append('Authority/reference length or primary scope mismatch '+authority['id']+' '+str(key))
                for column,selector in columns.items():expected.append(dict(species=row['species'],chromosome=row['chromosome'],kind=selector['kind'],label=selector['label'],expected=int(row[column]),source=authority['id'],path=str(path),column=column))
        for key in sorted(set(inventory)-table_seen):issues.append('Missing authority chromosome '+authority['id']+' '+str(key))
    with tempfile.TemporaryDirectory(prefix='coverage-diagnostic-',dir=report_path.parent) as temporary:
        db=sqlite3.connect(Path(temporary)/'coordinates.sqlite');db.execute('PRAGMA cache_size=-16384');db.execute('PRAGMA temp_store=FILE');guard=compact.resources.Guard(report_path.parent,0 if cfg.get('synthetic') else 5*1024**3);guard.watch(db)
        db.execute('CREATE TABLE iv(t INTEGER,ch TEXT,a INTEGER,b INTEGER)');active={}
        def flush(key):
            if key in active:
                a,b=active.pop(key);db.execute('INSERT INTO iv VALUES(?,?,?,?)',(*key,a,b))
        def emit(sp,source,selector,ch,a,b):
            k=(sp,source,selector);tid=track_keys.setdefault(k,len(track_keys));key=(tid,ch);source_rows[k,ch]+=1
            if key in active:
                x,y=active[key]
                if x<=a<=y:active[key]=(x,max(y,b));return
                flush(key)
            active[key]=(a,b)
        species_by_id={s['id']:s for s in cfg['species']};groups={}
        for s in cfg['species']:
            for src in s['sources']:
                path=(parent/src['path']).resolve()
                if not path.exists():
                    if src.get('optional'):continue
                    raise ValueError('Missing source '+str(path))
                groups.setdefault((str(path),src.get('format','tsv')),{}).setdefault(s['id'],[]).append(src)
        def relevant(views):
            for v in views:
                if v.get('final_overlay'):return True
                if v.get('coverage_flags'):
                    if any(('class',label) in TARGETS for label in v['coverage_flags']):return True
                    continue
                fixed=v.get('fixed',{}).get('structural_class')
                if fixed is None or ('class',fixed) in TARGETS or any(('total',label) in TARGETS for label in v.get('total_memberships',[])):return True
            return False
        def process(raw,sp,views,path):
            s=species_by_id[sp];src=views[0];ch=s.get('aliases',{}).get(raw['chromosome'],raw['chromosome'])
            if ch not in s['expected_chromosome_lengths']:raise ValueError('Unknown source chromosome '+ch)
            if ch not in s['analyzed_chromosomes']:return
            a,b=int(raw['start']),int(raw['end'])
            if src['coordinates']=='1-based-inclusive':a-=1
            if not 0<=a<b<=s['expected_chromosome_lengths'][ch]:raise ValueError('Invalid diagnostic interval '+str(path))
            labels=compact.coverage_rules.memberships(src,views,raw,TARGETS)
            for selector in labels&TARGETS:emit(sp,str(path),selector,ch,a,b)
            if src.get('final_overlay') and 'repeatmasker' in raw:
                flag=int(raw['repeatmasker'])
                if flag not in (0,1):raise ValueError('Nonboolean final overlay RM field')
                if flag:emit(sp,str(path),AUX['final_overlay_repeatmasker'],ch,a,b)
        for (filename,fmt),by_species in groups.items():
            by_species={sp:views for sp,views in by_species.items() if relevant(views)}
            if not by_species:continue
            path=Path(filename);fingerprint(path)
            for sp in by_species:
                for selector in TARGETS:track_keys.setdefault((sp,filename,selector),len(track_keys))
            for sp,views in by_species.items():registration.append(dict(species=sp,path=filename,source_ids=[v['id'] for v in views],declared_flag_selectors=[label for v in views for label in v.get('coverage_flags',{})],format=fmt))
            if fmt in ('tsv','coverage_flags'):
                with compact.base.opened(path) as f:
                    for raw in compact.base.tsv_rows(f,path):
                        sp=raw.get('species')
                        if sp in by_species:process(raw,sp,by_species[sp],path)
                        elif sp is None:
                            for sp,views in by_species.items():process(raw,sp,views,path)
            elif fmt=='sqlite':
                for sp,views in by_species.items():
                    src=views[0];options=src['sqlite'];query=options['query'].rstrip().rstrip(';')
                    with compact.sqlite_source.connect(path,options.get('adapters')) as source:
                        columns=[d[0] for d in source.execute('SELECT * FROM ('+query+') LIMIT 0',dict(options.get('parameters',{}),species=sp)).description]
                        needed={'species','chromosome','start','end'}|{key for v in views for key in v.get('where',{})}|{v.get('columns',{}).get('structural_class','structural_class') for v in views}|{field for v in views for field in v.get('columns',{}).values()}
                        quote=lambda key:'"'+key.replace('"','""')+'"'
                        available=[key for key in columns if key in needed]
                        selected='SELECT '+','.join(map(quote,available))+' FROM ('+query+')'
                        # Push the class predicate into the read-only source query;
                        # never read/copy scientific_attributes merely for coverage.
                        if all(not v.get('fixed') and not v.get('total_memberships') and not v.get('columns') for v in views) and 'structural_class' in columns:
                            selected+=" WHERE structural_class IN ('"+"','".join(sorted(x[1] for x in TARGETS if x[0]=='class'))+"')"
                        for row in source.execute(selected,dict(options.get('parameters',{}),species=sp)):process(dict(row),sp,views,path)
            else:
                for sp,views in by_species.items():
                    for _,raw in compact.read_rows(views[0],path,sp):process(raw,sp,views,path)
            for key in list(active):flush(key)
            db.commit();guard.check();staged_peak=max(staged_peak,sum(p.stat().st_blocks*512 for p in Path(temporary).rglob('*')))
        # A separate contextual catalog query reports excluded alias footprints;
        # they never become members of the browser's historical selectors.
        if cfg.get('scientific_catalog'):
            path=Path(cfg['scientific_catalog']['path']);fingerprint(path)
            with compact.sqlite_source.connect(path,cfg['scientific_catalog'].get('adapters')) as source:
                for row in source.execute("SELECT species,chromosome,start,end FROM objects WHERE kind='repeatmasker'"):
                    sp,ch,a,b=row
                    if sp in species_by_id and ch in species_by_id[sp]['analyzed_chromosomes']:emit(sp,str(path),AUX['catalog_repeatmasker'],ch,a,b)
        for s in cfg['species']:
            path=(parent/s['fasta']).resolve();fingerprint(path);fasta_ambiguity(path,s,lambda ch,a,b:emit(s['id'],str(path),AUX['ambiguous_reference'],ch,a,b),lambda ch,a,b:emit(s['id'],str(path),AUX['n_reference'],ch,a,b))
        for key in list(active):flush(key)
        db.commit();db.execute('CREATE INDEX by_track ON iv(t,ch,a,b)');guard.check()
        def rows(sp,ch,selector,source=None):
            tids=[tid for (species,path,sel),tid in track_keys.items() if species==sp and sel==selector and (source is None or path==source)]
            if not tids:return iter(())
            return db.execute('SELECT a,b FROM iv WHERE ch=? AND t IN ('+','.join('?' for _ in tids)+') ORDER BY a,b',(ch,*tids))
        def union_bp(stream,n):
            covered,_,_,valid=compact.raw_profile(stream,n,1000,False,[(0,n)])
            return sum(bp for bp,known in zip(covered,valid) if known)
        def intersection(left,right):
            a=next(left,None);b=next(right,None);spans=[]
            while a and b:
                x,y=max(a[0],b[0]),min(a[1],b[1])
                if x<y:spans.append((x,y))
                if a[1]<=b[1]:a=next(left,None)
                else:b=next(right,None)
                if len(spans)>=4096:yield from spans;spans=[]
            yield from spans
        # Intersections require disjoint streams; do not double-count duplicate RM
        # hits intersecting the same ambiguous run.
        def merged(stream):
            last=None
            for a,b in stream:
                if last and a<=last[1]:last=(last[0],max(last[1],b))
                else:
                    if last:yield last
                    last=(a,b)
            if last:yield last
        actual={};per_chrom=[]
        for s in cfg['species']:
            sp=s['id']
            for ch in s['analyzed_chromosomes']:
                n=s['expected_chromosome_lengths'][ch];values={kind+':'+label:union_bp(rows(sp,ch,(kind,label)),n) for kind,label in sorted(TARGETS|set(AUX.values()))}
                overlap=union_bp(intersection(iter(merged(rows(sp,ch,('class','repeatmasker')))),iter(merged(rows(sp,ch,AUX['ambiguous_reference'])))),n)
                n_overlap=union_bp(intersection(iter(merged(rows(sp,ch,('class','repeatmasker')))),iter(merged(rows(sp,ch,AUX['n_reference'])))),n)
                values['rm_N_overlap_bp']=n_overlap;values['annotation_minus_N_bp']=values['class:repeatmasker']-n_overlap
                values['rm_ambiguous_overlap_bp']=overlap;values['annotation_minus_ambiguity_bp']=values['class:repeatmasker']-overlap
                per_chrom.append(dict(species=sp,chromosome=ch,length=n,values=values));actual[sp,ch]=values
                sums=defaultdict(int)
                for (species,path,selector),tid in track_keys.items():
                    if species==sp:
                        bp=union_bp(rows(sp,ch,selector,path),n);sums[selector[0]+':'+selector[1]]+=bp
                        contributions.append(dict(species=sp,chromosome=ch,source=path,kind=selector[0],label=selector[1],union_bp=bp,source_records=source_rows[(species,path,selector),ch]))
                per_chrom[-1]['source_union_sum_bp']=dict(sums)
                per_chrom[-1]['overlap_across_sources_bp']={key:bp-values[key] for key,bp in sums.items()}
        for s in cfg['species']:
            values={key:sum(actual[s['id'],ch][key] for ch in s['analyzed_chromosomes']) for key in actual[s['id'],s['analyzed_chromosomes'][0]]};actual[s['id'],'TOTAL']=values
        comparisons=[]
        for item in expected:
            value=actual.get((item['species'],item['chromosome']),{}).get(item['kind']+':'+item['label'])
            comparisons.append(dict(item,actual=value,difference=None if value is None else value-item['expected'],passed=value==item['expected']))
        historical=[];changes=[]
        for index,item in enumerate(cfg.get('historical_assertions',[])):
            values=actual.get((item['species'],'TOTAL'),{});value=values.get(item['kind']+':'+item['label']);candidate=values.get('class:k21_repeatmasker')
            historical.append(dict(item,index=index,actual=value,difference=None if value is None else value-item['union_bp'],candidate_exact_atlas_bp=candidate,candidate_N_priority_bp=values.get('annotation_minus_N_bp')))
            if item['kind']=='class' and item['label']=='repeatmasker' and value!=item['union_bp'] and candidate==item['union_bp']:
                changes.append(dict(index=index,species=item['species'],kind='class',old_label='repeatmasker',new_label='k21_repeatmasker',expected=item['union_bp']))
        explanation=[]
        for s in cfg['species']:
            for ch in [*s['analyzed_chromosomes'],'TOTAL']:
                v=actual[s['id'],ch];conditions={
                    'raw_equals_annotation':v['total:raw_repeatmasker']==v['class:repeatmasker'],
                    'k21_equals_annotation_minus_ambiguity':v['class:k21_repeatmasker']==v['annotation_minus_ambiguity_bp'],
                    'k31_equals_k21':v['class:k31_repeatmasker']==v['class:k21_repeatmasker']}
                for registered in registration:
                    if registered['species']!=s['id']:continue
                    if 'final-coordinate-overlay' in registered['source_ids']:
                        conditions['final_overlay_has_no_bare_rm_selector']='repeatmasker' not in registered['declared_flag_selectors']
                    if 'scientific-objects' in registered['source_ids'] or 'final-coordinate-overlay' in registered['source_ids']:
                        for kind,label in (('class','repeatmasker'),('total','raw_repeatmasker')):
                            conditions[registered['source_ids'][0]+':'+kind+':'+label+'_not_contributing']=not any(r['union_bp'] for r in contributions if r['species']==s['id'] and (ch=='TOTAL' or r['chromosome']==ch) and r['source']==registered['path'] and r['kind']==kind and r['label']==label)
                for name in ('final_overlay_repeatmasker','catalog_repeatmasker'):
                    available=any(k[0]==s['id'] and k[2]==AUX[name] for k in track_keys)
                    if (name=='final_overlay_repeatmasker' and cfg.get('final_map')) or (name=='catalog_repeatmasker' and cfg.get('scientific_catalog')):conditions[name+'_available']=available
                    if available:conditions[name+'_equals_annotation']=v['audit:'+name]==v['class:repeatmasker']
                explanation.append(dict(species=s['id'],chromosome=ch,conditions=conditions,passed=all(conditions.values())))
        explained_indices={c['index'] for c in changes};eligible=not issues and all(c['passed'] for c in comparisons) and all(c['passed'] for c in explanation) and all(h['difference']==0 or h['index'] in explained_indices for h in historical)
        sources=dict(old_auth.get('source_hashes',{})) if old_auth else {}
        for filename,checksum in sources.items():
            if compact.base.digest(filename)!=checksum:raise ValueError('Scientific source changed since build authorization: '+filename)
        for filename,checksum in checked.items():
            if compact.base.digest(filename)!=checksum:raise ValueError('Input changed during coverage diagnostic: '+filename)
        if old_auth and not sources:raise ValueError('Source inventory missing from build authorization')
        staged_peak=max(staged_peak,sum(p.stat().st_blocks*512 for p in Path(temporary).rglob('*')));db.close()
    report=dict(diagnostic_version=1,builder_sha256=compact.builder_fingerprint(),unresolved_issues=issues,config_sha256=compact.authorization.sha(cfg),scientific_config_sha256=compact.authorization.sha(compact.authorization.scientific_config(cfg)),source_hashes=sources,checked_input_sha256=checked,per_chromosome=per_chrom,totals=[dict(species=s['id'],values=actual[s['id'],'TOTAL']) for s in cfg['species']],authority_comparisons=comparisons,historical_comparisons=historical,source_contributions=contributions,selector_registration=registration,ambiguity_explanation=explanation,binding_changes=changes,before_historical_assertions=cfg.get('historical_assertions',[]),restart_eligible=eligible and bool(old_auth),repair_eligible=eligible and bool(old_auth) and bool(changes),full_build_started=False,peak_temporary_allocated_bytes=staged_peak,peak_rss_mib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,elapsed_seconds=time.monotonic()-started,limitations='Historical provenance and actual deltas are established only if every chromosome/table/ambiguity check passes; no expected number, classification or source is changed by this diagnostic.')
    compact.write(report_path,report)
    if tsv_path:
        Path(tsv_path).parent.mkdir(parents=True,exist_ok=True)
        with Path(tsv_path).open('x') as f:
            w=csv.writer(f,delimiter='\t');w.writerow(['species','chromosome','selector','expected','actual','difference','source'])
            for row in comparisons:w.writerow([row['species'],row['chromosome'],row['kind']+':'+row['label'],row['expected'],row['actual'],row['difference'],row['source']])
            for row in historical:w.writerow([row['species'],'TOTAL',row['kind']+':'+row['label'],row['union_bp'],row['actual'],row['difference'],'historical_assertions'])
    return report


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('config',type=Path);p.add_argument('--report',required=True,type=Path);p.add_argument('--tsv',type=Path);p.add_argument('--authorization',type=Path);a=p.parse_args();r=diagnose(a.config,a.report,a.tsv,a.authorization);print(json.dumps(dict(restart_eligible=r['restart_eligible'],repair_eligible=r['repair_eligible'],historical_comparisons=r['historical_comparisons'],totals=r['totals'],peak_temporary_allocated_bytes=r['peak_temporary_allocated_bytes']),indent=2));raise SystemExit(0 if r['restart_eligible'] else 1)
