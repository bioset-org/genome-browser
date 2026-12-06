"""Source-checked scientific indexes and exact final-overlay validation."""
from collections import OrderedDict
import gzip
import hashlib
import json
from pathlib import Path
import struct
import importlib.util

spec=importlib.util.spec_from_file_location('catalog_check_source',Path(__file__).with_name('sqlite_source.py'));source=importlib.util.module_from_spec(spec);spec.loader.exec_module(source)


def validate(root,m,cfg,value,db,base):
    if not m.get('scientific_catalog'):return 0
    d=m['scientific_catalog'];source_db=source.connect(cfg['scientific_catalog']['path'],cfg['scientific_catalog'].get('adapters'));checks=0
    names={r[0] for r in source_db.execute("SELECT name FROM sqlite_master WHERE type IN ('table','view') UNION SELECT name FROM sqlite_temp_master WHERE type='view'")}
    if d['schema_availability']!={name:name in names for name in source.OPTIONAL}:raise ValueError('Catalog evidence-table availability changed')
    if 'catalog_imports' in names:
        if 'imports_value' not in d or value('values',d['imports_value'])!=[dict(r) for r in source_db.execute('SELECT * FROM catalog_imports ORDER BY name')]:raise ValueError('Catalog import provenance changed')
    if base.digest(cfg['scientific_catalog']['path'])!=d['source_sha256']:raise ValueError('Scientific catalog checksum changed')
    if source.audit(cfg,base)!=m['final_map_audit']:raise ValueError('Authoritative final overlay audit changed')
    db.execute('CREATE TABLE catalog_slices(part INTEGER,offset INTEGER,size INTEGER,PRIMARY KEY(part,offset))')
    db.execute('CREATE TABLE catalog_expected_objects(id TEXT PRIMARY KEY)');db.execute('CREATE TABLE catalog_expected_families(id TEXT PRIMARY KEY)')
    db.execute('CREATE TABLE catalog_objects(id TEXT PRIMARY KEY,oid_label INTEGER)');db.execute('CREATE TABLE catalog_families(id TEXT PRIMARY KEY,payload INTEGER)')
    db.execute('CREATE TABLE catalog_coords(oid INTEGER,t INTEGER,c INTEGER,r INTEGER,PRIMARY KEY(oid,t,c,r)) WITHOUT ROWID')
    core_cache=OrderedDict();core_cache_bytes=0
    def core_bytes(path):
        nonlocal core_cache_bytes
        if path in core_cache:core_cache.move_to_end(path);return core_cache[path]
        raw=gzip.decompress((Path(root)/path).read_bytes());core_cache[path]=raw;core_cache_bytes+=len(raw)
        while core_cache_bytes>128*1024**2:
            _,removed=core_cache.popitem(last=False);core_cache_bytes-=len(removed)
        return raw
    def label(i):return value('labels',i)
    def read(locator):
        nonlocal checks
        part,offset,size=locator
        if not 0<=part<len(d['parts']):raise ValueError('Invalid catalog part')
        p=d['parts'][part];path=Path(root)/p['path']
        if not path.resolve().is_relative_to(Path(root).resolve()) or not 0<size<=1024**2 or offset<0 or offset+size>p['size'] or p['size']>1024**2:raise ValueError('Invalid catalog slice')
        db.execute('INSERT INTO catalog_slices VALUES(?,?,?)',(part,offset,size))
        with path.open('rb') as f:f.seek(offset);raw=gzip.decompress(f.read(size))
        if len(raw)>64*1024**2 or len(raw)%4:raise ValueError('Invalid catalog numeric page')
        checks+=1;return struct.unpack('<'+str(len(raw)//4)+'I',raw)
    def pairs(index,casefold=False):
        for shard,pages in index.items():
            for locator in pages:
                words=read(locator)
                if len(words)%2:raise ValueError('Malformed scientific identity index')
                for identity,payload in zip(words[::2],words[1::2]):
                    if hashlib.sha256((label(identity).lower() if casefold else label(identity)).encode()).hexdigest()[:2]!=shard:raise ValueError('Scientific index placed in wrong shard')
                    yield identity,payload
    for oid_id,payload in pairs(d['object_index'],d.get('object_index_casefold',False)):
        oid=label(oid_id);obj=source_db.execute('SELECT * FROM objects WHERE id=?',(oid,)).fetchone();data=value('values',payload)
        if obj is None or label(data['id'])!=oid:raise ValueError('Unknown catalog object')
        db.execute('INSERT INTO catalog_objects VALUES(?,?)',(oid,oid_id))
        for field in ('kind','label','source','strand'):
            if label(data[field])!=obj[field]:raise ValueError('Catalog object metadata changed')
        if value('values',data['attributes'])!=obj['attributes']:raise ValueError('Object attributes/confidence changed')
        if 'location' in data:
            si,ci,a,b,strand=data['location'];species=m['species'][si]
            if (species['id'],species['chromosomes'][ci]['id'],a,b,['.','+','-','?'][strand])!=(obj['species'],obj['chromosome'],obj['start'],obj['end'],obj['strand']):raise ValueError('Catalog context location changed')
        for track,ci,row_id in data.get('locators',[]):
            db.execute('INSERT INTO catalog_coords VALUES(?,?,?,?)',(oid_id,track,ci,row_id))
            t=m['tracks'][track];sp=next(s for s in m['species'] if s['id']==t['species']);ch=sp['chromosomes'][ci]['id']
            imported=db.execute('SELECT track,ordinal,row_id FROM expected_scientific WHERE oid=?',(oid,)).fetchone()
            if imported is not None:
                if (track,row_id)!=(imported[0],imported[2]):raise ValueError('Scientific object maps to the wrong physical row')
                stored=db.execute('SELECT chrom,start,end FROM stored WHERE track=? AND ordinal=?',(track,imported[1])).fetchone()
                if stored is None or stored[0]!=ch:raise ValueError('Missing original scientific row')
                a,b=stored[1:]
            else:
                chunk=next(c for c in t['chunks'][ch] if c['row_base']<=row_id<c['row_base']+c['count']);raw=core_bytes(chunk['path']);n=struct.unpack_from('<I',raw,4)[0];i=row_id-chunk['row_base']
                a,b=[struct.unpack_from('<I',raw,16+j*n*4+i*4)[0] for j in (0,1)]
            if (sp['id'],ch,a,b)!=(obj['species'],obj['chromosome'],obj['start'],obj['end']):raise ValueError('Scientific alias points to a different locus')
        for fid in data['families']:
            if not source_db.execute('SELECT 1 FROM family_members WHERE family_id=? AND object_id=?',(label(fid),oid)).fetchone():raise ValueError('Invented family membership')
        rel_count=0
        if data['relations'] is not None:
            for locator in data['relations']:
                for number in read(locator):
                    edge=value('values',number);original=source_db.execute('SELECT * FROM relationships WHERE id=?',(label(edge['id']),)).fetchone()
                    if original is None or oid not in (original['object_a'],original['object_b']):raise ValueError('Invalid relationship posting')
                    for key in ('id','object_a','object_b','kind','orientation','source'):
                        if label(edge[key])!=original[key]:raise ValueError('Relationship evidence changed')
                    if value('values',edge['attributes'])!=original['attributes']:raise ValueError('Relationship scores changed')
                    for key in ('object_a','object_b'):db.execute('INSERT OR IGNORE INTO catalog_expected_objects VALUES(?)',(original[key],))
                    rel_count+=1
            expected=source_db.execute('SELECT count(*) FROM relationships WHERE object_a=? OR object_b=?',(oid,oid)).fetchone()[0]
            if rel_count!=expected:raise ValueError('Missing/duplicate scientific relationships')
        checks+=1
    for fid_id,payload in pairs(d['family_index']):db.execute('INSERT INTO catalog_families VALUES(?,?)',(label(fid_id),payload))
    db.execute('CREATE TABLE catalog_library_check(fid TEXT,payload TEXT)')
    if 'library_references' in names:
        for row in source_db.execute('SELECT * FROM library_references'):
            if db.execute('SELECT 1 FROM catalog_families WHERE id=?',(row['family_id'],)).fetchone():db.execute('INSERT INTO catalog_library_check VALUES(?,?)',(row['family_id'],json.dumps(dict(row))))
    db.execute('CREATE INDEX library_check_family ON catalog_library_check(fid)')
    db.executescript('CREATE TABLE family_coords_expected(t INTEGER,c INTEGER,r INTEGER,PRIMARY KEY(t,c,r)) WITHOUT ROWID; CREATE TABLE family_coords_actual(t INTEGER,c INTEGER,r INTEGER,PRIMARY KEY(t,c,r)) WITHOUT ROWID;')
    for fid,payload in db.execute('SELECT id,payload FROM catalog_families ORDER BY id'):
        family=source_db.execute('SELECT * FROM families WHERE id=?',(fid,)).fetchone();data=value('values',payload)
        if family is None:raise ValueError('Unknown family identity')
        for key in ('id','namespace','label'):
            if label(data[key])!=family[key]:raise ValueError('Family namespace/identity changed')
        if value('values',data['attributes'])!=family['attributes']:raise ValueError('Family provenance changed')
        for key,table in [('library_status','cluster_library_status'),('library_references','library_references')]:
            if table in names:
                expected=[json.loads(r[0]) for r in db.execute('SELECT payload FROM catalog_library_check WHERE fid=?',(fid,))] if table=='library_references' else [dict(r) for r in source_db.execute('SELECT * FROM cluster_library_status WHERE family_id=?',(fid,))]
                if key not in data or value('values',data[key])!=expected:raise ValueError('Library reference/status provenance changed')
        if data['details'] is not None:
            details=value('values',data['details']);count=alignments=0
            db.execute('DELETE FROM family_coords_expected');db.execute('DELETE FROM family_coords_actual')
            for locator in details['members']:
                words=read(locator)
                for oid,role in zip(words[::2],words[1::2]):
                    if not source_db.execute('SELECT 1 FROM family_members WHERE family_id=? AND object_id=? AND role=?',(fid,label(oid),label(role))).fetchone():raise ValueError('Family membership changed')
                    if not db.execute('SELECT 1 FROM catalog_objects WHERE id=?',(label(oid),)).fetchone():raise ValueError('Member location omitted')
                    count+=1
            if count!=details['member_count'] or count!=source_db.execute('SELECT count(*) FROM family_members WHERE family_id=?',(fid,)).fetchone()[0]:raise ValueError('Family members omitted')
            if 'coordinate_pages' in details:
                for member in source_db.execute('SELECT DISTINCT object_id FROM family_members WHERE family_id=?',(fid,)):
                    for row in db.execute('SELECT t,c,r FROM catalog_coords WHERE oid=(SELECT oid_label FROM catalog_objects WHERE id=?)',(member[0],)):
                        db.execute('INSERT OR IGNORE INTO family_coords_expected VALUES(?,?,?)',row)
                for locator in details['coordinate_pages']:
                    words=read(locator)
                    if len(words)%3:raise ValueError('Invalid family coordinate page')
                    for i in range(0,len(words),3):db.execute('INSERT INTO family_coords_actual VALUES(?,?,?)',words[i:i+3])
                for a,b in [('family_coords_expected','family_coords_actual'),('family_coords_actual','family_coords_expected')]:
                    if db.execute(f'SELECT * FROM {a} EXCEPT SELECT * FROM {b} LIMIT 1').fetchone():raise ValueError('Family coordinate index changed')
            for locator in details['alignment_pages']:
                for number in read(locator):
                    edge=value('values',number);row=source_db.execute('SELECT * FROM family_alignment_evidence WHERE id=?',(edge['id'],)).fetchone()
                    if row is None or dict(row)!=edge or fid not in (edge['family_a'],edge['family_b']):raise ValueError('Family alignment evidence changed')
                    for key in ('family_a','family_b'):db.execute('INSERT OR IGNORE INTO catalog_expected_families VALUES(?)',(edge[key],))
                    alignments+=1
            if details['alignment_count'] is not None:
                expected=source_db.execute('SELECT count(*) FROM family_alignment_evidence WHERE family_a=? OR family_b=?',(fid,fid)).fetchone()[0]
                if alignments!=details['alignment_count'] or alignments!=expected:raise ValueError('Family alignment evidence omitted')
        checks+=1
    for record_id,payload in pairs(d['alias_index']):
        track,ordinal=map(int,label(record_id).split(':'));record=db.execute('SELECT chrom,start,end FROM stored WHERE track=? AND ordinal=?',(track,ordinal)).fetchone()
        if record is None:raise ValueError('Scientific alias points to an absent compact record')
        species=m['tracks'][track]['species']
        for oid_id in value('values',payload):
            oid=label(oid_id);obj=source_db.execute('SELECT species,chromosome,start,end FROM objects WHERE id=?',(oid,)).fetchone()
            if obj is None or tuple(obj)!=(species,*record):raise ValueError('Scientific identity alias changes coordinates')
            if not db.execute('SELECT 1 FROM catalog_objects WHERE id=?',(oid,)).fetchone():raise ValueError('Scientific object omitted from index')
    for table,other in [('catalog_expected_objects','catalog_objects'),('catalog_expected_families','catalog_families')]:
        if db.execute(f'SELECT id FROM {table} EXCEPT SELECT id FROM {other} LIMIT 1').fetchone():raise ValueError('Referenced scientific identity omitted')
    if db.execute('SELECT oid FROM expected_scientific EXCEPT SELECT id FROM catalog_objects LIMIT 1').fetchone():raise ValueError('Imported SQLite object missing its scientific identity')
    for i,part in enumerate(d['parts']):
        end=0
        for offset,size in db.execute('SELECT offset,size FROM catalog_slices WHERE part=? ORDER BY offset',(i,)):
            if end!=offset:raise ValueError('Catalog container overlap or unreachable bytes')
            end+=size
        if end!=part['size'] or (Path(root)/part['path']).stat().st_size!=end:raise ValueError('Catalog container inventory mismatch')
    source_db.close();return checks
