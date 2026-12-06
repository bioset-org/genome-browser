#!/usr/bin/env python3
"""Add identity-aware annotation profiles to a COPY of an existing compact map.

Only annotation sources are scanned. No classification, reference conversion or
full genome map build runs. Original intervals and coverage stay unchanged.
"""
import argparse
from array import array
import gzip
import itertools
import json
from pathlib import Path
import resource
import shutil
import sqlite3
import struct
import tempfile
import time
from urllib.parse import unquote
import importlib.util
_spec=importlib.util.spec_from_file_location('annotation_compact',Path(__file__).with_name('compact.py'))
compact=importlib.util.module_from_spec(_spec);_spec.loader.exec_module(compact)

FEATURES={'gene','pseudogene','exon','exon_raw','intron','cds','utr','ncrna'}
TE={'DNA','LINE','SINE','LTR','RC','Retroposon'}  # Existing reference annotation producer's taxonomy.


def attrs(text):return {k:unquote(v) for part in str(text or '').split(';') if '=' in part for k,v in [part.split('=',1)]}


def ingest(db,m,cfg,config_parent):
    db.executescript('PRAGMA cache_size=-32768; CREATE TABLE segments(sid TEXT,sp TEXT,ch TEXT,identity TEXT,a INTEGER,b INTEGER,PRIMARY KEY(sid,sp,ch,identity,a,b)) WITHOUT ROWID; CREATE TABLE elements(sid TEXT,sp TEXT,ch TEXT,a INTEGER,b INTEGER,length INTEGER);')
    selectors={s['label']:sid for sid,s in m['selectors'].items() if s['kind']=='class'};policies={};sources={};audit={}
    for species in cfg['species']:
        sp=species['id'];known=m['coverage_regions'].get(sp,{})
        inventory=next(s for s in m['species'] if s['id']==sp)
        if {c['id']:c['length'] for c in inventory['chromosomes']}!=species['expected_chromosome_lengths']:raise ValueError('Config reference inventory differs from map')
        for src in species['sources']:
            if src['role']!='annotation' or src.get('countable') is False:continue
            path=(config_parent/src['path']).resolve()
            sha=sources.get(str(path)) or compact.base.digest(path)
            if m['source_hashes'].get(str(path))!=sha:raise ValueError('Annotation source differs from map: '+str(path))
            sources[str(path)]=sha
            for ordinal,raw in compact.read_rows(src,path,sp):
                if not all(str(raw.get(k))==str(v) for k,v in src.get('where',{}).items()):continue
                row=dict(raw)
                for k,v in src.get('columns',{}).items():row[k]=raw[v]
                row.update(src.get('fixed',{}))
                ch=species['aliases'].get(row['chromosome'],row['chromosome'])
                if ch not in species['analyzed_chromosomes'] or not known.get(ch):continue
                a,b=int(row['start']),int(row['end']);a-=int(src['coordinates']=='1-based-inclusive')
                if not 0<=a<b<=species['expected_chromosome_lengths'][ch]:raise ValueError('Annotation interval out of bounds')
                feature=row.get('structural_class','');strand=row.get('orientation',row.get('strand','.'));metadata=attrs(row.get('attributes'));labels=[]
                if src.get('format')=='repeatmasker':
                    identifier=row.get('rm_id')
                    if not identifier:raise ValueError('RepeatMasker insertion ID missing; no fragment counts substituted')
                    labels=[feature,'repeatmasker']
                    if feature in TE:labels.append('te')
                    if feature=='Unknown':labels.append('rm_unknown')
                    identity=str(identifier)+':'+strand
                    unit='RepeatMasker insertion-ID groups (not verified intact transposons)'
                elif feature in FEATURES:
                    labels=[feature];identifier=metadata.get('ID')
                    if feature in ('exon','exon_raw','intron','utr'):
                        identity=f'{a}:{b}:{strand}';unit='distinct annotated intervals by chromosome, strand and endpoints; shared isoform intervals counted once'
                    else:
                        identifier=identifier or (row.get('label') if feature in ('gene','pseudogene') else None)
                        identity=(str(identifier) if identifier and identifier!='.' else f'coordinates:{a}:{b}')+':'+strand
                        unit='gene loci by gene ID (never mRNA/transcript rows)' if feature in ('gene','pseudogene') else 'annotated feature IDs (coordinate fallback when absent); multipart segments grouped; distinct isoforms retained'
                else:continue
                for label in set(labels):
                    sid=selectors.get(label)
                    if sid is None:continue
                    policies[sid]=dict(countable=True,unit=unit,midpoint='outer genomic span midpoint',length='union of original segments, excluding intervening introns',identity_policy_version=1)
                    db.execute('INSERT OR IGNORE INTO segments VALUES(?,?,?,?,?,?)',(sid,sp,ch,identity,a,b))
            db.commit()
    # Stream one biological identity at a time. Full-source scanning ensures a
    # multipart element intersecting a subset is never reduced to sampled parts.
    cursor=db.execute('SELECT sid,sp,ch,identity,a,b FROM segments ORDER BY sid,sp,ch,identity,a,b')
    for key,group in itertools.groupby(cursor,lambda r:r[:4]):
        sid,sp,ch,identity=key;lo=hi=last=length=None;distinct=0
        for _,_,_,_,a,b in group:
            if lo is None:lo=a;hi=last=b;length=b-a
            else:length+=max(0,b-max(last,a));last=max(last,b);hi=max(hi,b)
            distinct+=1
        if m['selectors'][sid]['label'] in ('gene','pseudogene') and distinct!=1:raise ValueError('Conflicting spans for one gene ID: '+identity)
        db.execute('INSERT INTO elements VALUES(?,?,?,?,?,?)',(sid,sp,ch,lo,hi,length))
        name=f'{sid}/{sp}/{ch}';audit[name]=audit.get(name,0)+1
    db.executescript('CREATE INDEX element_region ON elements(sid,sp,ch,a,b); CREATE INDEX segment_region ON segments(sid,sp,ch,a,b);');db.commit()
    return policies,sources,audit


def arrays(db,sid,sp,ch,n,w,known):
    covered,counts,lengths,valid=compact.raw_profile(db.execute('SELECT a,b FROM segments WHERE sid=? AND sp=? AND ch=? ORDER BY a,b',(sid,sp,ch)),n,w,False,known)
    for a,b,length in db.execute('SELECT a,b,length FROM elements WHERE sid=? AND sp=? AND ch=?',(sid,sp,ch)):
        i=(a+b)//(2*w);counts[i]+=1;lengths[i]+=length
    return covered,counts,lengths,valid


def verify_original(root,m,sid,sp,ch,w,covered,valid):
    for tile in m['profiles'].get(sid,{}).get(sp,{}).get(ch,{}).get(str(w),[]):
        raw=gzip.decompress(compact.profiles.compressed(root,m,sid,sp,ch,w,tile));n=struct.unpack_from('<I',raw)[0]
        for j in range(n):
            i=tile*256+j
            if valid[i] and struct.unpack_from('<I',raw,8+j*4)[0]!=covered[i]:raise ValueError('Biological profile coverage differs from authoritative existing map: '+sid)


def enrich(source,output,config,report):
    previous=compact.ACTIVE_GUARD
    try:return _enrich(source,output,config,report)
    finally:compact.ACTIVE_GUARD=previous


def _enrich(source,output,config,report):
    source=Path(source).resolve();output=Path(output).resolve();config=Path(config).resolve();report=Path(report).resolve()
    if output.exists() or report.exists() or output.is_relative_to(source) or source.is_relative_to(output):raise ValueError('Choose fresh, separate output and report paths')
    if report.is_relative_to(source) or report.is_relative_to(output):raise ValueError('Keep runtime reports outside maps')
    m=json.loads((source/'manifest.json').read_text());cfg=json.loads(config.read_text())
    if m['schema_version']!='2.0.0' or m.get('biological_profiles'):raise ValueError('Expected compact schema 2 map without biological profile extension')
    expected=set()
    for line in (source/'SHA256SUMS').read_text().splitlines():
        sha,name=line.split('  ',1);p=source/name;expected.add(name)
        if not p.resolve().is_relative_to(source) or compact.base.digest(p)!=sha:raise ValueError('Source map checksum mismatch')
    if expected!={p.relative_to(source).as_posix() for p in source.rglob('*') if p.is_file() and p.name!='SHA256SUMS'}:raise ValueError('Source map inventory mismatch')
    output.parent.mkdir(parents=True,exist_ok=True);source_allocation=compact.storage_breakdown(source);guard=compact.resources.Guard(output.parent,max(0 if m.get('synthetic') else 5*1024**3,m.get('resource_reserve_bytes',0)),initial_allocated=source_allocation['allocated_bytes']+source_allocation['directory_allocated_bytes']);compact.ACTIVE_GUARD=guard;guard.check();started=time.monotonic()
    with tempfile.TemporaryDirectory(prefix='annotation-profiles-',dir=output.parent) as temporary:
        db=sqlite3.connect(Path(temporary)/'annotations.sqlite');guard.watch(db)
        policies,sources,audit=ingest(db,m,cfg,config.parent)
        if not policies:raise ValueError('No supported annotation identities/categories in this map')
        measured=compact.storage_breakdown(source);guard.check(measured['allocated_bytes']+measured['directory_allocated_bytes'])
        shutil.copytree(source,output)
        try:
            bio=dict(version=1,policies=policies,sources=sources,profiles={},audit=audit)
            writer=compact.profiles.Writer(output,directory='profiles/biological-containers',guard=guard)
            for sid in policies:
                bio['profiles'][sid]={}
                for s in m['species']:
                    sp=s['id']
                    if not db.execute('SELECT 1 FROM elements WHERE sid=? AND sp=? LIMIT 1',(sid,sp)).fetchone():continue
                    for c in s['chromosomes']:
                        ch,n=c['id'],c['length'];known=m['coverage_regions'][sp].get(ch,[])
                        if not known or ch not in s['analyzed_chromosomes']:continue
                        for w in m['windows']:
                            covered,counts,lengths,valid=arrays(db,sid,sp,ch,n,w,known);verify_original(source,m,sid,sp,ch,w,covered,valid)
                            tiles=[]
                            for a in range(0,len(covered),256):
                                b=min(len(covered),a+256)
                                if not any(valid[a:b]):continue
                                payload=struct.pack('<II',b-a,w)+compact.little_bytes(covered[a:b])+compact.little_bytes(counts[a:b])+compact.little_bytes(lengths[a:b])+valid[a:b]
                                writer.add(sid,sp,ch,w,a//256,gzip.compress(payload,compresslevel=6,mtime=0));tiles.append(a//256)
                            bio['profiles'][sid].setdefault(sp,{}).setdefault(ch,{})[str(w)]=tiles
            writer.finish(bio);compact.profiles.validate_index(output,bio);m['biological_profiles']=bio
            compact.write(output/'manifest.json',m);(output/'validation.json').unlink(missing_ok=True)
            with (output/'SHA256SUMS').open('w') as f:
                for p in sorted(output.rglob('*')):
                    if p.is_file() and p.name!='SHA256SUMS':f.write(f'{compact.base.digest(p)}  {p.relative_to(output).as_posix()}\n')
            result=dict(operation='annotation profiles only; no full map build',source_map=str(source),output=str(output),storage=compact.storage_breakdown(output),audit=audit,coverage_reconciliation='all valid bins agree with existing map',elapsed_seconds=time.monotonic()-started,peak_rss_mib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,temporary_bytes=sum(p.stat().st_size for p in Path(temporary).rglob('*') if p.is_file()),temporary_allocated_bytes=sum(getattr(p.stat(),'st_blocks',0)*512 for p in Path(temporary).rglob('*')),temporary_measurement='visible files at completion, not a sampled high-water mark',source_validation_required=True)
            compact.write(report,result);return result
        except BaseException:shutil.rmtree(output);raise
        finally:db.close()


def validate(root,config):
    root=Path(root);m=json.loads((root/'manifest.json').read_text());bio=m.get('biological_profiles')
    if not bio:return dict(checks=0,temporary_bytes=0,temporary_allocated_bytes=0)
    compact.profiles.validate_index(root,bio);cfg=json.loads(Path(config).read_text());checks=0
    with tempfile.TemporaryDirectory(prefix='annotation-validation-',dir=root.parent) as tmp:
        guard=compact.resources.Guard(root.parent,m.get('resource_reserve_bytes',0));guard.check();db=sqlite3.connect(Path(tmp)/'check.sqlite');guard.watch(db);policies,sources,audit=ingest(db,m,cfg,Path(config).resolve().parent)
        if policies!=bio['policies'] or sources!=bio['sources'] or audit!=bio['audit']:raise ValueError('Biological source identity audit differs')
        for sid,species in bio['profiles'].items():
            for sp,chroms in species.items():
                s=next(s for s in m['species'] if s['id']==sp)
                for ch,resolutions in chroms.items():
                    n=next(c['length'] for c in s['chromosomes'] if c['id']==ch)
                    for w,tiles in resolutions.items():
                        covered,counts,lengths,valid=arrays(db,sid,sp,ch,n,int(w),m['coverage_regions'][sp][ch])
                        verify_original(root,m,sid,sp,ch,int(w),covered,valid)
                        for tile in tiles:
                            a=tile*256;b=min(len(covered),a+256)
                            expected=struct.pack('<II',b-a,int(w))+compact.little_bytes(covered[a:b])+compact.little_bytes(counts[a:b])+compact.little_bytes(lengths[a:b])+valid[a:b]
                            if gzip.decompress(compact.profiles.compressed(root,bio,sid,sp,ch,w,tile))!=expected:raise ValueError('Biological numeric profile differs from original elements')
                            checks+=b-a
        db.commit();temporary_bytes=sum(p.stat().st_size for p in Path(tmp).rglob('*') if p.is_file());temporary_allocated=sum(getattr(p.stat(),'st_blocks',0)*512 for p in Path(tmp).rglob('*'));db.close()
    return dict(checks=checks,temporary_bytes=temporary_bytes,temporary_allocated_bytes=temporary_allocated)


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('source',type=Path);p.add_argument('output',type=Path);p.add_argument('--config',type=Path,required=True);p.add_argument('--report',type=Path,required=True)
    a=p.parse_args();print(json.dumps(enrich(a.source,a.output,a.config,a.report),indent=2))
