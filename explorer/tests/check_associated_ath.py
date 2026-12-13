"""Independent TAIR10.1 checker. Arguments: FASTA.gz GFF.gz projection directory."""

from collections import defaultdict, Counter
import sys, gzip, json
from pathlib import Path
from urllib.parse import unquote

fa, gff, folder = sys.argv[1:]
dna = {}
for record in gzip.open(fa, "rt").read().split(">")[1:]:
    header, *lines = record.splitlines()
    dna[header.split()[0]] = "".join(lines).upper()
tx, ex, cds, flags, explicit = {}, defaultdict(set), defaultdict(set), set(), set()
trans = set()
invalid = set()
for line in gzip.open(gff, "rt"):
    if line.startswith("#"):
        continue
    r, _, type_, a, b, _, s, phase, attrs = line.rstrip().split("\t")
    props = dict(pair.split("=", 1) for pair in attrs.split(";") if "=" in pair)
    feat = unquote(props["ID"])
    key = (r, feat, s)
    start, end = int(a) - 1, int(b)
    parents = props.get("Parent", "").split(",")
    if type_ in (
        "mRNA",
        "transcript",
        "ncRNA",
        "lnc_RNA",
        "tRNA",
        "miRNA",
        "primary_transcript",
        "snoRNA",
        "antisense_RNA",
        "snRNA",
        "rRNA",
    ):
        if start >= end:
            invalid.add((r, feat))
            continue
        if "trans-splicing" in props.get("exception", ""):
            trans.add((r, feat))
        tx[key] = start, end
    elif type_.endswith("_UTR"):
        explicit.add((r, type_, s, start, end))
    for parent in parents:
        p = (r, unquote(parent), s)
        if type_ == "exon":
            ex[p].add((start, end))
        if type_ == "CDS":
            cds[p].add((start, end, phase))
        if props.get("partial") == "true" or props.keys() & {
            "exception",
            "start_range",
            "end_range",
        }:
            if type_ == "CDS":
                flags.add(p)
            elif type_ != "exon":
                flags.add(key)
print("Input", len(tx), len(cds), len(explicit))
for kind in ["transcripts", "exons", "introns", "cds", "utr5", "utr3"]:
    expected = set()
    for key, (a, b) in tx.items():
        r, name, s = key
        xs = sorted(ex[key])
        cs = sorted(cds.get(key, ()))
        if (r, name) in trans:
            xs = []
            cs = sorted(
                {part for sign in "+-?" for part in cds.get((r, name, sign), ())}
            )
        if kind == "transcripts":
            expected.add((r, name, s, tuple(xs)))
        if kind == "exons":
            expected.update((r, "", s, (v,)) for v in xs)
        if kind == "introns":
            expected.update(
                (r, "", s, ((x[1], y[0]),)) for x, y in zip(xs, xs[1:]) if x[1] < y[0]
            )
        if cs and kind == "cds":
            expected.add((r, name, s, tuple(cs)))
        if kind.startswith("utr") and cs and key not in flags:
            lo, hi = cs[0][0], cs[-1][1]
            crop = lambda a, b: tuple(
                (max(a, x), min(y, b)) for x, y in xs if x < b and y > a
            )
            if crop(lo, hi) != tuple((x, y) for x, y, _ in cs):
                continue
            u = crop(a, lo) if (kind == "utr5") == (s == "+") else crop(hi, b)
            if u:
                expected.add((r, name, s, u))
    if kind == "exons":
        expected.update(
            (r, "", s, (v,))
            for (r, parent, s), intervals in ex.items()
            for v in intervals
        )
    if kind.startswith("utr"):
        expected.update(
            (r, "", s, ((x, y),))
            for r, t, s, x, y in explicit
            if t.startswith("five") == (kind == "utr5")
        )

    def physical(r, part):
        size = len(dna[r])
        x, y, *phase = part
        if x >= size:
            return [(x - size, y - size, *phase)]
        if y > size:
            return [(x, size), (0, y - size)]
        return [part]

    expected = {
        (r, id_, s, tuple(q for part in parts for q in physical(r, part)))
        for r, id_, s, parts in expected
    }
    actual = set()
    count = Counter()
    tested = Counter()
    for line in (Path(folder) / (kind + ".jsonl")).open():
        r, name, s, parts, parents, phases, evidence = json.loads(line)
        ref = (
            name
            if kind == "transcripts"
            else parents[0] if parents and kind in ["cds", "utr5", "utr3"] else ""
        )
        coords = (
            tuple(tuple(v) for v in parts)
            if not phases
            else tuple((x, y, f) for (x, y), f in zip(parts, phases))
        )
        actual.add((r, ref, s, coords))
        if s in "+-" and parts and tested[s] < 100:
            tested[s] += 1
            seq = "".join(dna[r][x:y] for x, y in parts)
            if s == "-":
                seq = seq.translate(str.maketrans("ACGT", "TGCA"))[::-1]
            count.update(seq[i : i + 2] for i in range(len(seq) - 1))
    spec = json.load((Path(folder) / (kind + ".spec")).open())
    assert all(count[w] == v for w, v, f in spec["rows"]), kind
    print(
        kind,
        len(expected),
        len(actual),
        "missing",
        len(expected - actual),
        "extra",
        len(actual - expected),
        "k2",
        tested,
        spec["metadata"]["starts"],
    )
    assert not actual - expected
    if kind == "exons":
        # The existing resilient importer quarantines this invalid transcript group.
        quarantined = {
            (r, "", s, ((a, b),))
            for (r, parent, s), parts in ex.items()
            if (r, parent) in invalid
            for a, b in parts
        }
        assert expected - actual == quarantined
    else:
        assert not expected - actual
    if kind == "cds":
        full = Counter()
        for r, parent, strand, parts in expected:
            if (r, parent) in trans or strand not in ("+", "-"):
                continue
            seq = "".join(dna[r][a:b] for a, b, _ in parts)
            if strand == "-":
                seq = seq.translate(str.maketrans("ACGT", "TGCA"))[::-1]
            full.update(seq[i : i + 2] for i in range(len(seq) - 1))
        observed = json.load((Path(folder) / "fullCDS31.json").open())
        assert len(observed) == 16
        for line in observed:
            word, number, *_ = line.split("\t")
            assert full[word] == int(number.replace(",", "")), word
        print("Whole CDS feature-strand k2 matched all 16 counts")
    for diff in [expected - actual, actual - expected]:
        if diff:
            print("example", str(next(iter(diff)))[:180])
