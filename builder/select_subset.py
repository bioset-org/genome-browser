#!/usr/bin/env python3
"""Choose storage benchmark windows from actual annotations, without discovery."""
import argparse
from array import array
import json
from pathlib import Path
import compact


def choose(config,width=100000):
    config=Path(config).resolve();cfg=json.loads(config.read_text());regions=compact.subset_regions(cfg,width)
    for s in cfg['species']:
        sp=s['id'];lengths=s['expected_chromosome_lengths'];primary=set(s['analyzed_chromosomes']);bins={ch:{key:array('I',[0])*((lengths[ch]+width-1)//width) for key in ('gene','repeat','unresolved')} for ch in primary}
        with compact.base.opened((config.parent/s['status_partition']['path']).resolve()) as f:
            for row in compact.base.tsv_rows(f,s['status_partition']['path']):
                if row['species']!=sp:continue
                ch=s['aliases'].get(row['chromosome'],row['chromosome']);a,b=int(row['start']),int(row['end'])
                if ch not in primary:continue
                flags=dict(gene=int(row.get('gene',0)),repeat=int(row.get('repeatmasker',0)),unresolved=int(not(int(row['known']) or int(row['independent']))))
                for i in range(a//width,(b-1)//width+1):
                    length=min(b,(i+1)*width)-max(a,i*width)
                    for key,flag in flags.items():bins[ch][key][i]+=length*flag
        for ch,metrics in bins.items():
            n=lengths[ch]
            for values in metrics.values():
                i=max(range(len(values)),key=lambda j:values[j]);a=min(i*width,max(0,n-width));regions[sp][ch].append((a,min(n,a+width)))
        sources=[src for src in s['sources'] if src['id']=='reference-features']
        if sources:
            src=sources[0];largest={}
            with compact.base.opened((config.parent/src['path']).resolve()) as f:
                for row in compact.base.tsv_rows(f,src['path']):
                    if row.get('species')!=sp:continue
                    ch=s['aliases'].get(row['chromosome'],row['chromosome'])
                    if ch in primary:
                        score=len(row.get('attributes',''))
                        if score>largest.get(ch,(-1,0))[0]:largest[ch]=(score,int(row['start']))
            for ch,(_,position) in largest.items():
                a=max(0,min(lengths[ch]-width,(position-width//2)//1000*1000));regions[sp][ch].append((a,min(lengths[ch],a+width)))
        regions[sp]={ch:compact.union(intervals) for ch,intervals in regions[sp].items()}
    return regions

if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('config',type=Path);p.add_argument('--output',type=Path,required=True);p.add_argument('--width',type=int,default=100000);a=p.parse_args();compact.write(a.output,choose(a.config,a.width))
