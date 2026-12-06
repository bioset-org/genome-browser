"""Export selected scientific identities/links using Compact dictionaries/containers.

The catalog stays external. Original coordinates use core locators when present;
only referenced out-of-subset objects need a contextual coordinate header.
"""
from array import array
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import struct

spec=importlib.util.spec_from_file_location('encode_catalog_source',Path(__file__).with_name('sqlite_source.py'));source=importlib.util.module_from_spec(spec);spec.loader.exec_module(source)
PAGE=4096
SIZE_KINDS={'objects':0,'families':1,'relationships':2,'family_alignment_evidence':3}

def register_aliases(m,cfg,work,labels,values,tracks):
    options=cfg['scientific_catalog'];catalog=source.connect(options['path'],options.get('adapters'));alias_count=0
    def word(core,i):return struct.unpack_from('<I',core,i*4)[0]
    # Alias only explicit source/class/strand/label matches, never just overlaps.
    rules={r['catalog_kind']:r for r in options.get('aliases',[])}
    rules={k:r for k,r in rules.items() if any(t['source']['id']==r['source_id'] for t in tracks)}
    if rules:
        placeholders=','.join('?' for _ in rules)
        for obj in catalog.execute(f'SELECT * FROM objects WHERE kind IN ({placeholders}) ORDER BY id',tuple(rules)):
            if obj['species'] not in {t['species'] for t in tracks}:continue
            if not any(obj['start']<b and obj['end']>a for a,b in m['coverage_regions'].get(obj['species'],{}).get(obj['chromosome'],[])):continue
            rule=rules[obj['kind']];matched=0
            for track in tracks:
                if track['species']!=obj['species'] or track['source']['id']!=rule['source_id']:continue
                for ordinal,core,meta in work.execute('SELECT ordinal,core,meta FROM records WHERE track=? AND chrom=? AND start=? AND end=?',(track['id'],obj['chromosome'],obj['start'],obj['end'])):
                    cls=labels.get(word(core,3))
                    label=labels.get(word(core,6)) or ''
                    if cls!=rule['existing_class'] or label!=obj['label'] or (not rule.get('ignore_orientation') and word(core,7)!={'.':0,'+':1,'-':2,'?':3}[obj['strand']]):continue
                    attributes=json.loads(obj['attributes']).get('attributes')
                    if attributes is not None and 'attributes' in track['fields']:
                        j=track['fields'].index('attributes');v=struct.unpack_from('<I',meta,j*4)[0]
                        if not values.matches(v,attributes):continue
                    work.execute('INSERT INTO object_aliases VALUES(?,?,?,?)',(obj['id'],track['id'],obj['chromosome'],ordinal));alias_count+=1;matched+=1
            if not matched:raise ValueError('Catalog alias has no exact original record in measured scope: '+obj['id']+'; review source/schema/alias configuration rather than merging by overlap')
    catalog.close()
    return alias_count

def encode(root,m,cfg,work,labels,values,guard,base,profiles):
    options=cfg['scientific_catalog'];path=options['path'];schema=source.inspect(path,options.get('adapters'))
    first_raw=values.raw_bytes
    catalog=source.connect(path,options.get('adapters'));guard.check()
    if options.get('expected_sha256') and base.digest(path)!=options['expected_sha256']:raise ValueError('Catalog changed since configuration audit')
    work.executescript('''CREATE INDEX aliases_oid ON object_aliases(oid);
      CREATE TABLE cat_objects(oid TEXT PRIMARY KEY,payload INTEGER) WITHOUT ROWID;
      CREATE TABLE cat_selected(oid TEXT PRIMARY KEY) WITHOUT ROWID;
      CREATE TABLE cat_families(fid TEXT PRIMARY KEY,selected INTEGER,payload INTEGER) WITHOUT ROWID;
      CREATE TABLE cat_relation_pages(oid INTEGER PRIMARY KEY,payload BLOB);
      CREATE TABLE cat_source_sizes(kind INTEGER,id INTEGER,nbytes INTEGER,subtype INTEGER,PRIMARY KEY(kind,id)) WITHOUT ROWID;
      CREATE TABLE cat_family_coords(track INTEGER,ci INTEGER,row INTEGER,PRIMARY KEY(track,ci,row)) WITHOUT ROWID;
    ''')
    species={s['id']:(i,s) for i,s in enumerate(m['species'])};alias_count=0
    def word(core,i):return struct.unpack_from('<I',core,i*4)[0]
    alias_count=m.pop('_registered_aliases',0)
    work.execute('INSERT OR IGNORE INTO cat_selected SELECT DISTINCT oid FROM object_aliases')
    work.execute('INSERT INTO cat_objects SELECT oid,NULL FROM cat_selected');work.commit()
    writer=profiles.Writer(root,directory='catalog/containers',guard=guard)
    descriptor=dict(version=1,object_search=True,object_index_casefold=True,source_sha256=base.digest(path),schema_availability=schema['optional_tables'],object_index={},family_index={},alias_index={},alias_records=alias_count,coverage_accounting='authoritative final overlay only; object footprints are not accepted coverage')
    byte_kinds={}
    def source_size(kind,identity,text,subtype=''):
        work.execute('INSERT OR IGNORE INTO cat_source_sizes VALUES(?,?,?,?)',(SIZE_KINDS[kind],labels.intern(identity),len(text.encode('utf-8')),labels.intern(subtype)))
    def packed(numbers,kind='index'):
        a=array('I',numbers)
        import sys
        if sys.byteorder!='little':a.byteswap()
        data=gzip.compress(a.tobytes(),compresslevel=6,mtime=0);byte_kinds[kind]=byte_kinds.get(kind,0)+len(data);return writer.append(data)
    def pages(cursor,convert,kind='index'):
        result=[]
        while True:
            batch=cursor.fetchmany(PAGE)
            if not batch:break
            guard.check();result.append(packed([v for row in batch for v in convert(row)],kind))
        return result
    def object_ref(oid):work.execute('INSERT OR IGNORE INTO cat_objects VALUES(?,NULL)',(oid,))
    def family_ref(fid,selected=0):
        work.execute('INSERT OR IGNORE INTO cat_families VALUES(?,?,NULL)',(fid,selected))
        if selected:work.execute('UPDATE cat_families SET selected=1 WHERE fid=?',(fid,))
    # Store each edge once in the shared values dictionary; endpoints store IDs.
    selected_cursor=work.execute('SELECT oid FROM cat_selected ORDER BY oid')
    edge_counter=0
    for object_number,(oid,) in enumerate(selected_cursor):
        if object_number%500==0:work.commit()
        guard.check();relation_refs=[];relation_pages=[]
        for side in ('a','b'):
            for edge in catalog.execute(f'SELECT * FROM relationships WHERE object_{side}=? ORDER BY id',(oid,)):
                if side=='b' and edge['object_a']==oid:continue
                edge_counter+=1
                if edge_counter%10000==0:guard.check();work.commit()
                source_size('relationships',edge['id'],edge['attributes'],edge['kind'])
                payload={k:labels.intern(edge[k]) for k in ('id','object_a','object_b','kind','orientation','source')};payload['attributes']=values.intern(edge['attributes'])
                number=values.intern(payload);relation_refs.append(number);object_ref(edge['object_a']);object_ref(edge['object_b'])
                if len(relation_refs)>=PAGE:relation_pages.append(packed(relation_refs,'relationships'));relation_refs=[]
        if relation_refs:relation_pages.append(packed(relation_refs,'relationships'))
        work.execute('INSERT INTO cat_relation_pages VALUES(?,?)',(labels.intern(oid),json.dumps(relation_pages)))
        for f in catalog.execute('SELECT DISTINCT family_id FROM family_members WHERE object_id=?',(oid,)):family_ref(f[0],1)
    work.commit()
    exported_member_rows=0;exported_coordinate_rows=0
    family_cursor=work.execute('SELECT fid FROM cat_families WHERE selected=1 ORDER BY fid')
    for family_number,(fid,) in enumerate(family_cursor):
        if family_number%500==0:work.commit()
        guard.check();family=catalog.execute('SELECT * FROM families WHERE id=?',(fid,)).fetchone()
        if family is None:raise ValueError('Dangling scientific family ID')
        members=[];batch=[];member_count=0;member_roles=set();tracks=set()
        work.execute('DELETE FROM cat_family_coords')
        for row in catalog.execute('SELECT object_id,role FROM family_members WHERE family_id=? ORDER BY object_id,role',(fid,)):
            oid,role=row;object_ref(oid);batch.extend((labels.intern(oid),labels.intern(role)));member_count+=1;member_roles.add(role)
            for track,ch,ordinal in work.execute('SELECT DISTINCT track,chrom,ordinal FROM object_aliases WHERE oid=?',(oid,)):
                sp,species_data=species[m['tracks'][track]['species']];ci=next(i for i,c in enumerate(species_data['chromosomes']) if c['id']==ch)
                physical=work.execute('SELECT row_id FROM locators WHERE track=? AND chrom=? AND ordinal=?',(track,ch,ordinal)).fetchone()[0]
                work.execute('INSERT OR IGNORE INTO cat_family_coords VALUES(?,?,?)',(track,ci,physical));tracks.add(track)
            if len(batch)>=PAGE*2:members.append(packed(batch,'members'));batch=[]
        if batch:members.append(packed(batch,'members'))
        exported_member_rows+=member_count
        alignment_pages=[];alignment_values=[];alignment_count=0
        if schema['optional_tables']['family_alignment_evidence']:
            for side in ('a','b'):
                for row in catalog.execute(f'SELECT * FROM family_alignment_evidence WHERE family_{side}=? ORDER BY id',(fid,)):
                    if side=='b' and row['family_a']==fid:continue
                    data=dict(row);source_size('family_alignment_evidence',data['id'],data['attributes'],data['match_class']);family_ref(data['family_a']);family_ref(data['family_b'])
                    alignment_values.append(values.intern(data));alignment_count+=1
                    if len(alignment_values)>=PAGE:alignment_pages.append(packed(alignment_values,'alignments'));alignment_values=[]
            if alignment_values:alignment_pages.append(packed(alignment_values,'alignments'))
        exported_coordinate_rows+=work.execute('SELECT count(*) FROM cat_family_coords').fetchone()[0]
        coordinates=pages(work.execute('SELECT track,ci,row FROM cat_family_coords ORDER BY track,ci,row'),lambda r:r,'family_coordinates')
        extra=dict(coordinate_pages=coordinates,members=members,member_count=member_count,alignment_pages=alignment_pages,alignment_count=alignment_count if schema['optional_tables']['family_alignment_evidence'] else None,member_roles=sorted(member_roles),status='complete membership; alignments are direct evidence, not family equivalence')
        work.execute('UPDATE cat_families SET payload=? WHERE fid=?',(values.intern(extra),fid))
        label=family['namespace']+':'+family['label'];sid=hashlib.sha256(('family:'+fid).encode()).hexdigest()[:16]
        selector=m['selectors'].setdefault(sid,dict(kind='family',label=label,role='evidence',members=[],scientific_family_id=fid,query_term=fid,family_namespace=family['namespace']))
        for track in sorted(tracks):
            member=dict(track=track,catalog_family_id=fid)
            if member not in selector['members']:selector['members'].append(member)
    if schema['optional_tables']['catalog_imports']:descriptor['imports_value']=values.intern([dict(r) for r in catalog.execute('SELECT * FROM catalog_imports ORDER BY name')])
    for object_number,(oid,_) in enumerate(work.execute('SELECT oid,payload FROM cat_objects ORDER BY oid')):
        if object_number%500==0:work.commit()
        guard.check();obj=catalog.execute('SELECT * FROM objects WHERE id=?',(oid,)).fetchone()
        if obj is None:raise ValueError('Dangling scientific object ID: '+oid)
        sp,s=species[obj['species']];ci=next((i for i,c in enumerate(s['chromosomes']) if c['id']==obj['chromosome']),None)
        if ci is None or not 0<=obj['start']<obj['end']<=s['chromosomes'][ci]['length']:raise ValueError('Catalog endpoint outside reference')
        source_size('objects',oid,obj['attributes'],obj['kind'])
        payload={k:labels.intern(obj[k]) for k in ('id','kind','label','source','strand')};payload['attributes']=values.intern(obj['attributes'])
        locators=[]
        for track,ch,row in work.execute('SELECT a.track,a.chrom,l.row_id FROM object_aliases a JOIN locators l ON l.track=a.track AND l.chrom=a.chrom AND l.ordinal=a.ordinal WHERE a.oid=? ORDER BY a.track,l.row_id',(oid,)):locators.append([track,ci,row])
        if locators:payload['locators']=locators
        else:payload['location']=[sp,ci,obj['start'],obj['end'],{'.':0,'+':1,'-':2,'?':3}[obj['strand']]]
        selected=bool(work.execute('SELECT 1 FROM cat_selected WHERE oid=?',(oid,)).fetchone())
        payload['relations']=json.loads(work.execute('SELECT payload FROM cat_relation_pages WHERE oid=?',(labels.intern(oid),)).fetchone()[0]) if selected else None
        payload['families']=[labels.intern(r[0]) for r in catalog.execute('SELECT DISTINCT family_id FROM family_members WHERE object_id=?',(oid,))] 
        payload['family_membership_status']='complete' if selected else 'exported family context only'
        # Only publish family metadata actually reachable from this object.
        payload['families']=[v for v in payload['families'] if work.execute('SELECT 1 FROM cat_families WHERE fid=?',(labels.get(v),)).fetchone()]
        work.execute('UPDATE cat_objects SET payload=? WHERE oid=?',(values.intern(payload),oid))
    work.execute('CREATE TABLE cat_library(fid INTEGER,payload INTEGER)')
    if schema['optional_tables']['library_references']:
        for row in catalog.execute('SELECT * FROM library_references'):
            if work.execute('SELECT 1 FROM cat_families WHERE fid=?',(row['family_id'],)).fetchone():work.execute('INSERT INTO cat_library VALUES(?,?)',(labels.intern(row['family_id']),values.intern(dict(row))))
    work.execute('CREATE INDEX cat_library_family ON cat_library(fid)')
    for family_number,(fid,selected,extra) in enumerate(work.execute('SELECT * FROM cat_families ORDER BY fid')):
        if family_number%500==0:work.commit()
        guard.check();row=catalog.execute('SELECT * FROM families WHERE id=?',(fid,)).fetchone()
        if row is None:raise ValueError('Unknown referenced family')
        source_size('families',fid,row['attributes'])
        payload={k:labels.intern(row[k]) for k in ('id','namespace','label')};payload['attributes']=values.intern(row['attributes']);payload['details']=extra
        payload['membership_status']='available' if selected else 'context only; members not exported'
        for table,column,key in [('cluster_library_status','family_id','library_status'),('library_references','family_id','library_references')]:
            if schema['optional_tables'][table]:payload[key]=values.intern([values.get(r[0]) for r in work.execute('SELECT payload FROM cat_library WHERE fid=?',(labels.intern(fid),))] if table=='library_references' else [dict(r) for r in catalog.execute(f'SELECT * FROM {table} WHERE {column}=?',(fid,))])
        work.execute('UPDATE cat_families SET payload=? WHERE fid=?',(values.intern(payload),fid))
    work.executescript('CREATE INDEX alias_record ON object_aliases(track,ordinal,oid); CREATE TABLE cat_alias_index(identity TEXT PRIMARY KEY,payload INTEGER) WITHOUT ROWID;')
    for track,ordinal in work.execute('SELECT DISTINCT track,ordinal FROM object_aliases ORDER BY track,ordinal'):
        ids=[labels.intern(r[0]) for r in work.execute('SELECT DISTINCT oid FROM object_aliases WHERE track=? AND ordinal=? ORDER BY oid',(track,ordinal))]
        work.execute('INSERT INTO cat_alias_index VALUES(?,?)',(f'{track}:{ordinal}',values.intern(ids)))
    for table,column,index in [('cat_objects','oid','object_index'),('cat_families','fid','family_index'),('cat_alias_index','identity','alias_index')]:
        work.execute(f'ALTER TABLE {table} ADD COLUMN shard TEXT')
        # Bound each index page; no per-object file or manifest entry.
        for (identity,) in work.execute(f'SELECT {column} FROM {table}'):work.execute(f'UPDATE {table} SET shard=? WHERE {column}=?',(hashlib.sha256((identity.lower() if index=='object_index' else identity).encode()).hexdigest()[:2],identity))
        for (shard,) in work.execute(f'SELECT DISTINCT shard FROM {table} ORDER BY shard'):
            descriptor[index][shard]=pages(work.execute(f'SELECT {column},payload FROM {table} WHERE shard=? ORDER BY {column}',(shard,)),lambda r:[labels.intern(r[0]),r[1]],index)
    descriptor['parts']=writer.descriptor['parts'];descriptor['counts']={name:work.execute('SELECT count(*) FROM '+table).fetchone()[0] for name,table in [('objects','cat_objects'),('selected_objects','cat_selected'),('families','cat_families'),('relationship_pages','cat_relation_pages')]}
    descriptor['counts']['relationship_postings']=edge_counter
    descriptor['measurement']=dict(full=schema['table_statistics'],exported={next(k for k,v in SIZE_KINDS.items() if v==r[0]):dict(rows=r[1],attribute_bytes=r[2]) for r in work.execute('SELECT kind,count(*),sum(nbytes) FROM cat_source_sizes GROUP BY kind')},compressed_index_bytes=byte_kinds,new_dictionary_raw_bytes=values.raw_bytes-first_raw,relationship_kinds=[labels.get(r[0]) for r in work.execute('SELECT DISTINCT subtype FROM cat_source_sizes WHERE kind=2')],full_relationship_kinds=[r['kind'] for r in schema['relationship_kinds']])
    descriptor['measurement']['exported']['family_members']=dict(rows=exported_member_rows,attribute_bytes=0)
    max_aliases=work.execute('SELECT COALESCE(max(n),1) FROM (SELECT count(*) AS n FROM object_aliases GROUP BY oid)').fetchone()[0]
    descriptor['measurement']['family_coordinate_rows']=exported_coordinate_rows
    descriptor['measurement']['family_coordinate_full_upper_rows']=schema['table_statistics']['family_members']['rows']*max(1,max_aliases)
    m['scientific_catalog']=descriptor;work.commit();catalog.close()
