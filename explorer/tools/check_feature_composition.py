#!/usr/bin/env python3
"""Independent, read-only annotation-strand composition check (not app counting code)."""
import argparse,collections,gzip,hashlib,json,time
from pathlib import Path
from urllib.parse import unquote
NUCLEAR=['NC_003070.9','NC_003071.7','NC_003074.8','NC_003075.7','NC_003076.8']
EXPECTED={'A':28.96,'T':31.97,'G':20.59,'C':18.48}
def text(path):return gzip.open(path,'rt') if str(path).endswith('.gz') else open(path)
def digest(path):
 h=hashlib.sha256()
 with open(path,'rb')as stream:
  for b in iter(lambda:stream.read(1024*1024),b''):h.update(b)
 return h.hexdigest()
def census(counts,total,unknown=0,objects=0):
 canonical=sum(counts.values());return dict(bases=dict(counts),total_bp=total,canonical_bp=canonical,ambiguous_bp=total-canonical,unknown_orientation_objects=unknown,objects=objects,percent_canonical={base:100*counts[base]/canonical if canonical else None for base in 'ACGT'})
def counts(sequence,a,b,strand):
 v=collections.Counter({base:sequence[a:b].count(ord(base))for base in 'ACGT'})
 return collections.Counter({base:v[{'A':'T','T':'A','C':'G','G':'C'}[base]]for base in 'ACGT'})if strand=='-'else v

def check(fasta,gff,output,study_gff=None):
 start=time.monotonic();features=collections.defaultdict(dict);lengths={};rows=0
 selected=[]
 with text(gff)as stream:
  for line,raw in enumerate(stream,1):
   if raw.startswith('##sequence-region '):
    _,ref,a,b=raw.split();lengths[ref]=int(b)
   if raw.startswith('#'):continue
   v=raw.rstrip('\n').split('\t')
   if len(v)!=9 or v[0]not in NUCLEAR or v[2]not in ['gene','pseudogene']:continue
   attrs={k:unquote(val)for k,val in(p.split('=',1)for p in v[8].split(';')if'='in p)};a,b=int(v[3])-1,int(v[4]);assert 0<=a<b<=lengths[v[0]],(line,raw)
   key=(v[2],attrs['ID']);e=features[v[0]].setdefault(key,dict(id=attrs['ID'],category=v[2],strand=v[6],segments=[],lines=[]));e['segments'].append((a,b));e['lines'].append(line);assert e['strand']==v[6],'Mixed orientation: '+attrs['ID'];rows+=1;selected.append(raw)
 if study_gff:
  with gzip.open(study_gff,'wt')as out:
   out.write('##gff-version 3\n')
   for ref in NUCLEAR:out.write(f'##sequence-region {ref} 1 {lengths[ref]}\n')
   out.writelines(selected)
 selected.clear();by_reference={}
 def process(ref,sequence):
  if ref not in NUCLEAR:return
  assert len(sequence)==lengths[ref];sequence=bytes(sequence).upper();result={}
  for label,types in [('genes_only',{'gene'}),('genes_and_pseudogenes',{'gene','pseudogene'})]:
   objects=[e for e in features[ref].values()if e['category']in types];oriented=collections.Counter({b:0 for b in 'ACGT'});reference=oriented.copy();total=0;unknown=0;events=collections.defaultdict(lambda:[0,0,0])
   for e in objects:
    if e['strand']not in ['+','-']:unknown+=1
    for a,b in e['segments']:
     slot=0 if e['strand']=='+'else 1 if e['strand']=='-'else 2;events[a][slot]+=1;events[b][slot]-=1
     if slot==2:continue
     total+=b-a;oriented.update(counts(sequence,a,b,e['strand']));reference.update(counts(sequence,a,b,'+'))
   result[label+'_objects']=census(oriented,total,unknown,len(objects));result[label+'_reference_objects']=census(reference,total,unknown,len(objects))
   union=collections.Counter({b:0 for b in 'ACGT'});span=0;conflict=0;active=[0,0,0];previous=0
   for position,event in sorted(events.items()):
    size=position-previous
    if (active[0]or active[1])and(active[2]or(active[0]and active[1])):conflict+=size
    elif active[0]or active[1]:span+=size;union.update(counts(sequence,previous,position,'-'if active[1]else'+'))
    active=[x+y for x,y in zip(active,event)];previous=position
   result[label+'_oriented_union']=dict(census(union,span,unknown,len(objects)),orientation_conflict_bp=conflict)
  by_reference[ref]=result
 with text(fasta)as stream:
  ref=None;sequence=bytearray()
  for raw in stream:
   if raw.startswith('>'):
    if ref:process(ref,sequence)
    ref=raw[1:].split()[0];sequence=bytearray()
   elif ref in NUCLEAR:sequence.extend(''.join(raw.split()).encode())
  if ref:process(ref,sequence)
 pooled={}
 for name in next(iter(by_reference.values())):
  entries=[by_reference[r][name]for r in NUCLEAR];bases=collections.Counter({b:0 for b in 'ACGT'})
  for e in entries:bases.update(e['bases'])
  pooled[name]=census(bases,sum(e['total_bp']for e in entries),sum(e['unknown_orientation_objects']for e in entries),sum(e['objects']for e in entries))
  pooled[name]['orientation_conflict_bp']=sum(e.get('orientation_conflict_bp',0)for e in entries)
  pooled[name]['monograph_difference_percentage_points']={b:pooled[name]['percent_canonical'][b]-EXPECTED[b]for b in 'ACGT'}
 report=dict(assembly='GCF_000001735.4_TAIR10.1',references=NUCLEAR,inputs={p.name:dict(bytes=p.stat().st_size,sha256=digest(p))for p in [fasta,gff]},population='Full original genomic gene/pseudogene segments on five nuclear chromosomes; no transcripts duplicated, no CDS-only substitution',canonical_denominator='A+C+G+T; ambiguous bases reported separately',source_feature_records=rows,monograph_percent=EXPECTED,by_reference=by_reference,pooled=pooled,elapsed_seconds=time.monotonic()-start,method='Independent Python byte counts and strand-complement mapping; union orientation from event sweep; not WASM',monograph_equivalence_limit='Gene+pseudogene category inclusion and genomic-span scope matched. Exact historical annotation release, gene list, overlap weighting and denominator are not supplied; equality of populations cannot be assumed.')
 output.write_text(json.dumps(report,indent=2)+'\n');print(json.dumps(report['pooled'],indent=2))
if __name__=='__main__':
 p=argparse.ArgumentParser(description=__doc__);p.add_argument('--fasta',required=True,type=Path);p.add_argument('--gff',required=True,type=Path);p.add_argument('--output',required=True,type=Path);p.add_argument('--write-study-gff',type=Path);a=p.parse_args();check(a.fasta,a.gff,a.output,a.write_study_gff)
