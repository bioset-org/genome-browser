/* Deterministic gesture lifecycle checks; no DOM or runtime dependencies. */
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const context={window:{}};vm.createContext(context);vm.runInContext(fs.readFileSync(require('node:path').join(__dirname,'../browser/js/interaction.js'),'utf8'),context);
const {bind,trackLayout}=context.window.GenomeInteraction;
class Canvas {
 constructor(){this.listeners=new Map();this.captured=new Set();this.captureCalls=0;}
 addEventListener(type,fn){this.listeners.set(type,fn);}
 removeEventListener(type){this.listeners.delete(type);}
 setPointerCapture(id){this.captured.add(id);this.captureCalls++;}
 hasPointerCapture(id){return this.captured.has(id);}
 releasePointerCapture(id){this.captured.delete(id);this.emit('lostpointercapture',{pointerId:id});}
 emit(type,extra={}){const e={pointerId:1,pointerType:'touch',button:0,clientX:100,clientY:100,cancelable:true,prevented:false,preventDefault(){this.prevented=true;},...extra};this.listeners.get(type)?.(e);return e;}
}
const canvas=new Canvas();let view={a:1000,b:2000},taps=0,moves=0;
const controller=bind(canvas,{viewport:()=>view,navigate:(a,b)=>{view={a,b};moves++;},geometry:()=>({left:0,width:1000}),tap:()=>taps++});
canvas.emit('pointerdown');assert.equal(canvas.captureCalls,0);
assert(!canvas.emit('pointermove',{clientX:103,clientY:104}).prevented);assert.equal(moves,0);
assert(!canvas.emit('pointermove',{clientX:102,clientY:130}).prevented);assert.equal(moves,0);
assert(!canvas.emit('touchmove',{touches:[{}]}).prevented);
canvas.emit('pointercancel');canvas.emit('pointerup');assert.equal(taps,0);assert.equal(canvas.captured.size,0);
canvas.emit('pointerdown');assert(canvas.emit('pointermove',{clientX:120}).prevented);assert.equal(view.a,980);
canvas.emit('pointermove',{clientX:140,clientY:200});assert.equal(view.a,960); // Direction stays horizontal.
canvas.emit('pointerup');assert.equal(taps,0);assert.equal(canvas.captured.size,0);
canvas.emit('pointerdown');canvas.emit('pointerup');assert.equal(taps,1);
canvas.emit('pointerdown');canvas.emit('pointerdown',{pointerId:2,clientX:200});
assert(canvas.emit('touchmove',{touches:[{},{}]}).prevented);
const initialSpan=view.b-view.a;canvas.emit('pointermove',{pointerId:2,clientX:300});assert.equal(view.b-view.a,initialSpan/2);
const pinchMoves=moves;canvas.emit('pointerup',{pointerId:2});canvas.emit('pointermove',{clientX:150});assert.equal(moves,pinchMoves);
canvas.emit('pointerup');assert.equal(taps,1);assert.equal(canvas.captured.size,0);
canvas.emit('pointerdown');canvas.emit('pointermove',{clientX:130});canvas.emit('pointercancel');
canvas.emit('pointermove',{clientX:300});canvas.emit('pointerup');assert.equal(taps,1);
canvas.emit('pointerdown',{pointerType:'mouse'});assert(canvas.captured.has(1));
canvas.emit('pointermove',{pointerType:'mouse',clientX:160});canvas.emit('pointerup',{pointerType:'mouse'});assert.equal(taps,1);
canvas.emit('pointerdown',{pointerType:'mouse',button:2});canvas.emit('pointerup',{pointerType:'mouse',button:2});assert.equal(taps,1);
canvas.emit('pointerdown');canvas.emit('pointermove',{clientX:120});canvas.releasePointerCapture(1);canvas.emit('pointerup');assert.equal(taps,1);
canvas.emit('pointerdown');canvas.emit('pointerdown',{pointerId:2,clientX:200});canvas.emit('pointercancel',{pointerId:2});
const afterCancel=moves;canvas.emit('pointermove',{clientX:200});canvas.emit('pointerup');assert.equal(moves,afterCancel);assert.equal(canvas.captured.size,0);
const tracks=[{id:'a',visible:true},{id:'gc',kind:'gc',visible:true},{id:'seq',kind:'sequence',visible:true},{id:'hidden',visible:false},{id:'plugin',render(){},visible:true}];
const broad=trackLayout(tracks,1000001);assert.equal(broad.length,3);assert.equal(broad[0].collapsed.length,2);assert.equal(broad[1].track.id,'gc');
assert.equal(trackLayout(tracks,1000000)[0].track.id,'a');assert.equal(trackLayout(tracks,1000)[2].track.id,'seq');assert.equal(tracks[0].visible,true);
controller.dispose();assert.equal(canvas.listeners.size,0);console.log('PASS: gesture direction, native-scroll defaults, capture lifecycle, pinch, cancellation, mouse and reversible track layout');
