/* Transport/ABI only. Scientific algorithms live in the C library. */
(function(root){
'use strict';
const fields=['start','end','length','selected','canonical','ambiguous','source_canonical','source_ambiguous'];
function u64(x){if(typeof x==='number'&&!Number.isSafeInteger(x))throw Error('Coordinate must be a safe integer or BigInt');const n=BigInt(x);if(n<0n||n>0xffffffffffffffffn)throw Error('Coordinate outside UInt64');return n;}
function stats(module,p){
 const v=module.HEAPU64,at=p/8,out={};fields.forEach((key,i)=>out[key]=v[at+i].toString());
 out.bases=Array.from(v.subarray(at+8,at+12),String);
 ['source_starts','selected_starts','matches_forward','matches_reverse','source_query_starts','selected_query_starts'].forEach((key,i)=>out[key]=v[at+12+i].toString());return out;
}
function counts(module,p,n,full){
 const values=module.HEAPU64.subarray(p/8,p/8+n);let sum=0n,preview=[];
 if(full)return Array.from(values,String);
 for(let i=0;i<n;i++){const count=values[i];sum+=count;if(count&&preview.length<64)preview.push([i,count.toString()]);}
 return {sum:sum.toString(),nonzero_preview:preview,preview_limit:64};
}
function readResult(module,sp,cp,rp,n,full){const out=stats(module,sp);out.spectrum_size=n;
 const c=counts(module,cp,n,full);if(full){out.counts=c;out.sum=c.reduce((a,b)=>a+BigInt(b),0n).toString();}else Object.assign(out,c);
 if(rp)out.reverse_counts=counts(module,rp,n,full);return out;
}
function normalization(module,result,k,strand=0){
 const ptr=module._malloc(144);if(!ptr)throw Error('Normalization allocation failed');
 try{
  const values=[...fields.map(f=>result[f]),...result.bases,...['source_starts','selected_starts','matches_forward','matches_reverse','source_query_starts','selected_query_starts'].map(f=>result[f])];module.HEAPU64.set(values.map(BigInt),ptr/8);
  const finite=x=>Number.isFinite(x)?x:null,composition={model:'independent bases; selected canonical composition'};
  ['f_A','f_C','f_G','f_T','GC','AT','GC_skew','AT_skew'].forEach((key,i)=>composition[key]=finite(module._kcw_composition(ptr,i)));
  composition.rows=(result.counts||[]).map((c,index)=>{const code=Number(result.word_codes?.[index]??index),row={code,count:c};['frequency_selected','contribution_source','per_kb_selected','iid_probability','observed_expected'].forEach((key,metric)=>row[key]=finite(module._kcw_normalize(BigInt(c),BigInt(code),k,strand,ptr,metric)));return row;});return composition;
 }finally{module._free(ptr);}
}
function withTwoBit(module,spec,budget,consume){
 const {packed,length,unknown=[],soft=[],iupac=[]}=spec;const bytes=packed.length+length+16*(unknown.length+soft.length)+24*iupac.length;
 if(!Number.isSafeInteger(length)||length<0||bytes+16384>budget)throw Error('twoBit decode exceeds buffer budget');
 const allocations=[];const alloc=n=>{const p=module._malloc(Math.max(8,n));if(!p)throw Error('twoBit allocation failed');allocations.push(p);return p;};
 try{const input=alloc(packed.length),output=alloc(length),up=alloc(16*unknown.length),sp=alloc(16*soft.length),ip=alloc(24*iupac.length);module.HEAPU8.set(packed,input);
  for(const [runs,p] of [[unknown,up],[soft,sp]])runs.forEach(([a,b],i)=>module.HEAPU64.set([u64(a),u64(b)],p/8+2*i));
  iupac.forEach(([a,b,symbol],i)=>{module.HEAPU64.set([u64(a),u64(b)],ip/8+3*i);module.HEAPU8[ip+i*24+16]=symbol.charCodeAt(0);});
  const e=module._kcw_decode(input,packed.length,spec.baseOffset??0,length,u64(spec.start??0),up,unknown.length,sp,soft.length,ip,iupac.length,output);if(e)throw Error(`twoBit decode error ${e}`);return consume(output,length);
 }finally{for(const p of allocations)module._free(p);}
}
function prepared(module,pointer,budget){
 if(!pointer)throw Error('Mask allocation/operation failed');let alive=true,users=0;
 const handle={module,get pointer(){if(!alive)throw Error('Mask freed');return pointer;},
  retain(){if(!alive)throw Error('Mask freed');users++;},release(){users--;},
  combine(other,operation){if(other.module!==module||!['|','&','-'].includes(operation))throw Error('Invalid mask operation');return prepared(module,module._kcw_boolean(handle.pointer,other.pointer,operation.charCodeAt(0),budget),budget);},
  complement(start,end){return prepared(module,module._kcw_complement(handle.pointer,u64(start),u64(end),budget),budget);},
  bitset(start,end){if(users)throw Error('Mask in use');const e=module._kcw_bits(handle.pointer,u64(start),u64(end),budget);if(e)throw Error(`Mask bitset error ${e}`);return handle;},
  free(){if(users)throw Error('Mask in use');if(alive){module._kcw_mask_free(pointer);alive=false;}}
 };return handle;
}
function prepareMask(module,intervals,{available=true,memoryLimit=128*1024*1024}={}){
 if(intervals.length*16+1024>memoryLimit)throw Error('Mask input exceeds budget');const ptr=module._malloc(Math.max(16,16*intervals.length));if(!ptr)throw Error('Mask input allocation failed');
 try{for(let i=0;i<intervals.length;i++){const [a,b]=intervals[i].map(u64);if(a>b)throw Error('Reversed interval');module.HEAPU64.set([a,b],ptr/8+2*i);}return prepared(module,module._kcw_mask(ptr,intervals.length,Number(available),memoryLimit-16*intervals.length),memoryLimit);}finally{module._free(ptr);}
}
function create(module,options={}){
 const budget=options.memoryLimit??384*1024*1024,maskPointers=[];
 if(!Number.isSafeInteger(budget)||budget<16384||budget>448*1024*1024)throw Error('Invalid memory limit');
 const a=u64(options.start??0),b=u64(options.end),w=u64(options.window??0),step=u64(options.step??0);
 if(a>b||(!w!==!step)||!Number.isInteger(options.k??2)||(options.k??2)<0||(options.k??2)>12||![0,1,2,3].includes(options.strand??0))throw Error('Invalid analysis configuration');let ptr=0,buffer=0,capacity=0,alive=true,position=a;
 function check(e){if(e)throw Error(`Kmeromics Core error ${e}`);}
 function mask(intervals,available=true){
  if(intervals===null||intervals===undefined)return 0;
  if(intervals.length*16+1024>budget)throw Error('Mask input exceeds memory budget');
  const input=module._malloc(Math.max(16,intervals.length*16));if(!input)throw Error('Mask allocation failed');
  try{const v=module.HEAPU64;for(let i=0;i<intervals.length;i++){const [a,b]=intervals[i].map(u64);if(a<0n||b<a||b>0xffffffffffffffffn)throw Error('Invalid mask interval');v[input/8+2*i]=a;v[input/8+2*i+1]=b;}
   const m=module._kcw_mask(input,intervals.length,Number(available),budget-Math.max(16,intervals.length*16));if(!m)throw Error('Mask allocation failed');maskPointers.push(m);return m;
  }finally{module._free(input);}
 }
 try{
  const borrowed=options.preparedMask;if(borrowed&&borrowed.module!==module)throw Error('Prepared mask belongs to another module');let selected=borrowed?borrowed.pointer:mask(options.include,options.annotationAvailable!==false);
  if(options.exclude?.length){if(!selected)selected=mask([[options.start??0,options.end]]);const excluded=mask(options.exclude),combined=module._kcw_boolean(selected,excluded,'-'.charCodeAt(0),budget);if(!combined)throw Error('Mask difference failed');maskPointers.push(combined);selected=combined;}
  for(const m of [...maskPointers])if(m!==selected){module._kcw_mask_free(m);maskPointers.splice(maskPointers.indexOf(m),1);}
  if(selected&&!options.preparedMask&&options.maskRepresentation==='bits')check(module._kcw_bits(selected,a,b,budget));
  const query=new TextEncoder().encode(options.query||''),qp=module._malloc(query.length+1);if(!qp)throw Error('Query allocation failed');module.HEAPU8.set(query,qp);module.HEAPU8[qp+query.length]=0;
  const words=options.words||[],wp=words.length?module._malloc(words.length*8):0;if(words.length&&!wp){module._free(qp);throw Error('Word allocation failed');}if(wp)module.HEAPU64.set(words.map(u64),wp/8);
  try{ptr=module._kcw_create(a,b,options.k??2,options.strand??0,selected,query.length?qp:0,Number(options.bothStrands!==false),w,step,budget,wp,words.length);}finally{module._free(qp);if(wp)module._free(wp);}
  if(!ptr)throw Error(`Kmeromics Core create error ${module._kcw_error()}`);
  options.preparedMask?.retain();
  module.onMatch=(a,b,orientation)=>{const t=performance.now();try{options.onMatch?.({type:'match',start:a.toString(),end:b.toString(),orientation});}finally{options.onResultCost?.(performance.now()-t);}};
  let windowCount=0;module.onWindow=p=>{options.onWindowVisit?.();if(!options.onWindow||windowCount++>=(options.windowPreviewLimit??Infinity))return;const h=module.HEAPU32;const t=performance.now();try{options.onWindow({...readResult(module,h[p/4],h[p/4+1],h[p/4+2],h[p/4+3],!!options.full),...(words.length?{word_codes:words.map(String)}:{}),type:'window'});}finally{options.onResultCost?.(performance.now()-t);}};
 }catch(error){for(const m of maskPointers)module._kcw_mask_free(m);throw error;}
 return {
  feed(bytes,codes=false){if(!alive)throw Error('Job freed');if(bytes.length+module._kcw_memory(ptr)+16384>budget)throw Error('Input plus job exceeds memory budget');
   if(bytes.length>capacity){if(buffer)module._free(buffer);buffer=module._malloc(bytes.length);capacity=bytes.length;if(!buffer)throw Error('Input allocation failed');}module.HEAPU8.set(bytes,buffer);check(module[codes?'_kcw_feed_codes':'_kcw_feed'](ptr,buffer,bytes.length));position+=BigInt(bytes.length);},
  feedTwoBit(spec){if(!alive)throw Error('Job freed');if(buffer){module._free(buffer);buffer=capacity=0;}if(u64(spec.start??0)!==position)throw Error('twoBit block coordinate differs from job position');return withTwoBit(module,spec,budget-module._kcw_memory(ptr), (p,n)=>{check(module._kcw_feed(ptr,p,n));position+=BigInt(n);});},
  break(){module._kcw_break(ptr);},cancel(){module._kcw_cancel(ptr);},
  finish(){check(module._kcw_finish(ptr));return this.result();},
  result(){const t=performance.now();try{return {...readResult(module,module._kcw_stats(ptr),module._kcw_counts(ptr),module._kcw_reverse(ptr),module._kcw_size(ptr),!!options.full),...(options.words?.length?{word_codes:options.words.map(String)}:{}),type:'result',core_memory_bytes:module._kcw_memory(ptr),wasm_heap_bytes:module.HEAPU8.byteLength};}finally{options.onResultCost?.(performance.now()-t);}},
  free(){if(alive){alive=false;module._kcw_free(ptr);options.preparedMask?.release();if(buffer)module._free(buffer);for(const m of maskPointers)module._kcw_mask_free(m);module.onWindow=module.onMatch=null;}}
 };
}
root.KmeromicsAdapter={create,normalization,stats,readResult,withTwoBit,prepareMask};
if(typeof module!=='undefined'&&module.exports)module.exports=root.KmeromicsAdapter;
})(typeof globalThis!=='undefined'?globalThis:this);
