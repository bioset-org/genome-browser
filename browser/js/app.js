'use strict';
(() => {
  const $=s=>document.querySelector(s), fmt=n=>Math.round(n).toLocaleString('en-US');
  const state={data:null,panels:[],selected:new Set(),hidden:new Set(),active:null,metric:'coverage',window:'auto',layout:'overlay',tracks:[],sourceGeneration:0};
  const palette=['#267f68','#7960a4','#c78339','#427dab','#a75070','#838a30'];
  function color(label){let h=0;for(const c of label)h=(h*31+c.charCodeAt(0))|0;return palette[(h>>>0)%palette.length];}
  function el(tag,text,cls){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;}
  function button(text,handler){const b=el('button',text);b.type='button';b.onclick=handler;return b;}
  function select(options,value,handler){const s=el('select');for(const [v,t] of options){const o=el('option',t);o.value=v;s.append(o);}s.value=value;s.onchange=()=>handler(s.value);return s;}
  function notice(message,warning=false){const node=$('#notice');node.hidden=!message;if(!message){node.textContent='';return;}if(state.data?.manifest.subset&&!message.includes('SUBSET'))message='PARTIAL MEASURED SUBSET · '+message;if(state.data?.manifest.synthetic&&!message.includes('SYNTHETIC'))message='SYNTHETIC TEST DATA · '+message;$('#notice').textContent=message;$('#notice').classList.toggle('warning',warning||Boolean(state.data?.manifest.synthetic));}
  function failed(error){if(error.name!=='AbortError')notice(error.message,true);}
  function activate(p){state.active=p;for(const panel of state.panels)panel.root.classList.toggle('active',panel===p);$('#export-note').textContent=`Active: ${p.sp} · ${p.ch}`;}
  function safeTSV(v){const s=typeof v==='object'?JSON.stringify(v):String(v??'');return s.replace(/[\t\r\n]/g,' ');}
  function download(name,content,type){const url=URL.createObjectURL(content instanceof Blob?content:new Blob([content],{type}));const a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),2000);}
  function registerTrack(def){if(state.tracks.some(t=>t.id===def.id))throw Error('Duplicate track');state.tracks.push({...def,visible:def.visible!==false});}
  // Track renderers receive the shared viewport, intervals, scale and drawing context.
  registerTrack({id:'classes',label:'Structural classes',role:'structure',field:'structural_class'});
  registerTrack({id:'subclasses',label:'Structural subclasses',role:'structure',field:'subclass',visible:false});
  registerTrack({id:'families',label:'Structural families',role:'structure',field:'family',visible:false});
  registerTrack({id:'evidence',label:'Evidence overlays',role:'evidence',excludeClasses:['final_evidence','final_residual'],field:'structural_class'});
  registerTrack({id:'status',label:'Analysis / unclassified',role:'status',field:'structural_class'});
  registerTrack({id:'genes',label:'Reference genes',classes:['gene','pseudogene'],field:'label'});
  registerTrack({id:'exons',label:'Exons',classes:['exon','exon_raw'],field:'structural_class'});
  registerTrack({id:'cds',label:'CDS',classes:['cds'],field:'structural_class'});
  registerTrack({id:'introns',label:'Introns',classes:['intron'],field:'structural_class'});
  registerTrack({id:'reference-repeats',label:'Reference repeat annotations',role:'annotation',excludeClasses:['gene','pseudogene','mrna','exon','exon_raw','cds','intron','ncrna','utr'],field:'structural_class'});
  registerTrack({id:'gc',label:'GC · supplementary',kind:'gc',visible:false});
  registerTrack({id:'gaps',label:'Gaps / unknown bases',role:'gap',field:'structural_class'});
  for(const [id,label,classes] of [['final-evidence','Final evidence coverage',['final_evidence']],['final-residual','Final residual',['final_residual']],['protein-homology','Protein homology objects',['protein_homology']],['organelle-homology','Organelle alignment envelopes',['organelle_alignment_span']],['single-anchor','Single-anchor recovery objects',['single_anchor_query','single_anchor_target']],['inverted-repeats','Inverted repeat arms',['inverted_arm']],['rfam','Rfam model hits',['rfam_hit']]])registerTrack({id,label,classes,field:'structural_class',visible:false});
  registerTrack({id:'noncanonical',label:'Potential noncanonical DNA motifs',accept:r=>r.structural_class.startsWith('potential_'),field:'structural_class',visible:false});
  registerTrack({id:'sequence',label:'Reference nucleotides',kind:'sequence'});
  window.Kmeromics={registerTrack(def){registerTrack(def);trackControls();refresh();},state};
  function trackControls(){const node=$('#tracks');node.replaceChildren();state.tracks.forEach((t,i)=>{
    const row=el('div',undefined,'track-option'),check=el('input');check.type='checkbox';check.checked=t.visible;check.setAttribute('aria-label',t.label);check.onchange=()=>{t.visible=check.checked;refresh();};row.append(check,el('span',t.label));
    for(const [label,delta] of [['↑',-1],['↓',1]]){const b=button(label,()=>{const j=i+delta;if(j<0||j>=state.tracks.length)return;[state.tracks[i],state.tracks[j]]=[state.tracks[j],state.tracks[i]];trackControls();refresh();});b.setAttribute('aria-label',`Move ${t.label} ${delta<0?'up':'down'}`);row.append(b);}node.append(row);
  });}
  function legend(){const node=$('#legend');node.replaceChildren();if(!state.data)return;
    const entries=Object.entries(state.data.manifest.selectors).filter(([,v])=>v.kind===$('#category').value&&v.label.toLowerCase().includes($('#category-filter').value.toLowerCase()));
    for(const [id,v] of entries.slice(0,250)) {const label=el('label'),c=el('input');c.type='checkbox';c.checked=state.selected.has(id);c.onchange=()=>{if(c.checked&&state.selected.size>=6){c.checked=false;notice('Select at most six curves at once.');return;}c.checked?state.selected.add(id):state.selected.delete(id);state.hidden.delete(id);$('#preset').value='custom';refresh();};const sw=el('span',undefined,'swatch');sw.style.background=color(v.label);label.append(c,sw,el('span',v.label));node.append(label);}
    if(entries.length>250)node.append(el('p','Filter to show additional categories.','hint'));
  }
  function refresh(){for(const p of state.panels)p.request();}
  let worker=null,workerURL=null,job=0;
  const jobs=new Map();
  try {workerURL=URL.createObjectURL(new Blob([window.KmerWorkerSource],{type:'text/javascript'}));worker=new Worker(workerURL);worker.onmessage=({data})=>{const resolve=jobs.get(data.id);if(resolve){jobs.delete(data.id);resolve(data);}};worker.onerror=()=>{for(const resolve of jobs.values())resolve({lanes:{},count:0});jobs.clear();worker.terminate();worker=null;};}catch(error){worker=null;}
  async function lanes(rows){if(worker){const id=++job;return new Promise(resolve=>{jobs.set(id,resolve);worker.postMessage({id,rows:rows.map(r=>({id:r.id,start:r.start,end:r.end}))});});}const ends=[],result={};for(const r of rows){let i=ends.findIndex(e=>e<=r.start);if(i<0)i=ends.length;ends[i]=r.end;result[r.id]=i;}return {lanes:result,count:ends.length};}
  class Panel {
    constructor(sp){this.sp=sp;this.ch=state.data.manifest.species.find(s=>s.id===sp).chromosomes[0].id;this.a=0;this.b=this.chrom.length;this.token=0;this.hit=[];this.rows=[];this.profiles=[];this.controller=null;this.timer=null;
      this.root=el('section',undefined,'genome-panel');this.root.onpointerdown=()=>activate(this);
      this.head=el('div',undefined,'panel-head');this.root.append(this.head);this.makeHead();
      this.mini=el('canvas',undefined,'minimap');this.mini.setAttribute('aria-label','Chromosome minimap; click to navigate');this.root.append(this.mini);
      const controls=el('div',undefined,'panel-controls');controls.append(button('+',()=>this.zoom(.5)),button('−',()=>this.zoom(2)),button('Pan left',()=>this.move(-(this.b-this.a)*.4)),button('Pan right',()=>this.move((this.b-this.a)*.4)),button('Reset',()=>this.navigate(0,this.chrom.length)));
      if(state.panels.length)controls.append(button('Match relative position',()=>{const other=state.panels.find(p=>p!==this);if(other){this.navigate(other.a/other.chrom.length*this.chrom.length,other.b/other.chrom.length*this.chrom.length);notice('Relative position aligned for visual comparison only; no orthology or synteny is implied.');}}));
      this.range=el('span');controls.append(this.range);this.root.append(controls);
      this.profileLegend=el('div',undefined,'profile-legend');this.profileLegend.setAttribute('aria-label','Profile legend');this.root.append(this.profileLegend);
      this.canvas=el('canvas',undefined,'plot');this.canvas.tabIndex=0;this.canvas.setAttribute('aria-label','Genome tracks; scroll vertically, swipe horizontally to pan, pinch or wheel to zoom');this.root.append(this.canvas);
      this.status=el('div',undefined,'status-line');this.root.append(this.status);this.results=el('div',undefined,'result-list');this.root.append(this.results);
      this.mini.onclick=e=>{const rect=this.mini.getBoundingClientRect(),center=(e.clientX-rect.left)/rect.width*this.chrom.length;this.navigate(center-(this.b-this.a)/2,center+(this.b-this.a)/2);};
      this.canvas.addEventListener('wheel',e=>{e.preventDefault();const r=this.canvas.getBoundingClientRect();this.zoom(Math.exp(Math.max(-1,Math.min(1,e.deltaY*.002))),Math.max(0,Math.min(1,(e.clientX-r.left-this.plotLeft)/(r.width-this.plotLeft-15))));},{passive:false});
      this.gestures=GenomeInteraction.bind(this.canvas,{
        viewport:()=>({a:this.a,b:this.b}),navigate:(a,b)=>this.navigate(a,b),
        geometry:()=>{const r=this.canvas.getBoundingClientRect();return {left:r.left+this.plotLeft,width:Math.max(1,r.width-this.plotLeft-15)};},
        tap:e=>this.pick(e),hover:e=>this.pointer(e),
        start:()=>{$('#tooltip').hidden=true;},leave:()=>{$('#tooltip').hidden=true;}
      });
      this.canvas.onkeydown=e=>{if(e.key==='ArrowLeft')this.move(-(this.b-this.a)*.2);else if(e.key==='ArrowRight')this.move((this.b-this.a)*.2);else if(e.key==='+')this.zoom(.5);else if(e.key==='-')this.zoom(2);};
      this.observer=new ResizeObserver(()=>this.draw());this.observer.observe(this.root);
    }
    get mobile(){return this.root.clientWidth<600;}
    get plotLeft(){return this.mobile?54:140;}
    makeLegend(){
      this.profileLegend.replaceChildren();const rules=el('details',undefined,'profile-rules');rules.append(el('summary','Counting rules'));
      for(const sid of state.selected){
        const s=state.data.manifest.selectors[sid],cap=state.data.capabilities?.(sid,this.sp)||GenomeProfiles.capability(state.data.manifest,sid,this.sp),hidden=state.hidden.has(sid);
        const b=button(s.label,()=>{hidden?state.hidden.delete(sid):state.hidden.add(sid);refresh();});b.setAttribute('aria-pressed',String(!hidden));b.classList.toggle('muted',hidden);
        const sw=el('span',undefined,'swatch');sw.style.background=color(s.label);b.prepend(sw);
        if(state.metric!=='coverage'&&!cap.countable)b.append(el('small','NA · coverage only'));
        b.title=cap.reason||cap.unit||'';this.profileLegend.append(b);rules.append(el('p',s.label+': '+(cap.reason||cap.unit)));
      }
      rules.append(el('p','Count assigns each element by its midpoint. Frequency is per Mb of actual window length. Missing or unsupported values are NA.'));
      this.profileLegend.append(el('span',GenomeProfiles.metrics[state.metric].title,'metric-label'),rules);
    }
    get species(){return state.data.manifest.species.find(s=>s.id===this.sp);}
    get chrom(){return this.species.chromosomes.find(c=>c.id===this.ch);}
    makeHead(){this.head.replaceChildren();const species=select(state.data.manifest.species.map(s=>[s.id,s.id+' · '+s.name]),this.sp,id=>{this.sp=id;this.ch=this.species.chromosomes[0].id;this.makeHead();this.navigate(0,this.chrom.length);});species.setAttribute('aria-label','Species');
      const chromosome=select(this.species.chromosomes.map(c=>[c.id,(c.display_label||c.id)+(c.analysis_scope==='not analyzed'?' · not analyzed':'')]),this.ch,id=>{this.ch=id;this.navigate(0,this.chrom.length);});chromosome.setAttribute('aria-label','Chromosome');
      this.start=el('input');this.start.type='number';this.start.min=0;this.start.setAttribute('aria-label','Start coordinate');this.end=el('input');this.end.type='number';this.end.setAttribute('aria-label','End coordinate');
      const go=()=>{const a=Number(this.start.value),b=Number(this.end.value);if(!Number.isSafeInteger(a)||!Number.isSafeInteger(b)||a<0||b<=a||b>this.chrom.length){notice('Enter integer coordinates with 0 ≤ start < end ≤ chromosome length.',true);return;}this.navigate(a,b);};
      for(const input of [this.start,this.end])input.onkeydown=e=>{if(e.key==='Enter')go();};
      const search=el('input',undefined,'search');search.placeholder='Class, family or gene ID';search.setAttribute('aria-label','Exact identifier search');
      const run=async()=>{try{this.searchController?.abort();this.searchController=new AbortController();this.results.replaceChildren(el('p','Searching…','hint'));const result=await state.data.search(search.value.trim(),this.searchController.signal);this.results.replaceChildren();for(const r of result.rows)this.results.append(button(`${r.term} · ${r.species} ${r.chromosome}:${fmt(r.start)}–${fmt(r.end)}`,()=>{this.sp=r.species;this.ch=r.chromosome;this.makeHead();this.navigate(Math.max(0,r.start-100),Math.min(this.chrom.length,r.end+100));}));this.results.append(el('p',`${result.rows.length} results${result.truncated?' (limited to 200)':''}`,'hint'));}catch(e){failed(e);}};
      search.onkeydown=e=>{if(e.key==='Enter')run();};this.head.append(species,chromosome,this.start,el('span','–'),this.end,button('Go',go),search,button('Find',run));
    }
    navigate(a,b){const n=this.chrom.length,span=Math.max(1,Math.min(n,Math.round(b-a)));a=Math.max(0,Math.min(n-span,Math.round(a)));this.a=a;this.b=a+span;this.start.value=this.a;this.end.value=this.b;activate(this);this.request();}
    zoom(factor,position=.5){const span=this.b-this.a,center=this.a+span*position,newSpan=span*factor;this.navigate(center-newSpan*position,center+newSpan*(1-position));}
    move(delta){this.navigate(this.a+delta,this.b+delta);}
    request(){this.makeLegend();this.controller?.abort();this.token++;clearTimeout(this.timer);this.status.textContent='Loading viewport…';this.draw();this.timer=setTimeout(()=>this.load(),70);}
    resolution(){if(state.window!=='auto')return Number(state.window);const target=(this.b-this.a)/Math.max(12,(this.root.clientWidth-150)/5);return state.data.manifest.windows.find(w=>w>=target)||1000000;}
    async load(){const token=this.token,controller=new AbortController();this.controller=controller;const signal=controller.signal;const a=this.a,b=this.b,sp=this.sp,ch=this.ch,w=this.resolution();
      try{const selected=[...state.selected].filter(sid=>!state.hidden.has(sid));const promises=selected.map(async sid=>({sid,rows:await state.data.profiles(sp,ch,sid,w,a,b,signal)}));
        const [rows,profiles,sequence,gc]=await Promise.all([b-a<=1000000?state.data.blocks(sp,ch,a,b,signal):[],Promise.all(promises),b-a<=1000&&state.tracks.some(t=>t.id==='sequence'&&t.visible)?state.data.sequence(sp,ch,a,b,signal,$('#sequence-strand').value):'',state.tracks.some(t=>t.kind==='gc'&&t.visible)?state.data.profiles(sp,ch,'gc',w,a,b,signal):[]]);
        signal.throwIfAborted();const packed=await lanes(rows);signal.throwIfAborted();if(token!==this.token)return;
        this.rows=rows;this.profiles=profiles;this.sequence=sequence;this.gc=gc;this.packed=packed;this.loaded={a,b,sp,ch,w};
        this.status.textContent=`${fmt(w)} bp bins · step ${fmt(w)} bp · ${b-a<=1000000?rows.length+' visible records':'zoom below 1 Mb for individual records'} · ${this.chrom.has_status_mask?'explicit analysis-status mask':'no analysis-status mask: not analyzed'}${packed.count>8?' · overlapping records share lanes after lane 8; zoom to inspect':''}`;
        this.draw();
      }catch(e){if(token===this.token&&e.name!=='AbortError'){this.status.textContent=e.message;failed(e);}}
    }
    context(canvas,height){const width=Math.max(300,this.root.clientWidth-2),dpr=Math.min(2,devicePixelRatio||1);canvas.width=width*dpr;canvas.height=height*dpr;canvas.style.height=height+'px';const ctx=canvas.getContext('2d');ctx.scale(dpr,dpr);ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);return {ctx,width};}
    draw(){if(!this.canvas)return;
      const m=this.context(this.mini,44);m.ctx.fillStyle='#e4eee8';m.ctx.fillRect(15,13,m.width-30,12);m.ctx.fillStyle='#8db5a3';m.ctx.fillRect(15+this.a/this.chrom.length*(m.width-30),11,Math.max(2,(this.b-this.a)/this.chrom.length*(m.width-30)),16);
      this.range.textContent=`${fmt(this.a)}–${fmt(this.b)} · ${fmt(this.b-this.a)} bp`;
      const tracks=GenomeInteraction.trackLayout(state.tracks,this.b-this.a,this.mobile),profileHeight=state.layout==='separate'?Math.max(1,this.profiles.length)*100:150,height=48+profileHeight+tracks.reduce((sum,t)=>sum+t.height,0);
      const {ctx,width}=this.context(this.canvas,height);this.width=width;this.height=height;this.hit=[];this.curves=[];
      if(!this.loaded||this.loaded.a!==this.a||this.loaded.b!==this.b||this.loaded.sp!==this.sp||this.loaded.ch!==this.ch)return;
      const left=this.plotLeft,right=width-15,x=p=>left+(p-this.a)/(this.b-this.a)*(right-left);
      ctx.font='11px system-ui';ctx.fillStyle='#61736d';for(const tick of GenomeProfiles.ticks(this.a,this.b,right-left,text=>ctx.measureText(text).width)){const p=tick.value;ctx.textAlign=tick.fraction===0?'left':tick.fraction===1?'right':'center';ctx.fillText(fmt(p),x(p),20);ctx.strokeStyle='#edf1ef';ctx.beginPath();ctx.moveTo(x(p),30);ctx.lineTo(x(p),height);ctx.stroke();}ctx.textAlign='left';
      ctx.fillStyle='#18342f';if(!this.mobile)ctx.fillText('Density profiles',12,48);
      const maxAll=state.metric==='coverage'?100:Math.max(1,...this.profiles.flatMap(p=>p.rows.map(r=>r[state.metric]||0)));
      this.profiles.forEach((p,i)=>{const y=state.layout==='separate'?45+i*100:45,ph=state.layout==='separate'?85:135,maximum=state.layout==='separate'&&state.metric!=='coverage'?Math.max(1,...p.rows.map(r=>r[state.metric]||0)):maxAll;if(state.layout==='separate'||i===0)this.axis(ctx,y,ph,maximum,GenomeProfiles.metrics[state.metric].unit);this.plot(ctx,p.rows,state.metric,x,y,ph,maximum,color(state.data.manifest.selectors[p.sid].label));this.curves.push({sid:p.sid,rows:p.rows,y,ph,maximum});
        if(state.layout==='separate'&&!this.mobile){ctx.fillStyle=color(state.data.manifest.selectors[p.sid].label);ctx.fillText(state.data.manifest.selectors[p.sid].label.slice(0,18),12,y+30);}});
      if(this.profiles.length&&this.profiles.every(p=>p.rows.every(r=>r[state.metric]===null))){ctx.fillStyle='#61736d';ctx.fillText('Metric unavailable · inspect legend or update annotation profiles',left,95,right-left);}
      if(!this.profiles.length){ctx.fillStyle='#61736d';ctx.fillText('Select categories in the settings panel',left,95);}
      let y=48+profileHeight;
      for(const entry of tracks){
        if(entry.collapsed){ctx.fillStyle='#eff5f2';ctx.fillRect(0,y,width,entry.height);ctx.fillStyle='#61736d';ctx.fillText(`${entry.collapsed.length} zoom-dependent tracks collapsed`,12,y+14,width-24);const regional=entry.collapsed.some(t=>t.kind!=='sequence'),sequence=entry.collapsed.some(t=>t.kind==='sequence');ctx.fillText(regional?'Zoom to ≤1 Mb for regional tracks'+(sequence?'; ≤1 kb for sequence':''):'Zoom to nucleotide resolution (≤1 kb)',12,y+29,width-24);y+=entry.height;continue;}
        const track=entry.track;ctx.fillStyle='#f8faf9';ctx.fillRect(0,y,width,entry.height);ctx.strokeStyle='#e4eae6';ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(width,y);ctx.stroke();ctx.fillStyle='#38564b';ctx.fillText(track.label,12,y+(this.mobile?16:22),width-24);
        const trackX=this.mobile?p=>12+(p-this.a)/(this.b-this.a)*(width-27):x,offset=this.mobile?24:0;
        if(track.render){track.render({ctx,rows:this.rows,start:this.a,end:this.b,x:trackX,y:y+offset,height:entry.height-offset,panel:this});}
        else if(track.kind==='gc'){this.axis(ctx,y+offset+6,50,100,'%');this.plot(ctx,this.gc,'gc',x,y+offset+6,50,100,'#7c8a55');this.curves.push({sid:'gc',metric:'gc',rows:this.gc,y:y+offset+6,ph:50,maximum:100});}
        else if(track.kind==='sequence'){if(this.sequence&&(right-(this.mobile?12:left))/(this.b-this.a)>=8){ctx.font='13px monospace';for(let i=0;i<this.sequence.length;i++){const base=this.sequence[i];ctx.fillStyle=({A:'#347659',C:'#367ba2',G:'#b0832e',T:'#a55969'})[base]||'#888';ctx.fillText(base,trackX(this.a+i),y+offset+35);}ctx.font='12px system-ui';}else{ctx.fillStyle='#61736d';ctx.fillText('Zoom to nucleotide resolution',this.mobile?12:left,y+offset+32);}}
        else {const rows=this.rows.filter(r=>(!track.accept||track.accept(r))&&(!track.role||r.role===track.role)&&(!track.classes||track.classes.includes(r.structural_class))&&(!track.excludeClasses||!track.excludeClasses.includes(r.structural_class))&&(!['subclasses','families'].includes(track.id)||r[track.field]));
          if(!this.chrom.has_status_mask&&track.id==='status'){ctx.fillStyle='#e8ebee';ctx.fillRect(left,y+12,right-left,30);ctx.fillStyle='#61736d';ctx.fillText('Not analyzed · analysis-status input missing',left+6,y+32);}
          for(const r of rows){const lane=(this.packed.lanes[r.id]||0)%8,yy=y+offset+7+lane*6,xx=Math.max(this.mobile?12:left,trackX(r.start)),end=Math.min(right,trackX(r.end));const label=r[track.field]||r.structural_class;ctx.fillStyle=r.role==='status'?({unclassified:'#abb4be',missing_data:'#d0a1a4',not_analyzed:'#d8dde1',analyzed:'#c3dacc'})[r.structural_class]||'#aaa':color(label);ctx.fillRect(xx,yy,Math.max(1,end-xx),5);this.hit.push({r,x:xx,y:yy,width:Math.max(3,end-xx),height:6});
            if(!this.mobile&&end-xx>85&&lane===0){ctx.fillStyle='#29483c';ctx.fillText(String(label).slice(0,35),xx+3,y+60);}}
        }y+=entry.height;
      }
    }
    axis(ctx,y,h,max,unit){const left=this.plotLeft;ctx.save();ctx.font='10px system-ui';ctx.fillStyle='#61736d';ctx.fillText(unit,left,y-5);ctx.textAlign='right';const values=state.metric==='count'?[0,Math.ceil(max/2),max]:[0,max/2,max];for(const v of new Set(values)){const yy=y+h-6-v/max*(h-12);ctx.fillText(GenomeProfiles.number(v),left-6,yy+3);ctx.strokeStyle='#edf1ef';ctx.beginPath();ctx.moveTo(left,yy);ctx.lineTo(this.width-15,yy);ctx.stroke();}ctx.restore();}
    plot(ctx,rows,metric,x,y,h,max,stroke){ctx.save();ctx.beginPath();ctx.rect(this.plotLeft,y,(this.width||this.root.clientWidth)-this.plotLeft-15,h);ctx.clip();ctx.strokeStyle=stroke;ctx.lineWidth=1.7;ctx.beginPath();let prev=null;for(const r of rows){const v=r[metric];if(v===null||v===undefined){prev=null;continue;}const yy=y+h-6-Math.min(max,v)/max*(h-12);if(prev!==null)ctx.lineTo(x(r.start),yy);else ctx.moveTo(x(r.start),yy);ctx.lineTo(x(r.end),yy);prev=yy;}ctx.stroke();ctx.restore();}
    pointer(e){
      const rect=this.canvas.getBoundingClientRect(),xx=e.clientX-rect.left,yy=e.clientY-rect.top,tip=$('#tooltip');const hit=this.hit.filter(h=>xx>=h.x&&xx<=h.x+h.width&&yy>=h.y-2&&yy<=h.y+h.height).map(h=>h.r);
      const pos=this.a+(xx-this.plotLeft)/(rect.width-this.plotLeft-15)*(this.b-this.a),curve=this.curves?.find(c=>yy>=c.y&&yy<c.y+c.ph);
      if(hit.length)tip.textContent=hit.map(r=>`${r.structural_class} · [${fmt(r.start)}, ${fmt(r.end)}) · ${fmt(r.end-r.start)} bp`).slice(0,5).join(' | ');
      else if(curve){const descriptions=this.curves.filter(c=>curve.sid==='gc'?c===curve:c.sid!=='gc'&&(state.layout==='overlay'||c===curve)).map(c=>{const bin=c.rows.find(r=>r.start<=pos&&r.end>pos),metric=c.metric||state.metric,label=c.sid==='gc'?'GC (%)':state.data.manifest.selectors[c.sid].label;return bin?`${label}: ${bin[metric]===null||bin[metric]===undefined?'NA':String(bin[metric])} ${c.sid==='gc'?'%':GenomeProfiles.metrics[metric].unit} [${bin.start},${bin.end})`:null;}).filter(Boolean);tip.textContent=descriptions.join(' | ');}
      else{tip.hidden=true;return;}tip.hidden=!tip.textContent;tip.style.left=Math.max(0,Math.min(innerWidth-330,e.clientX+12))+'px';tip.style.top=Math.min(innerHeight-100,e.clientY+14)+'px';
    }
    pick(e){const rect=this.canvas.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top,hits=this.hit.filter(h=>x>=h.x&&x<=h.x+h.width&&y>=h.y-2&&y<=h.y+h.height);if(hits.length)details(hits.map(h=>h.r),this);}
    dispose(){this.gestures.dispose();this.controller?.abort();this.searchController?.abort();clearTimeout(this.timer);this.observer.disconnect();this.root.remove();}
  }
  let detailsGeneration=0;
  async function details(records,panel){const generation=++detailsGeneration;const node=$('#details');node.replaceChildren();if(records.length>1){node.append(el('p',`${records.length} overlapping elements at this location.`));for(const r of records)node.append(button(`${r.structural_class} ${r.id}`,()=>details([r],panel)));}
    let r=records[0];if(state.data.metadata)r=await state.data.metadata(r);if(generation!==detailsGeneration)return;node.append(el('h2',r.label||r.structural_class));node.append(button('Export block BED',()=>download(`${r.id}.bed`,`# dataset_version=${state.data.manifest.dataset_version}\n# coordinates=0-based-half-open\n${r.chromosome}\t${r.start}\t${r.end}\t${r.id}\n`,'text/plain')));const dl=el('dl');for(const [key,value] of Object.entries(r)){if(key==='evidence')continue;dl.append(el('dt',key.replaceAll('_',' ')),el('dd',value??'Not available'));}dl.append(el('dt','Length'),el('dd',fmt(r.end-r.start)+' bp'));node.append(dl,el('h3','Classification evidence'),el('pre',JSON.stringify(r.evidence,null,2)),el('h3','Associated reference sequence'));
    if(r.scientific_objects?.length){node.append(el('h3','Scientific objects, families and relationships'));for(const identity of r.scientific_objects)node.append(button(identity,()=>inspectScientificObject(identity,panel)));}
    if(r.end-r.start>1000000){node.append(el('p','Select a subregion of at most 1 Mb to export sequence.'));return;}
    node.append(button('Load associated sequence',async()=>{
    try{const sequence=await state.data.sequence(r.species,r.chromosome,r.start,r.end,undefined,$('#sequence-strand').value);if(generation!==detailsGeneration)return;node.append(el('pre',sequence.length>5000?sequence.slice(0,5000)+'\n… preview limited to 5,000 bases':sequence),button('Export block FASTA',()=>download(`${r.id}.fa`,`>${r.id} ${r.species}:${r.chromosome}:${r.start}-${r.end} coordinates=0-based-half-open dataset=${state.data.manifest.dataset_version} orientation=${$('#sequence-strand').value==='-'?'reverse-complement':'reference-forward'}\n${sequence.match(/.{1,80}/g).join('\n')}\n`,'text/plain')));}catch(e){failed(e);}
    }));
  }
  async function inspectScientificObject(identity,panel,navigate=false){
    const generation=++detailsGeneration,node=$('#details');node.replaceChildren(el('p','Loading scientific object…'));
    try{const object=await state.data.catalogObject(identity);if(generation!==detailsGeneration)return;
      if(navigate){panel.sp=object.species;panel.ch=object.chromosome;panel.makeHead();panel.navigate(Math.max(0,object.start-100),Math.min(panel.chrom.length,object.end+100));}
      node.replaceChildren(el('h2',object.label||object.kind),el('p',object.scientific_id),el('p',`${object.species} ${object.chromosome}:[${object.start}, ${object.end}) · ${object.orientation}`),el('p',object.kind+' · '+object.source),el('pre',object.attributes));
      if(object.context_only)node.append(el('p','Validated catalog coordinates; detailed records are outside this measured package.'));
      for(const family of object.families)node.append(button('Family '+family,()=>inspectScientificFamily(family,panel)));
      const list=el('div');node.append(button('Load homologous loci / relationships',()=>scientificPage(list,cursor=>state.data.catalogRelations(identity,cursor),edge=>{const row=el('div');row.append(button(edge.kind+' · '+edge.orientation,()=>inspectScientificObject(edge.object_a===identity?edge.object_b:edge.object_a,panel,true)),el('pre',edge.attributes));return row;})),list);
    }catch(e){failed(e);}
  }
  async function scientificPage(node,load,render,cursor=0){try{const result=await load(cursor);if(!cursor)node.replaceChildren();for(const row of result.rows)node.append(render(row));if(result.status!=='available')node.append(el('p',result.status));else if(!result.rows.length)node.append(el('p','No records in the exported source index.'));if(result.next!==null){const more=button('Load next page',()=>{more.remove();scientificPage(node,load,render,result.next);});node.append(more);}}catch(e){failed(e);}}
  async function inspectScientificFamily(identity,panel){
    const generation=++detailsGeneration,node=$('#details');node.replaceChildren(el('p','Loading family metadata…'));
    try{const family=await state.data.catalogFamily(identity);if(generation!==detailsGeneration)return;node.replaceChildren(el('h2',family.namespace+':'+family.label),el('p',family.id),el('p',family.membership_status),el('pre',family.attributes));
      if(family.library_status)node.append(el('pre',JSON.stringify(family.library_status,null,2)));
      if(family.library_references)node.append(el('pre',JSON.stringify(family.library_references,null,2)));
      node.append(el('p','Direct family alignment evidence does not establish family equivalence, orthology or synteny.'));
      const members=el('div'),alignments=el('div');node.append(button('Load family members',()=>scientificPage(members,cursor=>state.data.catalogFamilyMembers(identity,cursor),member=>button(member.role+' · '+member.object_id,()=>inspectScientificObject(member.object_id,panel,true)))),members,button('Load family alignment evidence',()=>scientificPage(alignments,cursor=>state.data.catalogFamilyAlignments(identity,cursor),edge=>{const row=el('div'),other=edge.family_a===identity?edge.family_b:edge.family_a;row.append(button(edge.match_class+' · '+edge.orientation,()=>inspectScientificFamily(other,panel)),el('pre',JSON.stringify(edge,null,2)));return row;})),alignments);
    }catch(e){failed(e);}
  }
  async function loadSource(source,label){const generation=++state.sourceGeneration;try{notice('Reading package manifest…');const data=await new KmerData.Package(source).init();if(generation!==state.sourceGeneration)return;detailsGeneration++;for(const p of state.panels)p.dispose();state.panels=[];state.data=data;state.selected.clear();state.hidden.clear();$('#details').replaceChildren(el('p','Select an element to inspect evidence and sequence.'));const m=data.manifest;
      Object.entries(m.selectors).filter(([,v])=>v.kind==='class'&&v.role==='structure').slice(0,3).forEach(([id])=>state.selected.add(id));
      if(m.final_map_audit){for(const t of state.tracks)if(['final-evidence','final-residual'].includes(t.id))t.visible=true;trackControls();}
      $('#version').textContent=m.dataset_version;$('#source-state').textContent=label;$('#genome-overview').hidden=true;$('#compare').checked=false;legend();addPanel(m.species[0].id);
      notice(m.synthetic?'SYNTHETIC TEST DATA — These sequences, chromosome lengths and classifications are artificial. No biological results are shown.':'',m.synthetic);
    }catch(e){failed(e);}}
  function addPanel(sp){const p=new Panel(sp);state.panels.push(p);$('#panels').append(p.root);const sampled=state.data.manifest.subset?Object.entries(state.data.manifest.coverage_regions[sp]||{}).find(([,ivs])=>ivs.length):null;if(sampled){p.ch=sampled[0];p.makeHead();p.navigate(sampled[1][0][0],sampled[1][0][1]);}else p.navigate(0,p.chrom.length);}
  $('#load-http').onclick=()=>{try{loadSource(new KmerData.HTTPSource($('#url').value),'Static HTTP package');}catch(e){failed(e);}};
  $('#folder').onchange=e=>{try{loadSource(new KmerData.FolderSource(e.target.files),'Local folder · offline');}catch(e){failed(e);}};
  $('#zip').onchange=async e=>{const file=e.target.files[0];if(!file)return;try{const zip=await new KmerData.ZIPSource(file).init();await loadSource(zip,'Local ZIP · offline');}catch(error){failed(error);}};
  $('#compare').onchange=e=>{if(!state.data){e.target.checked=false;notice('Load a data package first.');return;}if(e.target.checked){const sp=state.data.manifest.species.find(s=>s.id!==state.panels[0].sp);addPanel(sp?.id||state.panels[0].sp);notice((state.data.manifest.synthetic?'SYNTHETIC TEST DATA · ':'')+'Independent comparison panels. Relative positions imply no orthology or synteny.',state.data.manifest.synthetic);}else{state.panels.pop()?.dispose();activate(state.panels[0]);}};
  $('#choose-categories').onclick=()=>{$('#category-filter').scrollIntoView({behavior:'smooth',block:'center'});$('#category-filter').focus({preventScroll:true});};
  $('#preset').onchange=e=>{const preset=GenomeProfiles.presets[e.target.value];if(!preset||!state.data)return;state.selected=new Set(Object.entries(state.data.manifest.selectors).filter(([,s])=>preset.matches(s)).slice(0,6).map(([sid])=>sid));state.hidden.clear();state.metric=preset.metric;$('#metric').value=state.metric;legend();refresh();if(!state.selected.size)notice('This preset has no matching categories in the loaded package. Choose categories manually.');};
  $('#metric').onchange=e=>{state.metric=e.target.value;refresh();};$('#window').onchange=e=>{state.window=e.target.value;refresh();};$('#layout').onchange=e=>{state.layout=e.target.value;refresh();};$('#category').onchange=legend;$('#category-filter').oninput=legend;
  $('#sequence-strand').onchange=refresh;
  $('#help').onclick=()=>$('#guide').showModal();
  $('#overview').onclick=()=>{const node=$('#genome-overview');if(!state.data){notice('Load a data package first.');return;}node.hidden=!node.hidden;node.replaceChildren(el('h2',state.data.manifest.subset?'Measured subset composition':'Whole-genome composition'));
    for(const species of state.data.manifest.species){node.append(el('h3',`${species.id} · ${species.assembly}`));const total=species.chromosomes.reduce((v,c)=>v+c.length,0);node.append(el('p',`${fmt(total)} bp across ${species.chromosomes.length} chromosomes / contigs`));if(species.analyzed_length!==undefined)node.append(el('p',`${fmt(species.analyzed_length)} bp in ${species.analyzed_chromosomes.length} analyzed primary sequences; ${fmt(species.not_analyzed_length)} bp outside analyzed scope. ${state.data.manifest.subset?'Subset percentages use measured bins only.':'Whole-assembly percentages include these unanalyzed sequences.'}`,'hint'));
      const final=state.data.manifest.final_map_audit?.checks.find(r=>r.species===species.id&&r.chromosome==='TOTAL');if(final)node.append(el('p',`Authoritative final overlay: ${fmt(final.evidence_bp)} / ${fmt(final.genome_bp)} bp evidence; ${fmt(final.residual_bp)} bp residual. Denominator: analyzed primary sequences; these totals come from the complete source overlay, independent of the displayed subset.`));
      for(const chrom of species.chromosomes){const b=button(`${chrom.id} · ${fmt(chrom.length)} bp`,()=>{const p=state.active||state.panels[0];p.sp=species.id;p.ch=chrom.id;p.makeHead();p.navigate(0,chrom.length);});b.className='overview-row';const bar=el('span');bar.style.width=100*chrom.length/Math.max(...species.chromosomes.map(c=>c.length))+'px';b.prepend(bar);node.append(b);}
      for(const sid of state.selected){if(['family','subclass'].includes(state.data.manifest.selectors[sid].kind)&&state.data.manifest.schema_version==='2.0.0'){node.append(el('p',state.data.manifest.selectors[sid].label+': calculated on demand in the aligned profile views; no dense whole-genome family pyramid.','hint'));continue;}const bp=species.chromosomes.reduce((v,c)=>v+(c.statistics[sid]?.union_bp||0),0);node.append(el('p',`${state.data.manifest.selectors[sid].label}: ${fmt(bp)} bp union (${(100*bp/(state.data.manifest.composition_denominators?.[species.id]||total)).toFixed(3)}%)`));}}
    if(state.data.manifest.subset)node.append(el('p','Percentages use only fully measured 1 kb bins, not the full assembly. This subset is not a genome-wide composition estimate.','hint'));node.append(el('p','Each category is unioned independently. Categories may overlap; percentages must not be summed.','hint'));
  };
  $('#export').onclick=async()=>{const p=state.active;if(!p||!state.data){notice('Load a package before exporting.');return;}const {sp,ch,a,b}=p,version=state.data.manifest.dataset_version,type=$('#export-format').value,stem=`${sp}_${ch}_${a}_${b}`;
    try {const header=`# dataset_version=${version}\n# coordinates=0-based-half-open\n# species=${sp}; chromosome=${ch}; viewport=[${a},${b})\n`;
      if(type==='png'||type==='svg'){if(!p.loaded||p.loaded.a!==a||p.loaded.b!==b)throw Error('Wait for the viewport to finish loading');const url=p.canvas.toDataURL('image/png');if(type==='png')p.canvas.toBlob(blob=>{if(blob)download(stem+'.png',blob);},'image/png');else download(stem+'.svg',`<svg xmlns="http://www.w3.org/2000/svg" width="${p.width}" height="${p.height}"><title>Genome viewport; dataset ${version.replace(/[<>&"']/g,'_')}; ${sp}:${ch}:${a}-${b}; coordinates 0-based-half-open</title><image width="100%" height="100%" href="${url}"/></svg>`,'image/svg+xml');return;}
      if(type==='fasta'){const seq=await state.data.sequence(sp,ch,a,b,undefined,$('#sequence-strand').value);download(stem+'.fa',`>${stem} dataset=${version} coordinates=0-based-half-open orientation=${$('#sequence-strand').value==='-'?'reverse-complement':'reference-forward'}\n${seq.match(/.{1,80}/g).join('\n')}\n`,'text/plain');}
      else if(type==='profiles'){let text=header+`# bins=non-overlapping; window=${p.resolution()}; step=window; denominator=actual window bp including gaps; count=original elements assigned by midpoint; frequency=elements/Mb; mean=full element union length; annotation identity rules=manifest biological_profiles.policies; missing=NA\ncategory\tstart\tend\tcoverage_pct\tcount\tfrequency_per_Mb\tmean_length_bp\n`;for(const sid of state.selected){for(const r of await state.data.profiles(sp,ch,sid,p.resolution(),a,b))text+=[state.data.manifest.selectors[sid].label,r.start,r.end,r.coverage??'NA',r.count??'NA',r.frequency??'NA',r.mean_length??'NA'].map(safeTSV).join('\t')+'\n';}download(stem+'_profiles.tsv',text,'text/tab-separated-values');}
      else if(type==='bed'){download(stem+'.bed',header+`${ch}\t${a}\t${b}\tselected_viewport\n`,'text/plain');}
      else{const rows=await state.data.blocks(sp,ch,a,b),fields=['id','species','chromosome','start','end','structural_class','subclass','family','orientation','confidence','role','label','method','source_dataset','pipeline_version','relationships','evidence'];if(state.data.manifest.scientific_catalog)fields.splice(1,0,'scientific_objects');let text=header+'# full overlapping blocks, not clipped to viewport\n'+fields.join('\t')+'\n';for(let r of rows){if(state.data.metadata)r=await state.data.metadata(r);text+=fields.map(f=>safeTSV(r[f])).join('\t')+'\n';}download(stem+'.tsv',text,'text/tab-separated-values');}
    }catch(e){failed(e);}
  };
  trackControls();
  if(/^https?:$/.test(location.protocol))loadSource(new KmerData.HTTPSource('data/'),'Static HTTP package');
})();
