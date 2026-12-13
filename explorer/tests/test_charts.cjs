"use strict";
const assert=require("node:assert/strict");
require("../js/charts.js");
require("../js/common.js");
require("../js/sample-spectrum.js");
require("../js/spectrum-order.js");

const sizes=Array.from({length:10000},(_,i)=>({length:1+(i*233)%995}));
sizes.push({length:140000});
for(const log of [true,false]){
  for(const [lo,hi] of [[1,140000],[21,310],[1,1]]){
    const bins=KMCharts.histogram(sizes,lo,hi,37,log);
    let next=lo;
    for(const {a,b,count} of bins){
      assert.equal(a,next);
      assert.equal(count,sizes.filter(o=>o.length>=a&&o.length<=b).length);
      next=b+1;
    }
    assert.equal(next,hi+1);
  }
}
(async()=>{
  const n=4096;
  const counts=Array.from({length:n},(_,i)=>i%137===0?2**33+i:i%53===0?131072:i%4===0?0:(i*17)%111);
  const job={m:{HEAPU8:new Uint8Array(BigUint64Array.from(counts,BigInt).buffer)},countsPtr:0};
  job.m.HEAPU64=new BigUint64Array(job.m.HEAPU8.buffer);
  const metadata={k:6,possible:n,starts:counts.reduce((a,b)=>a+b),detected:counts.filter(Boolean).length};
  Explorer.liveSpectrum=()=>({job,metadata});
  for(const order of ["ascending","descending","least","top"]){
    const sorted=counts.map((v,i)=>i).filter(i=>!["least","top"].includes(order)||counts[i])
      .sort((a,b)=>(["top","descending"].includes(order)?-1:1)*(counts[a]-counts[b])||a-b);
    for(const offset of [0,13,55,1200,sorted.length-22]){
      const rows=await Explorer.spectrumSlice({order,offset,limit:50},{signal:new AbortController().signal});
      assert.deepEqual(rows.map(r=>Explorer.code(r[0])),sorted.slice(offset,offset+50));
      for(const [s,c,f] of rows){
        assert.equal(counts[Explorer.code(s)],c);
        assert.equal(f,c/metadata.starts);
      }
    }
  }
  console.log("Exact sorted slices, ties, 64-bit counts, endpoints and linear/log histograms passed");
})().catch(e=>{console.error(e);process.exitCode=1});
