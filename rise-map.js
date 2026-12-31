// Rise & Shine light map: a dotted US map whose lights switch on in different places
// until the country is lit. Real lights (confirmed signups' ZIP regions) come first and glow brighter.
// As it fills, the page sky (CSS --sky, --mute, --dim) fades from dusky gray to blue to near black.
// Used by 21-day-fast.html, circle-email.html, rise-and-shine-prayer.html and, with
// sky:false so the page keeps its own colors and spread:false so only real lights
// come on, the Daily SOS finish screen.
window.RiseMap=function(canvas,{lightsUrl,onCount,actualOnly=false,cityLights=[],initialLights=[],loadLights=null,sky=true,spread=true}={}){
 const reduce=matchMedia('(prefers-reduced-motion: reduce)').matches;
 const RUNS='020c0e030809030b0i04080a040c0m05080r053030060809060b0x062y31070815071o1o072y3108081o082y3109071s092y320a071t0a1v1w0a1z1z0a2y330b061v0b2y330c061u0c20200c2w320d061t0d1w1w0d1z1z0d21210d25260d2u310e05280e2q300f04240f2p2z0g04220g27290g2p2y0h04220h27290h2o2y0i04210i252a0i2o2y0j04220j25290j2o2y0k04220k25290k2b2b0k2k2z0l03210l252c0l2k2z0m02210m252c0m2j2y0n02210n262b0n2i2v0o03220o262b0o2h2u0o2w2w0p03220p252b0p2f2u0q03220q252c0q2e2u0r032u0s032u0t032t0u042p0u2r2s0v052p0v2r2t0w042t0x052q0y042s0z042s10052s11052s12062s13062t14062q142s2s15082r16092r170a2q180909180b2p190c2o1a0c2n1b0e2n1c0h2m1d0j2l1e0k2k1f0m2j1g0o2j1h0s0u1h0z2j1i102j1j090c1j112j1k080f1k122j1l070f1l12261l2a2d1l2f2k1m090f1m13201m2b2b1m2g2k1n060f1n13161n19211n2h2l1o070g1o14161o1b1p1o1x211o2i2m1p090g1p1c1o1p2i2m1q070g1q0r0r1q1c1n1q2i2n1r060g1r1c1l1r2i2n1s050b1s0d0d1s0f0h1s0v0v1s1d1k1s2j2o1t080c1t0j0l1t0y0y1t1e1j1t2k2o1u0a0b1u0l0m1u1e1i1u2l2o1v090b1v0m0n1v10101v1f1i1v2l2o1w08081w10111w1f1i1w2n2o1x06061x10121x1h1i1y03041y10101y2m2m';
 const COLS=114,ROWS=71,GRID=8.5,W=975,H=610;
 const dots=[];
 for(let i=0;i<RUNS.length;i+=6){const r=parseInt(RUNS.slice(i,i+2),36),a=parseInt(RUNS.slice(i+2,i+4),36),b=parseInt(RUNS.slice(i+4,i+6),36);for(let c=a;c<=b;c++)dots.push({x:(c+.5)*GRID,y:(r+.5)*GRID,on:1e9})}
 const byIndex=dots.slice(); // dot order shared with the server's ZIP-region table
 const ctx=canvas.getContext('2d');
 // Real lights first: each confirmed signup who shared a ZIP lights a dot in their region.
 // Then light spreads from them (and from a few random places) until the map is full.
 const SPEED=105; // px of map per second
 let t0=performance.now();
 function plan(real){
  const seeds=[];
  for(const [i,n] of real){
   const d0=byIndex[i];if(!d0)continue;
   // More people in one region light the nearest neighbouring dots too.
   const near=!actualOnly&&n>1?byIndex.map((d,j)=>[j,(d.x-d0.x)**2+(d.y-d0.y)**2]).sort((a,b)=>a[1]-b[1]).slice(0,Math.min(n,12)).map(a=>a[0]):[i];
   for(const j of near){const d=byIndex[j];d.real=true;seeds.push({x:d.x,y:d.y,t:Math.random()*1.2})}
  }
  const extra=actualOnly?0:Math.max(3,9-seeds.length);
  for(let i=0;i<extra;i++){const d=dots[Math.floor(Math.random()*dots.length)];seeds.push({x:d.x,y:d.y,t:(seeds.length?1.4:0)+i*0.55+Math.random()*0.4})}
  for(const d of dots){
   if(d.real){d.on=Math.min(...seeds.filter(s=>s.x===d.x&&s.y===d.y).map(s=>s.t));}
   else if(!spread)d.on=1e9;
   else{let t=1e9;for(const s of seeds){const v=s.t+Math.hypot(d.x-s.x,d.y-s.y)/SPEED;if(v<t)t=v}d.on=t+Math.random()*1.6}
   d.tw=Math.random()*6.28;d.sp=.6+Math.random()*1.4;
  }
  t0=performance.now();
 }
 // Pre-rendered glow sprite
 const glow=document.createElement('canvas');glow.width=glow.height=32;{const g=glow.getContext('2d'),r=g.createRadialGradient(16,16,0,16,16,16);r.addColorStop(0,'rgba(255,244,215,1)');r.addColorStop(.25,'rgba(226,205,160,.7)');r.addColorStop(1,'rgba(203,184,148,0)');g.fillStyle=r;g.fillRect(0,0,32,32)}
 let scale=1,visible=true,raf=0;
 function size(){const w=canvas.clientWidth,dpr=Math.min(devicePixelRatio||1,2);canvas.width=Math.round(w*dpr);canvas.height=Math.round(w*H/W*dpr);scale=canvas.width/W}
 function draw(now){
  const t=reduce?99:(now-t0)/1000;
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const r=GRID*.24*scale,g=GRID*2.1*scale;
  ctx.fillStyle='rgba(225,218,205,.17)';
  for(const d of dots){if(t<d.on){ctx.beginPath();ctx.arc(d.x*scale,d.y*scale,r,0,6.283);ctx.fill()}}
  for(const d of dots){
   if(t<d.on)continue;
   const age=t-d.on;
   // Flicker as it catches, then a steady glow with a gentle twinkle.
   let a=age<.45?(Math.random()<.5?.25:1)*Math.min(1,age*4+.2):.72+.28*Math.sin(t*d.sp+d.tw);
   if(d.real){
    // Keep the wick on the location; only the tip and halo move.
    const phase=d.tw, time=reduce?0:t;
    const shimmer=reduce?1:1+.13*Math.sin(time*11+phase)+.06*Math.sin(time*19-phase);
    const lean=reduce?0:r*(.66*Math.sin(time*4.2+phase)+.22*Math.sin(time*8.4-phase));
    const x=d.x*scale,y=d.y*scale+r*.5,h=r*4.1*shimmer,w=r*1.31;
    const tip=x+lean, halo=g*(2.12+.22*shimmer);
    ctx.globalAlpha=Math.min(1,(a+.24)*shimmer);
    ctx.drawImage(glow,x+lean*.42-halo/2,y-h*.53-halo/2,halo,halo);
    const flame=ctx.createLinearGradient(x,y,x,y-h);
    flame.addColorStop(0,'#ff9648');flame.addColorStop(.47,'#ffd58d');flame.addColorStop(1,'#fff6d9');
    ctx.fillStyle=flame;ctx.beginPath();ctx.moveTo(x,y);
    ctx.bezierCurveTo(x-w*1.85,y-r*.35,x-w*.95,y-h*.64,tip,y-h);
    ctx.bezierCurveTo(tip+w*.12,y-h*.63,x+w*1.95,y-h*.33,x+w*.91,y-r*.28);
    ctx.quadraticCurveTo(x+w*.55,y,x,y);ctx.fill();
    ctx.fillStyle='#fff8e3';ctx.globalAlpha=Math.min(1,a+.15);
    ctx.beginPath();ctx.ellipse(x+lean*.17,y-r*.86,w*.5,h*.22,lean/(r*5),0,6.283);ctx.fill();
    continue;
   }
   ctx.globalAlpha=a*.55;ctx.drawImage(glow,d.x*scale-g/2,d.y*scale-g/2,g,g);
   ctx.globalAlpha=Math.min(1,a+.1);ctx.fillStyle='#f6e8c8';ctx.beginPath();ctx.arc(d.x*scale,d.y*scale,r*1.15,0,6.283);ctx.fill();
  }
  ctx.globalAlpha=1;
  if(!reduce&&visible)raf=requestAnimationFrame(draw);
 }
 size();new ResizeObserver(()=>{size();if(reduce)draw(0)}).observe(canvas);
 const io=new IntersectionObserver(e=>{visible=e[0].isIntersecting;cancelAnimationFrame(raf);if(visible&&!reduce)raf=requestAnimationFrame(draw)});io.observe(canvas);
 // Wait briefly for real lights so the story starts with them; never hold the map back long.
 let started=false;
 const begin=(real,replace=false)=>{
  if(!started){started=true;plan(real||[])}
  else{ // Lights that arrive late switch on now, where the animation already is.
   const t=(performance.now()-t0)/1000;
   if(replace){
    const next=new Set();
    for(const [i,n] of real||[]){
     const d0=byIndex[i];if(!d0)continue;
     const near=!actualOnly&&n>1?byIndex.slice().sort((a,b)=>((a.x-d0.x)**2+(a.y-d0.y)**2)-((b.x-d0.x)**2+(b.y-d0.y)**2)).slice(0,Math.min(n,12)):[d0];
     for(const d of near)next.add(d);
    }
    for(const d of byIndex){
     if(next.has(d)&&!d.real){d.real=true;d.on=Math.min(d.on,t+Math.random()*.8)}
     else if(!next.has(d))d.real=false;
    }
   }else for(const [i] of real||[]){const d=byIndex[i];if(d&&!d.real){d.real=true;d.on=Math.min(d.on,t+Math.random()*.8)}}
  }
  dots.sort((a,b)=>(a.real?1:0)-(b.real?1:0));cancelAnimationFrame(raf);if(!reduce&&visible)raf=requestAnimationFrame(draw);else draw(0);
 };
 // The sky follows the lights: dusky gray while the map is dark, twilight blue
 // as it fills, near black once every light is on. Muted text lightens on gray.
 const SKY=[[88,88,90],[30,45,78],[14,13,12]],MUTE=[[222,220,214],[176,180,192],[145,141,133]],DIM=[[244,243,240],[214,216,224],[198,195,187]];
 const mix=(st,f)=>{const k=f<.5?0:1,u=f<.5?f*2:(f-.5)*2,a=st[k],b=st[k+1];return 'rgb('+a.map((v,i)=>Math.round(v+(b[i]-v)*u)).join(',')+')'};
 const meta=document.querySelector('meta[name="theme-color"]'),root=document.documentElement.style;
 let lastSky=-1;
 function paintSky(f){
  f=Math.round(f*200)/200;if(f===lastSky)return;lastSky=f;
  const e=f*f*(3-2*f); // ease in and out
  root.setProperty('--sky',mix(SKY,e));root.setProperty('--mute',mix(MUTE,e));root.setProperty('--dim',mix(DIM,e));
  if(meta)meta.content=mix(SKY,e);
 }
 function skyLoop(){
  const t=(performance.now()-t0)/1000;let n=0;for(const d of dots)if(t>=d.on)n++;
  paintSky(n/dots.length);
  if(!actualOnly&&n<dots.length)requestAnimationFrame(skyLoop);
 }
 if(!sky);else if(reduce)paintSky(1);else{paintSky(0);requestAnimationFrame(skyLoop)}
 setTimeout(()=>begin([...cityLights,...initialLights]),900);
 const pending=loadLights?loadLights(lightsUrl):fetch(lightsUrl).then(r=>r.ok?r.json():null);
 pending.then(j=>{
  if(!j)return;
  if(onCount)onCount(Number(j.count)||0,j);
  const lights=new Map(cityLights);
  if(Array.isArray(j.lights))for(const x of j.lights){
   if(Array.isArray(x)&&Number.isInteger(x[0])&&x[1]>0)lights.set(x[0],Math.max(lights.get(x[0])||0,x[1]));
  }
  begin([...lights],Boolean(loadLights&&!j.stale));
 }).catch(()=>{});
 draw(performance.now());
};
