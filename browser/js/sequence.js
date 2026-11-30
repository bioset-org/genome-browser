/* Native UCSC twoBit random access. Physical byte parts are the sole DNA copy. */
'use strict';
window.GenomeSequence=(()=>{
 const complement={A:'T',C:'G',G:'C',T:'A',R:'Y',Y:'R',S:'S',W:'W',K:'M',M:'K',B:'V',V:'B',D:'H',H:'D',N:'N'};
 function reverseComplement(s){return Array.from(s).reverse().map(c=>{const v=complement[c.toUpperCase()];if(!v)throw Error('Unknown nucleotide '+c);return c===c.toLowerCase()?v.toLowerCase():v;}).join('');}
 class TwoBit {
  constructor(source,descriptor){this.source=source;this.d=descriptor;this.checked=false;this.records=new Set();}
  async initialize(signal){const h=new DataView((await this.range(0,16,signal)).buffer);this.little=h.getUint32(0,false)!==0x1a412743;if(h.getUint32(0,this.little)!==0x1a412743||h.getUint32(4,this.little)!==0)throw Error('Unsupported UCSC twoBit header');const n=h.getUint32(8,this.little),raw=await this.range(16,16+this.d.index_bytes,signal),v=new DataView(raw.buffer);let at=0;this.index=new Map();for(let i=0;i<n;i++){const len=v.getUint8(at++),name=new TextDecoder().decode(raw.slice(at,at+len));at+=len;this.index.set(name,v.getUint32(at,this.little));at+=4;}this.checked=true;}
  async record(s,signal){if(this.records.has(s.name))return;const offset=this.index.get(s.name);if(offset===undefined)throw Error('Sequence absent from UCSC index');const v=new DataView((await this.range(offset,offset+8,signal)).buffer),n=v.getUint32(4,this.little),maskAt=offset+8+n*8,mask=new DataView((await this.range(maskAt,maskAt+4,signal)).buffer).getUint32(0,this.little);if(v.getUint32(0,this.little)!==s.length||n!==s.n.count||mask!==s.mask.count||maskAt+4+mask*8+4!==s.packed_offset)throw Error('twoBit record/lookup mismatch');this.records.add(s.name);}
  async range(a,b,signal){
   if(a<0||b<a||b>this.d.size)throw Error('twoBit byte bounds');
   if(this.d.path)return new Uint8Array(await this.source.bytes(this.d.path,a,b,signal));
   const parts=[];let length=0;
   while(a<b){const i=Math.floor(a/this.d.part_size),offset=a%this.d.part_size,n=Math.min(b-a,this.d.part_size-offset);const value=await this.source.bytes(`${this.d.parts}/${String(i).padStart(5,'0')}.part`,offset,offset+n,signal);if(value.byteLength!==n)throw Error('Truncated reference byte part');parts.push(new Uint8Array(value));length+=n;a+=n;}
   const result=new Uint8Array(length);let at=0;for(const part of parts){result.set(part,at);at+=part.length;}return result;
  }
  async masks(meta,a,b,signal){
   if(!meta.count)return [];
   let page=0;while(page+1<meta.pages.length&&meta.pages[page+1][0]<=a)page++;
   const first=meta.pages[page][1];let last=Math.min(meta.count,first+256);
   while(last<meta.count&&meta.pages[Math.floor(last/256)][0]<b)last=Math.min(meta.count,last+256);
   const starts=new DataView((await this.range(meta.starts+first*4,meta.starts+last*4,signal)).buffer),sizes=new DataView((await this.range(meta.sizes+first*4,meta.sizes+last*4,signal)).buffer),result=[];
   for(let i=0;i<last-first;i++){const x=starts.getUint32(i*4,this.little),n=sizes.getUint32(i*4,this.little);if(x<b&&x+n>a)result.push([x,n]);}return result;
  }
  async read(ch,a,b,signal,strand='+'){
   if(!Number.isInteger(a)||!Number.isInteger(b)||a<0||a>b)throw Error('Sequence bounds');
   if(!this.checked)await this.initialize(signal);
   const segments=Object.values(this.d.sequences).filter(s=>s.chromosome===ch&&s.start<b&&s.end>a).sort((x,y)=>x.start-y.start);
   let cursor=a,sequence='';
   for(const s of segments){await this.record(s,signal);if(s.start>cursor)throw Error('Sequence outside measured subset; no missing DNA is fabricated');const x=cursor-s.start,y=Math.min(b,s.end)-s.start;
    const raw=await this.range(s.packed_offset+Math.floor(x/4),s.packed_offset+Math.ceil(y/4),signal),bases=[];
    for(let j=x;j<y;j++)bases.push('TCAG'[(raw[Math.floor(j/4)-Math.floor(x/4)]>>(6-2*(j%4)))&3]);
    for(const [start,n] of await this.masks(s.n,x,y,signal))for(let j=Math.max(x,start);j<Math.min(y,start+n);j++)bases[j-x]='N';
    for(const chunk of s.iupac_chunks||[]){if(chunk.first>=y||chunk.end<=x)continue;const value=await this.source.bytes(chunk.path,undefined,undefined,signal),v=new DataView(value),n=v.getUint32(0,true);for(let i=0;i<n;i++){const start=v.getUint32(4+i*4,true),length=v.getUint32(4+n*4+i*4,true),c=String.fromCharCode(v.getUint8(4+n*8+i));for(let j=Math.max(x,start);j<Math.min(y,start+length);j++)bases[j-x]=c;}}
    for(const [start,n] of await this.masks(s.mask,x,y,signal))for(let j=Math.max(x,start);j<Math.min(y,start+n);j++)bases[j-x]=bases[j-x].toLowerCase();
    sequence+=bases.join('');cursor=s.start+y;if(cursor===b)break;
   }
   if(cursor!==b)throw Error('Sequence unavailable outside measured reference segments');return strand==='-'?reverseComplement(sequence):sequence;
  }
 }
 return {TwoBit,reverseComplement};
})();
