"""Read-only configurable research SQLite adapters and authoritative overlay QC."""
from collections import defaultdict,Counter
from contextlib import closing
import csv
import gzip
import json
from pathlib import Path
import sqlite3

REQUIRED={'objects':{'id','species','chromosome','start','end','kind','strand','label','source','attributes'},'families':{'id','namespace','label','attributes'},'family_members':{'family_id','object_id','role'},'relationships':{'id','object_a','object_b','kind','orientation','source','attributes'}}

OPTIONAL={'family_alignment_evidence':{'id','family_a','family_b','query_seed','target','identity','alignment_length','query_start','query_end','subject_start','subject_end','orientation','query_fraction','subject_fraction','evalue','bitscore','match_class','attributes'},'library_references':{'target','family_id','library','original_header','length'},'cluster_library_status':{'family_id','best_class','attributes'},'catalog_imports':{'name','manifest'}}

def connect(path,adapters=None):
    path=Path(path).resolve()
    if not path.is_file():raise ValueError('Missing SQLite scientific source: '+str(path))
    if any(Path(str(path)+suffix).exists() for suffix in ('-wal','-journal')):raise ValueError('Catalog must be checkpointed and quiescent; WAL/journal present')
    db=sqlite3.connect(path.as_uri()+'?mode=ro&immutable=1',uri=True)
    db.row_factory=sqlite3.Row
    for name,adapter in (adapters or {}).items():
        if name not in REQUIRED and name not in ('family_alignment_evidence','library_references','cluster_library_status','catalog_imports'):raise ValueError('Unknown canonical SQLite adapter')
        query=adapter['query'].strip()
        if not query.upper().startswith(('SELECT ','WITH ')):raise ValueError('Adapter views require a read-only SELECT')
        db.execute('CREATE TEMP VIEW "'+name+'" AS '+query)
    db.execute('PRAGMA query_only=ON');db.execute('PRAGMA trusted_schema=OFF');db.execute('PRAGMA cache_size=-8192');db.execute('PRAGMA mmap_size=0');db.execute('PRAGMA temp_store=MEMORY')
    return db


def rows(src,path,sp):
    options=src['sqlite'];query=options['query'].strip()
    if not query.upper().startswith(('SELECT ','WITH ')):raise ValueError('SQLite adapters require one read-only SELECT')
    with closing(connect(path,options.get('adapters'))) as db:
        params=dict(options.get('parameters',{}),species=sp);previous_id=None
        try:
            for ordinal,row in enumerate(db.execute(query,params),1):
                if 'species' in row.keys() and row['species']!=sp:raise ValueError('SQLite source query returned another species')
                if options.get('unique_id_field'):
                    identity=row[options['unique_id_field']]
                    key=(row['chromosome'],int(row['start']),int(row['end']),identity) if options.get('region_order') else identity
                    if not isinstance(identity,str) or (previous_id is not None and key<=previous_id):raise ValueError('Scientific IDs require a strictly ordered source key (region plus ID, or ascending TEXT ID)')
                    previous_id=key
                yield ordinal,dict(row)
        finally:db.close()


def inspect(path,adapters=None):
    with closing(connect(path,adapters)) as db:
        tables={r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type IN ('table','view') UNION SELECT name FROM sqlite_temp_master WHERE type='view'")}
        columns={name:[dict(r) for r in db.execute('PRAGMA table_info("'+name.replace('"','""')+'")')] for name in sorted(tables)}
        for name,required in REQUIRED.items():
            if not required<={r['name'] for r in columns.get(name,[])}:raise ValueError('Catalog schema mismatch: '+name)
        for name,required in OPTIONAL.items():
            if name in tables and not required<={r['name'] for r in columns[name]}:raise ValueError('Optional catalog schema mismatch: '+name)
        result=dict(tables=columns,optional_tables={name:name in tables for name in ('family_alignment_evidence','library_references','cluster_library_status','catalog_imports')},objects_by_kind=[])
        kinds=Counter((r[0],r[1]) for r in db.execute('SELECT species,kind FROM objects'))
        result['objects_by_kind']=[dict(species=k[0],kind=k[1],records=n) for k,n in sorted(kinds.items())]
        result['table_statistics']={}
        for name in ('objects','families','relationships','family_members','family_alignment_evidence'):
            if name in tables:
                attribute='COALESCE(sum(length(CAST(attributes AS BLOB))),0)' if 'attributes' in {r['name'] for r in columns[name]} else '0'
                row=db.execute(f'SELECT count(*),{attribute} FROM {name}').fetchone();result['table_statistics'][name]=dict(rows=row[0],attribute_bytes=row[1])
        result['relationship_kinds']=[dict(kind=k,records=n) for k,n in sorted(Counter(r[0] for r in db.execute('SELECT kind FROM relationships')).items())]
        result['alignment_classes']=dict(Counter(r[0] for r in db.execute('SELECT match_class FROM family_alignment_evidence'))) if 'family_alignment_evidence' in tables else {}
        db.close();return result


def audit(config,base):
    """Scan authoritative overlay, never object envelopes, even for subset builds."""
    final=config['final_map']
    for path,sha in final.get('audited_source_sha256',{}).items():
        if base.digest(path)!=sha:raise ValueError('Final input changed since configuration audit: '+path)
    manifest_path=Path(final['manifest']);m=json.loads(manifest_path.read_text())
    if m['coordinate_system'] not in ('0-based half-open','0-based-half-open'):raise ValueError('Final map coordinate convention mismatch')
    lengths={(r['species'],r['chromosome']):r['length'] for r in m['chromosomes']}
    expected={(s['id'],ch):n for s in config['species'] for ch,n in s['expected_chromosome_lengths'].items() if ch in s['analyzed_chromosomes']}
    if lengths!=expected:raise ValueError('Final map primary-reference inventory differs from browser config')
    totals=defaultdict(lambda:[0,0,0]);seen=set();key=None;end=0
    with base.opened(final['overlay']) as f:
        reader=base.tsv_rows(f,final['overlay'])
        for row in reader:
            k=row['species'],row['chromosome'];a,b=int(row['start']),int(row['end'])
            if k!=key:
                if key is not None and end!=lengths[key]:raise ValueError('Final overlay is incomplete')
                if k in seen or k not in lengths:raise ValueError('Final overlay duplicate/unknown chromosome')
                seen.add(k);key=k;end=0
            if not a==end<b<=lengths[k]:raise ValueError('Final overlay gap, overlap or invalid boundary')
            if set(row)-{'species','chromosome','start','end'}!=set(m['fields']):raise ValueError('Final overlay fields differ from manifest')
            flags={field:int(row[field]) for field in m['fields']}
            if any(v not in (0,1) for v in flags.values()):raise ValueError('Nonboolean final flag')
            covered=int(any(flags[x] for x in m['coverage_groups']))
            if flags['residual']!=1-covered:raise ValueError('Final residual disagrees with authoritative coverage groups')
            if 'previous_structural' in flags and flags['previous_structural']!=int(flags['known'] or flags['independent']):raise ValueError('Original classified coverage definition changed')
            for scope in (k,(k[0],'TOTAL')):
                totals[scope][0]+=b-a;totals[scope][1]+=(b-a)*covered;totals[scope][2]+=(b-a)*(1-covered)
            end=b
    if key is None or end!=lengths[key] or seen!=set(lengths):raise ValueError('Final overlay chromosome inventory incomplete')
    authoritative={}
    with base.opened(final['coverage']) as f:
        for row in base.tsv_rows(f,final['coverage']):
            k=row['species'],row['chromosome']
            if k in authoritative:raise ValueError('Duplicate final coverage assertion')
            authoritative[k]=[int(row[x]) for x in ('genome_bp','covered_bp','residual_bp')]
    if dict(totals)!=authoritative:raise ValueError('Exact per-chromosome final coverage discrepancy')
    for sp,target in final['expected_totals'].items():
        if totals[sp,'TOTAL'][:2]!=[target['genome_bp'],target['evidence_bp']]:raise ValueError('Final species total discrepancy: '+sp)
    return dict(status='exact overlay / coverage.tsv / expected totals agreement',checks=[dict(species=k[0],chromosome=k[1],genome_bp=v[0],evidence_bp=v[1],residual_bp=v[2]) for k,v in sorted(totals.items())],source_sha256={str(Path(p).resolve()):base.digest(p) for p in (final['overlay'],final['coverage'],final['manifest'])},coverage_groups=m['coverage_groups'])
