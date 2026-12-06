/* Lazy scientific identities, relationship pages and direct family evidence. */
'use strict';
window.GenomeCatalog={
 async catalogWords(locator,signal){const c=this.manifest.scientific_catalog,[part,offset,size]=locator,p=c.parts[part];if(!p||offset<0||size<=0||offset+size>p.size||p.size>1024*1024)throw Error('Invalid scientific catalog slice');const raw=await this.binary(p.path,signal,[offset,offset+size]);return new Uint32Array(raw.buffer,raw.byteOffset,raw.byteLength/4);},
 async catalogIndex(index,key,signal){signal?.throwIfAborted();const c=this.manifest.scientific_catalog;if(!c)return null;const shard=await KmerData.hashShard(new TextEncoder().encode(index==='object_index'&&c.object_index_casefold?key.toLowerCase():key));for(const locator of c[index][shard]||[]){const words=await this.catalogWords(locator,signal);for(let i=0;i<words.length;i+=2)if(await this.value('labels',words[i],signal)===key)return this.value('values',words[i+1],signal);}return null;},
 async *catalogObjectPostings(term,signal){
  const c=this.manifest.scientific_catalog,key=term.toLowerCase(),shard=await KmerData.hashShard(new TextEncoder().encode(key));
  for(const locator of c.object_index[shard]||[]){
   const words=await this.catalogWords(locator,signal);
   for(let i=0;i<words.length;i+=2){
    if(String(await this.value('labels',words[i],signal)).toLowerCase()!==key)continue;
    const object=await this.value('values',words[i+1],signal);
    for(const [ti,ci,row] of object.locators||[]){const track=this.manifest.tracks[ti],sp=this.manifest.species.find(s=>s.id===track.species);yield {track,ch:sp.chromosomes[ci].id,row};}
   }
  }
 },
 async scientificIdentifiers(record,signal){const ids=await this.catalogIndex('alias_index',record.id,signal);return ids?Promise.all(ids.map(id=>this.value('labels',id,signal))):[];},
 async catalogObject(identity,signal){
  const data=await this.catalogIndex('object_index',identity,signal);if(!data)throw Error('Scientific object is not exported in this measured package');
  let location;
  if(data.locators?.length){const [track,ci,row]=data.locators[0],t=this.manifest.tracks[track],sp=this.manifest.species.find(s=>s.id===t.species),ch=sp.chromosomes[ci].id;location=await this.locate({track:t,ch,row},signal);}
  else{const [si,ci,start,end,strand]=data.location,s=this.manifest.species[si];location={species:s.id,chromosome:s.chromosomes[ci].id,start,end,orientation:['.','+','-','?'][strand],context_only:true};}
  const fields={};for(const key of ['id','kind','label','source','strand'])fields[key]=await this.value('labels',data[key],signal);
  return {...location,...fields,scientific_id:identity,orientation:fields.strand,attributes:await this.value('values',data.attributes,signal),families:await Promise.all(data.families.map(id=>this.value('labels',id,signal))),family_membership_status:data.family_membership_status,relationship_status:data.relations===null?'context only; relationships not exported':'available',_catalog:data};
 },
 async catalogPage(locators,cursor,width,signal){signal?.throwIfAborted();if(locators===null||locators===undefined)return {rows:[],next:null,status:'not exported'};const page=Math.floor(cursor/4096),offset=cursor%4096;if(page>=locators.length)return {rows:[],next:null,status:'available'};const words=await this.catalogWords(locators[page],signal),count=words.length/width,end=Math.min(count,offset+50),rows=[];for(let i=offset;i<end;i++)rows.push(Array.from(words.slice(i*width,(i+1)*width)));return {rows,next:end<count?page*4096+end:page+1<locators.length?(page+1)*4096:null,status:'available'};},
 async catalogRelations(identity,cursor=0,signal){const object=await this.catalogObject(identity,signal),page=await this.catalogPage(object._catalog.relations,cursor,1,signal),rows=[];for(const [number] of page.rows){const edge=await this.value('values',number,signal),r={};for(const key of ['id','object_a','object_b','kind','orientation','source'])r[key]=await this.value('labels',edge[key],signal);r.attributes=await this.value('values',edge.attributes,signal);rows.push(r);}return {...page,rows};},
 async catalogFamily(identity,signal){const data=await this.catalogIndex('family_index',identity,signal);if(!data)throw Error('Family metadata unavailable in this measured package');const fields={};for(const key of ['id','namespace','label'])fields[key]=await this.value('labels',data[key],signal);return {...fields,attributes:await this.value('values',data.attributes,signal),details:data.details===null?null:await this.value('values',data.details,signal),membership_status:data.membership_status,library_status:data.library_status===undefined?null:await this.value('values',data.library_status,signal),library_references:data.library_references===undefined?null:await this.value('values',data.library_references,signal)};},
 async catalogFamilyMembers(identity,cursor=0,signal){const family=await this.catalogFamily(identity,signal),page=await this.catalogPage(family.details?.members??null,cursor,2,signal);return {...page,rows:await Promise.all(page.rows.map(async([object,role])=>({object_id:await this.value('labels',object,signal),role:await this.value('labels',role,signal)})))};},
 async catalogFamilyAlignments(identity,cursor=0,signal){const family=await this.catalogFamily(identity,signal);if(family.details?.alignment_count===null)return {rows:[],next:null,status:'alignment evidence table unavailable'};const page=await this.catalogPage(family.details?.alignment_pages??null,cursor,1,signal);return {...page,rows:await Promise.all(page.rows.map(([number])=>this.value('values',number,signal)))};}
};
