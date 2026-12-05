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


class Dictionary:
    def __init__(self,db,table):
        self.db=db;self.table=table;self.cache=OrderedDict()
        db.execute(f'CREATE TABLE "{table}"(id INTEGER PRIMARY KEY,digest BLOB UNIQUE,value BLOB)')
        self.intern(None)
    def intern(self,value):
        raw=json_bytes(value);digest=hashlib.sha256(raw).digest()
        if digest in self.cache:return self.cache[digest]
        row=self.db.execute(f'SELECT id,value FROM "{self.table}" WHERE digest=?',(digest,)).fetchone()
        if row:
            if row[1]!=raw:raise ValueError('Dictionary hash collision')
            number=row[0]-1
        else:
            if ACTIVE_GUARD and len(raw)>=4096:ACTIVE_GUARD.check(len(raw))
            self.db.execute(f'INSERT INTO "{self.table}"(digest,value) VALUES(?,?)',(digest,raw));number=self.db.execute('SELECT last_insert_rowid()').fetchone()[0]-1
        if len(raw)<1024:
            self.cache[digest]=number
            if len(self.cache)>8192:self.cache.popitem(last=False)
        return number
    def emit(self,root):
        pages=[];values=[];size=2;first=0
        for number,raw in self.db.execute(f'SELECT id,value FROM "{self.table}" ORDER BY id'):
            number-=1
            if values and size+len(raw)>DICT_BYTES:
                path=f'dictionaries/{self.table}/{len(pages)}.json.gz';gzwrite(root/path,b'['+b','.join(values)+b']');pages.append([first,number,path]);values=[];size=2;first=number
            values.append(raw);size+=len(raw)+1
        if values:
            path=f'dictionaries/{self.table}/{len(pages)}.json.gz';gzwrite(root/path,b'['+b','.join(values)+b']');pages.append([first,number+1,path])
        return pages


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


def build(config,output,regions=None,full=False,measurement=None):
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
    builder_fingerprint=hashlib.sha256(b''.join((HERE/name).read_bytes() for name in ('compact.py','twobit.py','build.py','profile_containers.py','sqlite_source.py','catalog_encode.py','resource_guard.py','catalog_validation.py','../validation/validate_compact.py'))).hexdigest()
    if full and not cfg.get('synthetic'):
        if not measurement:raise ValueError('Full build disabled: run and review a representative real subset first')
        evidence=json.loads(Path(measurement).read_text())
        if evidence.get('builder_sha256')!=builder_fingerprint:raise ValueError('Builder changed since subset measurement; remeasure first')
        if not evidence.get('validation',{}).get('passed') or not evidence.get('validation',{}).get('against_sources') or not evidence.get('real_data') or evidence.get('config_sha256')!=fingerprint or not evidence['projection'].get('usable') or evidence['projection']['total_bytes']>=1_000_000_000:
            raise ValueError('Matching measured real subset with projected package below 1 GB required')
        reserve=int(cfg.get('resources',{}).get('reserve_free_gib',0)*1024**3);budget_path=output.parent
        while not budget_path.exists():budget_path=budget_path.parent
        if reserve and evidence['projection'].get('workspace_logical_bytes',0)>shutil.disk_usage(budget_path).free-reserve-64*1024**2:raise ValueError('Measured logical workspace exceeds available disk after reserve; full build disabled')
        for filename,sha in evidence.get('source_hashes',{}).items():
            if base.digest(filename)!=sha:raise ValueError('Source changed since subset measurement: '+filename)
    if output.exists():raise ValueError('Output exists; select a new version')
    output.parent.mkdir(parents=True,exist_ok=True)
    ACTIVE_GUARD=resources.Guard(output.parent,int(cfg.get('resources',{}).get('reserve_free_gib',0)*1024**3));ACTIVE_GUARD.check()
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
        db.execute('PRAGMA cache_size=-32768');db.execute('PRAGMA temp_store=FILE');db.execute('PRAGMA mmap_size=0')
        ACTIVE_GUARD.watch(db)
        db.executescript('''CREATE TABLE object_aliases(oid TEXT,track INTEGER,chrom TEXT,ordinal INTEGER); CREATE TABLE records(track INTEGER,chrom TEXT,start INTEGER,end INTEGER,ordinal INTEGER,core BLOB,meta BLOB);
          CREATE INDEX sorted_records ON records(track,chrom,start,end,ordinal);
          CREATE TABLE postings(shard TEXT,term INTEGER,track INTEGER,chrom TEXT,ordinal INTEGER);
          CREATE TABLE locators(track INTEGER,chrom TEXT,ordinal INTEGER,row_id INTEGER,PRIMARY KEY(track,chrom,ordinal)) WITHOUT ROWID;
        ''')
        labels=Dictionary(db,'labels');values=Dictionary(db,'values');peak_temp=0;peak_allocated=0;sqlite_unique_id_bytes=0
        census=sqlite3.connect(temp/'value-census.sqlite');closers.callback(census.close);ACTIVE_GUARD.watch(census);census.execute('PRAGMA cache_size=-8192');census.execute('CREATE TABLE unique_values(digest BLOB PRIMARY KEY,size INTEGER) WITHOUT ROWID');census_cache=OrderedDict()
        def census_value(value):
            raw=json_bytes(value);digest=hashlib.sha256(raw).digest()
            if digest not in census_cache:census.execute('INSERT OR IGNORE INTO unique_values VALUES(?,?)',(digest,len(raw)))
            if len(raw)<1024:
                census_cache[digest]=True
                if len(census_cache)>8192:census_cache.popitem(last=False)
        def temp_usage():
            nonlocal peak_temp,peak_allocated
            ACTIVE_GUARD.check()
            peak_allocated=max(peak_allocated,sum(getattr(p.stat(),'st_blocks',math.ceil(p.stat().st_size/512))*512 for p in temp.rglob('*') if p.is_file() or p.is_dir()))
            peak_temp=max(peak_temp,sum(p.stat().st_size for p in temp.rglob('*') if p.is_file()))
        manifest=dict(schema_version=VERSION,dataset_version=cfg['dataset_version']+'-compact'+('' if full else '-subset'),synthetic=cfg.get('synthetic',False),
                      subset=not full,coordinate_system='0-based-half-open',species=[],tracks=[],selectors={},references={},dictionaries={},windows=list(WINDOWS),
                      profile_rules=dict(type='non-overlapping bins',coverage='union bp / actual bin bp',frequency='midpoint full records per Mb; coverage-only=null',mean_length='full record length; empty=null'),
                      attribution=cfg['attribution'],license=cfg['license'],excluded_inputs=cfg.get('excluded_inputs',[]),coverage_regions=regions,
                      storage='Typed columns, gzip chunks, shared dictionaries, UCSC 2bit byte parts')
        manifest['resource_reserve_bytes']=ACTIVE_GUARD.reserve
        if final_audit:manifest['final_map_audit']=final_audit
        profile_writer=profiles.Writer(root,guard=ACTIVE_GUARD)
        manifest['composition_denominators']={}
        for species in cfg['species']:
            sp=species['id'];denominator=0
            for ch,ivs in regions.get(sp,{}).items():
                n=next(s for s in cfg['species'] if s['id']==sp)['expected_chromosome_lengths'][ch]
                denominator+=sum(min(n,(i+1)*1000)-i*1000 for i in range(math.ceil(n/1000)) if any(a<=i*1000 and min(n,(i+1)*1000)<=b for a,b in ivs))
            manifest['composition_denominators'][sp]=denominator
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
                src=views[0];path=Path(filename);track=len(manifest['tracks']);fields=None;full_count=selected=full_raw=selected_raw=0
                source_hashes.setdefault(filename,base.digest(path))
                bitfields=list(dict.fromkeys(field for v in views for fields_ in v.get('coverage_flags',{}).values() for field in fields_))
                descriptor=dict(id=track,species=sp,status_basis=str(path)==str((config.parent/s['status_partition']['path']).resolve()),source=src,views=views,role=src['role'],method=src['method'],pipeline_version=src['pipeline_version'],
                                countable=src.get('countable',True),fields=[],derived_fields={},state_fields=[],bitfields=bitfields,chunks={},profiles={},source_sha256=source_hashes[filename])
                if len(bitfields)>32:raise ValueError('More than 32 flag fields in source')
                print(f'Scanning {sp} {src["id"]}',flush=True)
                for ordinal,raw in read_rows(src,path,sp):
                    ch=aliases.get(raw['chromosome'],raw['chromosome'])
                    if ch not in lengths:raise ValueError('Unknown source identifier '+raw['chromosome'])
                    if ch not in primary:continue
                    a,b=int(raw['start']),int(raw['end'])
                    if src['coordinates']=='1-based-inclusive':a-=1
                    if not 0<=a<b<=lengths[ch]:raise ValueError(f'Invalid interval {path}:{ordinal}')
                    view=next((v for v in views if all(str(raw.get(k))==str(value) for k,value in v.get('where',{}).items())),None)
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
                    full_count+=1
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
                    view=next((v for v in views if all(str(raw.get(k))==str(value) for k,value in v.get('where',{}).items())),None)
                    if view is None:raise ValueError('Source row matches no declared view')
                    row=dict(raw)
                    for k,v in view.get('columns',{}).items():row[k]=raw[v]
                    row.update(view.get('fixed',{}))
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
                    totals=view.get('total_memberships',[])+view.get('total_memberships_by_class',{}).get(cls,[])
                    total=sum(1<<j for j,v in enumerate(('reference_known','independent_structure','classified','raw_repeatmasker')) if v in totals)
                    confidence=row.get('confidence');confidence=float(confidence) if confidence not in (None,'','.') else float('nan')
                    core=struct.pack('<IIIIIIIIII d',a,b,ordinal,labels.intern(cls),labels.intern(sub),labels.intern(family),labels.intern(label),{'.':0,'+':1,'-':2,'?':3}[strand],flag,total,confidence)
                    meta=little_bytes(array('I',[values.intern(evidence[k]) for k in fields]))
                    db.execute('INSERT INTO records VALUES(?,?,?,?,?,?,?)',(track,ch,a,b,ordinal,core,meta))
                    if row.get('scientific_id'):db.execute('INSERT INTO object_aliases VALUES(?,?,?,?)',(row['scientific_id'],track,ch,ordinal))
                    terms=set(v for v in (cls,family,label,row.get('scientific_id')) if v)
                    if sub:terms.add(sub)
                    if cls in ('gene','pseudogene') and row.get('attributes'):
                        attrs=dict(x.split('=',1) for x in row['attributes'].split(';') if '=' in x)
                        terms.update(attrs[k] for k in ('ID','Name','locus_tag','gene') if attrs.get(k))
                    for term in sorted(terms):
                        shard=hashlib.sha256(term.lower().encode()).hexdigest()[:2]
                        db.execute('INSERT INTO postings VALUES(?,?,?,?,?)',(shard,labels.intern(term),track,ch,ordinal))
                    if selected%5000==0:db.commit();census.commit();temp_usage()
                census.commit();manifest['tracks'].append(descriptor);scan.append(dict(track=track,species=sp,source=src['id'],full_records=full_count,subset_records=selected,full_metadata_bytes=full_raw,subset_metadata_bytes=selected_raw));db.commit();temp_usage()
                # Original family catalog is shared once, not copied into each hit.
                if src.get('family_catalog'):
                    catalog=(config.parent/src['family_catalog']).resolve();source_hashes[str(catalog)]=base.digest(catalog)
                    if str(catalog) not in catalog_sources:
                        target=root/f'catalogs/{base.digest(catalog)[:24]}.json.gz';target.parent.mkdir(exist_ok=True)
                        with base.opened(catalog) as f:catalog_rows={r['family_id']:r for r in base.tsv_rows(f,catalog)}
                        gzwrite(target,json_bytes(catalog_rows));catalog_sources[str(catalog)]=str(target.relative_to(root))
                    descriptor['family_catalog']=catalog_sources[str(catalog)]
        # Emit each interval exactly once. Small max-end indexes find crossing spans.
        ordinal_lookup={}
        for t in manifest['tracks']:
            track=t['id'];sp=t['species'];s=next(s for s in manifest['species'] if s['id']==sp)
            for c in s['chromosomes']:
                ch=c['id'];cursor=db.execute('SELECT ordinal,core,meta FROM records WHERE track=? AND chrom=? ORDER BY start,end,ordinal',(track,ch))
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
                            identifier=struct.unpack('<I',class_id)[0];value=db.execute('SELECT value FROM labels WHERE id=?',(identifier+1,)).fetchone();categories.append((json.loads(value[0]),None))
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
                        label=json.loads(db.execute('SELECT value FROM labels WHERE id=?',(identifier+1,)).fetchone()[0]);sid=hashlib.sha256((kind+':'+label).encode()).hexdigest()[:16]
                        selector=manifest['selectors'].setdefault(sid,dict(kind=kind,label=label,role=t['role'],members=[]));member=dict(track=track,column=offset//4,value=identifier)
                        if member not in selector['members']:selector['members'].append(member)
                if chunks:c['block_chunks'].append(track)
        if cfg.get('scientific_catalog'):
            catalog=module('compact_catalog_encoder','catalog_encode.py');catalog.encode(root,manifest,cfg,db,labels,values,ACTIVE_GUARD,base,profiles)
        for t in manifest['tracks']:
            for j,label in enumerate(('reference_known','independent_structure','classified','raw_repeatmasker')):
                if not any(label in v.get('total_memberships',[]) or any(label in x for x in v.get('total_memberships_by_class',{}).values()) for v in t['views']):continue
                sid=hashlib.sha256(('total:'+label).encode()).hexdigest()[:16]
                selector=manifest['selectors'].setdefault(sid,dict(kind='total',label=label,role='structure',members=[]))
                selector['members'].append(dict(track=t['id'],total_mask=1<<j))
        for species in manifest['species']:
            for c in species['chromosomes']:c['has_status_mask']=True
        # Only common class profiles are precomputed. Families have no pyramids.
        db.create_function('word',2,lambda raw,index:struct.unpack_from('<I',raw,index*4)[0])
        manifest['profiles']={}
        for sid,selector in manifest['selectors'].items():
            if selector['kind'] not in ('class','total'):continue
            manifest['profiles'][sid]={}
            for species in manifest['species']:
                sp=species['id'];members=[m for m in selector['members'] if manifest['tracks'][m['track']]['species']==sp]
                if not members:continue
                conditions=[]
                for m in members:
                    conditions.append(f"(track={m['track']} AND "+(f"(word(core,9)&{m['total_mask']})!=0" if 'total_mask' in m else f"(word(core,8)&{m['mask']})!=0" if m['mask'] is not None else f"word(core,3)={m['class_id']}")+")")
                countable=selector['kind']!='total' and all(manifest['tracks'][m['track']]['countable'] for m in members)
                for chrom in species['chromosomes']:
                    ch,n=chrom['id'],chrom['length'];known=regions.get(sp,{}).get(ch,[])
                    if not known or ch not in species['analyzed_chromosomes']:continue
                    manifest['profiles'][sid].setdefault(sp,{}).setdefault(ch,{})
                    bp=0
                    # Unions/counts follow exact original intervals, not clipped copies.
                    for w in WINDOWS:
                        rows=db.execute('SELECT start,end FROM records WHERE chrom=? AND ('+' OR '.join(conditions)+') ORDER BY start,end',(ch,))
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
        manifest['dictionaries']['labels']=labels.emit(root)
        manifest['authority_reconciliation']=dict(status='subset: genome-wide totals not applicable',checks=[])
        if full:
            inventory={(s['id'],c['id']):c for s in manifest['species'] for c in s['chromosomes']}
            for authority in cfg.get('coverage_assertions',[]):
                with base.opened((config.parent/authority['path']).resolve()) as f:
                    for row in base.tsv_rows(f,authority['path']):
                        sp,ch=row['species'],row['chromosome']
                        if ch=='TOTAL':continue
                        if inventory[sp,ch]['length']!=int(row[authority['length_column']]):raise ValueError('Authority reference length discrepancy')
                        for column,selector in authority['columns'].items():
                            sid=hashlib.sha256((selector['kind']+':'+selector['label']).encode()).hexdigest()[:16]
                            actual=inventory[sp,ch]['statistics'].get(sid,{}).get('union_bp',0);expected=int(row[column])
                            manifest['authority_reconciliation']['checks'].append(dict(species=sp,chromosome=ch,source=authority['id'],column=column,actual=actual,expected=expected))
                            if actual!=expected:raise ValueError(f'Authoritative union discrepancy {authority["id"]} {sp}:{ch} {column}: {actual} != {expected}')
            for assertion in cfg.get('historical_assertions',[]):
                sid=hashlib.sha256((assertion['kind']+':'+assertion['label']).encode()).hexdigest()[:16]
                actual=sum(c['statistics'].get(sid,{}).get('union_bp',0) for s in manifest['species'] if s['id']==assertion['species'] for c in s['chromosomes'] if c['id'] in s['analyzed_chromosomes'])
                if actual!=assertion['union_bp']:raise ValueError('Historical union checkpoint discrepancy: '+assertion['label'])
            manifest['authority_reconciliation']['status']='all configured per-chromosome union assertions passed'
        # Shared dictionaries are independently compressed; metadata loads only on click.
        manifest['dictionaries']['labels']=labels.emit(root);manifest['dictionaries']['values']=values.emit(root)
        # Search locators: term dictionary ID, track, chromosome dictionary ID, row ID.
        db.execute('CREATE INDEX IF NOT EXISTS search_shard ON postings(shard,term,track,chrom,ordinal)');manifest['search_pages']={}
        for (shard,) in db.execute('SELECT DISTINCT shard FROM postings ORDER BY shard'):
            page=0;cursor=db.execute('SELECT p.term,p.track,p.chrom,l.row_id FROM postings p JOIN locators l ON l.track=p.track AND l.chrom=p.chrom AND l.ordinal=p.ordinal WHERE p.shard=? ORDER BY p.term,p.track,p.chrom,l.row_id',(shard,))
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
        full_unique_bytes=census.execute('SELECT COALESCE(SUM(size),0) FROM unique_values').fetchone()[0]+sqlite_unique_id_bytes
        subset_unique_bytes=db.execute('SELECT COALESCE(SUM(length(value)),0) FROM "values"').fetchone()[0]
        value_dictionary_bytes=sum(p.stat().st_size for p in (root/'dictionaries/values').rglob('*') if p.is_file())
        label_dictionary_bytes=breakdown['categories'].get('dictionaries',0)-value_dictionary_bytes
        catalog_meta=manifest.get('scientific_catalog',{}).get('measurement',{});catalog_raw=catalog_meta.get('new_dictionary_raw_bytes',0);catalog_compressed=value_dictionary_bytes*catalog_raw/max(1,subset_unique_bytes)
        dictionary=math.ceil((value_dictionary_bytes-catalog_compressed)*full_unique_bytes/max(1,subset_unique_bytes-catalog_raw)+label_dictionary_bytes*record_ratio)
        search=math.ceil(breakdown['categories'].get('search',0)*record_ratio)
        projection=dict(reference_bytes=reference,interval_bytes=projected_detail,metadata_id_bytes=projected_meta,dictionary_bytes=dictionary,search_bytes=search)
        assets=HERE.parent
        projection['application_bytes']=sum(p.stat().st_size for directory in (assets/'browser',assets/'docs') for p in directory.rglob('*') if p.is_file() and not p.is_relative_to(assets/'browser/data'))+(assets/'README.md').stat().st_size+(assets/'LICENSE').stat().st_size
        projection['profile_bytes']=math.ceil(breakdown['categories'].get('profiles',0)*full_sequence/max(1,sample_sequence))
        if catalog_meta:
            full_stats=catalog_meta['full'];exported=catalog_meta['exported'];rates={name:full_stats[name]['rows']/max(1,exported.get(name,{}).get('rows',0)) for name in full_stats}
            kinds={'object_index':'objects','alias_index':'objects','family_index':'families','relationships':'relationships','members':'family_members','alignments':'family_alignment_evidence'}
            member_rows=exported.get('family_members',{}).get('rows',0)
            rates['family_members']=full_stats['family_members']['rows']/max(1,member_rows)
            projection['catalog_index_bytes']=math.ceil(sum(size*rates.get(kinds.get(kind,''),1) for kind,size in catalog_meta['compressed_index_bytes'].items()))
            attribute_ratio=sum(v['attribute_bytes'] for v in full_stats.values())/max(1,sum(v['attribute_bytes'] for v in exported.values()))
            projection['catalog_dictionary_bytes']=math.ceil(catalog_compressed*attribute_ratio)
        projection['total_bytes']=sum(projection.values())+breakdown['categories'].get('other',0)+breakdown['categories'].get('catalogs',0)
        census.commit();census_size=(temp/'value-census.sqlite').stat().st_size
        projection['workspace_bytes']=max(math.ceil(max(0,peak_temp-breakdown['total_bytes']-census_size)*max(record_ratio,raw_ratio))+census_size+projection['total_bytes'],2*projection['total_bytes']);projection['method']='Measured compressed bytes per source row, raw-metadata-byte weighted dictionary ratio, exact full 2bit core; subset mask/index overhead scaled separately. No fixed per-record serialization padding.'
        projection['reference_breakdown_exact']=reference_detail
        projection['dictionary_census']=dict(full_unique_raw_bytes=full_unique_bytes,subset_unique_raw_bytes=subset_unique_bytes,census_temporary_bytes=census_size,ordered_sqlite_id_raw_bytes=sqlite_unique_id_bytes)
        projection['unsampled_tracks']=[r['source'] for r in scan if r['full_records'] and not r['subset_records']]
        projection['usable']=not projection['unsampled_tracks']
        if catalog_meta:
            projection['unsampled_relationship_kinds']=sorted(set(catalog_meta['full_relationship_kinds'])-set(catalog_meta['relationship_kinds']))
            projection['unsampled_catalog_tables']=[name for name,stats in catalog_meta['full'].items() if stats['rows'] and not catalog_meta['exported'].get(name,{}).get('rows')]
            projection['usable']=projection['usable'] and not projection['unsampled_relationship_kinds'] and not projection['unsampled_catalog_tables']
            projection['catalog_method']='Measured index bytes per exported source row; dictionary bytes weighted by exact full vs exported attribute bytes. Graph degree/compressibility can vary; no full-build guarantee.'
        projection['workspace_logical_bytes']=projection['workspace_bytes']
        projection['filesystem_allocation_note']='Workspace projection is logical payload bytes. See measured allocated file/directory blocks separately; filesystem overhead changes with file count and chunk occupancy.'
        projection['limitations']='Projection is not a guarantee. Unseen families, unique metadata and dense loci can change ratios. Inspect per-track zero-sample counts and expand the subset before full build.'
        report=dict(schema_version=VERSION,real_data=not cfg.get('synthetic',False),config_sha256=fingerprint,builder_sha256=builder_fingerprint,subset=not full,
                    selected_sequence_bp=sample_sequence,full_sequence_bp=full_sequence,source_counts=scan,source_hashes=source_hashes,storage=breakdown,projection=projection,reference_census=reference_stats,
                    peak_temporary_bytes=peak_temp,peak_temporary_allocated_bytes=peak_allocated,temporary_measurement='Visible owned staging files sampled at checkpoints; brief/unlinked SQLite transients can be missed',peak_rss_mib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/1024,
                    elapsed_seconds=time.monotonic()-started,full_build_started=full,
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
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('config',type=Path);p.add_argument('output',type=Path);p.add_argument('--regions',type=Path);p.add_argument('--allow-full',action='store_true');p.add_argument('--measurement-report',type=Path)
    a=p.parse_args();result=build(a.config,a.output,json.loads(a.regions.read_text()) if a.regions else None,a.allow_full,a.measurement_report);print(json.dumps(result,indent=2))
