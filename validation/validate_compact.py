#!/usr/bin/env python3
"""Independent compact column checks and case/IUPAC exact FASTA validation."""
import argparse
from collections import OrderedDict
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import sqlite3
import struct
import tempfile

ROOT=Path(__file__).resolve().parents[1]
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,path);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
compact=load('validate_compact_builder',ROOT/'builder/compact.py');two=compact.two


def validate(root,config=None):
    root=Path(root);m=json.loads((root/'manifest.json').read_text());checks=0;errors=[]
    def check(value,message):
        nonlocal checks
        checks+=1
        if not value and len(errors)<100:errors.append(message)
    try:
        compact.profiles.validate_index(root,m)
        if m.get('biological_profiles'):compact.profiles.validate_index(root,m['biological_profiles'])
    except (ValueError,KeyError,IndexError,OSError,struct.error) as error:check(False,'Profile index: '+str(error))
    expected=set()
    for line in (root/'SHA256SUMS').read_text().splitlines():
        sha,name=line.split('  ',1);path=root/name;expected.add(name)
        check(path.resolve().is_relative_to(root.resolve()) and path.is_file() and compact.base.digest(path)==sha,'Checksum mismatch '+name)
    check(expected=={p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and p.name!='SHA256SUMS'},'File inventory differs')
    for sp,descriptor in m['references'].items():
        reader=two.Reader(root,descriptor)
        header=reader.range(0,16);check(struct.unpack('>IIII',header)==(two.MAGIC,0,len(descriptor['sequences']),0),'twoBit standard header mismatch')
        for name,s in descriptor['sequences'].items():
            h=hashlib.sha256()
            for a in range(0,s['length'],1000):h.update(reader.read(name,a,min(s['length'],a+1000)).encode('ascii'))
            check(h.hexdigest()==s['sha256'],'Decoded bases/case/IUPAC mismatch '+name)
    dictionary_reader=compact.store.Reader(root,m)
    value=dictionary_reader.value
    with tempfile.TemporaryDirectory(prefix='compact-validation-',dir=root.parent) as temporary:
        owned=compact.storage_breakdown(root);guard=compact.resources.Guard(root.parent,max(0 if m.get('synthetic') else 5*1024**3,m.get('resource_reserve_bytes',0)),min(15*1024**3,m.get('resource_additional_budget_bytes',15*1024**3)),owned['allocated_bytes']+owned['directory_allocated_bytes']);guard.check();db=sqlite3.connect(Path(temporary)/'check.sqlite');guard.watch(db);db.execute('PRAGMA cache_size=-32768');db.execute('CREATE TABLE expected_scientific(oid TEXT PRIMARY KEY,track INTEGER,ordinal INTEGER,row_id INTEGER) WITHOUT ROWID');db.execute('CREATE TABLE stored(track INTEGER,ordinal INTEGER,chrom TEXT,start INTEGER,end INTEGER,label INTEGER,flags INTEGER,totals INTEGER,fingerprint BLOB,PRIMARY KEY(track,ordinal))')
        for t in m['tracks']:
            lengths={c['id']:c['length'] for s in m['species'] if s['id']==t['species'] for c in s['chromosomes']}
            for ch,chunks in t['chunks'].items():
                previous=-1;seen=0
                for chunk in chunks:
                    raw=gzip.decompress((root/chunk['path']).read_bytes());magic,n,cols,fields=struct.unpack_from('<4sIII',raw)
                    check(magic==b'GBI2' and cols==10 and n==chunk['count'],'Invalid typed columns')
                    check(len(raw)==16+n*48,'Column byte length mismatch')
                    metadata=gzip.decompress((root/chunk['metadata']).read_bytes());check(struct.unpack_from('<II',metadata)==(n,fields),'Metadata shape mismatch')
                    starts=struct.unpack_from('<'+str(n)+'I',raw,16);ends=struct.unpack_from('<'+str(n)+'I',raw,16+n*4)
                    check(chunk['first']==starts[0] and chunk['last']==starts[-1] and chunk['max_end']==max(ends),'Interval index max/end mismatch')
                    for i in range(n):
                        a,b=starts[i],ends[i];check(previous<=a<b<=lengths[ch],'Unsorted/out-of-bounds interval');previous=a
                        ordinal=struct.unpack_from('<I',raw,16+n*8+i*4)[0]
                        row={field:value('values',struct.unpack_from('<I',metadata,8+(j*n+i)*4)[0]) for j,field in enumerate(t['fields'])}
                        if row.get('scientific_id'):db.execute('INSERT OR IGNORE INTO expected_scientific VALUES(?,?,?,?)',(row['scientific_id'],t['id'],ordinal,chunk['row_base']+i))
                        flags=struct.unpack_from('<I',raw,16+n*32+i*4)[0]
                        for field,bit in t.get('derived_fields',{}).items():row[field]=str((flags>>bit)&1)
                        if t.get('state_fields'):row['state']=str(sum(int(row[f])<<j for j,f in enumerate(t['state_fields'])))
                        view=next((v for v in t['views'] if all(str(row.get(k))==str(x) for k,x in v.get('where',{}).items())),None)
                        check(view is not None,'Stored row matches no source view')
                        normalized=dict(row)
                        for key,original in (view or {}).get('columns',{}).items():normalized[key]=row[original]
                        normalized.update((view or {}).get('fixed',{}))
                        expected_class=normalized.get('structural_class') or t['source']['id']
                        check(value('labels',struct.unpack_from('<I',raw,16+n*12+i*4)[0])==expected_class,'Class differs from original source')
                        family=normalized.get('family');family=None if not family or family=='UNRESOLVED' else (view or {}).get('family_namespace',(view or {}).get('id'))+':'+family
                        check(value('labels',struct.unpack_from('<I',raw,16+n*20+i*4)[0])==family,'Family differs from original source')
                        orientation=normalized.get('orientation','.');orientation='-' if orientation=='C' else orientation
                        check(struct.unpack_from('<I',raw,16+n*28+i*4)[0]=={'.':0,'+':1,'-':2,'?':3}[orientation],'Orientation differs from original source')
                        fingerprint=hashlib.sha256(compact.json_bytes(row)).digest()
                        label=struct.unpack_from('<I',raw,16+n*12+i*4)[0];totals=struct.unpack_from('<I',raw,16+n*36+i*4)[0]
                        try:db.execute('INSERT INTO stored VALUES(?,?,?,?,?,?,?,?,?)',(t['id'],ordinal,ch,a,b,label,flags,totals,fingerprint))
                        except sqlite3.IntegrityError:check(False,'Interval stored more than once')
                    seen+=n
                    check(chunk['row_base']==seen-n,'Posting row base mismatch')
            db.commit()
        db.execute('CREATE INDEX profile_region ON stored(chrom,track,start,end)')
        for sid,by_species in m.get('profiles',{}).items():
            selector=m['selectors'][sid]
            for sp,chroms in by_species.items():
                for ch,resolutions in chroms.items():
                    for w,tiles in resolutions.items():
                        w=int(w)
                        for tile in tiles:
                            raw=gzip.decompress(compact.profiles.compressed(root,m,sid,sp,ch,w,tile));n,encoded_w=struct.unpack_from('<II',raw)
                            check(w==encoded_w and len(raw)==8+17*n,'Numeric profile layout mismatch')
                            for i in range(n):
                                a=(tile*256+i)*w
                                species=next(s for s in m['species'] if s['id']==sp)
                                length=next(c['length'] for c in species['chromosomes'] if c['id']==ch);b=min(length,a+w)
                                conditions=[]
                                for member in selector['members']:
                                    if m['tracks'][member['track']]['species']!=species['id']:continue
                                    predicate=f"(totals & {member['total_mask']})!=0" if 'total_mask' in member else f"(flags & {member['mask']})!=0" if member['mask'] is not None else f"label={member['class_id']}"
                                    conditions.append(f"(track={member['track']} AND {predicate})")
                                rows=list(db.execute('SELECT start,end FROM stored WHERE chrom=? AND start<? AND end>? AND ('+' OR '.join(conditions)+') ORDER BY start,end',(ch,b,a)))
                                covered=0;last=a;count=0;full_length=0
                                for x,y in rows:
                                    covered+=max(0,min(b,y)-max(a,last,x));last=max(last,y)
                                    if a<=(x+y)/2<b:count+=1;full_length+=y-x
                                countable=selector['kind']!='total' and all(m['tracks'][member['track']]['countable'] for member in selector['members'])
                                if not countable:count=full_length=0
                                valid=any(x<=a and b<=y for x,y in m['coverage_regions'][sp].get(ch,[]))
                                check(bool(raw[8+n*16+i])==valid,'Measured/missing bin validity mismatch')
                                check(struct.unpack_from('<I',raw,8+i*4)[0]==covered,'Union profile/source mismatch')
                                check(struct.unpack_from('<I',raw,8+n*4+i*4)[0]==count,'Midpoint profile/source mismatch')
                                check(struct.unpack_from('<Q',raw,8+n*8+i*8)[0]==full_length,'Full-length profile/source mismatch')
        if config:
            cfg=json.loads(Path(config).read_text());parent=Path(config).resolve().parent
            for t in m['tracks']:
                s=next(s for s in cfg['species'] if s['id']==t['species']);aliases=s['aliases'];count=0;path=(parent/t['source']['path']).resolve()
                check(compact.base.digest(path)==t['source_sha256'],'Source checksum changed')
                for ordinal,row in compact.read_rows(t['source'],path,t['species']):
                    saved=db.execute('SELECT start,end,fingerprint FROM stored WHERE track=? AND ordinal=?',(t['id'],ordinal)).fetchone()
                    a,b=int(row['start']),int(row['end'])
                    if t['source']['coordinates']=='1-based-inclusive':a-=1
                    ch=s['aliases'].get(row['chromosome'],row['chromosome'])
                    wanted=ch in s['analyzed_chromosomes'] and any(a<y and b>x for x,y in m['coverage_regions'].get(t['species'],{}).get(ch,[])) and any(all(str(row.get(k))==str(v) for k,v in view.get('where',{}).items()) for view in t['views'])
                    check(bool(saved)==wanted,'Selected source interval omitted or extra interval stored')
                    if not saved:continue
                    raw={k:v for k,v in row.items() if k not in ('start','end')}
                    check(saved==(a,b,hashlib.sha256(compact.json_bytes(raw)).digest()),'Original source metadata/coordinate mismatch');count+=1
                check(count==db.execute('SELECT COUNT(*) FROM stored WHERE track=?',(t['id'],)).fetchone()[0],'Source rows missing')
            # Independently stream the original FASTA, hashing each selected segment.
            for s in cfg['species']:
                entries=list(m['references'][s['id']]['sequences'].values());hashes={e['name']:hashlib.sha256() for e in entries};counts={e['name']:0 for e in entries};ch=None;pos=0
                with compact.base.opened((parent/s['fasta']).resolve()) as f:
                    for line in f:
                        if line.startswith('>'):raw=line[1:].split()[0];ch=s['aliases'].get(raw,raw);pos=0
                        else:
                            text=line.strip();end=pos+len(text)
                            for e in entries:
                                if e['chromosome']!=ch:continue
                                a,b=max(pos,e['start']),min(end,e['end'])
                                if a<b:hashes[e['name']].update(text[a-pos:b-pos].encode('ascii'));counts[e['name']]+=b-a
                            pos=end
                for e in entries:check(counts[e['name']]==e['length'] and hashes[e['name']].hexdigest()==e['sha256'],'Original FASTA differs from decoded twoBit '+e['name'])
        if m.get('scientific_catalog'):
            if config:
                try:checks+=compact.module('validate_scientific_catalog','catalog_validation.py').validate(root,m,json.loads(Path(config).read_text()),value,db,compact.base)
                except (ValueError,KeyError,IndexError,OSError,sqlite3.Error) as error:check(False,'Scientific catalog: '+str(error))
            else:check(False,'Scientific catalog validation requires --config')
        temporary_peak=sum(p.stat().st_size for p in Path(temporary).rglob('*') if p.is_file());temporary_allocated=sum(getattr(p.stat(),'st_blocks',0)*512 for p in Path(temporary).rglob('*'));guard.check();temporary_allocated=max(temporary_allocated,guard.peak_allocated_bytes-owned['allocated_bytes']-owned['directory_allocated_bytes']);db.close()
    if m.get('biological_profiles'):
        if config:
            try:
                annotation=compact.module('validate_annotation_profiles','annotation_profiles.py');result=annotation.validate(root,config);checks+=result['checks'];temporary_peak=max(temporary_peak,result['temporary_bytes']);temporary_allocated=max(temporary_allocated,result['temporary_allocated_bytes'])
            except (ValueError,KeyError,OSError,struct.error) as error:check(False,'Biological profiles: '+str(error))
        else:check(False,'Biological profile source validation requires --config')
    config_fingerprint=compact.authorization.sha(json.loads(Path(config).read_text())) if config else None
    if config and m.get('subset') is False:check(config_fingerprint==compact.authorization.sha(json.loads((root/'build-config.json').read_text())),'Full validation configuration differs from the build configuration')
    source_hashes={}
    if config:
        for filename,expected_sha in m.get('source_hashes',{}).items():
            actual_sha=compact.base.digest(filename);source_hashes[filename]=actual_sha;check(actual_sha==expected_sha,'Source fingerprint changed during full validation: '+filename)
    return dict(temporary_peak_bytes=temporary_peak,temporary_peak_allocated_bytes=temporary_allocated,config_sha256=config_fingerprint,source_hashes=source_hashes,passed=not errors,checks=checks,errors=errors,against_sources=bool(config),synthetic=m['synthetic'],schema_version=m['schema_version'],manifest_sha256=compact.base.digest(root/'manifest.json'))

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('map',type=Path);p.add_argument('--config',type=Path);p.add_argument('--report',type=Path);a=p.parse_args();result=validate(a.map,a.config);text=json.dumps(result,indent=2)+'\n'
    if a.report:a.report.write_text(text)
    print(text,end='');raise SystemExit(0 if result['passed'] else 1)
