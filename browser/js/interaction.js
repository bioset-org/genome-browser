/* Native vertical scrolling with direction-locked genome navigation. */
'use strict';
window.GenomeInteraction = (() => {
  const TOUCH_THRESHOLD=8, MOUSE_THRESHOLD=3;
  const clamp=n=>Math.max(0,Math.min(1,n));

  function bind(canvas,{viewport,navigate,geometry,tap,hover,leave,start}) {
    const points=new Map(),captures=new Set(),listeners=[];
    let mode='idle',origin=null,pinch=null;
    const listen=(type,fn,options)=>{canvas.addEventListener(type,fn,options);listeners.push([type,fn,options]);};
    const release=id=>{captures.delete(id);try{if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);}catch{/* Already canceled by the browser. */}};
    const capture=id=>{try{canvas.setPointerCapture(id);captures.add(id);}catch{/* Pointer may already have been canceled. */}};
    function reset(){points.clear();mode='idle';origin=pinch=null;for(const id of [...captures])release(id);}
    function pair(){const [a,b]=[...points.values()];return {x:(a.x+b.x)/2,distance:Math.hypot(a.x-b.x,a.y-b.y)};}
    function down(e){
      if(e.pointerType!=='touch'&&e.button!==0)return;
      if(points.size&&(!origin.touch||e.pointerType!=='touch'))return;
      points.set(e.pointerId,{x:e.clientX,y:e.clientY,type:e.pointerType});start?.();
      if(points.size===1){const v=viewport();origin={x:e.clientX,y:e.clientY,a:v.a,b:v.b,touch:e.pointerType==='touch'};mode='pending';if(!origin.touch)capture(e.pointerId);}
      else if(points.size===2&&origin.touch&&mode!=='scroll'&&mode!=='blocked'){
        const p=pair(),g=geometry(),v=viewport();
        pinch={distance:Math.max(TOUCH_THRESHOLD,p.distance),span:v.b-v.a,anchor:v.a+(v.b-v.a)*clamp((p.x-g.left)/g.width)};
        mode='pinch';for(const id of points.keys())capture(id);
      }else if(points.size>2){mode='blocked';}
    }
    function move(e){
      if(!points.has(e.pointerId)){if(e.pointerType!=='touch'&&!points.size)hover?.(e);return;}
      points.set(e.pointerId,{x:e.clientX,y:e.clientY,type:e.pointerType});
      if(mode==='pinch'){
        if(e.cancelable)e.preventDefault();
        const p=pair(),g=geometry(),span=pinch.span*pinch.distance/Math.max(TOUCH_THRESHOLD,p.distance),fraction=clamp((p.x-g.left)/g.width);
        navigate(pinch.anchor-span*fraction,pinch.anchor+span*(1-fraction));return;
      }
      if(mode==='scroll'||mode==='blocked')return;
      const dx=e.clientX-origin.x,dy=e.clientY-origin.y;
      if(mode==='pending'){
        if(origin.touch){
          const distance=Math.hypot(dx,dy);if(distance<TOUCH_THRESHOLD)return;
          // Wait a little longer for ambiguous diagonals, then lock once.
          if(Math.max(Math.abs(dx),Math.abs(dy))<1.2*Math.min(Math.abs(dx),Math.abs(dy))&&distance<2*TOUCH_THRESHOLD)return;
          if(Math.abs(dy)>=Math.abs(dx)){mode='scroll';return;}
        }else if(Math.abs(dx)<=MOUSE_THRESHOLD)return;
        mode='pan';capture(e.pointerId);
      }
      if(mode==='pan'){
        if(e.cancelable)e.preventDefault();
        const shift=-dx/geometry().width*(origin.b-origin.a);navigate(origin.a+shift,origin.b+shift);
      }
    }
    function up(e){
      if(!points.has(e.pointerId))return;
      const picked=mode==='pending'&&points.size===1;
      points.delete(e.pointerId);release(e.pointerId);
      if(!points.size)reset();else mode='blocked'; // Never turn the last pinch finger into a tap or pan.
      if(picked)tap?.(e);
    }
    listen('pointerdown',down);listen('pointermove',move,{passive:false});listen('pointerup',up);
    listen('pointercancel',()=>{reset();leave?.();});
    listen('lostpointercapture',e=>{if(points.has(e.pointerId)){reset();leave?.();}});
    listen('pointerleave',()=>{leave?.();});
    // pan-y lets the UA scroll single-finger swipes. Prevent only an owned
    // two-finger gesture from becoming native scrolling on touch-event browsers.
    listen('touchmove',e=>{if(mode==='pinch'&&e.touches.length===2&&e.cancelable)e.preventDefault();},{passive:false});
    return {dispose(){reset();for(const args of listeners)canvas.removeEventListener(...args);}};
  }

  function trackLayout(tracks,span,mobile=false){
    const visible=tracks.filter(t=>t.visible),limit=t=>t.maxSpan??(t.kind==='sequence'?1000:t.kind==='gc'||t.render?Infinity:1000000);
    const collapsed=visible.filter(t=>span>limit(t)),entries=[];let summary=false;
    for(const track of visible){
      if(span>limit(track)){if(!summary){entries.push({collapsed,height:36});summary=true;}}
      else entries.push({track,height:mobile?82:65});
    }
    return entries;
  }
  return {bind,trackLayout};
})();
