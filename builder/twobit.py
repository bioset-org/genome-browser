"""UCSC twoBit v0, big endian, with lossless IUPAC supplements.

The logical standard file is transported in fixed byte parts, not duplicated.
Concatenate the parts to obtain an ordinary UCSC-compatible .2bit file.
"""
from array import array
import hashlib
import json
from pathlib import Path
import re
import shutil
import struct
import tempfile

MAGIC=0x1A412743
PART=1024*1024
VALID=set('ACGTRYSWKMBDHVNacgtryswkmbdhvn')
CODES=bytes.maketrans(b'TCAGtcagNRYSWKMBDHVnryswkmbdhv',bytes([0,1,2,3,0,1,2,3]+[0]*22))


def dump(path,obj):
    Path(path).parent.mkdir(parents=True,exist_ok=True)
    Path(path).write_text(json.dumps(obj,separators=(',',':'),sort_keys=True)+'\n')


def runs_add(starts,sizes,a,b):
    if starts and starts[-1]+sizes[-1]==a:sizes[-1]=b-starts[-1]
    else:starts.append(a);sizes.append(b-a)


def words(file,values):
    for i in range(0,len(values),16384):file.write(struct.pack('>'+str(len(values[i:i+16384]))+'I',*values[i:i+16384]))


def write_segments(fasta,aliases,regions,destination,root,full_lengths=None,guard=None):
    """Stream FASTA once; only chosen segments are encoded, preserving case."""
    destination=Path(destination);root=Path(root);destination.parent.mkdir(parents=True,exist_ok=True)
    entries=[]
    for chrom,intervals in regions.items():
        for a,b in intervals:entries.append((chrom,a,b,chrom if a==0 and (full_lengths or {}).get(chrom)==b else f'{chrom}:{a}-{b}'))
    index_bytes=sum(1+len(name.encode('ascii'))+4 for _,_,_,name in entries)
    offsets={};metadata={};seen=set();gc={};full_stats={}
    with tempfile.TemporaryDirectory(prefix='twobit-',dir=destination.parent) as temporary:
        logical=Path(temporary)/'reference.2bit'
        with logical.open('w+b') as out:
            out.write(struct.pack('>IIII',MAGIC,0,len(entries),0))
            locations={}
            for chrom,a,b,name in entries:
                encoded=name.encode('ascii')
                if len(encoded)>255:raise ValueError('twoBit sequence name exceeds 255 bytes')
                out.write(bytes([len(encoded)]));out.write(encoded);locations[name]=out.tell();out.write(b'\0'*4)
            current=None;position=0;active=None;chosen=[];next_region=0
            def start(chrom,a,b,name):
                return dict(chrom=chrom,start=a,end=b,name=name,packed=open(Path(temporary)/'packed','w+b'),carry=b'',
                            nstart=array('I'),nsize=array('I'),mstart=array('I'),msize=array('I'),
                            istart=array('I'),isize=array('I'),icode=array('B'),hash=hashlib.sha256(),length=0)
            def consume(record,text):
                if set(text)-VALID:raise ValueError('Invalid FASTA alphabet')
                offset=record['length'];record['hash'].update(text.encode('ascii'))
                genome=record['start']+offset
                begin=0
                while begin<len(text):
                    take=min(len(text)-begin,1000-(genome+begin)%1000);chunk=text[begin:begin+take].upper();key=(record['chrom'],(genome+begin)//1000)
                    value=gc.setdefault(key,[0,0]);value[0]+=chunk.count('G')+chunk.count('C');value[1]+=sum(chunk.count(c) for c in 'ACGT');begin+=take
                for m in re.finditer('[^ACGTacgt]+',text):runs_add(record['nstart'],record['nsize'],offset+m.start(),offset+m.end())
                for m in re.finditer('[a-z]+',text):runs_add(record['mstart'],record['msize'],offset+m.start(),offset+m.end())
                for m in re.finditer(r'([RYSWKMBDHV])\1*',text.upper()):
                    a,b=offset+m.start(),offset+m.end();code=ord(m[1])
                    if record['icode'] and record['icode'][-1]==code and record['istart'][-1]+record['isize'][-1]==a:record['isize'][-1]=b-record['istart'][-1]
                    else:record['istart'].append(a);record['isize'].append(b-a);record['icode'].append(code)
                codes=record['carry']+text.encode('ascii').translate(CODES);stop=len(codes)//4*4
                packed=bytearray(stop//4)
                for i in range(0,stop,4):packed[i//4]=(codes[i]<<6)|(codes[i+1]<<4)|(codes[i+2]<<2)|codes[i+3]
                if guard:guard.check(len(packed))
                record['packed'].write(packed);record['carry']=codes[stop:];record['length']+=len(text)
            def finish(record):
                if record['length']!=record['end']-record['start']:raise ValueError('FASTA segment incomplete')
                if record['carry']:
                    value=0
                    for i,c in enumerate(record['carry']):value|=c<<(6-2*i)
                    record['packed'].write(bytes([value]))
                if guard:guard.check((record['length']+3)//4+8*(len(record['nstart'])+len(record['mstart']))+16)
                at=out.tell();out.write(struct.pack('>II',record['length'],len(record['nstart'])))
                ns=out.tell();words(out,record['nstart']);nz=out.tell();words(out,record['nsize'])
                out.write(struct.pack('>I',len(record['mstart'])));ms=out.tell();words(out,record['mstart']);mz=out.tell();words(out,record['msize']);out.write(b'\0'*4)
                packed_offset=out.tell();record['packed'].seek(0);shutil.copyfileobj(record['packed'],out,1024*1024);record['packed'].close()
                info=dict(name=record['name'],chromosome=record['chrom'],start=record['start'],end=record['end'],length=record['length'],record_offset=at,packed_offset=packed_offset,
                          n=dict(starts=ns,sizes=nz,count=len(record['nstart']),pages=[[record['nstart'][j],j] for j in range(0,len(record['nstart']),256)]),
                          mask=dict(starts=ms,sizes=mz,count=len(record['mstart']),pages=[[record['mstart'][j],j] for j in range(0,len(record['mstart']),256)]),sha256=record['hash'].hexdigest())
                if record['istart']:
                    info['iupac_chunks']=[]
                    for j in range(0,len(record['istart']),256):
                        starts=record['istart'][j:j+256];sizes=record['isize'][j:j+256];codes=record['icode'][j:j+256]
                        path=root/'iupac'/destination.name/str(len(metadata))/f'{j//256}.bin';path.parent.mkdir(parents=True,exist_ok=True)
                        if guard:guard.check(4+9*len(starts))
                        with path.open('wb') as f:f.write(struct.pack('<I',len(starts))+struct.pack('<'+str(len(starts))+'I',*starts)+struct.pack('<'+str(len(sizes))+'I',*sizes)+codes)
                        info['iupac_chunks'].append(dict(first=starts[0],end=starts[-1]+sizes[-1],path=str(path.relative_to(root))))
                if record['nstart']:
                    info['unknown_chunks']=[]
                    for j in range(0,len(record['nstart']),256):
                        starts=record['nstart'][j:j+256];sizes=record['nsize'][j:j+256]
                        path=root/'reference-masks'/destination.name/str(len(metadata))/f'{j//256}.bin';path.parent.mkdir(parents=True,exist_ok=True)
                        if guard:guard.check(8*len(starts))
                        with path.open('wb') as f:
                            for a,z in zip(starts,sizes):f.write(struct.pack('<II',a,a+z))
                        info['unknown_chunks'].append(dict(first=starts[0],end=starts[-1]+sizes[-1],path=str(path.relative_to(root))))
                metadata[record['name']]=info;offsets[record['name']]=at;seen.add((record['chrom'],record['start'],record['end']))
            import gzip
            with (gzip.open(fasta,'rt') if str(fasta).endswith('.gz') else open(fasta)) as source:
                for line in source:
                    if line.startswith('>'):
                        if active:finish(active);active=None
                        raw=line[1:].split()[0];current=aliases.get(raw,raw);position=0;full_stats[current]=dict(length=0,n_blocks=0,soft_blocks=0,iupac_blocks=0,last_n=False,last_soft=False,last_iupac=None);chosen=[e for e in entries if e[0]==current];next_region=0
                    else:
                        text=line.strip()
                        if not text:continue
                        if set(text)-VALID:raise ValueError('Invalid FASTA alphabet outside or inside subset')
                        stats=full_stats[current];stats['length']+=len(text)
                        for key,pattern,last_key in [('n_blocks','[^ACGTacgt]+','last_n'),('soft_blocks','[a-z]+','last_soft')]:
                            for match in re.finditer(pattern,text):
                                if match.start()!=0 or not stats[last_key]:stats[key]+=1
                            stats[last_key]=(text[-1] not in 'ACGTacgt') if key=='n_blocks' else text[-1].islower()
                        for match in re.finditer(r'([RYSWKMBDHV])\1*',text.upper()):
                            if match.start()!=0 or stats['last_iupac']!=match[1]:stats['iupac_blocks']+=1
                        stats['last_iupac']=text[-1].upper() if text[-1].upper() in 'RYSWKMBDHV' else None
                        end=position+len(text)
                        while next_region<len(chosen):
                            chrom,a,b,name=chosen[next_region]
                            if a>=end:break
                            if active is None:active=start(chrom,a,b,name)
                            x,y=max(position,a),min(end,b)
                            if x<y:consume(active,text[x-position:y-position])
                            if end>=b:finish(active);active=None;next_region+=1
                            else:break
                        position=end
                if active:finish(active)
            if seen!={(c,a,b) for c,a,b,_ in entries}:raise ValueError('Missing FASTA reference segments')
            for name,at in offsets.items():out.seek(locations[name]);out.write(struct.pack('>I',at))
        if full_lengths is not None and {ch:v['length'] for ch,v in full_stats.items()}!=full_lengths:raise ValueError('Complete FASTA inventory length/identifier mismatch')
        for stats in full_stats.values():
            for k in ('last_n','last_soft','last_iupac'):stats.pop(k)
        size=logical.stat().st_size;destination.mkdir(parents=True,exist_ok=True)
        with logical.open('rb') as f:
            for i in range((size+PART-1)//PART):
                if guard:guard.check(PART)
                (destination/f'{i:05}.part').write_bytes(f.read(PART))
    return dict(format='UCSC twoBit v0',byte_order='big',size=size,part_size=PART,parts=str(destination.relative_to(root)),index_bytes=index_bytes,sequences=metadata,_gc=gc,_full_stats=full_stats)


class Reader:
    def __init__(self,root,descriptor):self.root=Path(root);self.d=descriptor
    def range(self,a,b):
        value=bytearray()
        while a<b:
            part=a//self.d['part_size'];offset=a%self.d['part_size'];size=min(b-a,self.d['part_size']-offset)
            with (self.root/self.d['parts']/f'{part:05}.part').open('rb') as f:f.seek(offset);value.extend(f.read(size))
            a+=size
        return value
    def read(self,name,a,b):
        s=self.d['sequences'][name]
        if not 0<=a<=b<=s['length']:raise ValueError('Sequence bounds')
        packed=self.range(s['packed_offset']+a//4,s['packed_offset']+(b+3)//4)
        sequence=['TCAG'[(packed[(j//4)-(a//4)]>>(6-2*(j%4)))&3] for j in range(a,b)]
        def overlaps(meta):
            if not meta['count']:return []
            page=0
            while page+1<len(meta['pages']) and meta['pages'][page+1][0]<=a:page+=1
            first=meta['pages'][page][1];last=min(meta['count'],first+256)
            while last<meta['count'] and meta['pages'][last//256][0]<b:last=min(meta['count'],last+256)
            starts=struct.unpack('>'+str(last-first)+'I',self.range(meta['starts']+first*4,meta['starts']+last*4))
            sizes=struct.unpack('>'+str(last-first)+'I',self.range(meta['sizes']+first*4,meta['sizes']+last*4))
            return [(x,z) for x,z in zip(starts,sizes) if x<b and x+z>a]
        for x,z in overlaps(s['n']):
            for j in range(max(a,x),min(b,x+z)):sequence[j-a]='N'
        for chunk in s.get('iupac_chunks',[]):
            if chunk['first']>=b or chunk['end']<=a:continue
            raw=(self.root/chunk['path']).read_bytes();n=struct.unpack_from('<I',raw)[0]
            for i in range(n):
                x=struct.unpack_from('<I',raw,4+i*4)[0];z=struct.unpack_from('<I',raw,4+n*4+i*4)[0];symbol=chr(raw[4+n*8+i])
                for j in range(max(a,x),min(b,x+z)):sequence[j-a]=symbol
        for x,z in overlaps(s['mask']):
            for j in range(max(a,x),min(b,x+z)):sequence[j-a]=sequence[j-a].lower()
        return ''.join(sequence)
