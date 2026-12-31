const {chromium}=require(process.env.KIP_PLAYWRIGHT_MODULE||'playwright');
const assert=require('node:assert/strict');
async function measure() {
  const {smartBus,connectOutput}=await import('/cinema/cinema-audio.ts');
  const output={};
  for(const mode of ['original','dialogue','balanced','night','swap']) {
    const rate=48000, ctx=new OfflineAudioContext(1,rate*6,rate);
    const master=ctx.createGain(), src=ctx.createBufferSource();
    src.connect(master);
    const limiter=connectOutput(ctx,master);
    const apply=smartBus(ctx,master,limiter);
    const x=(src.buffer=ctx.createBuffer(1,rate*6,rate)).getChannelData(0);
    // Quiet tone under the first bass hit, a longer burst, and four repeated
    // pulses. End with short over-range transients to simulate summing returns.
    for(let i=0;i<x.length;i++) {
      const t=i/rate, tone=(freq)=>Math.sin(2*Math.PI*freq*t);
      x[i]=.012*tone(1800)+((t<.3 || t>=1 && t<2 || t>=3 && t<4 && t%.25<.14) ? .85*tone(90) : 0);
      if(t>=4.5 && t<5.5) x[i]=t%.1<.001 ? 1.3*Math.sign(tone(2200)) : 0;
    }
    apply(mode==='swap'?'original':mode,true);
    if(mode==='swap') {
      for (let i=0;i<60;i++) ctx.suspend(.007+i*.016).then(()=>{apply(['night','balanced','dialogue','original'][i%4]);ctx.resume()});
    }
    src.start();
    const y=(await ctx.startRendering()).getChannelData(0);
    const rms=(a,b)=>+(10*Math.log10(y.slice(rate*a,rate*b).reduce((s,v)=>s+v*v,0)/((b-a)*rate))).toFixed(2);
    const peak=(a,b)=>+(20*Math.log10(y.slice(rate*a,rate*b).reduce((a,b)=>Math.max(a,Math.abs(b)),0))).toFixed(2);
    const windows=Array.from({length:6},(_,j)=>rms(1.3+.1*j,1.4+.1*j));
    output[mode]={startup:peak(0,.1),quiet:rms(.85,.95),loud:rms(1.4,1.95),peak:peak(0,6),
      burst:peak(1,1.04),early:rms(2.02,2.09),recovered:rms(2.12,2.18),settled:rms(2.85,2.95),
      drift:Math.max(...windows)-Math.min(...windows),pulse:rms(3.42,3.47),pulse2:rms(3.92,3.97)};
  }
  return output;
}
// Exercise MediaElementAudioSourceNode with the browser's decoder and a local
// PCM fixture. Tap the final output so the test can detect silent playback.
async function live() {
  const {attachCinemaAudio}=await import('/cinema/cinema-audio.ts');
  const bytes=new ArrayBuffer(44+48000*2*5), data=new DataView(bytes);
  const text=(offset,str)=>new Uint8Array(bytes).set(new TextEncoder().encode(str),offset);
  const word=(offset,n)=>data.setUint16(offset,n,true), size=(offset,n)=>data.setUint32(offset,n,true);
  text(0,'RIFF'); size(4,bytes.byteLength-8); text(8,'WAVEfmt '); size(16,16);
  word(20,1); word(22,1); size(24,48000); size(28,96000); word(32,2); word(34,16);
  text(36,'data'); size(40,bytes.byteLength-44);
  for(let i=44; i<bytes.byteLength; i+=2) data.setInt16(i,390*Math.sin((i-44)*Math.PI*1800/48000),true);
  const video=document.querySelector('video');
  video.src=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
  const connect=AudioNode.prototype.connect;
  let analyser, outputs=0;
  AudioNode.prototype.connect=function(target,...args) {
    if(target===this.context.destination) {
      outputs++;
      analyser=this.context.createAnalyser();
      connect.call(this,analyser);
    }
    return connect.call(this,target,...args);
  };
  const engine=attachCinemaAudio(video);
  engine.setMode('dialogue');
  await video.play();
  const read=async()=>{
    // Windows can spend several hundred wall-clock milliseconds opening the
    // output device while only a few audio frames have elapsed. Sample after
    // the graph has processed the intended interval, with a bounded timeout.
    const target=analyser.context.currentTime+.35, deadline=performance.now()+4000;
    while(analyser.context.currentTime<target) {
      if(performance.now()>deadline) throw Error('Playback audio clock stalled');
      await new Promise(r=>setTimeout(r,25));
    }
    const values=new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(values);
    return 10*Math.log10(values.reduce((sum,x)=>sum+x*x,0)/values.length);
  };
  const dialogue=await read();
  engine.setPreset('imax');
  engine.setMode('night');
  const room=await read();
  video.currentTime=1;
  engine.setPreset(null);
  engine.setMode('original');
  await new Promise(r=>setTimeout(r,500));
  const dry=await read();
  engine.dispose();
  video.pause();
  URL.revokeObjectURL(video.src);
  return {dialogue,room,dry,outputs};
}
async function run() {
  const browser=await chromium.launch({channel:'msedge'});
  try {
    const page=await browser.newPage();
    await page.route('**/audio-test',r=>r.fulfill({contentType:'text/html',body:'<video crossorigin="anonymous"></video>'}));
    await page.goto((process.env.KIP_BASE_URL||'http://127.0.0.1:5174')+'/audio-test');
    const out=await page.evaluate(measure);
    console.table(out);
    assert.ok(Math.abs(out.original.quiet-20*Math.log10(.012/Math.SQRT2))<.1);
    for (const [mode,levels] of Object.entries(out)) {
      assert.ok(levels.peak<0 && levels.drift<.3,mode);
      assert.ok(Math.abs(levels.pulse-levels.pulse2)<.3,mode);
      if(mode==='swap') {assert.ok(Math.abs(levels.settled-out.original.quiet)<.2);continue;}
      assert.ok(levels.early>=levels.quiet-4.5,mode);
      assert.ok(Math.abs(levels.recovered-levels.quiet)<.5,mode);
      if (mode!=='original') {
        assert.ok(levels.startup<out.original.startup-3 && levels.burst<out.original.burst-3,mode);
        assert.ok(levels.early>out.original.quiet,mode);
      }
    }
    const playback=await page.evaluate(live);
    console.log('Decoded local PCM',playback);
    assert.equal(playback.outputs,1);
    assert.ok(Object.values(playback).every(Number.isFinite));
    assert.ok(playback.dialogue>playback.dry+3 && playback.room>-50 && playback.room<0);
    assert.ok(Math.abs(playback.dry-out.original.quiet)<.5);
  } finally {await browser.close()}
}
run().catch(e=>{console.error(e.message.split('?')[0].slice(0,200));process.exitCode=1});
