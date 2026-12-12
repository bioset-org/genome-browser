#!/usr/bin/env python3
"""Create clearly synthetic, interleaved, attribute-rich annotation fixtures outside Git."""
import argparse,gzip
from pathlib import Path
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',type=Path,required=True);p.add_argument('--features',type=int,default=120000);p.add_argument('--note-width',type=int,default=2000);a=p.parse_args()
root=Path(__file__).resolve().parents[2]
if a.output.resolve().is_relative_to(root):p.error('Keep generated fixtures outside Git')
a.output.mkdir(parents=True,exist_ok=True)
length=max(100000,((a.features+4)//5)*3+10)
with gzip.open(a.output/'genome.fa.gz','wt',compresslevel=1) as f:
 for i in range(5):
  f.write(f'>synthetic{i} artificial DNA\n')
  for start in range(0,length,65536):f.write(('ACGT'*16384)[:min(65536,length-start)])
  f.write('\n')
with gzip.open(a.output/'annotation.gff3.gz','wt',compresslevel=1) as f:
 f.write('##gff-version 3\n')
 for i in range(a.features):
  start=(i//5)*3+1;f.write(f'synthetic{i%5}\tsynthetic\texon\t{start}\t{start+1}\t.\t+\t.\tID=e{i};Note='+('preserved_attribute_'*((a.note_width+19)//20))[:a.note_width]+'\n')
print(a.output.resolve())
