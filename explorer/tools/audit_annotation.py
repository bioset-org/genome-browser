#!/usr/bin/env python3
"""Read-only GFF3 identity/coordinate audit; disk-backed grouping, no scientific edits."""
import argparse, collections, gzip, hashlib, json, sqlite3, tempfile
from pathlib import Path
from urllib.parse import unquote


def opened(path):
    return gzip.open(path, 'rt') if str(path).lower().endswith('.gz') else open(path)


def digest(path):
    h = hashlib.sha256()
    with open(path, 'rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            h.update(block)
    return {'bytes': path.stat().st_size, 'sha256': h.hexdigest()}


def audit(fasta, gff, workspace=None):
    lengths = {}
    with opened(fasta) as stream:
        current = None
        for raw in stream:
            if raw.startswith('>'):
                current = raw[1:].split()[0]
                if current in lengths:
                    raise ValueError('Duplicate FASTA record: ' + current)
                lengths[current] = 0
            elif current:
                lengths[current] += len(''.join(raw.split()))
    with tempfile.TemporaryDirectory(prefix='annotation-audit-', dir=workspace) as directory:
        db = sqlite3.connect(str(Path(directory) / 'identities.sqlite'))
        db.execute('pragma journal_mode=off')
        db.execute('pragma cache_size=-8192')
        db.execute('create table features(id text,ref text,strand text,kind text,line integer)')
        types = collections.Counter()
        malformed, coordinates, circular, count, batch = [], [], set(), 0, []
        with opened(gff) as stream:
            for line, raw in enumerate(stream, 1):
                if raw.startswith('##FASTA'):
                    break
                if not raw.strip() or raw.startswith('#'):
                    continue
                count += 1
                fields = raw.rstrip('\n').split('\t')
                try:
                    if len(fields) != 9:
                        raise ValueError('Expected nine fields')
                    ref, _, kind, a, b, _, strand, _, text = fields
                    attrs = {k: unquote(v) for k, v in (p.split('=', 1) for p in text.split(';') if '=' in p)}
                    types[kind] += 1
                    if kind == 'region' and attrs.get('Is_circular') == 'true':
                        circular.add(ref)
                    if attrs.get('ID'):
                        batch.append((attrs['ID'], ref, strand, kind, line))
                    start, end = int(a) - 1, int(b)
                    if ref not in lengths or start < 0 or start >= end or end > lengths[ref]:
                        virtual = ref in circular and 0 <= start < end <= 2 * lengths[ref]
                        coordinates.append(dict(line=line, reference=ref, category=kind, start=start, end=end,
                                                strand=strand, identifier=attrs.get('ID'), parents=attrs.get('Parent'),
                                                classification='documented_circular_virtual_coordinates' if virtual else 'unresolved_coordinates', raw_record=raw.rstrip('\n')))
                    if len(batch) >= 2000:
                        db.executemany('insert into features values(?,?,?,?,?)', batch)
                        batch.clear()
                except (ValueError, KeyError) as error:
                    malformed.append(dict(line=line, message=str(error), raw_record=raw.rstrip('\n')))
        db.executemany('insert into features values(?,?,?,?,?)', batch)
        db.commit()
        db.execute('create index identity_index on features(id)')
        conflicts = [dict(identifier=i, references=n, orientations=s, categories=t)
                     for i, n, s, t in db.execute('select id,count(distinct ref),count(distinct strand),group_concat(distinct kind) from features group by id having count(distinct ref)>1 or count(distinct strand)>1')]
        ids = {r['identifier'] for r in conflicts}
        rows = []
        with opened(gff) as stream:
            for line, raw in enumerate(stream, 1):
                if raw.startswith('##FASTA'):
                    break
                if raw.startswith('#'):
                    continue
                fields = raw.rstrip('\n').split('\t')
                if len(fields) != 9:
                    continue
                attrs = {k: unquote(v) for k, v in (p.split('=', 1) for p in fields[8].split(';') if '=' in p)}
                if attrs.get('ID') in ids:
                    rows.append(dict(line=line, identifier=attrs['ID'], reference=fields[0], category=fields[2],
                                     start=int(fields[3])-1, end=int(fields[4]), strand=fields[6], parents=attrs.get('Parent'), attributes=attrs, raw_record=raw.rstrip('\n')))
        db.close()
    return dict(coordinates='zero-based half-open; raw_record unchanged', files={str(fasta):digest(fasta),str(gff):digest(gff)},
                sequence_lengths=lengths, total_length=sum(lengths.values()), feature_records=count, categories=dict(types),
                old_assertion_conflicts=conflicts, conflicting_rows=rows, coordinate_exceptions=coordinates, malformed=malformed,
                interpretation='Identity/coordinate audit only. Importer dependency decisions and annotation-quality masks must be validated separately.')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--fasta', required=True, type=Path)
    parser.add_argument('--gff', required=True, type=Path)
    parser.add_argument('--workspace', type=Path)
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    result = audit(args.fasta, args.gff, args.workspace)
    args.output.write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps({'report':str(args.output),'records':result['feature_records'],'conflicts':len(result['old_assertion_conflicts']),'coordinate_exceptions':len(result['coordinate_exceptions'])}))
