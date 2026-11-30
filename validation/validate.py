#!/usr/bin/env python3
"""Independently verify distributable files, chunk queries and profile aggregates."""
import argparse
import hashlib
import json
import math
from pathlib import Path


def validate(root,scratch_dir=None,config=None):
    root=Path(root)
    m=json.loads((root/'manifest.json').read_text())
    if m['schema_version']=='2.0.0':
        import importlib.util
        spec=importlib.util.spec_from_file_location('compact_validation',Path(__file__).with_name('validate_compact.py'));module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        return module.validate(root,config)
    if m['schema_version']=='1.1.0':
        import importlib.util
        spec=importlib.util.spec_from_file_location('disk_validator',Path(__file__).with_name('validate_disk.py'))
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        return module.validate(root,scratch_dir)
    errors=[];checks=0
    def check(condition,message):
        nonlocal checks
        checks+=1
        if not condition: errors.append(message)
    expected=set()
    for line in (root/'SHA256SUMS').read_text().splitlines():
        sha,name=line.split('  ',1)
        path=root/name
        if path.resolve().is_relative_to(root.resolve()) and path.is_file():
            h=hashlib.sha256()
            with path.open('rb') as f:
                for chunk in iter(lambda:f.read(1024*1024),b''):h.update(chunk)
            check(h.hexdigest()==sha,'Checksum mismatch: '+name)
        else: check(False,'Missing or unsafe path: '+name)
        expected.add(name)
    actual={p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file() and p.name!='SHA256SUMS'}
    check(expected==actual,'Checksum inventory does not match package files')
    for s in m['species']:
        for c in s['chromosomes']:
            base=root/s['id']/c['id'];n=c['length'];records={};members={}
            for i in range(math.ceil(n/m['chunk_size'])):
                seq=(base/'sequence'/f'{i}.txt').read_text()
                check(len(seq)==min(m['chunk_size'],n-i*m['chunk_size']),'Sequence chunk length mismatch')
            for i in c['block_chunks']:
                rows=json.loads((base/'blocks'/f'{i}.json').read_text());ids=set()
                for r in rows:
                    check(r['id'] not in ids,'Duplicate record inside chunk');ids.add(r['id'])
                    check(0<=r['start']<r['end']<=n,'Record out of chromosome bounds')
                    check(r['start']<(i+1)*m['chunk_size'] and r['end']>i*m['chunk_size'],'Wrong chunk membership')
                    if r['id'] in records:check(r==records[r['id']],'Inconsistent cross-chunk metadata')
                    records[r['id']]=r;members.setdefault(r['id'],set()).add(i)
            for rid,r in records.items():
                check(members[rid]==set(range(r['start']//m['chunk_size'],(r['end']-1)//m['chunk_size']+1)),'Block absent from a crossing chunk')
            status=sorted((r['start'],r['end']) for r in records.values() if r['role']=='status')
            if status:check(status[0][0]==0 and status[-1][1]==n and all(a[1]==b[0] for a,b in zip(status,status[1:])),'Status mask has holes or overlaps')
            unclassified=[r for r in records.values() if r['role']=='status' and r['structural_class']=='unclassified']
            for r in unclassified:
                check(not any(s['role'] in ('structure','gap') and s['start']<r['end'] and s['end']>r['start'] for s in records.values()),'Unclassified overlaps structure or assembly gap')
            # Independently reconstruct supplementary GC from reference chunk slices.
            gc=[];cache={}
            for a in range(0,n,1000):
                end=min(n,a+1000);first=a//65536;last=(end-1)//65536
                for i in range(first,last+1):
                    if i not in cache:cache[i]=(base/'sequence'/f'{i}.txt').read_text()
                seq=''.join(cache[i] for i in range(first,last+1))[a-first*65536:end-first*65536]
                gc.append((seq.count('G')+seq.count('C'),sum(seq.count(x) for x in 'ACGT')))
                cache={i:s for i,s in cache.items() if i>=last}
            for w in m['windows']:
                bins=[]
                for t in range(math.ceil(math.ceil(n/w)/128)):
                    bins.extend(json.loads((base/'profiles/gc'/str(w)/f'{t}.json').read_text()))
                for i,b in enumerate(bins):
                    group=gc[i*(w//1000):(i+1)*(w//1000)]
                    numerator=sum(v[0] for v in group);denominator=sum(v[1] for v in group)
                    check(b['gc_bp']==numerator and b['callable_bp']==denominator,'GC reference count mismatch')
                    check(b['gc']==(100*numerator/denominator if denominator else None),'GC reference fraction mismatch')
            for sid,stat in c['statistics'].items():
                selector=m['selectors'][sid];kind=selector['kind'];label=selector['label']
                def matches(r):
                    if kind=='total':return r['role']=='structure'
                    if kind=='class':return r['structural_class']==label
                    if kind=='subclass':return r.get('subclass') and r['structural_class']+'/'+r['subclass']==label
                    return r.get('family')==label
                rr=[r for r in records.values() if matches(r)]
                check(len(rr)==stat['blocks'],'Block count disagrees with metadata')
                for w in m['windows']:
                    bins=[]
                    for t in range(math.ceil(math.ceil(n/w)/m['profile_tile_bins'])):
                        bins.extend(json.loads((base/'profiles'/sid/str(w)/f'{t}.json').read_text()))
                    check(len(bins)==math.ceil(n/w),'Profile bin count mismatch')
                    check(sum(b['covered_bp'] for b in bins)==stat['union_bp'],'Union aggregate mismatch')
                    for i,b in enumerate(bins):
                        a,end=i*w,min(n,(i+1)*w)
                        check((b['start'],b['end'])==(a,end),'Bin bounds mismatch')
                        spans=sorted((max(a,r['start']),min(end,r['end'])) for r in rr if r['start']<end and r['end']>a)
                        bp=0;last=a
                        for x,y in spans:bp+=max(0,y-max(last,x));last=max(last,y)
                        midpoint=[r for r in rr if 2*a<=r['start']+r['end']<2*end]
                        mean=sum(r['end']-r['start'] for r in midpoint)/len(midpoint) if midpoint else None
                        check(bp==b['covered_bp'] and math.isclose(b['coverage'],100*bp/(end-a),abs_tol=1e-8),'Detailed coverage mismatch')
                        check(len(midpoint)==b['count'] and math.isclose(b['frequency'],len(midpoint)*1e6/(end-a),abs_tol=1e-8),'Midpoint frequency mismatch')
                        check(mean==b['mean_length'],'Mean full length mismatch')
    return dict(dataset_version=m['dataset_version'],passed=not errors,checks=checks,errors=errors,
                authority=json.loads((root/'validation.json').read_text())['authority'])

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('package',type=Path);p.add_argument('--report',type=Path);p.add_argument('--scratch-dir',type=Path);p.add_argument('--config',type=Path);a=p.parse_args()
    result=validate(a.package,a.scratch_dir,a.config);text=json.dumps(result,indent=2)+'\n'
    if a.report:a.report.write_text(text)
    print(text);raise SystemExit(0 if result['passed'] else 1)
