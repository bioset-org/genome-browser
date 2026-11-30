#!/usr/bin/env python3
"""Generate artificial ATH/ALY-shaped test inputs, never research observations."""
import argparse
import csv
import json
import random
from pathlib import Path


def generate(out):
    out=Path(out);out.mkdir(parents=True,exist_ok=True)
    rng=random.Random(81)
    cfg=dict(dataset_version='synthetic-1',synthetic=True,license='CC0-1.0 (synthetic fixture only)',
             attribution='Artificial test sequences and intervals; not Arabidopsis observations.',species=[])
    for sp,count in [('ATH',2),('ALY',2)]:
        with (out/f'{sp}.fa').open('w') as f, (out/f'{sp}.tsv').open('w') as t, (out/f'{sp}-status.tsv').open('w') as st:
            w=csv.writer(t,delimiter='\t');w.writerow(['chromosome','start','end','structural_class','subclass','family','label','orientation','confidence'])
            s=csv.writer(st,delimiter='\t');s.writerow(['chromosome','start','end','structural_class'])
            for k in range(1,count+1):
                ch=f'chr{k}';length=240000+k*31000
                sequence=''.join(rng.choices('ACGT',k=length));sequence=sequence[:65530]+'N'*20+sequence[65550:]
                f.write(f'>{ch}\n');f.writelines(sequence[a:a+80]+'\n' for a in range(0,length,80))
                s.writerow([ch,0,length//2,'analyzed']);s.writerow([ch,length//2,3*length//4,'not_analyzed']);s.writerow([ch,3*length//4,length,'missing_data'])
                for j in range(120):
                    a=rng.randrange(length-12000);b=a+rng.randrange(60,9000)
                    w.writerow([ch,a,b,['periodic','homology','candidate_alignment'][j%3],['short','long'][j%2],f'F{j%7:03}',f'test_block_{sp}_{k}_{j}',rng.choice('+-'),0.8])
                # Cross-chunk, overlapping, nested and one-base records.
                for a,b,label in [(65520,65620,'boundary'),(65540,65560,'nested'),(0,1,'first_base')]:
                    w.writerow([ch,a,b,'periodic','short','F000',label,'+',1])
        with (out/f'{sp}-genes.gff3').open('w') as f:
            f.write('##gff-version 3\n')
            for k in range(1,count+1):
                for j in range(16):
                    a=1000+j*12000
                    f.write(f'chr{k}\ttest\tgene\t{a+1}\t{a+3000}\t.\t+\t.\tID=TEST_{sp}_{k}_{j}\n')
                    for x,y in [(a,a+500),(a+2000,a+3000)]:
                        f.write(f'chr{k}\ttest\texon\t{x+1}\t{y}\t.\t+\t.\tParent=TEST_{sp}_{k}_{j}\n')
                        f.write(f'chr{k}\ttest\tCDS\t{x+1}\t{y}\t.\t+\t0\tParent=TEST_{sp}_{k}_{j}\n')
                    f.write(f'chr{k}\ttest\tintron\t{a+501}\t{a+2000}\t.\t+\t.\tParent=TEST_{sp}_{k}_{j}\n')
        def source(name,path,role,fmt='tsv'):
            return dict(id=name,path=path,role=role,format=fmt,coordinates='1-based-inclusive' if fmt=='gff3' else '0-based-half-open',method='synthetic fixture',pipeline_version='fixture-1')
        cfg['species'].append(dict(id=sp,name='Arabidopsis '+('thaliana' if sp=='ATH' else 'lyrata'),assembly='SYNTHETIC — NOT A REFERENCE',fasta=f'{sp}.fa',
                                  sources=[source('fixture',f'{sp}.tsv','structure'),source('status',f'{sp}-status.tsv','status'),source('genes',f'{sp}-genes.gff3','annotation','gff3')]))
    (out/'config.json').write_text(json.dumps(cfg,indent=2)+'\n')

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('output');generate(p.parse_args().output)
