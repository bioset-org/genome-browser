#!/usr/bin/env python3
"""Bounded-memory independent validator for paged/sparse schema 1.1 maps."""
from array import array
import hashlib
import json
import math
from pathlib import Path
import sqlite3
import tempfile


def validate(root,scratch_dir=None):
    root=Path(root).resolve();manifest=json.loads((root/'manifest.json').read_text());checks=0;errors=[];error_count=0
    def check(condition,message):
        nonlocal checks,error_count
        checks+=1
        if not condition:
            error_count+=1
            if len(errors)<1000:errors.append(message)
    def sha(path):
        h=hashlib.sha256()
        with path.open('rb') as f:
            for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
        return h.hexdigest()
    expected=set()
    with (root/'SHA256SUMS').open() as f:
        for line in f:
            digest,name=line.rstrip('\n').split('  ',1);expected.add(name);path=root/name
            safe=path.resolve().is_relative_to(root) and path.is_file()
            check(safe and sha(path)==digest,'Checksum/missing/unsafe file: '+name)
    check(expected=={p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and p.name!='SHA256SUMS'},'Checksum file inventory differs')
    with tempfile.TemporaryDirectory(prefix='map-validation-',dir=scratch_dir or root.parent) as temporary:
        db=sqlite3.connect(Path(temporary)/'check.sqlite');db.execute('PRAGMA cache_size=-65536');db.execute('PRAGMA temp_store=FILE');db.execute('PRAGMA mmap_size=0')
        db.executescript('''CREATE TABLE records(id TEXT PRIMARY KEY,start INTEGER,end INTEGER,role TEXT,class TEXT,countable INTEGER,raw TEXT);
          CREATE INDEX region ON records(start,end);
          CREATE TABLE members(sid TEXT,id TEXT,PRIMARY KEY(sid,id));
          CREATE TABLE chunks(chunk INTEGER,id TEXT,PRIMARY KEY(chunk,id));''')
        for s in manifest['species']:
            check(sum(c['length'] for c in s['chromosomes'])==s['assembly_length'],'Full assembly length mismatch')
            check(sum(c['length'] for c in s['chromosomes'] if c['id'] in s['analyzed_chromosomes'])==s['analyzed_length'],'Primary scope length mismatch')
            check(s['assembly_length']-s['analyzed_length']==s['not_analyzed_length'],'Unanalyzed scope length mismatch')
            for c in s['chromosomes']:
                ch=c['id'];base=root/s['id']/ch;n=c['length'];db.execute('DELETE FROM chunks');db.execute('DELETE FROM members');db.execute('DELETE FROM records')
                for i in range(math.ceil(n/65536)):
                    seq=(base/'sequence'/f'{i}.txt').read_text()
                    check(len(seq)==min(65536,n-i*65536),'Reference sequence chunk length mismatch')
                for i in c['block_chunks']:
                    for page in range(c['block_pages'][str(i)]):
                        for r in json.loads((base/f'blocks/{i}/{page}.json').read_text()):
                            check(r['species']==s['id'] and r['chromosome']==ch,'Wrong record reference')
                            check(0<=r['start']<r['end']<=n,'Interval outside chromosome')
                            check(r['start']<(i+1)*65536 and r['end']>i*65536,'Wrong interval chunk')
                            text=json.dumps(r,sort_keys=True,separators=(',',':'))
                            existing=db.execute('SELECT raw FROM records WHERE id=?',(r['id'],)).fetchone()
                            if existing:check(existing[0]==text,'Cross-chunk record metadata changed')
                            else:
                                db.execute('INSERT INTO records VALUES(?,?,?,?,?,?,?)',(r['id'],r['start'],r['end'],r['role'],r['structural_class'],int(r['countable']),text))
                                selectors=[('class',r['structural_class'])]
                                if r.get('subclass'):selectors.append(('subclass',r['structural_class']+'/'+r['subclass']))
                                if r.get('family'):selectors.append(('family',r['family']))
                                selectors.extend(('total',label) for label in r.get('totals',[]))
                                for kind,label in selectors:
                                    sid=hashlib.sha256((kind+':'+label).encode()).hexdigest()[:16]
                                    db.execute('INSERT INTO members VALUES(?,?)',(sid,r['id']))
                            try:db.execute('INSERT INTO chunks VALUES(?,?)',(i,r['id']))
                            except sqlite3.IntegrityError:check(False,'Duplicate record in chunk pages')
                    db.commit()
                for rid,a,b,lo,hi,count in db.execute('SELECT r.id,r.start,r.end,MIN(c.chunk),MAX(c.chunk),COUNT(c.chunk) FROM records r JOIN chunks c ON c.id=r.id GROUP BY r.id'):
                    check((lo,hi,count)==(a//65536,(b-1)//65536,(b-1)//65536-a//65536+1),'Missing crossing-block chunk')
                previous=0
                for a,b,label in db.execute("SELECT start,end,class FROM records WHERE role='status' ORDER BY start"):
                    check(a==previous,'Status overlap or hole');previous=b
                    if ch not in s['analyzed_chromosomes']:check(label=='not_analyzed','Unanalyzed contig misclassified')
                check(previous==n,'Incomplete analysis-status coverage')
                # Streaming intersection check against independent structures, unknown sequence and source combined coverage.
                negative=iter(db.execute("SELECT start,end FROM records WHERE role='status' AND class='unclassified' ORDER BY start"));current=next(negative,None)
                for a,b in db.execute("SELECT start,end FROM records WHERE role IN ('structure','gap') OR class='research_combined' ORDER BY start,end"):
                    while current and current[1]<=a:current=next(negative,None)
                    if current:check(current[0]>=b,'Unclassified overlaps classified structure or unknown assembly sequence')
                for sid,stat in c['statistics'].items():
                    label=manifest['selectors'][sid];counting=label['counting_unit']=='source records'
                    sql='''SELECT r.start,r.end,r.countable,
                      MAX(r.end) OVER (ORDER BY r.start,r.end,r.id ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING)
                      FROM records r JOIN members m ON m.id=r.id WHERE m.sid=? ORDER BY r.start,r.end,r.id'''
                    for w in manifest['windows']:
                        size=math.ceil(n/w);covered=array('Q',[0])*size;counts=array('Q',[0])*size;full=array('Q',[0])*size;record_count=0
                        # Running maximum of earlier ends yields each record's new union tail.
                        # This differs from the builder's merged-interval accumulation.
                        for a,b,countable,earlier_end in db.execute(sql,(sid,)):
                            record_count+=1;tail=max(a,earlier_end or 0)
                            if tail<b:
                                for j in range(tail//w,(b-1)//w+1):covered[j]+=min(b,(j+1)*w)-max(tail,j*w)
                            if countable and counting:
                                j=(a+b)//(2*w);counts[j]+=1;full[j]+=b-a
                        check(record_count==stat['blocks'],'Selector record count differs')
                        check(sum(covered)==stat['union_bp'],'Detailed selector union differs')
                        check(sum(counts)==stat['countable_blocks'],'Countable record count differs')
                        present=set(c['profile_tiles'][sid][str(w)])
                        for tile in range(math.ceil(size/128)):
                            start=tile*128;stop=min(size,start+128)
                            if tile not in present:
                                check(not any(covered[start:stop]) and not any(counts[start:stop]),'Omitted nonempty density tile');continue
                            bins=json.loads((base/f'profiles/{sid}/{w}/{tile}.json').read_text());check(len(bins)==stop-start,'Density tile length differs')
                            for j,r in zip(range(start,stop),bins):
                                denominator=min(w,n-j*w)
                                check((r['start'],r['end'])==(j*w,min(n,(j+1)*w)),'Density bin bounds differ')
                                check(r['covered_bp']==covered[j] and math.isclose(r['coverage'],100*covered[j]/denominator,abs_tol=1e-9),'Coverage detail/bin mismatch')
                                expected_frequency=counts[j]*1e6/denominator if counting else None
                                check(r['count']==counts[j] and r['frequency']==expected_frequency,'Midpoint count/frequency mismatch')
                                check(r['mean_length']==(full[j]/counts[j] if counts[j] else None),'Full-length mean mismatch')
                gc=[];cache={}
                for a in range(0,n,1000):
                    end=min(n,a+1000);first,last=a//65536,(end-1)//65536
                    for j in range(first,last+1):
                        if j not in cache:cache[j]=(base/f'sequence/{j}.txt').read_text()
                    seq=''.join(cache[j] for j in range(first,last+1))[a-first*65536:end-first*65536];cache={last:cache[last]}
                    gc.append((seq.count('G')+seq.count('C'),sum(seq.count(v) for v in 'ACGT')))
                for w in manifest['windows']:
                    for tile in range(math.ceil(math.ceil(n/w)/128)):
                        bins=json.loads((base/f'profiles/gc/{w}/{tile}.json').read_text())
                        for offset,r in enumerate(bins):
                            j=(tile*128+offset)*(w//1000);g=sum(v[0] for v in gc[j:j+w//1000]);d=sum(v[1] for v in gc[j:j+w//1000])
                            check(r['gc_bp']==g and r['callable_bp']==d and r['gc']==(100*g/d if d else None),'GC/reference mismatch')
        db.close()
    authority=json.loads((root/'validation.json').read_text())
    for row in authority.get('reconciliations',[]):check(row['passed'] and row['actual']==row['expected'],'Failed source union reconciliation')
    check(authority.get('passed') is True,'Builder report did not pass')
    return dict(dataset_version=manifest['dataset_version'],synthetic=manifest['synthetic'],passed=not error_count,checks=checks,error_count=error_count,errors=errors,
                authority=authority['authority'],scope=authority.get('scope'),browser_execution='not part of this data validator')
