/* Local, dependency-free access to the same indexed package in every mode. */
'use strict';
window.KmerData = (() => {
  const decoder = new TextDecoder();
  function safe(path) {
    if (!path || path.includes('..') || path.startsWith('/') || path.includes('\\')) throw Error('Unsafe package path');
    return path;
  }
  async function hashShard(bytes) {
    if (globalThis.crypto?.subtle) {
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
      return hash[0].toString(16).padStart(2,'0');
    }
    // SHA-256 fallback keeps identifier search working on plain HTTP origins.
    const k=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
    const h=[0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
    const padded=new Uint8Array(Math.ceil((bytes.length+9)/64)*64);padded.set(bytes);padded[bytes.length]=128;
    const view=new DataView(padded.buffer);view.setUint32(padded.length-4,bytes.length*8,false);
    const rotate=(v,n)=>(v>>>n)|(v<<(32-n)),w=new Int32Array(64);
    for(let offset=0;offset<padded.length;offset+=64){
      for(let i=0;i<16;i++)w[i]=view.getInt32(offset+i*4,false);
      for(let i=16;i<64;i++){const x=w[i-15],y=w[i-2],s0=rotate(x,7)^rotate(x,18)^(x>>>3),s1=rotate(y,17)^rotate(y,19)^(y>>>10);w[i]=(w[i-16]+s0+w[i-7]+s1)|0;}
      let [a,b,c,d,e,f,g,j]=h;
      for(let i=0;i<64;i++){const s1=rotate(e,6)^rotate(e,11)^rotate(e,25),choice=(e&f)^(~e&g),t1=(j+s1+choice+k[i]+w[i])|0,s0=rotate(a,2)^rotate(a,13)^rotate(a,22),majority=(a&b)^(a&c)^(b&c),t2=(s0+majority)|0;j=g;g=f;f=e;e=(d+t1)|0;d=c;c=b;b=a;a=(t1+t2)|0;}
      [a,b,c,d,e,f,g,j].forEach((v,i)=>{h[i]=(h[i]+v)|0;});
    }
    return ((h[0]>>>24)&255).toString(16).padStart(2,'0');
  }
  class HTTPSource {
    constructor(base) {
      this.base = new URL(base.endsWith('/') ? base : base + '/', location.href);
      if (!/^https?:$/.test(this.base.protocol)) throw Error('For file:// use Open package ZIP or Open folder.');
    }
    async bytes(path,a,b,signal) {
      this.rangeCache??=new Map();
      if(a!==undefined&&this.rangeCache.has(path))return this.rangeCache.get(path).slice(a,b).buffer;
      const response=await fetch(new URL(safe(path),this.base),{signal,headers:a===undefined?{}:{Range:`bytes=${a}-${b-1}`}});
      if(!response.ok)throw Error(`Missing binary file ${path}: ${response.status}`);
      const limit=a===undefined?32*1024*1024:response.status===206?b-a:1024*1024;
      if(response.status===206&&a!==undefined&&!String(response.headers.get('Content-Range')).startsWith(`bytes ${a}-${b-1}/`))throw Error('Invalid HTTP Content-Range');
      const parts=[];let n=0;const reader=response.body.getReader();
      try{for(;;){const {done,value}=await reader.read();if(done)break;n+=value.length;if(n>limit)throw Error('Binary response exceeded bounded read limit');parts.push(value);}}finally{await reader.cancel();}
      const bytes=new Uint8Array(n);let at=0;for(const p of parts){bytes.set(p,at);at+=p.length;}
      if(a!==undefined&&response.status!==206){this.rangeCache.set(path,bytes);while(this.rangeCache.size>4)this.rangeCache.delete(this.rangeCache.keys().next().value);return bytes.slice(a,b).buffer;}
      return bytes.buffer;
    }
    async read(path, signal) {
      const response = await fetch(new URL(safe(path), this.base), {signal});
      if (!response.ok) throw Error(`Missing package file: ${path} (${response.status})`);
      return response.text();
    }
  }
  class FolderSource {
    constructor(files) {
      this.files = new Map();
      const all = [...files];
      const manifest = all.filter(f => /(^|\/)manifest\.json$/.test(f.webkitRelativePath || f.name));
      if (manifest.length !== 1) throw Error('Select a data folder containing exactly one manifest.json');
      const name = manifest[0].webkitRelativePath || manifest[0].name;
      const prefix = name.slice(0, -'manifest.json'.length);
      for (const file of all) {
        const p = file.webkitRelativePath || file.name;
        if (p.startsWith(prefix)) this.files.set(p.slice(prefix.length), file);
      }
    }
    async bytes(path,a,b,signal){signal?.throwIfAborted();const file=this.files.get(safe(path));if(!file)throw Error('Missing local binary '+path);const result=await file.slice(a??0,b??file.size).arrayBuffer();signal?.throwIfAborted();return result;}
    async read(path, signal) {
      signal?.throwIfAborted();
      const file = this.files.get(safe(path));
      if (!file) throw Error('Missing package file: ' + path);
      const text = await file.text(); signal?.throwIfAborted(); return text;
    }
  }
  class ZIPSource {
    constructor(file) { this.file = file; this.entries = new Map(); }
    async init() {
      const tailStart = Math.max(0, this.file.size - 65557);
      const tail = new DataView(await this.file.slice(tailStart).arrayBuffer());
      let eocd = -1;
      for (let i = tail.byteLength - 22; i >= 0; i--) {
        if (tail.getUint32(i, true) === 0x06054b50 && i+22+tail.getUint16(i+20,true)===tail.byteLength) {eocd=i;break;}
      }
      if (eocd<0) throw Error('Invalid ZIP central directory');
      if (tail.getUint16(eocd+4,true) || tail.getUint16(eocd+6,true)) throw Error('Multi-disk ZIP unsupported');
      let count = tail.getUint16(eocd+10,true), size = tail.getUint32(eocd+12,true), offset=tail.getUint32(eocd+16,true);
      const integer64=(view,at)=>{const n=Number(view.getBigUint64(at,true));if(!Number.isSafeInteger(n))throw Error('ZIP64 integer exceeds safe file offsets');return n;};
      if(count===65535||size===0xffffffff||offset===0xffffffff){
        if(eocd<20||tail.getUint32(eocd-20,true)!==0x07064b50)throw Error('Missing ZIP64 locator');
        const pos=integer64(tail,eocd-12),record=new DataView(await this.file.slice(pos,pos+56).arrayBuffer());
        if(record.byteLength<56||record.getUint32(0,true)!==0x06064b50||record.getUint32(16,true)||record.getUint32(20,true))throw Error('Invalid ZIP64 directory');
        count=integer64(record,32);size=integer64(record,40);offset=integer64(record,48);
      }
      if(count>1000000||size>128*1024*1024||offset+size>this.file.size)throw Error('Archive index too large; use extracted folder');
      const bytes = new Uint8Array(await this.file.slice(offset,offset+size).arrayBuffer());
      const view = new DataView(bytes.buffer);
      let at=0;
      for(let i=0;i<count;i++) {
        if(at+46>size || view.getUint32(at,true)!==0x02014b50) throw Error('Corrupt ZIP directory');
        const flags=view.getUint16(at+8,true), method=view.getUint16(at+10,true);let compressed=view.getUint32(at+20,true),length=view.getUint32(at+24,true);
        const nl=view.getUint16(at+28,true), el=view.getUint16(at+30,true), cl=view.getUint16(at+32,true);let start=view.getUint32(at+42,true);
        if(at+46+nl+el+cl>size) throw Error('Corrupt ZIP entry');
        if(length===0xffffffff||compressed===0xffffffff||start===0xffffffff){
          let extra=at+46+nl,found=false;
          while(extra+4<=at+46+nl+el){const tag=view.getUint16(extra,true),n=view.getUint16(extra+2,true);if(extra+4+n>at+46+nl+el)throw Error('Corrupt ZIP extra field');if(tag===1){let p=extra+4;const read=()=>{if(p+8>extra+4+n)throw Error('Truncated ZIP64 field');const v=integer64(view,p);p+=8;return v;};if(length===0xffffffff)length=read();if(compressed===0xffffffff)compressed=read();if(start===0xffffffff)start=read();found=true;break;}extra+=4+n;}
          if(!found)throw Error('Missing ZIP64 entry metadata');
        }
        const name=decoder.decode(bytes.slice(at+46,at+46+nl));
        if(!name.endsWith('/')) {
          safe(name);
          if(this.entries.has(name)) throw Error('Duplicate ZIP path');
          this.entries.set(name,{start,length,compressed,method,flags});
        }
        at+=46+nl+el+cl;
      }
      const manifests=[...this.entries.keys()].filter(x=>/(^|\/)manifest\.json$/.test(x));
      if(manifests.length!==1) throw Error('Package must contain exactly one manifest');
      this.prefix=manifests[0].slice(0,-13);
      return this;
    }
    async bytes(path,a,b,signal){
      signal?.throwIfAborted();const e=this.entries.get(this.prefix+safe(path));if(!e||e.method!==0||e.flags&1)throw Error('Use a builder STORE ZIP or an extracted folder');
      const h=new DataView(await this.file.slice(e.start,e.start+30).arrayBuffer());if(h.getUint32(0,true)!==0x04034b50)throw Error('Invalid ZIP local header');
      const offset=e.start+30+h.getUint16(26,true)+h.getUint16(28,true);a??=0;b??=e.length;
      if(a<0||b<a||b>e.length)throw Error('ZIP slice bounds');const result=await this.file.slice(offset+a,offset+b).arrayBuffer();signal?.throwIfAborted();return result;
    }
    async read(path,signal) {
      signal?.throwIfAborted();
      const e=this.entries.get(this.prefix+safe(path));
      if(!e) throw Error('Missing ZIP entry: '+path);
      if(e.method!==0 || e.flags&1 || e.length!==e.compressed) throw Error('Use builder-generated uncompressed ZIP or extract this archive and select its folder');
      if(e.length>32*1024*1024) throw Error('Package chunk exceeds 32 MiB limit');
      const h=new DataView(await this.file.slice(e.start,e.start+30).arrayBuffer());
      if(h.byteLength!==30 || h.getUint32(0,true)!==0x04034b50) throw Error('Invalid ZIP local header');
      const start=e.start+30+h.getUint16(26,true)+h.getUint16(28,true);
      if(start+e.length>this.file.size) throw Error('Truncated ZIP entry');
      const value=await this.file.slice(start,start+e.length).text();signal?.throwIfAborted();return value;
    }
  }
  class Package {
    constructor(source) {this.source=source;this.cache=new Map();this.bytes=0;this.limit=24*1024*1024;}
    async text(path,signal) {
      signal?.throwIfAborted();
      if(this.cache.has(path)) {const v=this.cache.get(path);this.cache.delete(path);this.cache.set(path,v);return v;}
      const v=await this.source.read(path,signal);signal?.throwIfAborted();
      // Four bytes per character conservatively bounds cached strings and parse overhead.
      if(v.length*4<=this.limit) {this.cache.set(path,v);this.bytes+=v.length*4;}
      while(this.bytes>this.limit) {const k=this.cache.keys().next().value;this.bytes-=this.cache.get(k).length*4;this.cache.delete(k);}
      return v;
    }
    async json(path,signal) {return JSON.parse(await this.text(path,signal));}
    async init() {
      this.manifest=await this.json('manifest.json');
      const m=this.manifest;
      if(m.schema_version==='2.0.0')return new window.CompactGenomePackage(this.source,m).init();
      if(!['1.0.0','1.1.0'].includes(m.schema_version) || m.coordinate_system!=='0-based-half-open') throw Error('Unsupported package schema or coordinates');
      if(!Array.isArray(m.species) || !m.species.length || m.chunk_size!==65536 || m.profile_tile_bins!==128) throw Error('Invalid package manifest');
      for(const s of m.species) {
        safe(s.id);if(!s.chromosomes?.length) throw Error('Missing chromosome inventory');
        for(const c of s.chromosomes) {safe(c.id);if(!Number.isSafeInteger(c.length)||c.length<1) throw Error('Invalid chromosome length');}
      }
      return this;
    }
    async blocks(sp,ch,a,b,signal) {
      if(b-a>1000000) throw Error('Zoom to a region of 1 Mb or less for individual blocks');
      const c=this.manifest.species.find(s=>s.id===sp).chromosomes.find(c=>c.id===ch);
      const rows=new Map();
      for(let i=Math.floor(a/65536);i<=Math.floor((b-1)/65536);i++) {
        signal?.throwIfAborted();
        if(!c.block_chunks.includes(i)) continue;
        const pages=c.block_pages?c.block_pages[String(i)]:1;
        for(let p=0;p<pages;p++){const path=c.block_pages?`${sp}/${ch}/blocks/${i}/${p}.json`:`${sp}/${ch}/blocks/${i}.json`;
          for(const r of await this.json(path,signal))if(r.start<b&&r.end>a)rows.set(r.id,r);}
      }
      return [...rows.values()].sort((x,y)=>x.start-y.start||x.end-y.end);
    }
    capabilities(sid,sp){return GenomeProfiles.capability(this.manifest,sid,sp);}
    async profiles(sp,ch,sid,w,a,b,signal){const length=this.manifest.species.find(s=>s.id===sp).chromosomes.find(c=>c.id===ch).length;return GenomeProfiles.normalize(await this.rawProfiles(sp,ch,sid,w,a,b,signal),a,b,w,length,this.capabilities(sid,sp),sid==='gc');}
    async rawProfiles(sp,ch,sid,w,a,b,signal) {
      const c=this.manifest.species.find(s=>s.id===sp).chromosomes.find(c=>c.id===ch);
      if(sid!=='gc'&&!c.selectors.includes(sid)) return [];
      const first=Math.floor(a/w/128),last=Math.floor((b-1)/w/128);
      if(last-first>64) throw Error('Selected window creates too many bins; select Automatic or a larger window');
      let rows=[];
      for(let i=first;i<=last;i++){
        const stored=sid==='gc'||!c.profile_tiles||c.profile_tiles[sid]?.[String(w)]?.includes(i);
        if(stored)rows.push(...await this.json(`${sp}/${ch}/profiles/${sid}/${w}/${i}.json`,signal));
        else {const counting=this.manifest.selectors[sid].counting_unit==='source records';for(let j=i*128;j<Math.min((i+1)*128,Math.ceil(c.length/w));j++)rows.push({start:j*w,end:Math.min(c.length,(j+1)*w),coverage:0,frequency:counting?0:null,mean_length:null,count:0,covered_bp:0});}
      }
      return rows.filter(r=>r.start<b&&r.end>a);
    }
    async sequence(sp,ch,a,b,signal,strand='+') {
      if(b-a>1000000) throw Error('Sequence export is limited to 1 Mb per request');
      const first=Math.floor(a/65536),last=Math.floor((b-1)/65536);let seq='';
      for(let i=first;i<=last;i++) seq+=await this.text(`${sp}/${ch}/sequence/${i}.txt`,signal);
      const result=seq.slice(a-first*65536,b-first*65536);return strand==='-'?GenomeSequence.reverseComplement(result):result;
    }
    async search(term,signal) {
      // Exact identifiers are indexed; no genome-wide interval loading.
      const bytes=new TextEncoder().encode(term.toLowerCase());
      const shard=await hashShard(bytes);let result=[];
      for(let i=0;i<(this.manifest.search_pages[shard]||0);i++) {
        for(const r of await this.json(`search/${shard}/${i}.json`,signal)) if(r.term.toLowerCase()===term.toLowerCase()) result.push(r);
        if(result.length>=200) return {rows:result.slice(0,200),truncated:true};
      }
      return {rows:result,truncated:false};
    }
  }
  return {HTTPSource,FolderSource,ZIPSource,Package,hashShard};
})();
