/* Optional headless Chromium integration: node tests/test_mobile_browser.cjs.
 * Uses artificial HTTP responses, never scientific data or remote services. */
const {chromium}=require('playwright'),http=require('node:http'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const browserRoot=path.join(__dirname,'../browser');
const manifest={schema_version:'1.0.0',dataset_version:'synthetic-gesture-test',synthetic:true,coordinate_system:'0-based-half-open',chunk_size:65536,profile_tile_bins:128,windows:[1000,10000,100000,500000,1000000],selectors:{s:{kind:'class',label:'periodic',role:'structure',counting_unit:'source records'}},species:[{id:'ATH',name:'synthetic',assembly:'artificial',chromosomes:[{id:'chr1',length:5000000,block_chunks:[22],selectors:['s'],statistics:{},has_status_mask:true}]}],attribution:'Artificial browser test',license:'CC0'};
for(const label of ['gene','pseudogene','exon','intron','cds','utr','te','repeatmasker'])manifest.selectors[label]={kind:'class',label,role:'annotation',counting_unit:'source records'};
manifest.species[0].chromosomes[0].selectors=Object.keys(manifest.selectors);
const server=http.createServer((req,res)=>{
 const name=new URL(req.url,'http://localhost').pathname;
 if(name.startsWith('/data/')){
  res.setHeader('Content-Type','application/json');
  if(name==='/data/manifest.json')return res.end(JSON.stringify(manifest));
  const profile=/\/profiles\/(s|gc|gene|pseudogene|exon|intron|cds|utr|te|repeatmasker)\/(\d+)\/(\d+)\.json$/.exec(name);
  if(profile){const w=Number(profile[2]),tile=Number(profile[3]);return res.end(JSON.stringify(Array.from({length:Math.min(128,Math.ceil(5000000/w)-tile*128)},(_,i)=>({start:(tile*128+i)*w,end:Math.min(5000000,(tile*128+i+1)*w),coverage:20,frequency:1,mean_length:20,count:1,gc:50}))));}
  if(name.endsWith('/blocks/22.json'))return res.end(JSON.stringify([{id:'test',species:'ATH',chromosome:'chr1',start:1500000,end:1505000,structural_class:'synthetic',role:'structure',orientation:'+',evidence:{synthetic:true}}]));
  if(name.endsWith('.txt')){res.setHeader('Content-Type','text/plain');return res.end('ACGT'.repeat(16384));}
  res.statusCode=404;return res.end('missing fixture');
 }
 const target=path.join(browserRoot,name==='/'?'index.html':name);
 if(!target.startsWith(browserRoot)||!fs.existsSync(target)){res.statusCode=404;return res.end();}
 res.setHeader('Content-Type',target.endsWith('.js')?'application/javascript':target.endsWith('.css')?'text/css':'text/html');res.end(fs.readFileSync(target));
});
(async()=>{
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
 try{
  const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true}),page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(e.message));await page.addInitScript(()=>{const fill=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(text,x,y,...rest){window.__labels??=[];if(window.__labels.length>5000)window.__labels=[];window.__labels.push({text:String(text),x,y,width:this.measureText(String(text)).width,align:this.textAlign});return fill.call(this,text,x,y,...rest);};});await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(()=>window.Kmeromics?.state.panels[0]?.loaded);
  const nav=async(a,b)=>{await page.evaluate(([a,b])=>window.Kmeromics.state.panels[0].navigate(a,b),[a,b]);await page.waitForFunction(()=>{const p=window.Kmeromics.state.panels[0];return p.loaded?.a===p.a&&p.loaded?.b===p.b;});};
  const region=()=>page.evaluate(()=>{const p=window.Kmeromics.state.panels[0];return {a:p.a,b:p.b};});
  await nav(1000000,3000000);
  assert.equal(await page.locator('canvas.plot').evaluate(c=>getComputedStyle(c).touchAction),'pan-y');
  const compactHeight=await page.locator('canvas.plot').evaluate(c=>c.clientHeight);assert(compactHeight<300);
  const cdp=await context.newCDPSession(page);
  const send=async(type,points)=>{await cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map(([id,x,y])=>({id,x,y,radiusX:2,radiusY:2,force:1}))});await page.waitForTimeout(25);};
  async function visiblePoint(selector){await page.locator(selector).scrollIntoViewIfNeeded();const r=await page.locator(selector).boundingBox();return {x:r.x+r.width*.75,y:Math.min(650,Math.max(180,r.y+r.height/2))};}
  async function swipeAt(p,dx,dy){await send('touchStart',[[1,p.x,p.y]]);for(let i=1;i<=10;i++)await send('touchMove',[[1,p.x+dx*i/10,p.y+dy*i/10]]);await send('touchEnd',[]);await page.waitForTimeout(500);}
  async function swipe(selector,dx,dy){await swipeAt(await visiblePoint(selector),dx,dy);}
  const before=await region();await visiblePoint('canvas.plot');const scroll=await page.evaluate(()=>scrollY);
  await swipe('canvas.plot',3,-150);assert((await page.evaluate(()=>scrollY))>scroll+40,'Vertical canvas swipe must scroll the document');assert.deepEqual(await region(),before);
  await swipe('canvas.plot',-80,2);assert((await region()).a>before.a,'Horizontal swipe must pan the genome');
  await nav(1000000,3000000);let p=await visiblePoint('canvas.plot');const old=await region();
  await send('touchStart',[[1,p.x-40,p.y],[2,p.x+20,p.y]]);
  for(let i=1;i<=8;i++)await send('touchMove',[[1,p.x-40-i*4,p.y-i*2],[2,p.x+20+i*4,p.y+i*2]]);
  await send('touchEnd',[]);await page.waitForTimeout(150);assert((await region()).b-(await region()).a<old.b-old.a,'Pinch must zoom the genomic viewport');
  // Browser cancellation must not leave a drag active or change the next tap.
  p=await visiblePoint('canvas.plot');await send('touchStart',[[1,p.x,p.y]]);await send('touchMove',[[1,p.x-30,p.y]]);await send('touchCancel',[]);const canceled=await region();await page.mouse.move(p.x+50,p.y);assert.deepEqual(await region(),canceled);
  await nav(1000000,2000000);assert(await page.locator('canvas.plot').evaluate(c=>c.clientHeight)>compactHeight+300,'Detail tracks must restore at 1 Mb');
  await page.getByRole('checkbox',{name:'GC · supplementary',exact:true}).check();await page.waitForTimeout(150);
  await nav(1000000,3000000);assert(await page.evaluate(()=>window.GenomeInteraction.trackLayout(window.Kmeromics.state.tracks,2000000).some(e=>e.track?.id==='gc')));
  await visiblePoint('canvas.plot');const gcRect=await page.locator('canvas.plot').boundingBox(),gcScroll=await page.evaluate(()=>scrollY);
  await swipeAt({x:gcRect.x+gcRect.width*.75,y:gcRect.y+gcRect.height-32},2,-130);
  assert((await page.evaluate(()=>scrollY))>gcScroll+40,'Vertical GC-track swipe must scroll after pinch/cancel');
  await nav(1000000,2000000);p=await visiblePoint('canvas.plot');const mouseStart=await region();await page.mouse.move(p.x,p.y);await page.mouse.down();await page.mouse.move(p.x-60,p.y,{steps:5});await page.mouse.up();assert((await region()).a>mouseStart.a);
  const span=(await region()).b-(await region()).a;await page.mouse.wheel(0,-100);await page.waitForTimeout(150);assert((await region()).b-(await region()).a<span,'Mouse wheel zoom must remain available');
  await nav(1000000,2000000);
  // Hover and click still select a genuine canvas hit after layout restoration.
  const hitPoint=await page.evaluate(()=>{const p=window.Kmeromics.state.panels[0],h=p.hit[0],r=p.canvas.getBoundingClientRect();window.scrollBy(0,r.top+h.y-300);return {x:r.left+h.x+h.width/2};});
  const hitY=await page.evaluate(()=>{const p=window.Kmeromics.state.panels[0];return p.canvas.getBoundingClientRect().top+p.hit[0].y+2;});
  await page.mouse.move(hitPoint.x,hitY);assert(await page.locator('#tooltip').isVisible());
  await page.mouse.click(hitPoint.x,hitY);await page.waitForFunction(()=>document.querySelector('#details h2')?.textContent==='synthetic');
  assert.deepEqual(errors,[]);
  await page.locator('#metric').selectOption('count');await page.waitForTimeout(150);
  assert.equal(await page.locator('.profile-legend .metric-label').textContent(),'Count (elements / window)');
  assert(await page.evaluate(()=>window.__labels.some(t=>t.text==='elements / window')),'Canvas must render numeric-axis units');
  assert(await page.evaluate(()=>{window.__labels=[];window.Kmeromics.state.panels[0].draw();const ticks=window.__labels.filter(t=>t.y===20).map(t=>({left:t.x-(t.align==='right'?t.width:t.align==='center'?t.width/2:0),width:t.width}));return ticks.every((t,i)=>!i||t.left>=ticks[i-1].left+ticks[i-1].width+4);}), 'Coordinate labels must not overlap');
  await page.locator('#metric').selectOption('frequency');await page.waitForTimeout(150);assert(await page.evaluate(()=>window.__labels.some(t=>t.text==='elements / Mb')));
  await page.locator('#metric').selectOption('mean_length');await page.waitForTimeout(150);assert(await page.evaluate(()=>window.__labels.some(t=>t.text==='bp')));
  await page.locator('#metric').selectOption('count');
  assert(await page.evaluate(()=>window.Kmeromics.state.panels[0].profiles[0].rows.some(r=>r.count===1)));
  const legendButton=page.locator('.profile-legend button').first();await legendButton.click();assert.equal(await legendButton.getAttribute('aria-pressed'),'false');await page.locator('.profile-legend button').first().click();
  await page.locator('#preset').selectOption('genes');await page.waitForTimeout(150);
  assert.equal(await page.evaluate(()=>window.Kmeromics.state.selected.size),2);
  assert(await page.locator('.profile-legend').textContent().then(t=>t.includes('coverage only')),'Old annotation packages must explain unsupported biological counts');
  await page.locator('#preset').selectOption('structure');await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.Kmeromics.state.selected.size),4);
  await page.locator('#layout').selectOption('separate');await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.Kmeromics.state.panels[0].curves.length),5); // Four profiles and visible GC.
  await page.locator('#layout').selectOption('overlay');await page.locator('#preset').selectOption('repeats');await page.waitForTimeout(150);assert(await page.evaluate(()=>window.Kmeromics.state.selected.size)>0);
  await page.locator('#preset').selectOption('organization');await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>window.Kmeromics.state.selected.size),1);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+2),'Mobile settings and labels must not overflow');
  assert(await page.evaluate(()=>window.Kmeromics.state.panels[0].plotLeft)<60,'Mobile plots must not reserve the desktop label gutter');
  const desktop=await browser.newPage({viewport:{width:1440,height:1000}});
  desktop.on('pageerror',e=>errors.push(e.message));await desktop.goto(`http://127.0.0.1:${server.address().port}/`);
  await desktop.waitForFunction(()=>window.Kmeromics?.state.panels[0]?.loaded);
  await desktop.evaluate(()=>window.Kmeromics.state.panels[0].navigate(1000000,2000000));
  await desktop.waitForFunction(()=>window.Kmeromics.state.panels[0].loaded?.a===1000000);
  await desktop.locator('canvas.plot').scrollIntoViewIfNeeded();const d=await desktop.locator('canvas.plot').boundingBox(),dx=d.x+d.width*.75,dy=Math.max(150,Math.min(700,d.y+200));
  await desktop.mouse.move(dx,dy);await desktop.mouse.down();await desktop.mouse.move(dx-80,dy,{steps:5});await desktop.mouse.up();
  assert(await desktop.evaluate(()=>window.Kmeromics.state.panels[0].a)>1000000,'Desktop mouse drag must pan');
  await desktop.mouse.wheel(0,-100);await desktop.waitForTimeout(150);
  assert(await desktop.evaluate(()=>{const p=window.Kmeromics.state.panels[0];return p.b-p.a;})<1000000,'Desktop wheel must zoom');
  assert.deepEqual(errors,[]);await desktop.close();console.log('PASS: Chromium mobile native vertical scroll, horizontal pan, pinch, cancel, compact/restored tracks, GC, desktop drag and wheel');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
