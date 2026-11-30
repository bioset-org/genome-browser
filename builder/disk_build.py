#!/usr/bin/env python3
"""Single-process, disk-backed 1.1 map builder for real reference assemblies."""
import argparse
from array import array
import csv
import gzip
import hashlib
import importlib.util
import itertools
import json
import math
from pathlib import Path
import re
import shutil
import sqlite3
import tempfile
import time

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('map_base', HERE/'build.py')
base = importlib.util.module_from_spec(spec)
spec.loader.exec_module(base)
CHUNK, TILE, WINDOWS = base.CHUNK, base.TILE, base.WINDOWS
VERSION = '1.1.0'


def database(path):
    db = sqlite3.connect(path)
    db.execute('PRAGMA cache_size=-65536')
    db.execute('PRAGMA temp_store=FILE')
    db.execute('PRAGMA mmap_size=0')
    db.execute('PRAGMA journal_mode=DELETE')
    db.executescript('''
      CREATE TABLE records(id TEXT PRIMARY KEY, species TEXT, chrom TEXT,
        start INTEGER, end INTEGER, role TEXT, class TEXT, countable INTEGER, data TEXT);
      CREATE INDEX region ON records(species,chrom,start,end);
      CREATE TABLE membership(sid TEXT,species TEXT,chrom TEXT,start INTEGER,end INTEGER,id TEXT,countable INTEGER,PRIMARY KEY(sid,species,chrom,start,end,id)) WITHOUT ROWID;
      CREATE TABLE chunks(species TEXT,chrom TEXT,chunk INTEGER,id TEXT,PRIMARY KEY(species,chrom,chunk,id)) WITHOUT ROWID;
      CREATE TABLE search(shard TEXT,term TEXT,id TEXT,species TEXT,chrom TEXT,start INTEGER,end INTEGER);
      CREATE INDEX search_order ON search(shard,term,species,chrom,start,id);
    ''')
    return db


def normalized_rows(src, path):
    """Adapt original files, preserving rows; flag unions are explicitly coverage-only."""
    base.configure_csv_fields()
    fmt = src.get('format', 'tsv')
    if fmt == 'bed6':
        with base.opened(path) as f:
            for x in csv.reader(f, delimiter='\t'):
                if not x or x[0].startswith('#'): continue
                if len(x)!=6: raise ValueError('Expected original six-column monomer BED')
                if x[5]!=src.get('species_filter',x[5]): continue
                yield dict(chromosome=x[0],start=x[1],end=x[2],family=x[3],label=x[4],species=x[5])
        return
    if fmt != 'coverage_flags':
        for row in base.source_rows(src,path):
            if all(str(row.get(k))==str(v) for k,v in src.get('where',{}).items()):
                yield row
        return
    # One active span per flag, not one in-memory interval array per chromosome.
    active={};previous_key=None;previous_end=0;ends={}
    with base.opened(path) as f:
        for line_number,raw in base.tsv_rows(f,path,with_line_numbers=True):
            if raw['species']!=src['species_filter']: continue
            ch=raw['chromosome'];a,b=int(raw['start']),int(raw['end'])
            if previous_key!=ch:
                for row in active.values(): yield row
                if ch in ends:raise ValueError('Repeated chromosome group in coverage partition')
                active={};previous_key=ch;previous_end=0
            if src.get('partition') and a!=previous_end:
                raise ValueError(f'{path}:{line_number}: noncontiguous coverage partition')
            if a<previous_end or b<=a: raise ValueError('Unsorted or invalid coverage flags')
            if src.get('_expected_partition_lengths') is not None and (ch not in src['_expected_partition_lengths'] or not 0<=a<b<=src['_expected_partition_lengths'][ch]):raise ValueError('Coverage partition reference/boundary mismatch')
            previous_end=b;ends[ch]=b
            for label,fields in src['coverage_flags'].items():
                values=[int(raw[field]) for field in fields]
                if any(v not in (0,1) for v in values):raise ValueError('Nonboolean evidence flag')
                positive=any(values)
                if label in active and (not positive or active[label]['end']!=a):
                    yield active.pop(label)
                if positive:
                    if label in active:
                        active[label]['end']=b;active[label]['last_source_line']=line_number
                    else:
                        active[label]=dict(chromosome=ch,start=a,end=b,structural_class=label,
                                           flag_fields=fields,first_source_line=line_number,last_source_line=line_number,
                                           representation='union run, not a biological block')
        yield from active.values()
        if src.get('_expected_partition_lengths') is not None and ends!=src['_expected_partition_lengths']:
            raise ValueError('Coverage source partition extent differs from primary reference lengths')


def stream_union(cursor):
    start=end=None
    for a,b in cursor:
        if start is not None and a<=end: end=max(end,b)
        else:
            if start is not None: yield start,end
            start,end=a,b
    if start is not None: yield start,end


def record_query(db,sp,ch,sid=None):
    if sid:
        return db.execute('SELECT start,end,countable FROM membership WHERE sid=? AND species=? AND chrom=? ORDER BY start,end,id',(sid,sp,ch))
    return db.execute('SELECT start,end,countable FROM records WHERE species=? AND chrom=? ORDER BY start,end,id',(sp,ch))


def emit_profiles(db,root,sp,ch,n,sid,counting):
    """At most three uint64 arrays for one selector/resolution live in RAM."""
    tiles={};stats=None
    for w in WINDOWS:
        size=math.ceil(n/w)
        coverage=array('Q',[0])*size;counts=array('Q',[0])*size;full=array('Q',[0])*size
        intervals=record_query(db,sp,ch,sid)
        total_count=0;union_bp=0;last_a=last_b=None
        def add_union(a,b):
            nonlocal union_bp
            union_bp+=b-a
            for i in range(a//w,(b-1)//w+1):coverage[i]+=min(b,(i+1)*w)-max(a,i*w)
        for a,b,countable in intervals:
            if countable and counting:
                i=(a+b)//(2*w);counts[i]+=1;full[i]+=b-a
            total_count+=1
            if last_a is not None and a<=last_b:last_b=max(last_b,b)
            else:
                if last_a is not None:add_union(last_a,last_b)
                last_a,last_b=a,b
        if last_a is not None:add_union(last_a,last_b)
        if stats is None:stats=dict(union_bp=union_bp,blocks=total_count,countable_blocks=sum(counts))
        elif stats['union_bp']!=union_bp or stats['countable_blocks']!=sum(counts):raise ValueError('Multiresolution reconciliation failed')
        tiles[str(w)]=[]
        for t in range(0,size,TILE):
            if not any(coverage[t:t+TILE]) and not any(counts[t:t+TILE]):continue
            bins=[]
            for i in range(t,min(size,t+TILE)):
                denominator=min(w,n-i*w)
                bins.append(dict(start=i*w,end=min(n,(i+1)*w),coverage=100*coverage[i]/denominator,
                                 frequency=counts[i]*1e6/denominator if counting else None,
                                 mean_length=full[i]/counts[i] if counts[i] else None,count=counts[i],covered_bp=coverage[i]))
            base.write(root/f'{sp}/{ch}/profiles/{sid}/{w}/{t//TILE}.json',bins)
            tiles[str(w)].append(t//TILE)
    return stats,tiles


def build(config_path,output):
    started=time.monotonic();config_path=Path(config_path).resolve();output=Path(output).resolve()
    cfg=json.loads(config_path.read_text());parent=output.parent
    ids=[s['id'] for s in cfg['species']]
    if not ids or len(ids)!=len(set(ids)) or any(not re.fullmatch('[A-Za-z0-9_-]+',sp) for sp in ids):raise ValueError('Invalid/duplicate species IDs')
    if output.exists():raise ValueError('Output exists; choose a new version directory')
    parent.mkdir(parents=True,exist_ok=True)
    reserve=cfg.get('resources',{}).get('minimum_free_gib',25)*1024**3
    if shutil.disk_usage(parent).free<reserve:raise ValueError(f'Insufficient free space: reserve {reserve/1024**3:g} GiB before building; no research files were removed')
    report=dict(schema_version=VERSION,dataset_version=cfg['dataset_version'],synthetic=cfg.get('synthetic',False),
                discrepancies=[],reconciliations=[],source_counts=[],exclusions=cfg.get('excluded_inputs',[]),warnings=[])
    failure=parent/(output.name+'.failure.json')
    with tempfile.TemporaryDirectory(prefix='genome-map-',dir=parent) as temporary:
        root=Path(temporary)/'map';root.mkdir();db=database(Path(temporary)/'work.sqlite')
        manifest=dict(schema_version=VERSION,dataset_version=cfg['dataset_version'],synthetic=cfg.get('synthetic',False),
                      coordinate_system='0-based-half-open',chunk_size=CHUNK,profile_tile_bins=TILE,windows=list(WINDOWS),
                      species=[],sources=[],selectors={},search_pages={},search_shards=[],license=cfg['license'],attribution=cfg['attribution'],
                      classification_basis=cfg.get('classification_basis'),excluded_inputs=cfg.get('excluded_inputs',[]),
                      profile_rules=dict(type='non-overlapping bins',step='window size',denominator='actual bin bp including unknown bases',
                                         coverage='interval union / actual bin bp * 100',frequency='midpoint full records per Mb; coverage-only layers=null',
                                         mean_length='full countable record lengths; no countable records=null',gc='supplementary G+C / A+C+G+T'))
        selectors=manifest['selectors'];search_counts={}
        def space_guard():
            if shutil.disk_usage(parent).free<1024**3:raise ValueError('Free space fell below 1 GiB; build stopped without deleting research inputs')
        def source_path(path):return (config_path.parent/path).resolve()
        def add_source(src,sp=None):
            path=source_path(src['path'])
            if not path.is_file():
                if src.get('optional'):
                    report['exclusions'].append(dict(path=src['path'],status='unavailable; no negative evidence',id=src['id']));return None
                raise ValueError('Required input missing: '+str(path))
            sha=base.digest(path)
            if src.get('expected_sha256') and sha!=src['expected_sha256']:raise ValueError('Input checksum mismatch: '+str(path))
            manifest['sources'].append(dict(src,species=sp,sha256=sha,size_bytes=path.stat().st_size))
            return path
        def insert(r,extra_memberships=()):
            r.setdefault('orientation','.');r.setdefault('confidence',None);r.setdefault('subclass',None);r.setdefault('family',None)
            r.setdefault('label','');r.setdefault('relationships','');r.setdefault('evidence',{});r['totals']=sorted(extra_memberships)
            a,b=r['start'],r['end'];sp,ch=r['species'],r['chromosome']
            if r['role'] not in base.ROLES or not isinstance(r['structural_class'],str) or not r['structural_class']:raise ValueError('Invalid role or class')
            if not 0<=a<b<=lengths[sp][ch]:raise ValueError(f'Interval out of bounds: {sp}:{ch}:{a}-{b}')
            if r['orientation'] not in ('.','?','+','-'):raise ValueError('Invalid orientation')
            if r['confidence'] is not None and (not math.isfinite(r['confidence']) or not 0<=r['confidence']<=1):raise ValueError('Invalid confidence')
            r['id']=hashlib.sha256(json.dumps(r,sort_keys=True,separators=(',',':')).encode()).hexdigest()
            try:db.execute('INSERT INTO records VALUES(?,?,?,?,?,?,?,?,?)',(r['id'],sp,ch,a,b,r['role'],r['structural_class'],int(r.get('countable',True)),json.dumps(r,separators=(',',':'))))
            except sqlite3.IntegrityError as error:raise ValueError('Duplicate structural record: '+r['id']) from error
            for i in range(a//CHUNK,(b-1)//CHUNK+1):
                db.execute('INSERT INTO chunks VALUES(?,?,?,?)',(sp,ch,i,r['id']))
            labels=[('class',r['structural_class'])]
            if r['subclass']:labels.append(('subclass',r['structural_class']+'/'+r['subclass']))
            if r['family']:labels.append(('family',r['family']))
            labels.extend(('total',v) for v in extra_memberships)
            for kind,label in labels:
                sid=hashlib.sha256((kind+':'+label).encode()).hexdigest()[:16]
                meta=dict(kind=kind,label=label,role=r['role'],counting_unit='source records' if kind!='total' and r.get('countable',True) else 'not applicable: coverage-only')
                if sid in selectors and selectors[sid]['counting_unit']!=meta['counting_unit']:raise ValueError('Mixed countable/coverage-only selector: '+label)
                selectors[sid]=meta
                db.execute('INSERT OR IGNORE INTO membership VALUES(?,?,?,?,?,?,?)',(sid,sp,ch,a,b,r['id'],int(r.get('countable',True))))
            for term in sorted(set([r['label'],r['family'] or '',r['structural_class']]+r.get('search_terms',[]))):
                if term and search_counts.get(term.lower(),0)<201:
                    search_counts[term.lower()]=search_counts.get(term.lower(),0)+1
                    shard=hashlib.sha256(term.lower().encode()).hexdigest()[:2]
                    db.execute('INSERT INTO search VALUES(?,?,?,?,?,?,?)',(shard,term,r['id'],sp,ch,a,b))
        lengths={};species_cfg={};source_count=0
        try:
            for s in cfg['species']:
                sp=s['id'];species_cfg[sp]=s;lengths[sp]={};aliases=s.get('aliases',{})
                ref=add_source(dict(id=sp+':reference',path=s['fasta'],expected_sha256=s.get('expected_sha256')),sp)
                selected=set(s.get('chromosomes',[]));primary=set(s['analyzed_chromosomes'])
                ch=None;buf='';offset=0;chromosomes=[]
                def flush(final=False):
                    nonlocal buf,offset
                    while len(buf)>=CHUNK or (final and buf):
                        part,buf=buf[:CHUNK],buf[CHUNK:]
                        p=root/f'{sp}/{ch}/sequence/{offset//CHUNK}.txt';p.parent.mkdir(parents=True,exist_ok=True);p.write_text(part);offset+=len(part)
                def finish():
                    if ch is not None:
                        flush(True)
                        if not offset:raise ValueError('Empty sequence')
                        lengths[sp][ch]=offset
                        chromosomes.append(dict(id=ch,display_label=s.get('chromosome_labels',{}).get(ch,ch),length=offset,analysis_scope='primary analyzed' if ch in primary else 'not analyzed'))
                for header,fragment in base.fasta(ref):
                    if fragment is None:
                        finish();canonical=aliases.get(header,header)
                        if not re.fullmatch('[A-Za-z0-9_.-]+',canonical):raise ValueError('Unresolved FASTA identifier: '+header)
                        ch=canonical if not selected or canonical in selected else None;buf='';offset=0
                        if ch in lengths[sp]:raise ValueError('Duplicate reference identifier')
                    elif ch:
                        if not re.fullmatch('[ACGTRYSWKMBDHVN]+',fragment):raise ValueError('Invalid reference alphabet')
                        buf+=fragment;flush()
                finish()
                if selected and set(lengths[sp])!=selected:raise ValueError('Missing selected reference sequences')
                if lengths[sp]!=s['expected_chromosome_lengths']:raise ValueError('Reference accession/length inventory mismatch: '+sp)
                if sum(lengths[sp].values())!=s['expected_length']:raise ValueError('Reference total mismatch')
                if sum(lengths[sp][c] for c in primary)!=s['expected_analyzed_length']:raise ValueError('Analyzed reference total mismatch')
                if len(chromosomes)!=s['expected_sequence_count']:raise ValueError('Reference sequence count mismatch')
                chromosomes.sort(key=lambda c:(c['id'] not in primary,c['id']))
                manifest['species'].append(dict(id=sp,name=s['name'],assembly=s['assembly'],chromosomes=chromosomes,
                     analyzed_chromosomes=s['analyzed_chromosomes'],analyzed_length=s['expected_analyzed_length'],assembly_length=s['expected_length'],
                     not_analyzed_length=s['expected_length']-s['expected_analyzed_length']))
                if s.get('gff_validation'):
                    gff=add_source(s['gff_validation'],sp);declared={};excluded=set()
                    with base.opened(gff) as f:
                        for line in f:
                            if line.startswith('##FASTA'):break
                            if line.startswith('##sequence-region '):
                                _,raw,a,b=line.split();canonical=aliases.get(raw,raw)
                                if canonical in primary:
                                    if int(a)!=1 or int(b)!=lengths[sp][canonical]:raise ValueError('GFF primary reference length mismatch')
                                    declared[canonical]=int(b)
                                else:excluded.add(raw)
                    if set(declared)!=primary:raise ValueError('GFF does not declare every primary reference')
                    report.setdefault('reference_checks',[]).append(dict(species=sp,gff_primary_lengths_verified=declared,nonprimary_gff_sequence_regions=len(excluded)))
                for src in s['sources']:
                    path=add_source(src,sp)
                    if path is None:continue
                    catalog={}
                    if src.get('family_catalog'):
                        catalog_path=add_source(dict(id=src['id']+':catalog',path=src['family_catalog']),sp)
                        with base.opened(catalog_path) as f:
                            for row in base.tsv_rows(f,catalog_path):catalog[row['family_id']]=row
                    count=0;excluded=0
                    adapter=dict(src)
                    if src.get('partition'):adapter['_expected_partition_lengths']={c:lengths[sp][c] for c in primary}
                    for number,raw in enumerate(normalized_rows(adapter,path),1):
                        row=dict(raw,**src.get('fixed',{}));canonical=aliases.get(row['chromosome'],row['chromosome'])
                        if canonical not in lengths[sp]:raise ValueError('Unknown source chromosome: '+row['chromosome'])
                        if canonical not in primary:
                            if src.get('scope')=='primary':excluded+=1;continue
                            raise ValueError('Analysis source lies outside declared analyzed scope')
                        a,b=int(row['start']),int(row['end'])
                        if src['coordinates']=='1-based-inclusive':a-=1
                        elif src['coordinates']!='0-based-half-open':raise ValueError('Unknown coordinate convention')
                        family=row.get('family');family=None if not family or family=='UNRESOLVED' else src.get('family_namespace',src['id'])+':'+family
                        orientation=row.get('orientation','.')
                        if orientation=='C':orientation='-'
                        if orientation not in ('.','?','+','-'):raise ValueError('Unrecognized source orientation')
                        evidence=dict(raw)
                        if row.get('family') in catalog:evidence['family_catalog']=catalog[row['family']]
                        if src.get('target_relationship'):
                            target=row['target_chromosome'];target_sp=target.split('_',1)[0]
                            if target_sp not in ('ATH','ALY'):raise ValueError('Unknown candidate target species prefix')
                            target_id=target.split('_',1)[1] if target.startswith(target_sp+'_') else target
                            evidence['candidate_alignment_target']=dict(species=target_sp,chromosome=target_id,start=int(row['target_start']),end=int(row['target_end']),orientation=row.get('strand','.'),relationship_type='candidate alignment, not orthology or synteny')
                        terms=[]
                        if row.get('attributes') and row.get('structural_class') in ('gene','pseudogene'):
                            attrs=dict(v.split('=',1) for v in row['attributes'].split(';') if '=' in v)
                            terms=[attrs[k] for k in ('ID','Name','locus_tag','gene') if attrs.get(k)]
                        r=dict(species=sp,chromosome=canonical,start=a,end=b,structural_class=row['structural_class'],
                               subclass=row.get('subclass'),family=family,orientation=orientation,confidence=None,
                               role=src['role'],label=row.get('label',''),method=src['method'],source_dataset=src['id'],pipeline_version=src['pipeline_version'],
                               evidence=evidence,countable=src.get('countable',True),search_terms=terms)
                        insert(r,src.get('total_memberships',[])+src.get('total_memberships_by_class',{}).get(r['structural_class'],[]));count+=1
                        if count%10000==0:db.commit();space_guard()
                    report['source_counts'].append(dict(species=sp,id=src['id'],imported_records=count,excluded_nonprimary_records=excluded))
                    db.commit();print(f'{sp} {src["id"]}: {count:,} records',flush=True)
            unknown_spans={}
            # Reference unknown sequence is independent of physical assembly-gap claims.
            for sp,s in species_cfg.items():
                primary=set(s['analyzed_chromosomes'])
                for ch,n in lengths[sp].items():
                    unknown=None;unknown_spans[sp,ch]=[]
                    def gap(a,b):
                        unknown_spans[sp,ch].append((a,b))
                        insert(dict(species=sp,chromosome=ch,start=a,end=b,structural_class='unknown_sequence',role='gap',
                                    method='non-ACGT reference run; not a verified physical assembly gap',source_dataset=sp+':reference',pipeline_version=VERSION,countable=False))
                    for i in range(math.ceil(n/CHUNK)):
                        seq=(root/f'{sp}/{ch}/sequence/{i}.txt').read_text()
                        for m in re.finditer('[ACGT]+|[^ACGT]+',seq):
                            a=i*CHUNK+m.start()
                            if seq[m.start()] not in 'ACGT':
                                if unknown is None:unknown=a
                            elif unknown is not None:gap(unknown,a);unknown=None
                    if unknown is not None:gap(unknown,n)
                    if ch not in primary:
                        insert(dict(species=sp,chromosome=ch,start=0,end=n,structural_class='not_analyzed',role='status',countable=False,
                                    method='outside validated primary-scaffold scope; no negative classification inferred',source_dataset='analysis-scope',pipeline_version=VERSION))
                # Explicit exhaustive annotation partition defines release-relative unresolved DNA.
                status_src=s['status_partition'];path=add_source(status_src,sp)
                previous={};pending=None;gap_offsets={}
                accounting={ch:dict(research_neither_bp=0,unclassified_bp=0,unknown_in_neither_bp=0,research_classified_bp=0) for ch in sorted(primary)}
                report.setdefault('status_accounting',{})[sp]=accounting
                def status_span(ch,x,y,label):
                    nonlocal pending
                    if pending and (pending['chromosome']!=ch or pending['structural_class']!=label or pending['end']!=x):
                        insert(pending);pending=None
                    if pending:pending['end']=y
                    else:pending=dict(species=sp,chromosome=ch,start=x,end=y,structural_class=label,role='status',countable=False,
                                      method='exhaustive known/independent source partition; unclassified excludes unknown reference bases',source_dataset=status_src['id'],pipeline_version=status_src['pipeline_version'],
                                      evidence=dict(classification_basis='known OR independent; source partitions coalesced only by analysis status'))
                with base.opened(path) as f:
                    for row in base.tsv_rows(f,path):
                        if row['species']!=sp:continue
                        ch=s.get('aliases',{}).get(row['chromosome'],row['chromosome']);a,b=int(row['start']),int(row['end'])
                        if ch not in primary or a!=previous.get(ch,0) or not a<b<=lengths[sp][ch]:raise ValueError('Status source is not a complete primary partition')
                        previous[ch]=b
                        flags=[int(row['known']),int(row['independent'])]
                        if any(v not in (0,1) for v in flags):raise ValueError('Nonboolean classification-accounting flag')
                        status='analyzed' if any(flags) else 'unclassified'
                        accounting[ch]['research_neither_bp' if status=='unclassified' else 'research_classified_bp']+=b-a
                        # Subtract unknown reference spans only from explicit unresolved intervals.
                        pieces=[];cursor=a
                        if status=='unclassified':
                            gaps=unknown_spans[sp,ch];j=gap_offsets.get(ch,0)
                            while j<len(gaps) and gaps[j][1]<=a:j+=1
                            gap_offsets[ch]=j
                            for x,y in itertools.islice(gaps,j,None):
                                if x>=b:break
                                x,y=max(a,x),min(b,y)
                                if cursor<x:pieces.append((cursor,x,'unclassified'))
                                pieces.append((x,y,'analyzed'));cursor=y
                        if cursor<b:pieces.append((cursor,b,status))
                        for x,y,label in pieces:
                            if status=='unclassified':accounting[ch]['unclassified_bp' if label=='unclassified' else 'unknown_in_neither_bp']+=y-x
                            status_span(ch,x,y,label)
                if pending:insert(pending)
                for ch,counts in accounting.items():
                    if counts['unclassified_bp']+counts['unknown_in_neither_bp']!=counts['research_neither_bp'] or counts['research_classified_bp']+counts['research_neither_bp']!=lengths[sp][ch]:raise ValueError('Status/unknown-base accounting discrepancy')
                if previous!={c:lengths[sp][c] for c in primary}:raise ValueError('Incomplete analyzed-status partition')
                db.commit()
            # Verify every retained accepted recovery link after both references are loaded.
            for (text,) in db.execute('SELECT data FROM records WHERE class=?',('paired_flank_candidate',)):
                r=json.loads(text);t=r['evidence'].get('candidate_alignment_target')
                if t and not 0<=t['start']<t['end']<=lengths.get(t['species'],{}).get(t['chromosome'],0):raise ValueError('Candidate target identifier or coordinates invalid')
            db.execute('CREATE INDEX member_region ON membership(species,chrom,sid)');db.commit()
            for s in manifest['species']:
                sp=s['id']
                for c in s['chromosomes']:
                    ch,n=c['id'],c['length'];c.update(block_chunks=[],block_pages={},profile_tiles={},statistics={},has_status_mask=True)
                    # One bounded JSON page at a time; crossing intervals keep original coordinates.
                    for i in range(math.ceil(n/CHUNK)):
                        query=db.execute('SELECT r.data FROM chunks c JOIN records r ON r.id=c.id WHERE c.species=? AND c.chrom=? AND c.chunk=? ORDER BY r.start,r.end,r.id',(sp,ch,i))
                        page=[];page_bytes=2;number=0
                        for (raw,) in query:
                            if page and (len(page)>=512 or page_bytes+len(raw)>1024*1024):
                                base.write(root/f'{sp}/{ch}/blocks/{i}/{number}.json',page);number+=1;page=[];page_bytes=2
                            page.append(json.loads(raw));page_bytes+=len(raw)+1
                        if page:base.write(root/f'{sp}/{ch}/blocks/{i}/{number}.json',page);number+=1
                        if number:c['block_chunks'].append(i);c['block_pages'][str(i)]=number
                    sid_rows=list(db.execute('SELECT DISTINCT sid FROM membership WHERE species=? AND chrom=? ORDER BY sid',(sp,ch)))
                    c['selectors']=[row[0] for row in sid_rows]
                    for (sid,) in sid_rows:
                        counting=selectors[sid]['counting_unit']=='source records'
                        c['statistics'][sid],c['profile_tiles'][sid]=emit_profiles(db,root,sp,ch,n,sid,counting)
                    # Bounded supplementary composition bins.
                    gc=[];cache={}
                    for a in range(0,n,1000):
                        end=min(n,a+1000);first,last=a//CHUNK,(end-1)//CHUNK
                        for i in range(first,last+1):
                            if i not in cache:cache[i]=(root/f'{sp}/{ch}/sequence/{i}.txt').read_text()
                        seq=''.join(cache[i] for i in range(first,last+1))[a-first*CHUNK:end-first*CHUNK]
                        gc.append((seq.count('G')+seq.count('C'),sum(seq.count(v) for v in 'ACGT')));cache={last:cache[last]}
                    for w in WINDOWS:
                        for t in range(0,len(gc),TILE*(w//1000)):
                            bins=[]
                            for j in range(t,min(len(gc),t+TILE*(w//1000)),w//1000):
                                numerator=sum(v[0] for v in gc[j:j+w//1000]);denominator=sum(v[1] for v in gc[j:j+w//1000])
                                bins.append(dict(start=j*1000,end=min(n,j*1000+w),gc=100*numerator/denominator if denominator else None,gc_bp=numerator,callable_bp=denominator))
                            base.write(root/f'{sp}/{ch}/profiles/gc/{w}/{t//(TILE*(w//1000))}.json',bins)
                    space_guard();print(f'{sp} {ch}: chunks and profiles complete',flush=True)
            # Read authoritative small TSVs directly, not truncated inventory samples.
            all_chrom={(s['id'],c['id']):c for s in manifest['species'] for c in s['chromosomes']}
            for assertion in cfg['coverage_assertions']:
                path=add_source(dict(id=assertion['id'],path=assertion['path']))
                seen=set();totals=[];observed_species=set()
                with base.opened(path) as f:
                    for row in base.tsv_rows(f,path):
                        sp,ch=row['species'],row['chromosome']
                        if ch=='TOTAL':totals.append(row);continue
                        observed_species.add(sp)
                        if (sp,ch) not in all_chrom:raise ValueError('Unknown authority chromosome')
                        if (sp,ch) in seen:raise ValueError('Duplicate chromosome row in authority table')
                        seen.add((sp,ch));c=all_chrom[sp,ch]
                        if int(row[assertion['length_column']])!=c['length']:raise ValueError('Authoritative chromosome length mismatch')
                        for column,selector in assertion['columns'].items():
                            sid=hashlib.sha256((selector['kind']+':'+selector['label']).encode()).hexdigest()[:16]
                            actual=c['statistics'].get(sid,{}).get('union_bp',0);expected=int(row[column])
                            result=dict(source=assertion['id'],species=sp,chromosome=ch,column=column,expected=expected,actual=actual,passed=expected==actual)
                            report['reconciliations'].append(result)
                            if actual!=expected:report['discrepancies'].append(result)
                for row in totals:
                    sp=row['species'];primary=set(species_cfg[sp]['analyzed_chromosomes'])
                    if int(row[assertion['length_column']])!=species_cfg[sp]['expected_analyzed_length']:raise ValueError('Authority TOTAL reference length mismatch')
                    for column,selector in assertion['columns'].items():
                        sid=hashlib.sha256((selector['kind']+':'+selector['label']).encode()).hexdigest()[:16]
                        actual=sum(c['statistics'].get(sid,{}).get('union_bp',0) for (s,ch),c in all_chrom.items() if s==sp and ch in primary);expected=int(row[column])
                        result=dict(source=assertion['id'],species=sp,chromosome='TOTAL',column=column,expected=expected,actual=actual,passed=expected==actual)
                        report['reconciliations'].append(result)
                        if actual!=expected:report['discrepancies'].append(result)
                expected_keys={(s['id'],c) for s in cfg['species'] for c in s['analyzed_chromosomes']}
                if seen!=expected_keys:raise ValueError('Authoritative summary has missing/extra primary rows: '+assertion['id'])
            for expected in cfg.get('historical_assertions',[]):
                total=0
                for s in manifest['species']:
                    if s['id']!=expected['species']:continue
                    sid=hashlib.sha256((expected['kind']+':'+expected['label']).encode()).hexdigest()[:16]
                    total=sum(c['statistics'].get(sid,{}).get('union_bp',0) for c in s['chromosomes'] if c['id'] in s['analyzed_chromosomes'])
                result=dict(source='documented historical checkpoint',expected=expected['union_bp'],actual=total,passed=total==expected['union_bp'],**expected)
                report['reconciliations'].append(result)
                if not result['passed']:report['discrepancies'].append(result)
            if report['discrepancies']:raise ValueError('Authoritative union coverage discrepancies; see failure report; classifications were not changed')
            for (shard,) in db.execute('SELECT DISTINCT shard FROM search ORDER BY shard'):
                cursor=db.execute('SELECT term,id,species,chrom,start,end FROM search WHERE shard=? ORDER BY term,species,chrom,start,id',(shard,))
                page=0
                while True:
                    rows=cursor.fetchmany(256)
                    if not rows:break
                    base.write(root/f'search/{shard}/{page}.json',[dict(zip(('term','id','species','chromosome','start','end'),row)) for row in rows]);page+=1
                manifest['search_pages'][shard]=page;manifest['search_shards'].append(shard)
            report.update(passed=True,authority='all configured authoritative per-chromosome unions passed; preliminary research snapshot',
                          disk_bytes=sum(p.stat().st_size for p in root.rglob('*') if p.is_file()))
            report['scope']=[{k:s[k] for k in ('id','assembly_length','analyzed_length','not_analyzed_length','analyzed_chromosomes')} for s in manifest['species']]
            base.write(root/'manifest.json',manifest);base.write(root/'validation.json',report);base.write(root/'build-config.json',cfg)
            (root/'LICENSE.txt').write_text(cfg['license']+'\n'+cfg['attribution']+'\n')
            with (root/'SHA256SUMS').open('w') as f:
                for path in sorted(root.rglob('*')):
                    if path.is_file() and path.name!='SHA256SUMS':f.write(f'{base.digest(path)}  {path.relative_to(root).as_posix()}\n')
            db.close();shutil.move(str(root),str(output))
            print(f'Completed in {time.monotonic()-started:.3f} seconds; run timing is logged outside checksummed map data',flush=True)
            return manifest
        except Exception as error:
            report.update(passed=False,error=str(error),authority='NOT RECONCILED')
            base.write(failure,report);db.close();raise

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('config',type=Path);parser.add_argument('output',type=Path);args=parser.parse_args();build(args.config,args.output)
