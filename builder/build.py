#!/usr/bin/env python3
"""Build portable, indexed maps without changing scientific classifications."""
import argparse
import csv
import gzip
import hashlib
import json
import math
import re
import shutil
import sqlite3
import tempfile
import zipfile
from collections import defaultdict
from pathlib import Path
from urllib.parse import unquote

VERSION = '1.0.0'
WINDOWS = (1000, 10000, 100000, 500000, 1000000)
CHUNK = 65536
TILE = 128
ROLES = {'structure', 'evidence', 'annotation', 'status', 'gap'}
STATUS = {'analyzed', 'unclassified', 'missing_data', 'not_analyzed'}
# csv limits characters, not bytes. Raising this cap allocates no input buffer.
CSV_FIELD_LIMIT = 64 * 1024 * 1024


def configure_csv_fields():
    """Permit large annotation fields while retaining a finite parser limit."""
    csv.field_size_limit(CSV_FIELD_LIMIT)


def tsv_rows(stream, path, with_line_numbers=False):
    """Stream TSV metadata without truncation, with contextual parser errors."""
    configure_csv_fields()
    reader = csv.DictReader(stream, delimiter='\t')
    try:
        for row in reader:
            yield (reader.line_num, row) if with_line_numbers else row
    except csv.Error as error:
        raise ValueError(
            f'{path}: TSV parsing failed near physical line '
            f'{reader.reader.line_num}; field limit={CSV_FIELD_LIMIT} characters: {error}'
        ) from error



def digest(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for part in iter(lambda: f.read(1024 * 1024), b''):
            h.update(part)
    return h.hexdigest()


def write(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=True, separators=(',', ':'), allow_nan=False) + '\n')


def opened(path):
    return gzip.open(path, 'rt') if str(path).endswith('.gz') else open(path)


def fasta(path):
    """Yield bounded sequence fragments; never retain a whole genome."""
    with opened(path) as f:
        name = None
        for line in f:
            if line.startswith('>'):
                name = line[1:].split()[0]
                yield name, None
            elif line.strip():
                if name is None:
                    raise ValueError('FASTA sequence before header')
                yield name, line.strip().upper()


def union(intervals):
    result = []
    for a, b in sorted(intervals):
        if result and a <= result[-1][1]:
            result[-1] = (result[-1][0], max(b, result[-1][1]))
        else:
            result.append((a, b))
    return result


def profile(rows, length, window):
    """Coverage uses unions; midpoint frequency uses full input record lengths."""
    n = math.ceil(length / window)
    covered, counts, lengths = [0]*n, [0]*n, [0]*n
    for a, b in union((r['start'], r['end']) for r in rows):
        for i in range(a//window, (b-1)//window+1):
            covered[i] += min(b, (i+1)*window) - max(a, i*window)
    for r in rows:
        a, b = r['start'], r['end']
        i = (a+b)//(2*window)
        counts[i] += 1
        lengths[i] += b-a
    return [{'start': i*window, 'end': min(length, (i+1)*window),
             'coverage': 100*covered[i]/min(window, length-i*window),
             'frequency': counts[i]*1000000/min(window, length-i*window),
             'mean_length': lengths[i]/counts[i] if counts[i] else None,
             'count': counts[i], 'covered_bp': covered[i]} for i in range(n)]


def source_rows(src, path):
    fmt = src.get('format', 'tsv')
    with opened(path) as f:
        if fmt == 'gff3':
            for line in f:
                if line.startswith('##FASTA'):
                    break
                if line.startswith('#') or not line.strip():
                    continue
                x = line.rstrip('\n').split('\t')
                if len(x) != 9:
                    raise ValueError('Malformed GFF3 row')
                if x[2] not in src.get('features', ['gene', 'pseudogene', 'mRNA', 'CDS', 'exon', 'intron']):
                    continue
                attrs = dict(v.split('=', 1) for v in x[8].split(';') if '=' in v)
                yield dict(chromosome=x[0], start=x[3], end=x[4], structural_class=x[2].lower(),
                           orientation=x[6], label=unquote(attrs.get('ID', attrs.get('Name', ''))),
                           relationships=attrs.get('Parent', ''), attributes=x[8])
        elif fmt == 'repeatmasker':
            for line in f:
                x = line.split()
                if not x or not x[0].isdigit():
                    continue
                if len(x) < 15:
                    raise ValueError('Malformed RepeatMasker row')
                parts = x[10].split('/', 1)
                yield dict(chromosome=x[4], start=x[5], end=x[6], orientation='-' if x[8]=='C' else '+',
                           structural_class=parts[0], subclass=parts[1] if len(parts)>1 else '',
                           family=x[9], rm_id=x[14], divergence=x[1])
        elif fmt in ('tsv', 'flags'):
            for raw in tsv_rows(f, path):
                if src.get('species_filter') and raw.get('species') != src['species_filter']:
                    continue
                row = dict(raw)
                for target, original in src.get('columns', {}).items():
                    row[target] = raw[original]
                if fmt == 'flags':
                    for field, label in src['flags'].items():
                        if int(raw[field]):
                            yield dict(row, structural_class=label)
                else:
                    yield row
        else:
            raise ValueError('Unsupported source format: '+fmt)


def build(config_path, output):
    config_path, output = Path(config_path).resolve(), Path(output).resolve()
    cfg = json.loads(config_path.read_text())
    if not all(isinstance(cfg.get(k),str) and cfg[k].strip() for k in ('dataset_version','license','attribution')):
        raise ValueError('Dataset version, license and attribution are required')
    if cfg.get('engine')=='compact':
        import importlib.util
        spec=importlib.util.spec_from_file_location('compact_dispatch',Path(__file__).with_name('compact.py'));m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
        return m.build(config_path,output)
    if cfg.get('engine')=='disk' and not cfg.get('synthetic',False):
        raise ValueError('Legacy JSON real-data builds are disabled. Use the compact measured subset workflow.')
    if cfg.get('engine')=='disk':
        import importlib.util
        spec=importlib.util.spec_from_file_location('genome_map_disk',Path(__file__).with_name('disk_build.py'))
        disk=importlib.util.module_from_spec(spec);spec.loader.exec_module(disk)
        return disk.build(config_path,output)
    if output.exists():
        raise ValueError('Output must not exist; use a new version directory')
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temporary:
        root = Path(temporary)/'package'
        root.mkdir()
        db = sqlite3.connect(Path(temporary)/'build.sqlite')
        db.execute('CREATE TABLE blocks (species TEXT, chrom TEXT, start INTEGER, end INTEGER, id TEXT UNIQUE, record TEXT)')
        db.execute('CREATE INDEX region ON blocks(species,chrom,start,end)')
        manifest = dict(schema_version=VERSION, dataset_version=cfg['dataset_version'],
                        synthetic=bool(cfg.get('synthetic', False)), coordinate_system='0-based-half-open',
                        chunk_size=CHUNK, profile_tile_bins=TILE, windows=list(WINDOWS),
                        sources=[], species=[], selectors={}, attribution=cfg['attribution'], license=cfg['license'],
                        profile_rules=dict(type='non-overlapping bins', step='window size', denominator='actual window bp including gaps',
                                           coverage='union bp / window bp * 100', frequency='midpoint blocks per Mb',
                                           mean_length='mean full block length; empty=null', gc='G+C / A+C+G+T * 100; no callable bases=null'))
        warnings, inventory, search = [], defaultdict(int), defaultdict(list)
        species_ids=[s['id'] for s in cfg['species']]
        if not species_ids or len(species_ids)!=len(set(species_ids)):
            raise ValueError('Empty or duplicate species IDs')
        for species in cfg['species']:
            sp = species['id']
            if not re.fullmatch('[A-Za-z0-9_-]+', sp):
                raise ValueError('Unsafe species ID')
            aliases = species.get('aliases', {})
            seqpath = (config_path.parent/species['fasta']).resolve()
            reference_hash=digest(seqpath)
            if species.get('expected_sha256') and species['expected_sha256']!=reference_hash:
                raise ValueError('Reference checksum mismatch: '+sp)
            manifest['sources'].append(dict(id=sp+':reference', path=species['fasta'], sha256=reference_hash))
            selected = set(species.get('chromosomes', []))
            chromosomes, seen = [], set()
            name, buf, offset = None, '', 0
            def flush(final=False):
                nonlocal buf, offset
                while len(buf)>=CHUNK or (final and buf):
                    part, buf = buf[:CHUNK], buf[CHUNK:]
                    (root/f'{sp}/{name}/sequence').mkdir(parents=True, exist_ok=True)
                    (root/f'{sp}/{name}/sequence/{offset//CHUNK}.txt').write_text(part)
                    offset += len(part)
            def finish():
                if name is not None:
                    flush(True)
                    if not offset:
                        raise ValueError('Empty chromosome')
                    chromosomes.append(dict(id=name, length=offset))
            for header, fragment in fasta(seqpath):
                if fragment is None:
                    finish()
                    canonical = aliases.get(header, header)
                    name = canonical if not selected or canonical in selected else None
                    buf, offset = '', 0
                    if name:
                        if not re.fullmatch('[A-Za-z0-9_.-]+', name) or name in seen:
                            raise ValueError('Unsafe or duplicate chromosome ID: '+name)
                        seen.add(name)
                elif name:
                    if not re.fullmatch('[ACGTRYSWKMBDHVN]+', fragment):
                        raise ValueError('Invalid reference alphabet')
                    buf += fragment
                    flush()
            finish()
            if selected and selected != seen:
                raise ValueError('Missing selected chromosomes')
            if not chromosomes:
                raise ValueError('No chromosomes')
            lengths = {c['id']: c['length'] for c in chromosomes}
            if species.get('expected_length') is not None and sum(lengths.values()) != species['expected_length']:
                raise ValueError('Reference total length mismatch')
            manifest['species'].append(dict(id=sp, name=species['name'], assembly=species['assembly'], chromosomes=chromosomes))
            for ch,expected in species.get('expected_chromosome_lengths', {}).items():
                if lengths.get(ch)!=expected:
                    raise ValueError('Reference chromosome length mismatch: '+ch)
            source_ids=[s['id'] for s in species.get('sources',[])]
            if len(source_ids)!=len(set(source_ids)):
                raise ValueError('Duplicate source IDs within species')
            for src in species.get('sources', []):
                if not all(isinstance(src.get(k),str) and src[k] for k in ('id','method','pipeline_version')):
                    raise ValueError('Source ID, method and pipeline version required')
                role = src['role']
                if role not in ROLES:
                    raise ValueError('Unknown role '+role)
                path = (config_path.parent/src['path']).resolve()
                convention = src.get('coordinates', '1-based-inclusive' if src.get('format') in ('gff3', 'repeatmasker') else None)
                if convention not in ('0-based-half-open', '1-based-inclusive'):
                    raise ValueError('Explicit source coordinate convention required')
                source_hash=digest(path)
                if src.get('expected_sha256') and src['expected_sha256']!=source_hash:
                    raise ValueError('Source checksum mismatch: '+src['id'])
                provenance = dict(src, sha256=source_hash, species=sp)
                manifest['sources'].append(provenance)
                for number, raw in enumerate(source_rows(src, path), 1):
                    row = dict(raw, **src.get('fixed', {}))
                    chrom = aliases.get(row['chromosome'], row['chromosome'])
                    if chrom not in lengths:
                        if src.get('exclude_unselected') and selected:
                            continue
                        raise ValueError(f'Unknown chromosome {sp}:{chrom}')
                    a, b = int(row['start']), int(row['end'])
                    if convention == '1-based-inclusive':
                        a -= 1
                    if not 0 <= a < b <= lengths[chrom]:
                        raise ValueError(f'Invalid interval {src["id"]}:{number} {a}:{b}')
                    cls = row['structural_class']
                    if role == 'status' and cls not in STATUS:
                        raise ValueError('Invalid analysis status')
                    confidence = row.get('confidence')
                    confidence = float(confidence) if confidence not in (None, '', '.') else None
                    if confidence is not None and (not math.isfinite(confidence) or not 0<=confidence<=1):
                        raise ValueError('Confidence must be between 0 and 1')
                    orientation = row.get('orientation', '.')
                    if orientation not in ('.', '+', '-', '?'):
                        raise ValueError('Invalid orientation')
                    record = dict(species=sp, chromosome=chrom, start=a, end=b, structural_class=cls,
                                  subclass=row.get('subclass') or None,
                                  family=(src['id']+':'+row['family']) if row.get('family') and row['family']!='UNRESOLVED' else None,
                                  orientation=orientation, confidence=confidence, role=role,
                                  label=row.get('label', ''), relationships=row.get('relationships', ''),
                                  method=src['method'], source_dataset=src['id'], pipeline_version=src['pipeline_version'], evidence=raw)
                    signature = json.dumps(record, sort_keys=True)
                    record['id'] = hashlib.sha256(signature.encode()).hexdigest()
                    try:
                        db.execute('INSERT INTO blocks VALUES (?,?,?,?,?,?)', (sp, chrom, a, b, record['id'], json.dumps(record)))
                    except sqlite3.IntegrityError as error:
                        raise ValueError(f'Duplicate structural record: {src["id"]}:{number}') from error
                    inventory[sp+':'+cls] += 1
            db.commit()
        selectors = {}
        report = dict(schema_version=VERSION, dataset_version=cfg['dataset_version'], synthetic=manifest['synthetic'],
                      checks=['reference alphabet and lengths', 'interval boundaries and conversions', 'duplicates',
                              'chunk membership', 'profile union reconciliation', 'explicit status partitions', 'unclassified versus structure and gap exclusions'], chromosomes=[], warnings=warnings)
        for species in manifest['species']:
            sp = species['id']
            for chrom in species['chromosomes']:
                ch, n = chrom['id'], chrom['length']
                rows = [json.loads(x[0]) for x in db.execute('SELECT record FROM blocks WHERE species=? AND chrom=? ORDER BY start,end,id', (sp, ch))]
                status = sorted((r['start'],r['end']) for r in rows if r['role']=='status')
                if status:
                    last = 0
                    for a,b in status:
                        if a!=last:
                            raise ValueError('Status intervals must partition the entire chromosome without overlaps')
                        last=b
                    if last!=n:
                        raise ValueError('Status partition incomplete')
                else:
                    warnings.append(f'{sp}:{ch}: no analysis-status mask; displayed as not analyzed, never unclassified')
                # Carry N runs over sequence chunk boundaries without inventing block breaks.
                n_start=None
                n_runs=[]
                for i in range(math.ceil(n/CHUNK)):
                    sequence = (root/f'{sp}/{ch}/sequence/{i}.txt').read_text()
                    for m in re.finditer('N+|[^N]+', sequence):
                        a,b=i*CHUNK+m.start(),i*CHUNK+m.end()
                        if sequence[m.start()]=='N':
                            if n_start is None:n_start=a
                        elif n_start is not None:
                            n_runs.append((n_start,a));n_start=None
                if n_start is not None:n_runs.append((n_start,n))
                for a,b in n_runs:
                    rows.append(dict(id=f'unknown:{sp}:{ch}:{a}', species=sp, chromosome=ch,start=a,end=b,
                                     structural_class='unknown_sequence',role='gap',subclass=None,family=None,
                                     method='reference N run; not a verified physical gap',source_dataset=sp+':reference',pipeline_version=VERSION,
                                     evidence={},orientation='.',confidence=None,label='',relationships=''))
                excluded=union((r['start'],r['end']) for r in rows if r['role'] in ('structure','gap'))
                unresolved=sorted((r['start'],r['end']) for r in rows if r['role']=='status' and r['structural_class']=='unclassified')
                i=0
                for a,b in unresolved:
                    while i<len(excluded) and excluded[i][1]<=a:i+=1
                    if i<len(excluded) and excluded[i][0]<b:
                        raise ValueError('Unclassified interval overlaps a structure or assembly gap')
                rows.sort(key=lambda r:(r['start'],r['end'],r['id']))
                by_selector = defaultdict(list)
                chunks = defaultdict(list)
                for r in rows:
                    for i in range(r['start']//CHUNK, (r['end']-1)//CHUNK+1):
                        chunks[i].append(r)
                    labels = [('class', r['structural_class'])]
                    if r.get('subclass'): labels.append(('subclass', r['structural_class']+'/'+r['subclass']))
                    if r.get('family'): labels.append(('family', r['family']))
                    if r['role']=='structure': labels.append(('total', 'classified'))
                    for kind,label in labels:
                        sid=hashlib.sha256((kind+':'+label).encode()).hexdigest()[:16]
                        selectors[sid]=dict(kind=kind,label=label,role=r['role'])
                        by_selector[sid].append(r)
                    for term in set([r.get('label',''),r.get('family') or '',r['structural_class']]):
                        if term:
                            key=hashlib.sha256(term.lower().encode()).hexdigest()[:2]
                            search[key].append(dict(term=term,id=r['id'],species=sp,chromosome=ch,start=r['start'],end=r['end']))
                for i, rr in chunks.items():
                    write(root/f'{sp}/{ch}/blocks/{i}.json',rr)
                chrom['has_status_mask']=bool(status)
                chrom['block_chunks']=sorted(chunks)
                chrom['selectors']=sorted(by_selector)
                chrom['statistics']={}
                for sid, rr in by_selector.items():
                    bp=sum(b-a for a,b in union((r['start'],r['end']) for r in rr))
                    chrom['statistics'][sid]=dict(union_bp=bp, blocks=len(rr))
                    for w in WINDOWS:
                        bins=profile(rr,n,w)
                        if sum(b['covered_bp'] for b in bins)!=bp or sum(b['count'] for b in bins)!=len(rr):
                            raise ValueError('Profile reconciliation failed')
                        for t in range(0,len(bins),TILE):
                            write(root/f'{sp}/{ch}/profiles/{sid}/{w}/{t//TILE}.json',bins[t:t+TILE])
                # Supplementary GC uses callable-base denominator and raw counts for exact rebinning.
                gc=[]
                cached_sequence={}
                for a in range(0,n,1000):
                    b=min(n,a+1000)
                    first,last=a//CHUNK,(b-1)//CHUNK
                    for i in range(first,last+1):
                        if i not in cached_sequence:cached_sequence[i]=(root/f'{sp}/{ch}/sequence/{i}.txt').read_text()
                    seq=''.join(cached_sequence[i] for i in range(first,last+1))[a-first*CHUNK:b-first*CHUNK]
                    cached_sequence={i:v for i,v in cached_sequence.items() if i>=last}
                    gc.append((sum(seq.count(x) for x in 'GC'),sum(seq.count(x) for x in 'ACGT')))
                for w in WINDOWS:
                    bins=[]
                    for j in range(0,len(gc),w//1000):
                        g=sum(x[0] for x in gc[j:j+w//1000]);d=sum(x[1] for x in gc[j:j+w//1000])
                        bins.append(dict(start=j*1000,end=min(n,j*1000+w),gc=100*g/d if d else None,gc_bp=g,callable_bp=d))
                    for t in range(0,len(bins),TILE):
                        write(root/f'{sp}/{ch}/profiles/gc/{w}/{t//TILE}.json',bins[t:t+TILE])
                # Explicit authority assertions are scoped by selector kind and raw label.
                for expected in cfg.get('expected_coverage',[]):
                    if expected['species']==sp and expected['chromosome']==ch:
                        sid=hashlib.sha256((expected['kind']+':'+expected['label']).encode()).hexdigest()[:16]
                        actual=chrom['statistics'].get(sid,{}).get('union_bp',0)
                        if actual!=expected['union_bp']:
                            raise ValueError(f'Authoritative coverage discrepancy: {sp}:{ch}: {actual} != {expected["union_bp"]}')
                report['chromosomes'].append(dict(species=sp,chromosome=ch,length=n,records=len(rows),status_mask=bool(status),statistics=chrom['statistics']))
        manifest['selectors']=selectors
        manifest['search_shards']=sorted(search)
        for key, rr in search.items():
            # Small bounded pages avoid loading entire family catalogs during lookup.
            rr=sorted(rr,key=lambda r:(r['term'].lower(),r['species'],r['chromosome'],r['start']))
            manifest.setdefault('search_pages',{})[key]=math.ceil(len(rr)/256)
            for i in range(0,len(rr),256): write(root/f'search/{key}/{i//256}.json',rr[i:i+256])
        report['inventory']=dict(inventory)
        report['authority']='supplied assertions passed' if cfg.get('expected_coverage') else 'NOT VERIFIED: no authoritative coverage assertions supplied'
        write(root/'build-config.json',cfg)
        write(root/'validation.json',report)
        write(root/'manifest.json',manifest)
        (root/'LICENSE.txt').write_text(cfg['license']+'\n'+cfg['attribution']+'\n')
        files=sorted(p for p in root.rglob('*') if p.is_file())
        (root/'SHA256SUMS').write_text(''.join(f'{digest(p)}  {p.relative_to(root).as_posix()}\n' for p in files))
        db.close()
        shutil.move(str(root),str(output))
    return manifest


def package(data, destination):
    """STORE permits bounded offline random access without browser ZIP libraries."""
    data=Path(data);destination=Path(destination)
    destination.parent.mkdir(parents=True,exist_ok=True)
    if destination.exists():raise ValueError('Archive output exists; choose a new version filename')
    if not (data/'manifest.json').exists(): raise ValueError('Missing manifest')
    browser=Path(__file__).resolve().parents[1]/'browser'
    docs=Path(__file__).resolve().parents[1]/'docs'
    entries={}
    for directory,prefix in ((browser,'browser'),(data,'browser/data'),(docs,'docs')):
        for p in sorted(directory.rglob('*')):
            if p.is_file() and not (directory==browser and p.relative_to(browser).parts[0]=='data'):
                entries[prefix+'/'+p.relative_to(directory).as_posix()]=p
    entries['README.md']=Path(__file__).resolve().parents[1]/'README.md'
    entries['APPLICATION_LICENSE.txt']=Path(__file__).resolve().parents[1]/'LICENSE'
    manifest=json.loads((data/'manifest.json').read_text());reserve=max(0 if manifest.get('synthetic') else 5*1024**3,int(manifest.get('resource_reserve_bytes',0)))
    if manifest.get('subset') is False and not manifest.get('synthetic'):
        proof_path=data/'validation.json'
        if not proof_path.is_file():raise ValueError('Full map needs independent validation; run prepare_release.py with its report')
        proof=json.loads(proof_path.read_text())
        config_sha=hashlib.sha256(json.dumps(json.loads((data/'build-config.json').read_text()),ensure_ascii=True,separators=(',',':'),sort_keys=True,allow_nan=False).encode()).hexdigest()
        if proof.get('config_sha256')!=config_sha:raise ValueError('Full validation configuration fingerprint mismatch')
        if not proof.get('passed') or not proof.get('against_sources') or proof.get('manifest_sha256')!=digest(data/'manifest.json') or proof.get('source_hashes')!=manifest.get('source_hashes'):raise ValueError('Matching full independent validation is required before packaging')
    import importlib.util
    spec=importlib.util.spec_from_file_location('package_resources',Path(__file__).with_name('resource_guard.py'));resources=importlib.util.module_from_spec(spec);spec.loader.exec_module(resources)
    owned=sum(p.stat().st_blocks*512 for p in data.rglob('*'))
    guard=resources.Guard(destination.parent,reserve,min(15*1024**3,manifest.get('resource_additional_budget_bytes',15*1024**3)),owned)
    if any(p.suffix in ('.sqlite','.sqlite3','.db') or p.name.endswith(('-wal','-journal','-shm')) for p in data.rglob('*') if p.is_file()):raise ValueError('Research databases must not be published in browser packages')
    payload=sum(p.stat().st_size for p in entries.values())+len(entries)*512
    guard.check(payload)
    limit=min(2_000_000_000,int(manifest.get('distribution_limit_bytes',2_000_000_000)))
    if payload>limit:raise ValueError('Distributable ZIP estimate exceeds the 2 GB limit; scientific data have not been filtered')
    needed=reserve+payload+64*1024**2
    if shutil.disk_usage(destination.parent).free<needed:raise ValueError('Insufficient free space for archive plus 64 MiB headroom')
    with tempfile.TemporaryDirectory(prefix='map-package-',dir=destination.parent) as temporary:
        archive=Path(temporary)/'release.zip'
        with zipfile.ZipFile(archive,'w',compression=zipfile.ZIP_STORED,allowZip64=True) as z:
            sums=[]
            for name,p in sorted(entries.items()):
                guard.check(p.stat().st_size)
                info=zipfile.ZipInfo(name,date_time=(2020,1,1,0,0,0));info.external_attr=0o644<<16
                info.file_size=p.stat().st_size
                with p.open('rb') as source,z.open(info,'w') as target:
                    shutil.copyfileobj(source,target,length=1024*1024)
                sums.append(f'{digest(p)}  {name}\n')
            checksum_info=zipfile.ZipInfo('SHA256SUMS',date_time=(2020,1,1,0,0,0));checksum_info.external_attr=0o644<<16
            z.writestr(checksum_info,''.join(sums))
        if archive.stat().st_size>limit:raise ValueError('Distributable ZIP exceeds the 2 GB limit')
        shutil.move(str(archive),str(destination))


def main():
    p=argparse.ArgumentParser(description=__doc__)
    sub=p.add_subparsers(dest='command',required=True)
    b=sub.add_parser('build');b.add_argument('config',type=Path);b.add_argument('output',type=Path)
    z=sub.add_parser('package');z.add_argument('data',type=Path);z.add_argument('zip',type=Path)
    args=p.parse_args()
    if args.command=='build': build(args.config,args.output)
    else: package(args.data,args.zip)

if __name__=='__main__': main()
