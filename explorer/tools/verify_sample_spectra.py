"""Independent NumPy check of all dense bins from benchmark_samples.py."""
import gzip
import hashlib
import json
import sys
from pathlib import Path

import numpy as np

fasta, gff, report = sys.argv[1:]
records = {}
with gzip.open(fasta, "rb") as stream:
    for line in stream:
        if line.startswith(b">"):
            key = line[1:].split()[0]
            records[key] = bytearray()
        else:
            records[key].extend(line.strip().upper())
nuclear = [records[key] for key in (
    b"NC_003070.9", b"NC_003071.7", b"NC_003074.8", b"NC_003075.7", b"NC_003076.8"
)]
genes = []
with gzip.open(gff, "rb") as stream:
    for line in stream:
        fields = line.split(b"\t")
        if len(fields) != 9 or fields[2] != b"gene" or not any(records[fields[0]] is r for r in nuclear):
            continue
        gene = records[fields[0]][int(fields[3])-1:int(fields[4])]
        assert fields[6] in (b"+", b"-")
        if fields[6] == b"-":
            gene = gene[::-1].translate(bytes.maketrans(b"ACGT", b"TGCA"))
        genes.append(gene)
assert len(genes) == 33056
runs = json.loads(Path(report).read_text())
lookup = np.full(256, 4, dtype=np.uint8)
lookup[list(b"ACGT")] = np.arange(4)
for kind, elements in (("sequences", nuclear), ("genes", genes)):
    # Sentinel positions model independent elements in this oracle only.
    bases = lookup[np.frombuffer(b"N".join(elements), dtype=np.uint8)]
    tests = {r["k"]: r for r in runs if r["kind"] == kind}
    assert set(tests) == {1, 2, 4, 6, 8, 10, 12}
    for k, row in tests.items():
        counts = np.zeros(4**k, dtype="<u8")
        for i in range(0, len(bases)-k+1, 16_000_000):
            size = min(16_000_000, len(bases)-k+1-i)
            valid = np.ones(size, dtype=bool)
            codes = np.zeros(size, dtype=np.uint32)
            for shift in range(k):
                symbols = bases[i+shift:i+shift+size]
                valid &= symbols < 4
                codes *= 4
                codes += symbols
            hits = np.bincount(codes[valid])
            counts[:len(hits)] += hits.astype("<u8")
        assert int(counts.sum()) == row["starts"], (kind, k)
        assert np.count_nonzero(counts) == row["detected"]
        assert hashlib.sha256(counts).hexdigest() == row["sha256"], (kind, k)
        print(kind, k, "all bins match", flush=True)
