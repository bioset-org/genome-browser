/* Shared profile semantics, axis labels and conservative category presets. */
'use strict';
window.GenomeProfiles=(()=>{
 const metrics={coverage:{label:'Coverage',unit:'%',title:'Coverage (%)'},count:{label:'Count',unit:'elements / window',title:'Count (elements / window)'},frequency:{label:'Frequency',unit:'elements / Mb',title:'Frequency (elements / Mb)'},mean_length:{label:'Mean length',unit:'bp',title:'Mean length (bp)'}};
 function capability(m,sid,sp){
  const s=m.selectors[sid];if(!s)return {countable:false,reason:'Category unavailable'};
  const bio=m.biological_profiles;
  if(bio?.policies[sid]&&bio.profiles[sid]?.[sp])return {countable:true,...bio.policies[sid]};
  if(s.kind==='total')return {countable:false,reason:'Union of overlapping categories; no single biological counting unit'};
  const members=(s.members||[]).map(v=>m.tracks[v.track]).filter(t=>!sp||t.species===sp);
  if(members.some(t=>t.source?.final_overlay))return {countable:false,reason:'Authoritative final overlay union; runs are not biological counting units'};
  if(members.some(t=>t.source?.format==='sqlite'&&!t.countable))return {countable:false,reason:'Catalog object footprints and envelopes are descriptive. Use final_evidence for accepted coverage; biological counts are not asserted.'};
  if(members.some(t=>!t.countable))return {countable:false,reason:'Coverage-only flags, merged evidence or union intervals; not original elements'};
  if(s.role==='annotation'||members.some(t=>t.role==='annotation'))return {countable:false,reason:'Biological counting requires the annotation-profile update (identity and multipart audit)'};
  if(m.schema_version!=='2.0.0'&&s.counting_unit!=='source records')return {countable:false,reason:'No verified original-element counting unit in this package'};
  if(m.schema_version==='2.0.0'&&!members.length)return {countable:false,reason:'Category absent for this species'};
  return {countable:true,unit:members.some(t=>t.role==='evidence')||(!members.length&&s.role==='evidence')?'candidate evidence records':'original structural elements',reason:''};
 }
 function normalize(rows,a,b,w,length,cap,gc=false){
  const bins=new Map(rows.map(r=>[r.start,r])),out=[];
  for(let start=Math.floor(a/w)*w;start<b;start+=w){
   const end=Math.min(length,start+w),r=bins.get(start);
   if(gc){out.push(r||{start,end,gc:null,gc_bp:null,callable_bp:null});continue;}
   const valid=r&&r.coverage!==null&&r.coverage!==undefined;
   const count=valid&&cap.countable&&Number.isFinite(r.count)?r.count:null;
   out.push({...r,start,end,coverage:valid?r.coverage:null,covered_bp:valid?r.covered_bp??null:null,count,frequency:count===null?null:count*1e6/(end-start),mean_length:count>0?r.mean_length??null:null});
  }return out;
 }
 const number=n=>n===null||n===undefined?'NA':new Intl.NumberFormat('en-US',{maximumFractionDigits:3}).format(n);
 function ticks(a,b,width,measure){
  // Test actual endpoint/center-aligned bounding boxes, including long coordinates.
  for(let intervals=Math.max(1,Math.min(6,Math.floor(b-a)));intervals>=1;intervals--){
   const seen=new Set(),out=[];let previous=-Infinity,ok=true;
   for(let i=0;i<=intervals;i++){
    const value=Math.round(a+(b-a)*i/intervals);if(seen.has(value))continue;seen.add(value);
    const fraction=(value-a)/(b-a),size=measure(value.toLocaleString('en-US')),left=fraction*width-(i===0?0:i===intervals?size:size/2);
    if(left<previous+12)ok=false;previous=left+size;out.push({value,fraction});
   }if(ok)return out;
  }return [{value:Math.round(a),fraction:0}];
 }

 const presets={
  genes:{label:'Gene distribution',matches:s=>s.kind==='class'&&['gene','pseudogene'].includes(s.label.toLowerCase()),metric:'count'},
  structure:{label:'Gene structure',matches:s=>s.kind==='class'&&['exon','intron','cds','utr'].includes(s.label.toLowerCase()),metric:'coverage'},
  repeats:{label:'Repeat distribution',matches:s=>s.kind==='class'&&['te','repeatmasker','periodic','periodic_monomer'].includes(s.label.toLowerCase()),metric:'coverage'},
  organization:{label:'Structural organization',matches:s=>s.kind==='class'&&s.role==='structure'&&['periodic','draft_homology','periodic_monomer'].includes(s.label.toLowerCase()),metric:'coverage'}
 };
 return {metrics,capability,normalize,number,ticks,presets};
})();
