#!/usr/bin/env python3
"""Compact schema 2: one physical row, dictionary metadata and UCSC twoBit.

Default operation builds a measured subset. Real full builds require an explicit
flag and a matching real-data measurement report; never invoked implicitly.
"""
import argparse
from array import array
from collections import OrderedDict,defaultdict
from contextlib import ExitStack
import csv
import gzip
import heapq
import hashlib
import importlib.util
import json
import math
from pathlib import Path
import resource
import re
import sys
import shutil
import sqlite3
import struct
import tempfile
import time
import zlib

HERE=Path(__file__).resolve().parent

def module(name,file):
    spec=importlib.util.spec_from_file_location(name,HERE/file);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
base=module('compact_base','build.py');two=module('compact_twobit','twobit.py');profiles=module('compact_profiles','profile_containers.py');sqlite_source=module('compact_sqlite','sqlite_source.py');resources=module('compact_resources','resource_guard.py')
coverage_rules=module('compact_coverage_rules','coverage_rules.py')
authorization=module('compact_full_authorization','full_authorization.py')
store=module('compact_dictionary_store','dictionary_store.py');workspace=module('compact_workspace','workspace_plan.py')
ACTIVE_GUARD=None
VERSION='2.0.0';ROWS=4096;DICT_BYTES=256*1024;WINDOWS=(1000,10000,100000,500000,1000000)


def json_bytes(obj):return json.dumps(obj,ensure_ascii=True,separators=(',',':'),sort_keys=True,allow_nan=False).encode()

def write(path,obj):
    path=Path(path);data=json_bytes(obj)+b'\n'
    if ACTIVE_GUARD:ACTIVE_GUARD.check(len(data))
    path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes(data)


def gzwrite(path,data):
    path=Path(path);path.parent.mkdir(parents=True,exist_ok=True)
    data=gzip.compress(data,compresslevel=6,mtime=0)
    if ACTIVE_GUARD:ACTIVE_GUARD.check(len(data))
    path.write_bytes(data)


def little_bytes(values):
    if sys.byteorder=='little':return values.tobytes()
    copy=array(values.typecode,values);copy.byteswap();return copy.tobytes()


def read_rows(src,path,sp):
    """Read each physical source once; coverage flags are not expanded into runs."""
    fmt=src.get('format','tsv')
    if fmt=='sqlite':
        yield from sqlite_source.rows(src,path,sp)
    elif fmt=='bed6':
        base.configure_csv_fields()
        with base.opened(path) as f:
            for i,x in enumerate(csv.reader(f,delimiter='\t'),1):
                if x and not x[0].startswith('#') and x[5]==sp:
                    yield i,dict(chromosome=x[0],start=x[1],end=x[2],family=x[3],label=x[4],species=x[5])
    elif fmt=='gff3':
        with base.opened(path) as f:
            for i,line in enumerate(f,1):
                if line.startswith('##FASTA'):break
                if line.startswith('#') or not line.strip():continue
                x=line.rstrip('\n').split('\t')
                if len(x)!=9:raise ValueError(f'{path}:{i}: malformed GFF3')
                if x[2] not in src.get('features',['gene','pseudogene','mRNA','CDS','exon','intron']):continue
                attrs=dict(v.split('=',1) for v in x[8].split(';') if '=' in v)
                yield i,dict(chromosome=x[0],start=x[3],end=x[4],source=x[1],feature_type=x[2],structural_class=x[2].lower(),score=x[5],orientation=x[6],phase=x[7],attributes=x[8],label=attrs.get('ID',attrs.get('Name','')),relationships=attrs.get('Parent',''))
    elif fmt=='repeatmasker':
        for i,row in enumerate(base.source_rows(src,path),1):yield i,row
    else:
        with base.opened(path) as f:
            for i,row in base.tsv_rows(f,path,with_line_numbers=True):
                if row.get('species',sp)==sp:yield i,row


def union(values):
    result=[]
    for a,b in sorted(values):
        if result and a<=result[-1][1]:result[-1]=(result[-1][0],max(b,result[-1][1]))
        else:result.append((a,b))
    return result


def subset_regions(cfg,width=100000):
    """Stratified coordinate sample; benchmark selection is not discovery."""
    result={}
    for s in cfg['species']:
        chosen={}
        for ch in s['analyzed_chromosomes']:
            n=s['expected_chromosome_lengths'][ch]
            chosen[ch]=union((max(0,min(n-width,int(n*f)//1000*1000)),min(n,max(0,min(n-width,int(n*f)//1000*1000))+width)) for f in (0,.2,.4,.6,.8,1))
        # Include unplaced sequence without assigning primary-genome analyses.
        extras=[c for c in s['expected_chromosome_lengths'] if c not in s['analyzed_chromosomes']]
        for ch in sorted(extras,key=lambda c:s['expected_chromosome_lengths'][c],reverse=True)[:3]:chosen[ch]=[(0,min(width,s['expected_chromosome_lengths'][ch]))]
        result[s['id']]=chosen
    return result


def raw_profile(rows,n,w,countable,known):
    size=math.ceil(n/w);covered=array('I',[0])*size;counts=array('I',[0])*size;lengths=array('Q',[0])*size
    last_a=last_b=None
    def cover(a,b):
        for i in range(a//w,(b-1)//w+1):covered[i]+=min(b,(i+1)*w)-max(a,i*w)
    for a,b in rows:
        if countable:
            i=(a+b)//(2*w);counts[i]+=1;lengths[i]+=b-a
        if last_a is not None and a<=last_b:last_b=max(last_b,b)
        else:
            if last_a is not None:cover(last_a,last_b)
            last_a,last_b=a,b
    if last_a is not None:cover(last_a,last_b)
    # Uint32 covered/count and Uint64 full-length sum retain exact numeric counts.
    valid=bytes(int(any(a<=i*w and min(n,(i+1)*w)<=b for a,b in known)) for i in range(size))
    return covered,counts,lengths,valid


def profile_rows(root,manifest,members,ch):
    def stream(member):
        t=manifest['tracks'][member['track']]
        for chunk in t['chunks'].get(ch,[]):
            raw=gzip.decompress((root/chunk['path']).read_bytes());n=chunk['count']
            def word(column,i):return struct.unpack_from('<I',raw,16+4*(column*n+i))[0]
            for i in range(n):
                if 'total_mask' in member:match=word(9,i)&member['total_mask']
                elif member.get('mask') is not None:match=word(8,i)&member['mask']
                else:match=word(3,i)==member['class_id']
                if match:yield word(0,i),word(1,i)
    return heapq.merge(*(stream(member) for member in members))


def builder_fingerprint():
    names=('compact.py','twobit.py','build.py','profile_containers.py','sqlite_source.py','catalog_encode.py','resource_guard.py','catalog_validation.py','dictionary_store.py','workspace_plan.py','full_authorization.py','coverage_rules.py','diagnose_coverage.py','../validation/validate_compact.py')
    return hashlib.sha256(b''.join((HERE/name).read_bytes() for name in names)).hexdigest()


def build(config,output,regions=None,full=False,measurement=None,authorization_path=None):
    global ACTIVE_GUARD
    previous=ACTIVE_GUARD
    try:return _build(config,output,regions,full,measurement,authorization_path)
    except coverage_rules.UnionMismatch as error:
        target=Path(str(Path(output).resolve())+'.failure.json')
        if target.exists():target=target.with_name(target.stem+'-'+str(time.time_ns())+'.json')
        write(target,dict(published=False,full_build_started=full,error=error.details,config_sha256=authorization.sha(json.loads(Path(config).read_text())),builder_sha256=builder_fingerprint()))
        raise
    finally:ACTIVE_GUARD=previous


def _build(config,output,regions=None,full=False,measurement=None,authorization_path=None):
    global ACTIVE_GUARD
    started=time.monotonic();config=Path(config).resolve();cfg=json.loads(config.read_text());output=Path(output).resolve()
    research=Path(cfg.get('research_root','/root/projects/kmeromics')).resolve()
    if output.is_relative_to(HERE.parent):raise ValueError('Generated data must be outside the browser Git checkout')
    if output.is_relative_to(research):raise ValueError('Generated data must be outside the read-only research repository')
    ids=[s['id'] for s in cfg['species']]
    if len(set(ids))!=len(ids):raise ValueError('Duplicate species ID')
    for s in cfg['species']:
        for name in [s['id'],*s['expected_chromosome_lengths']]:
            if not re.fullmatch('[A-Za-z0-9_.-]+',name) or '..' in name:raise ValueError('Unsafe reference identifier')
    fingerprint=hashlib.sha256(json_bytes(cfg)).hexdigest()
    builder_fingerprint_value=builder_fingerprint()
    full_authorization=None
    if authorization_path and (not full or measurement or regions):raise ValueError('Authorization requires --allow-full with no subset regions or measurement override')
    if full and not cfg.get('synthetic'):
        if coverage_rules.needs_diagnostic(cfg) and not cfg.get('coverage_assertion_audit'):raise ValueError('RepeatMasker historical binding requires a verified source-only coverage diagnostic before another full build')
        if cfg.get('coverage_assertion_audit') and not authorization_path:raise ValueError('Audited RepeatMasker bindings require the verified --authorization restart path')
        if authorization_path:
            full_authorization=authorization.verify_receipt(authorization_path,config,builder_fingerprint_value,base.digest,output.parent)
        else:
            if not measurement:raise ValueError('Full build disabled: supply a verified authorization or matching source-validated measurement')
            evidence=json.loads(Path(measurement).read_text());plan=evidence.get('projection',{}).get('workspace_plan',{})
            if evidence.get('builder_sha256')!=builder_fingerprint_value:raise ValueError('Builder changed since measurement; reuse validated science plus optimized benchmark through authorize_full.py')
            if not evidence.get('validation',{}).get('passed') or not evidence.get('validation',{}).get('against_sources') or not evidence.get('real_data') or evidence.get('config_sha256')!=fingerprint or not evidence.get('projection',{}).get('usable'):
                raise ValueError('Matching source-validated real subset required')
            limit=min(2_000_000_000,int(cfg.get('resources',{}).get('distribution_limit_bytes',2_000_000_000)))
            budget=min(15*1024**3,int(cfg.get('resources',{}).get('max_additional_gib',15)*1024**3))
            allocation=authorization.positive(plan.get('planning_allocated_bytes'),'workspace allocation')
            if not plan.get('includes_validation') or not plan.get('sqlite_allocation_measured') or allocation>budget or authorization.positive(evidence['projection'].get('total_bytes'),'distribution projection')>limit:raise ValueError('Measured plan exceeds 15 GiB / 2 GB policy or lacks allocated-stage validation accounting')
            probe=output.parent
            while not probe.exists():probe=probe.parent
            reserve=max(5*1024**3,int(cfg.get('resources',{}).get('reserve_free_gib',5)*1024**3))
            if shutil.disk_usage(probe).free<reserve+allocation+64*1024**2:raise ValueError('Insufficient free space after the hard 5 GiB reserve')
            if not evidence.get('source_hashes'):raise ValueError('Source fingerprints missing')
            for filename,checksum in evidence['source_hashes'].items():
                if base.digest(filename)!=checksum:raise ValueError('Source changed since measurement: '+filename)
    if output.exists():raise ValueError('Output exists; select a new version')
    output.parent.mkdir(parents=True,exist_ok=True)
    ACTIVE_GUARD=resources.Guard(output.parent,max(0 if cfg.get('synthetic') else 5*1024**3,int(cfg.get('resources',{}).get('reserve_free_gib',0)*1024**3)),min(15*1024**3,int(cfg.get('resources',{}).get('max_additional_gib',15)*1024**3)));ACTIVE_GUARD.check()
    final_audit=sqlite_source.audit(cfg,base) if cfg.get('final_map') else None
    regions=regions or ({s['id']:{ch:[(0,n)] for ch,n in s['expected_chromosome_lengths'].items()} for s in cfg['species']} if full else subset_regions(cfg))
    regions={sp:{ch:union(ivs) for ch,ivs in chroms.items()} for sp,chroms in regions.items()}
    inventories={s['id']:s['expected_chromosome_lengths'] for s in cfg['species']}
    if any(sp not in inventories or ch not in inventories[sp] or any(not 0<=a<b<=inventories[sp][ch] for a,b in ivs) for sp,chroms in regions.items() for ch,ivs in chroms.items()):raise ValueError('Invalid subset regions')
    # Outputs/scratch must never be written into the external research source tree.
    research=Path(cfg.get('research_root','/root/projects/kmeromics')).resolve()
    if output.is_relative_to(HERE.parent):raise ValueError('Generated data must be outside the browser Git checkout')
    if output.is_relative_to(research):raise ValueError('Generated data must be outside the read-only research repository')
    if shutil.disk_usage(output.parent).free<256*1024*1024:raise ValueError('At least 256 MiB free needed for subset staging')
    with tempfile.TemporaryDirectory(prefix='compact-map-',dir=output.parent) as temporary, ExitStack() as closers:
        temp=Path(temporary);root=temp/'data';root.mkdir();db=sqlite3.connect(temp/'work.sqlite');closers.callback(db.close)
        db.execute('PRAGMA auto_vacuum=INCREMENTAL');db.execute('PRAGMA cache_size=-32768');db.execute('PRAGMA temp_store=FILE');db.execute('PRAGMA mmap_size=0')
        ACTIVE_GUARD.watch(db)
        db.executescript('''CREATE TABLE object_aliases(oid TEXT,track INTEGER,chrom TEXT,ordinal INTEGER); CREATE TABLE records(track INTEGER,chrom TEXT,start INTEGER,end INTEGER,ordinal INTEGER,core BLOB,meta BLOB);
          CREATE INDEX sorted_records ON records(track,chrom,start,end,ordinal);
          CREATE TABLE postings(shard TEXT,term INTEGER,track INTEGER,chrom TEXT,ordinal INTEGER);
          CREATE TABLE locators(track INTEGER,chrom TEXT,ordinal INTEGER,row_id INTEGER,PRIMARY KEY(track,chrom,ordinal)) WITHOUT ROWID;
        ''')
        labels=store.Pool(db,'labels',root,ACTIVE_GUARD);atoms=store.Pool(db,'json_atoms',root,ACTIVE_GUARD);templates=store.Pool(db,'json_templates',root,ACTIVE_GUARD);values=store.Pool(db,'values',root,ACTIVE_GUARD,store.Templates(templates,atoms,labels));values.codec.values=values;peak_temp=0;peak_allocated=0;sqlite_unique_id_bytes=0;phase_measurements=[]
        census=sqlite3.connect(temp/'value-census.sqlite');closers.callback(census.close);ACTIVE_GUARD.watch(census);census.execute('PRAGMA cache_size=-8192');census.execute('CREATE TABLE unique_values(digest BLOB PRIMARY KEY,size INTEGER) WITHOUT ROWID');census_cache=OrderedDict()
        def census_value(value):
            raw=json_bytes(value);digest=hashlib.sha256(raw).digest()
            if digest not in census_cache:census.execute('INSERT OR IGNORE INTO unique_values VALUES(?,?)',(digest,len(raw)))
            if len(raw)<1024:
                census_cache[digest]=True
                if len(census_cache)>8192:census_cache.popitem(last=False)
        def temp_usage(phase='scan'):
            nonlocal peak_temp,peak_allocated
            ACTIVE_GUARD.check()
            peak_allocated=max(peak_allocated,sum(getattr(p.stat(),'st_blocks',math.ceil(p.stat().st_size/512))*512 for p in temp.rglob('*') if p.is_file() or p.is_dir()))
            peak_temp=max(peak_temp,sum(p.stat().st_size for p in temp.rglob('*') if p.is_file()))
            sizes={p.name:p.stat().st_blocks*512 for p in temp.iterdir() if p.is_file()}
            current=dict(phase=phase,stage_allocated_bytes=sum(sizes.values()),files=sizes,output_allocated_bytes=sum(p.stat().st_blocks*512 for p in root.rglob('*')))
            if phase.startswith(('track-staged:','chromosome-staged:','catalog-staged','catalog-complete','profiles-complete','search-staged','search-complete')):
                try:current['sqlite_tables']={name:size for name,size in db.execute('SELECT name,sum(pgsize) FROM dbstat GROUP BY name')}
                except sqlite3.OperationalError:current['sqlite_tables']=None
                current['staged_records']=db.execute('SELECT count(*) FROM records').fetchone()[0] if phase!='search-complete' else 0
                if ':' in phase:current['track']=int(phase.rsplit(':',1)[1])
            if not phase_measurements or phase_measurements[-1]['phase']!=phase:phase_measurements.append(current)
            elif current['stage_allocated_bytes']>phase_measurements[-1]['stage_allocated_bytes']:phase_measurements[-1]=current
        manifest=dict(schema_version=VERSION,dataset_version=cfg['dataset_version']+'-compact'+('' if full else '-subset'),synthetic=cfg.get('synthetic',False),
                      subset=not full,coordinate_system='0-based-half-open',species=[],tracks=[],selectors={},references={},dictionaries={},windows=list(WINDOWS),
                      profile_rules=dict(type='non-overlapping bins',coverage='union bp / actual bin bp',frequency='midpoint full records per Mb; coverage-only=null',mean_length='full record length; empty=null'),
                      attribution=cfg['attribution'],license=cfg['license'],excluded_inputs=cfg.get('excluded_inputs',[]),coverage_regions=regions,
                      storage='Typed columns, gzip chunks, shared dictionaries, UCSC 2bit byte parts')
        manifest['resource_reserve_bytes']=ACTIVE_GUARD.reserve;manifest['resource_additional_budget_bytes']=ACTIVE_GUARD.budget
        manifest['distribution_limit_bytes']=min(2_000_000_000,int(cfg.get('resources',{}).get('distribution_limit_bytes',2_000_000_000)))
        if full_authorization:manifest['full_build_authorization']=full_authorization
        if final_audit:manifest['final_map_audit']=final_audit
        profile_writer=profiles.Writer(root,guard=ACTIVE_GUARD)
        manifest['composition_denominators']={}
        for species in cfg['species']:
            sp=species['id'];denominator=0
            for ch,ivs in regions.get(sp,{}).items():
                n=next(s for s in cfg['species'] if s['id']==sp)['expected_chromosome_lengths'][ch]
                denominator+=sum(min(n,(i+1)*1000)-i*1000 for i in range(math.ceil(n/1000)) if any(a<=i*1000 and min(n,(i+1)*1000)<=b for a,b in ivs))
            manifest['composition_denominators'][sp]=denominator
        def emit_track(t,only=None):
            track=t['id'];sp=t['species'];s=next(s for s in manifest['species'] if s['id']==sp)
            for c in s['chromosomes']:
                ch=c['id']
                if (only is not None and ch!=only) or ch in t['chunks']:continue
                cursor=db.execute('SELECT ordinal,core,meta FROM records WHERE track=? AND chrom=? ORDER BY start,end,ordinal',(track,ch))
                chunks=[];row_base=0
                while True:
                    batch=cursor.fetchmany(ROWS)
                    if not batch:break
                    n=len(batch);cores=[r[1] for r in batch]
                    # Column arrays are directly readable with Uint32Array / Float64Array.
                    columns=bytearray(struct.pack('<4sIII',b'GBI2',n,10,len(t['fields'])))
                    for j in range(10):columns.extend(b''.join(core[j*4:j*4+4] for core in cores))
                    columns.extend(b''.join(core[40:48] for core in cores))
                    path=f'intervals/{track}/{ch}/{len(chunks)}.bin.gz';gzwrite(root/path,columns)
                    metadata=bytearray(struct.pack('<II',n,len(t['fields'])))
                    for j in range(len(t['fields'])):metadata.extend(b''.join(r[2][j*4:j*4+4] for r in batch))
                    mp=f'metadata/{track}/{ch}/{len(chunks)}.bin.gz';gzwrite(root/mp,metadata)
                    starts=[struct.unpack_from('<I',core)[0] for core in cores];ends=[struct.unpack_from('<I',core,4)[0] for core in cores]
                    chunks.append(dict(path=path,metadata=mp,first=starts[0],last=starts[-1],max_end=max(ends),count=n,row_base=row_base))
                    # Locator index for search uses source ordinals, not repeated metadata/coordinates.
                    for index,(ordinal,_,_) in enumerate(batch):
                        db.execute('INSERT INTO locators VALUES(?,?,?,?)',(track,ch,ordinal,row_base+index))
                    row_base+=n
                t['chunks'][ch]=chunks
                for view in t['views']:
                    categories=[]
                    if t['bitfields']:
                        for label,fields in view['coverage_flags'].items():categories.append((label,sum(1<<t['bitfields'].index(f) for f in fields)))
                    else:
                        for (class_id,) in db.execute('SELECT DISTINCT substr(core,13,4) FROM records WHERE track=? AND chrom=?',(track,ch)):
                            identifier=struct.unpack('<I',class_id)[0];categories.append((labels.get(identifier),None))
                    for label,mask in categories:
                        sid=hashlib.sha256(('class:'+label).encode()).hexdigest()[:16]
                        manifest['selectors'].setdefault(sid,dict(kind='class',label=label,role=t['role'],members=[]))
                        member=dict(track=track,mask=mask,class_id=None if mask is not None else labels.intern(label))
                        if member not in manifest['selectors'][sid]['members']:manifest['selectors'][sid]['members'].append(member)
                # Families/subclasses stay sparse views over original detailed rows; no pyramids.
                for kind,offset in [('family',20),('subclass',16)]:
                    for (raw_id,) in db.execute(f'SELECT DISTINCT substr(core,{offset+1},4) FROM records WHERE track=? AND chrom=?',(track,ch)):
                        identifier=struct.unpack('<I',raw_id)[0]
                        if identifier==0:continue
                        label=labels.get(identifier);sid=hashlib.sha256((kind+':'+label).encode()).hexdigest()[:16]
                        selector=manifest['selectors'].setdefault(sid,dict(kind=kind,label=label,role=t['role'],members=[]));member=dict(track=track,column=offset//4,value=identifier)
                        if member not in selector['members']:selector['members'].append(member)
                if chunks:c['block_chunks'].append(track)
        scan=[];source_hashes={};catalog_sources={};reference_stats={}
        for s in cfg['species']:
            sp=s['id'];aliases=s.get('aliases',{});lengths=s['expected_chromosome_lengths'];primary=set(s['analyzed_chromosomes'])
            manifest['species'].append(dict(id=sp,name=s['name'],assembly=s['assembly'],assembly_length=s['expected_length'],analyzed_length=s['expected_analyzed_length'],
                    analyzed_chromosomes=s['analyzed_chromosomes'],not_analyzed_length=s['expected_length']-s['expected_analyzed_length'],
                    chromosomes=[dict(id=ch,length=n,analysis_scope='primary analyzed' if ch in primary else 'not analyzed',selectors=[],statistics={},block_chunks=[]) for ch,n in lengths.items()]))
            refpath=(config.parent/s['fasta']).resolve();source_hashes[str(refpath)]=base.digest(refpath)
            manifest['references'][sp]=two.write_segments(refpath,aliases,regions.get(sp,{}),root/f'reference/{sp}.2bit.parts',root,full_lengths=lengths,guard=ACTIVE_GUARD)
            reference_stats[sp]=manifest['references'][sp].pop('_full_stats');gc=manifest['references'][sp].pop('_gc')
            for ch,known in regions.get(sp,{}).items():
                n=lengths[ch]
                for w in WINDOWS:
                    size=math.ceil(n/w);g=array('I',[0])*size;d=array('I',[0])*size
                    for (chrom,bin_),pair in gc.items():
                        if chrom==ch:g[bin_*1000//w]+=pair[0];d[bin_*1000//w]+=pair[1]
                    valid=bytes(int(any(a<=i*w and min(n,(i+1)*w)<=b for a,b in known)) for i in range(size))
                    for a in range(0,size,256):
                        b=min(size,a+256)
                        if any(valid[a:b]):profile_writer.add('gc',sp,ch,w,a//256,gzip.compress(struct.pack('<II',b-a,w)+little_bytes(g[a:b])+little_bytes(d[a:b])+valid[a:b],compresslevel=6,mtime=0))
            temp_usage()
            # Share a physical file across its within/cross/filter views.
            groups={}
            for src in s['sources']:
                path=(config.parent/src['path']).resolve()
                if not path.exists():
                    if src.get('optional'):continue
                    raise ValueError('Required source missing: '+str(path))
                groups.setdefault((str(path),src.get('format','tsv')),[]).append(src)
            for (filename,fmt),views in groups.items():
                src=views[0];full_chromosome_records=defaultdict(int);path=Path(filename);track=len(manifest['tracks']);fields=None;full_count=selected=full_raw=selected_raw=0
                source_hashes.setdefault(filename,base.digest(path))
                bitfields=list(dict.fromkeys(field for v in views for fields_ in v.get('coverage_flags',{}).values() for field in fields_))
                descriptor=dict(id=track,species=sp,status_basis=str(path)==str((config.parent/s['status_partition']['path']).resolve()),source=src,views=views,role=src['role'],method=src['method'],pipeline_version=src['pipeline_version'],
                                countable=src.get('countable',True),fields=[],derived_fields={},state_fields=[],bitfields=bitfields,chunks={},profiles={},source_sha256=source_hashes[filename])
                if len(bitfields)>32:raise ValueError('More than 32 flag fields in source')
                region_order=fmt=='sqlite' and src['sqlite'].get('region_order',False) and not any(r['source_id'] in {v['id'] for v in views} for r in cfg.get('scientific_catalog',{}).get('aliases',[]))
                staged_ch=None
                print(f'Scanning {sp} {src["id"]}',flush=True)
                for ordinal,raw in read_rows(src,path,sp):
                    ch=aliases.get(raw['chromosome'],raw['chromosome'])
                    if ch not in lengths:raise ValueError('Unknown source identifier '+raw['chromosome'])
                    if ch not in primary:continue
                    if region_order and staged_ch is not None and staged_ch!=ch:
                        temp_usage('chromosome-staged:'+str(track))
                        emit_track(descriptor,staged_ch);db.execute('DELETE FROM records WHERE track=?',(track,));db.commit()
                        while db.execute('PRAGMA freelist_count').fetchone()[0]:db.execute('PRAGMA incremental_vacuum(1024)')
                    staged_ch=ch
                    a,b=int(raw['start']),int(raw['end'])
                    if src['coordinates']=='1-based-inclusive':a-=1
                    if not 0<=a<b<=lengths[ch]:raise ValueError(f'Invalid interval {path}:{ordinal}')
                    view=coverage_rules.view_for(views,raw)
                    if view is None:continue
                    if view.get('target_relationship'):
                        target=raw['target_chromosome'];target_sp=target.split('_',1)[0];target_species=next((s for s in cfg['species'] if s['id']==target_sp),None)
                        target_ch=target_species['aliases'].get(target,target) if target_species else None
                        if not target_species or not 0<=int(raw['target_start'])<int(raw['target_end'])<=target_species['expected_chromosome_lengths'].get(target_ch,0):raise ValueError('Candidate target coordinates invalid')
                    if fields is None and fmt=='coverage_flags':
                        booleans=('gene','pseudogene','exon','cds','intron','utr','ncrna','repeatmasker','te','rm_unknown','periodic','monomer','homology','known','independent','valid_seed','own_ge2','own_ge10','other_ge1','other_ge2','RepeatMasker','unknown_base')
                        for field in (() if src.get('strict_flag_fields') else raw):
                            if field in booleans and field not in bitfields:bitfields.append(field)
                        if len(bitfields)>32:raise ValueError('More than 32 flag fields')
                        descriptor['derived_fields']={f:bitfields.index(f) for f in bitfields}
                        if 'state' in raw:descriptor['state_fields']=['valid_seed','own_ge2','own_ge10','other_ge1','other_ge2','RepeatMasker','unknown_base']
                    full_count+=1;full_chromosome_records[ch]+=1
                    if full_count%10000==0:
                        census.commit();db.commit();temp_usage()
                        if shutil.disk_usage(output.parent).free<64*1024*1024:raise ValueError('Subset stopped below 64 MiB free; research inputs were not changed')
                    evidence={k:v for k,v in raw.items() if k not in ('start','end') and k not in descriptor['derived_fields'] and not(k=='state' and descriptor['state_fields'])}
                    for field,value in evidence.items():
                        if fmt=='sqlite' and field==src['sqlite'].get('unique_id_field'):sqlite_unique_id_bytes+=len(json_bytes(value))
                        else:census_value(value)
                    byte_size=len(json_bytes(evidence));full_raw+=byte_size
                    if not any(a<y and b>x for x,y in regions.get(sp,{}).get(ch,[])):continue
                    selected+=1;selected_raw+=byte_size
                    if fields is None:fields=sorted(evidence);descriptor['fields']=fields
                    if sorted(evidence)!=fields:raise ValueError('Changing TSV field schema')
                    view=coverage_rules.view_for(views,raw)
                    if view is None:raise ValueError('Source row matches no declared view')
                    row=coverage_rules.mapped(raw,view)
                    cls=row.get('structural_class') or src['id'];sub=row.get('subclass');family=row.get('family')
                    family=None if not family or family=='UNRESOLVED' else view.get('family_namespace',view['id'])+':'+family
                    label=row.get('label') or None;strand=row.get('orientation','.')
                    if strand=='C':strand='-'
                    flag=0
                    for j,f in enumerate(bitfields):
                        v=int(raw[f])
                        if v not in (0,1):raise ValueError('Nonboolean coverage flag')
                        flag|=v<<j
                    if descriptor['state_fields'] and int(raw['state'])!=sum(int(raw[f])<<j for j,f in enumerate(descriptor['state_fields'])):raise ValueError('Evidence state/boolean mismatch')
                    totals=coverage_rules.totals(view,cls)
                    total=sum(1<<j for j,v in enumerate(('reference_known','independent_structure','classified','raw_repeatmasker')) if v in totals)
                    confidence=row.get('confidence');confidence=float(confidence) if confidence not in (None,'','.') else float('nan')
                    core=struct.pack('<IIIIIIIIII d',a,b,ordinal,labels.intern(cls),labels.intern(sub),labels.intern(family),labels.intern(label),{'.':0,'+':1,'-':2,'?':3}[strand],flag,total,confidence)
                    if row.get('scientific_id'):labels.intern(row['scientific_id'])
                    meta=little_bytes(array('I',[values.intern(evidence[k]) for k in fields]))
                    db.execute('INSERT INTO records VALUES(?,?,?,?,?,?,?)',(track,ch,a,b,ordinal,core,meta))
                    if row.get('scientific_id'):db.execute('INSERT INTO object_aliases VALUES(?,?,?,?)',(row['scientific_id'],track,ch,ordinal))
                    terms=set(v for v in (cls,family,label) if v)
                    if row.get('scientific_id') and not cfg.get('scientific_catalog'):terms.add(row['scientific_id'])
                    if sub:terms.add(sub)
                    if cls in ('gene','pseudogene') and row.get('attributes'):
                        attrs=dict(x.split('=',1) for x in row['attributes'].split(';') if '=' in x)
                        terms.update(attrs[k] for k in ('ID','Name','locus_tag','gene') if attrs.get(k))
                    for term in sorted(terms):
                        shard=hashlib.sha256(term.lower().encode()).hexdigest()[:2]
                        db.execute('INSERT INTO postings VALUES(?,?,?,?,?)',(shard,labels.intern(term),track,ch,ordinal))
                    if selected%5000==0:db.commit();census.commit();temp_usage()
                temp_usage('track-staged:'+str(track))
                census.commit();manifest['tracks'].append(descriptor);scan.append(dict(track=track,species=sp,source=src['id'],full_records=full_count,subset_records=selected,full_metadata_bytes=full_raw,subset_metadata_bytes=selected_raw,full_chromosome_records=dict(full_chromosome_records),region_order=region_order));db.commit();temp_usage()
                if cfg.get('scientific_catalog'):
                    catalog=module('compact_catalog_encoder','catalog_encode.py')
                    manifest['_registered_aliases']=manifest.get('_registered_aliases',0)+catalog.register_aliases(manifest,cfg,db,labels,values,[descriptor])
                emit_track(descriptor)
                db.execute('DELETE FROM records WHERE track=?',(track,));db.commit()
                while db.execute('PRAGMA freelist_count').fetchone()[0]:db.execute('PRAGMA incremental_vacuum(1024)')
                temp_usage('track-complete')
                # Original family catalog is shared once, not copied into each hit.
                if src.get('family_catalog'):
                    catalog=(config.parent/src['family_catalog']).resolve();source_hashes[str(catalog)]=base.digest(catalog)
                    if str(catalog) not in catalog_sources:
                        target=root/f'catalogs/{base.digest(catalog)[:24]}.json.gz';target.parent.mkdir(exist_ok=True)
                        with base.opened(catalog) as f:catalog_rows={r['family_id']:r for r in base.tsv_rows(f,catalog)}
                        gzwrite(target,json_bytes(catalog_rows));catalog_sources[str(catalog)]=str(target.relative_to(root))
                    descriptor['family_catalog']=catalog_sources[str(catalog)]
        census.commit();full_unique_bytes=census.execute('SELECT COALESCE(SUM(size),0) FROM unique_values').fetchone()[0]+sqlite_unique_id_bytes;census_size=(temp/'value-census.sqlite').stat().st_size
        census.close();(temp/'value-census.sqlite').unlink()
        for pool in (values,atoms,templates):pool.flush()
        ordinary_dictionary_bytes=sum(p.stat().st_size for name in ('values','json_atoms','json_templates') for p in (root/f'dictionaries/{name}').rglob('*') if p.is_file())
        if cfg.get('scientific_catalog'):
            catalog=module('compact_catalog_encoder','catalog_encode.py');catalog.encode(root,manifest,cfg,db,labels,values,ACTIVE_GUARD,base,profiles)
            temp_usage('catalog-staged')
        for t in manifest['tracks']:
            for j,label in enumerate(('reference_known','independent_structure','classified','raw_repeatmasker')):
                if not any(label in v.get('total_memberships',[]) or any(label in x for x in v.get('total_memberships_by_class',{}).values()) for v in t['views']):continue
                sid=hashlib.sha256(('total:'+label).encode()).hexdigest()[:16]
                selector=manifest['selectors'].setdefault(sid,dict(kind='total',label=label,role='structure',members=[]))
                selector['members'].append(dict(track=t['id'],total_mask=1<<j))
        for species in manifest['species']:
            for c in species['chromosomes']:c['has_status_mask']=True
        # Only common class profiles are precomputed. Families have no pyramids.
        for table in ('cat_family_coords','cat_objects','cat_selected','cat_families','cat_relation_pages','cat_source_sizes','cat_posts','cat_library','cat_alias_index','object_aliases'):
            db.execute('DROP TABLE IF EXISTS '+table)
        db.execute('UPDATE postings SET ordinal=(SELECT row_id FROM locators WHERE locators.track=postings.track AND locators.chrom=postings.chrom AND locators.ordinal=postings.ordinal)')
        if db.execute('SELECT 1 FROM postings WHERE ordinal IS NULL LIMIT 1').fetchone():raise ValueError('Search source row has no physical interval locator')
        db.execute('DROP TABLE locators');db.commit()
        while db.execute('PRAGMA freelist_count').fetchone()[0]:db.execute('PRAGMA incremental_vacuum(1024)')
        temp_usage('catalog-complete')
        manifest['profiles']={}
        for sid,selector in manifest['selectors'].items():
            if selector['kind'] not in ('class','total'):continue
            manifest['profiles'][sid]={}
            for species in manifest['species']:
                sp=species['id'];members=[m for m in selector['members'] if manifest['tracks'][m['track']]['species']==sp]
                if not members:continue
                countable=selector['kind']!='total' and all(manifest['tracks'][m['track']]['countable'] for m in members)
                for chrom in species['chromosomes']:
                    ch,n=chrom['id'],chrom['length'];known=regions.get(sp,{}).get(ch,[])
                    if not known or ch not in species['analyzed_chromosomes']:continue
                    manifest['profiles'][sid].setdefault(sp,{}).setdefault(ch,{})
                    bp=0
                    # Unions/counts follow exact original intervals, not clipped copies.
                    for w in WINDOWS:
                        rows=profile_rows(root,manifest,members,ch)
                        covered,counts,lengths,valid=raw_profile(rows,n,w,countable,known)
                        tiles=[]
                        for a in range(0,len(covered),256):
                            b=min(len(covered),a+256)
                            if not any(valid[a:b]):continue
                            payload=struct.pack('<II',b-a,w)+little_bytes(covered[a:b])+little_bytes(counts[a:b])+little_bytes(lengths[a:b])+valid[a:b]
                            profile_writer.add(sid,sp,ch,w,a//256,gzip.compress(payload,compresslevel=6,mtime=0));tiles.append(a//256)
                        manifest['profiles'][sid][sp][ch][str(w)]=tiles
                        if w==1000:bp=sum(v for v,known_bin in zip(covered,valid) if known_bin)
                    chrom['selectors'].append(sid);chrom['statistics'][sid]=dict(union_bp=bp,blocks=None)
        manifest['authority_reconciliation']=dict(status='subset: genome-wide totals not applicable',checks=[])
        if full:
            inventory={(s['id'],c['id']):c for s in manifest['species'] for c in s['chromosomes']}
            for authority in cfg.get('coverage_assertions',[]):
                with base.opened((config.parent/authority['path']).resolve()) as f:
                    for row in base.tsv_rows(f,authority['path']):
                        sp,ch=row['species'],row['chromosome']
                        if ch=='TOTAL':continue
                        coverage_rules.assert_union(sp,'reference','chromosome_length',ch,int(row[authority['length_column']]),inventory[sp,ch]['length'],authority['id']+':'+authority['length_column'])
                        for column,selector in authority['columns'].items():
                            sid=hashlib.sha256((selector['kind']+':'+selector['label']).encode()).hexdigest()[:16]
                            actual=inventory[sp,ch]['statistics'].get(sid,{}).get('union_bp',0);expected=int(row[column])
                            manifest['authority_reconciliation']['checks'].append(dict(species=sp,chromosome=ch,source=authority['id'],column=column,actual=actual,expected=expected))
                            coverage_rules.assert_union(sp,selector['kind'],selector['label'],ch,expected,actual,authority['id']+':'+column)
            for assertion in cfg.get('historical_assertions',[]):
                sid=hashlib.sha256((assertion['kind']+':'+assertion['label']).encode()).hexdigest()[:16]
                actual=sum(c['statistics'].get(sid,{}).get('union_bp',0) for s in manifest['species'] if s['id']==assertion['species'] for c in s['chromosomes'] if c['id'] in s['analyzed_chromosomes'])
                by_chrom={c['id']:c['statistics'].get(sid,{}).get('union_bp',0) for s in manifest['species'] if s['id']==assertion['species'] for c in s['chromosomes'] if c['id'] in s['analyzed_chromosomes']}
                coverage_rules.assert_union(assertion['species'],assertion['kind'],assertion['label'],'TOTAL',assertion['union_bp'],actual,'historical_assertions',by_chrom)
            manifest['authority_reconciliation']['status']='all configured per-chromosome union assertions passed'
        # Shared dictionaries are independently compressed; metadata loads only on click.
        manifest['dictionaries']['labels']=labels.emit(root);manifest['dictionaries']['values']=values.emit(root)
        manifest['dictionaries']['json_templates']=templates.emit(root);manifest['dictionaries']['json_atoms']=atoms.emit(root)
        manifest['dictionary_codecs']={'values':dict(codec='lossless-json-template-v1',templates='json_templates',atoms='json_atoms')}
        temp_usage('profiles-complete')
        # Search locators: term dictionary ID, track, chromosome dictionary ID, row ID.
        db.execute('CREATE INDEX IF NOT EXISTS search_shard ON postings(shard,term,track,chrom,ordinal)');manifest['search_pages']={}
        temp_usage('search-staged')
        for (shard,) in db.execute('SELECT DISTINCT shard FROM postings ORDER BY shard'):
            page=0;cursor=db.execute('SELECT term,track,chrom,ordinal FROM postings WHERE shard=? ORDER BY term,track,chrom,ordinal',(shard,))
            while True:
                batch=cursor.fetchmany(ROWS)
                if not batch:break
                # Chromosome names are resolved through the small manifest inventory.
                encoded=array('I')
                for term,track,ch,ordinal in batch:
                    sp=manifest['tracks'][track]['species'];chroms=next(s for s in manifest['species'] if s['id']==sp)['chromosomes'];ci=next(i for i,c in enumerate(chroms) if c['id']==ch)
                    encoded.extend((term,track,ci,ordinal))
                gzwrite(root/f'search/{shard}/{page}.bin.gz',little_bytes(encoded));page+=1
            manifest['search_pages'][shard]=page
        db.executescript('DROP TABLE postings; DROP TABLE records;')
        for pool in (labels,values,atoms,templates):pool.release()
        db.commit()
        while db.execute('PRAGMA freelist_count').fetchone()[0]:db.execute('PRAGMA incremental_vacuum(1024)')
        temp_usage('search-complete')
        profile_writer.finish(manifest)
        if final_audit:source_hashes.update(final_audit['source_sha256'])
        if cfg.get('scientific_catalog'):
            for filename,sha in source_hashes.items():
                if base.digest(filename)!=sha:raise ValueError('Scientific input changed during build: '+filename)
        manifest['source_hashes']=source_hashes;write(root/'manifest.json',manifest);write(root/'build-config.json',cfg)
        temp_usage();breakdown=storage_breakdown(root)
        # Extrapolate measured data rates separately by track and metadata byte volume.
        projected_detail=projected_meta=0
        for row in scan:
            tid=str(row['track']);detail=breakdown['tracks'].get(tid,{}).get('intervals',0);meta=breakdown['tracks'].get(tid,{}).get('metadata',0)
            row['measured_interval_bytes']=detail;row['measured_metadata_id_bytes']=meta
            row['projected_interval_bytes']=math.ceil(detail*row['full_records']/max(1,row['subset_records']))
            row['projected_metadata_id_bytes']=math.ceil(meta*row['full_records']/max(1,row['subset_records']))
            projected_detail+=row['projected_interval_bytes'];projected_meta+=row['projected_metadata_id_bytes']
        full_sequence=sum(s['expected_length'] for s in cfg['species']);sample_sequence=sum(y-x for s in regions.values() for ivs in s.values() for x,y in ivs)
        raw_ratio=sum(r['full_metadata_bytes'] for r in scan)/max(1,sum(r['subset_metadata_bytes'] for r in scan));record_ratio=sum(r['full_records'] for r in scan)/max(1,sum(r['subset_records'] for r in scan))
        # Every FASTA line was scanned: packed core and mask counts are exact,
        # not extrapolated from a case-poor or repeat-poor sampled sequence.
        reference_detail=dict(packed_core=0,n_blocks=0,soft_mask=0,iupac=0,headers=0,unknown_lookup_index=0)
        for sp,stats in reference_stats.items():
            reference_detail['headers']+=16+sum(1+len(ch.encode('ascii'))+4 for ch in stats)
            for ch,v in stats.items():
                reference_detail['packed_core']+=math.ceil(v['length']/4);reference_detail['n_blocks']+=8*v['n_blocks'];reference_detail['soft_mask']+=8*v['soft_blocks'];reference_detail['headers']+=16
                reference_detail['iupac']+=(4*math.ceil(v['iupac_blocks']/256)+9*v['iupac_blocks']) if v['iupac_blocks'] else 0;reference_detail['unknown_lookup_index']+=8*v['n_blocks']
        reference=sum(reference_detail.values())
        subset_unique_bytes=values.raw_bytes
        value_dictionary_bytes=sum(p.stat().st_size for name in ('values','json_atoms','json_templates') for p in (root/f'dictionaries/{name}').rglob('*') if p.is_file())
        label_dictionary_bytes=breakdown['categories'].get('dictionaries',0)-value_dictionary_bytes
        catalog_meta=manifest.get('scientific_catalog',{}).get('measurement',{});catalog_raw=catalog_meta.get('new_dictionary_raw_bytes',0);catalog_compressed=value_dictionary_bytes-ordinary_dictionary_bytes
        dictionary=math.ceil((value_dictionary_bytes-catalog_compressed)*full_unique_bytes/max(1,subset_unique_bytes-catalog_raw)+label_dictionary_bytes*record_ratio)
        search=math.ceil(breakdown['categories'].get('search',0)*record_ratio)
        projection=dict(reference_bytes=reference,interval_bytes=projected_detail,metadata_id_bytes=projected_meta,dictionary_bytes=dictionary,search_bytes=search)
        assets=HERE.parent
        projection['application_bytes']=sum(p.stat().st_size for directory in (assets/'browser',assets/'docs') for p in directory.rglob('*') if p.is_file() and not p.is_relative_to(assets/'browser/data'))+(assets/'README.md').stat().st_size+(assets/'LICENSE').stat().st_size
        projection['profile_bytes']=math.ceil(breakdown['categories'].get('profiles',0)*full_sequence/max(1,sample_sequence))
        if catalog_meta:
            full_stats=catalog_meta['full'];exported=catalog_meta['exported'];rates={name:full_stats[name]['rows']/max(1,exported.get(name,{}).get('rows',0)) for name in full_stats}
            kinds={'object_index':'objects','alias_index':'objects','family_index':'families','relationships':'relationships','members':'family_members','alignments':'family_alignment_evidence','family_coordinates':'family_members'}
            member_rows=exported.get('family_members',{}).get('rows',0)
            rates['family_members']=full_stats['family_members']['rows']/max(1,member_rows)
            coordinate_rate=catalog_meta.get('family_coordinate_full_upper_rows',0)/max(1,catalog_meta.get('family_coordinate_rows',0))
            projection['catalog_index_bytes']=math.ceil(sum(size*(coordinate_rate if kind=='family_coordinates' else rates.get(kinds.get(kind,''),1)) for kind,size in catalog_meta['compressed_index_bytes'].items()))
            attribute_ratio=sum(v['attribute_bytes'] for v in full_stats.values())/max(1,sum(v['attribute_bytes'] for v in exported.values()))
            projection['catalog_dictionary_bytes']=math.ceil(catalog_compressed*attribute_ratio)
        # The manifest also grows with chunk/dictionary/selector indexes. Do not
        # silently keep a subset manifest constant in a full distribution forecast.
        family_ratio=catalog_meta.get('full',{}).get('families',{}).get('rows',0)/max(1,catalog_meta.get('exported',{}).get('families',{}).get('rows',0))
        index_ratio=max(1,record_ratio,family_ratio)
        manifest_bytes=(root/'manifest.json').stat().st_size;config_bytes=(root/'build-config.json').stat().st_size
        projection['manifest_index_bytes']=math.ceil(manifest_bytes*index_ratio)
        projection['configuration_bytes']=config_bytes
        projection['checksum_index_bytes']=math.ceil(breakdown['files']*max(index_ratio,full_sequence/max(1,sample_sequence))*160)
        projection['total_bytes']=sum(projection.values())+max(0,breakdown['categories'].get('other',0)-manifest_bytes-config_bytes)+breakdown['categories'].get('catalogs',0)
        projection['family_coordinate_index_method']='Full member-row upper bound times observed maximum aliases per object / measured unique physical-coordinate rows; contextual members and repeated roles can make the bound conservative'
        projection['method']='Measured bytes per source row, full unique metadata census, exact twoBit core; live-stage workspace model.'
        projection['reference_breakdown_exact']=reference_detail
        projection['dictionary_compressed_breakdown']=dict(ordinary_values_atoms_templates_bytes=ordinary_dictionary_bytes,catalog_incremental_values_atoms_templates_bytes=catalog_compressed,labels_bytes=label_dictionary_bytes)
        projection['dictionary_census']=dict(full_unique_raw_bytes=full_unique_bytes,subset_unique_raw_bytes=subset_unique_bytes,census_temporary_bytes=census_size,ordered_sqlite_id_raw_bytes=sqlite_unique_id_bytes)
        projection['unsampled_tracks']=[r['source'] for r in scan if r['full_records'] and not r['subset_records']]
        projection['usable']=not projection['unsampled_tracks']
        if catalog_meta:
            projection['unsampled_relationship_kinds']=sorted(set(catalog_meta['full_relationship_kinds'])-set(catalog_meta['relationship_kinds']))
            projection['unsampled_catalog_tables']=[name for name,stats in catalog_meta['full'].items() if stats['rows'] and not catalog_meta['exported'].get(name,{}).get('rows')]
            projection['usable']=projection['usable'] and not projection['unsampled_relationship_kinds'] and not projection['unsampled_catalog_tables']
            projection['catalog_method']='Measured index bytes per exported source row; dictionary bytes weighted by exact full vs exported attribute bytes. Graph degree/compressibility can vary; no full-build guarantee.'
        projection['workspace_plan']=workspace.project([p for p in phase_measurements if 'sqlite_tables' in p],scan,projection,catalog_meta)
        projection['workspace_bytes']=projection['workspace_plan']['planning_allocated_bytes']
        projection['workspace_logical_bytes']=projection['workspace_bytes']
        projection['filesystem_allocation_note']='Phase model extrapolates measured SQLite allocated pages and live output; 25% engineering margin. Independent validation must be measured separately before eligibility.'
        projection['limitations']='Projection is not a guarantee. Unseen families, unique metadata and dense loci can change ratios. Inspect per-track zero-sample counts and expand the subset before full build.'
        report=dict(schema_version=VERSION,real_data=not cfg.get('synthetic',False),config_sha256=fingerprint,builder_sha256=builder_fingerprint_value,subset=not full,
                    selected_sequence_bp=sample_sequence,full_sequence_bp=full_sequence,source_counts=scan,source_hashes=source_hashes,storage=breakdown,projection=projection,reference_census=reference_stats,
                    peak_temporary_bytes=peak_temp,peak_temporary_allocated_bytes=peak_allocated,peak_filesystem_additional_bytes=ACTIVE_GUARD.peak_allocated_bytes,temporary_measurement='Visible owned staging files sampled at checkpoints; brief/unlinked SQLite transients can be missed',peak_rss_mib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,
                    elapsed_seconds=time.monotonic()-started,full_build_started=full,storage_phases=phase_measurements,
                    sampling='Six coordinate strata per primary accession plus three unplaced sequences; expand to repeat-rich/gene-rich strata if source ratios are unstable.',
                    scientific_validation='Pending independent sequence and source interval validation; no scientific criteria changed')
        with (root/'SHA256SUMS').open('w') as f:
            for p in sorted(root.rglob('*')):
                if p.is_file() and p.name!='SHA256SUMS':f.write(f'{base.digest(p)}  {p.relative_to(root).as_posix()}\n')
        census.close();db.close();shutil.move(str(root),str(output));return report


def storage_breakdown(root):
    result=dict(total_bytes=0,allocated_bytes=0,directory_allocated_bytes=0,files=0,allocated_categories=defaultdict(int),categories=defaultdict(int),tracks=defaultdict(lambda:defaultdict(int)),resolutions={})
    for p in Path(root).rglob('*'):
        if p.is_dir():
            result['directory_allocated_bytes']+=getattr(p.stat(),'st_blocks',0)*512
            continue
        if not p.is_file():continue
        parts=p.relative_to(root).parts;kind=parts[0] if len(parts)>1 else 'other';size=p.stat().st_size
        allocated=getattr(p.stat(),'st_blocks',math.ceil(size/512))*512
        result['allocated_bytes']+=allocated;result['allocated_categories'][kind]+=allocated
        result['total_bytes']+=size;result['files']+=1;result['categories'][kind]+=size
        if kind in ('intervals','metadata'):result['tracks'][parts[1]][kind]+=size
        if kind=='profiles' and len(parts)==6:
            key=parts[4];result['resolutions'][key]=result['resolutions'].get(key,0)+size
    manifest_path=Path(root)/'manifest.json'
    if manifest_path.exists():
        manifest=json.loads(manifest_path.read_text())
        for storage in (manifest.get('profile_storage'),manifest.get('biological_profiles',{}).get('profile_storage')):
            if not storage:continue
            for key,entries in storage['series'].items():
                w=key.rsplit('/',1)[1]
                result['resolutions'][w]=result['resolutions'].get(w,0)+sum(e[3] for e in entries)
    return result

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('config',type=Path);p.add_argument('output',type=Path);p.add_argument('--regions',type=Path);p.add_argument('--allow-full',action='store_true');p.add_argument('--measurement-report',type=Path);p.add_argument('--authorization',type=Path);p.add_argument('--report',type=Path)
    a=p.parse_args();result=build(a.config,a.output,json.loads(a.regions.read_text()) if a.regions else None,a.allow_full,a.measurement_report,a.authorization)
    if a.report:write(a.report,result)
    print(json.dumps(result,indent=2))
