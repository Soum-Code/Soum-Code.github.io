// A town by night, the agent that crosses it, and particle shapes, in plain WebGL2. No libraries.
// The page reads fine without any of this: every section is normal HTML.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const canvas = $('#scene'), enter = $('#enter'), main = $('main'), header = $('#top');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = matchMedia('(max-width: 900px)').matches;
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const mix = (a, b, t) => a + (b - a) * t;
  const TAU = Math.PI * 2, rnd = Math.random;

  /* ---------- page behaviour that does not need WebGL ---------- */

  // Which section is in the middle of the screen drives the menu, the shape and the dimming.
  const zones = [...document.querySelectorAll('[data-shape]')];
  const links = [...header.querySelectorAll('nav a')];
  let zone = null, onZone = () => {}, onMenu = () => {};

  function readZone() {
    const mid = innerHeight * 0.55;
    const z = zones.find((el) => { const r = el.getBoundingClientRect(); return r.top <= mid && r.bottom > mid; });
    if (!z || z === zone) return;
    zone = z;
    const id = (z.closest('main > section') || z).id;
    links.forEach((a) => (a.hash === '#' + id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
    const title = z.querySelector('[data-scramble]');
    if (title && !still) scramble(title);
    onZone(z, id);
  }

  function scramble(el) {
    const word = el.dataset.word || (el.dataset.word = el.textContent);
    el.setAttribute('aria-label', word);
    const t0 = performance.now(), glyphs = '/\\<>=+#01';
    cancelAnimationFrame(el.raf);
    (function step(now) {
      const n = ((now - t0) / 700) * word.length;
      el.textContent = [...word].map((c, i) => (i < n ? c : glyphs[(rnd() * glyphs.length) | 0])).join('');
      if (n < word.length) el.raf = requestAnimationFrame(step);
    })(t0);
  }

  addEventListener('scroll', readZone, { passive: true });
  addEventListener('resize', readZone);
  // The font and the hidden answers move the page after the browser has already jumped to a link such as /#car
  const linked = document.getElementById(location.hash.slice(1));
  if (linked) addEventListener('load', () => document.fonts.ready.then(() => linked.scrollIntoView({ behavior: 'instant' })));

  /* ---------- the experiments: each choice also changes the 3D shape ---------- */

  function show(el, shape) {
    const project = el.closest('.project');
    project.querySelectorAll('[data-shape]').forEach((z) => { z.dataset.shape = shape; });
    if (zone && project.contains(zone)) onZone(zone);
  }

  document.querySelectorAll('[data-play]').forEach((set) => {
    const results = set.closest('.play').querySelectorAll('[data-result]');
    const pick = (value) => results.forEach((p) => { p.hidden = p.dataset.result !== value; });
    const first = set.querySelector('input:checked');
    pick(first ? first.value : results[0].dataset.result);
    set.addEventListener('change', (e) => { pick(e.target.value); show(set, e.target.value); });
  });

  // Phone menu
  const menu = $('#menu');
  const openMenu = (on) => { if (on === header.classList.contains('open')) return; header.classList.toggle('open', on); menu.setAttribute('aria-expanded', on); onMenu(); if (on) links[0].focus(); };
  menu.hidden = false;
  menu.addEventListener('click', () => openMenu(!header.classList.contains('open')));
  document.addEventListener('click', (e) => { if (!menu.contains(e.target)) openMenu(false); }); // a link, or anywhere outside
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && header.classList.contains('open')) { openMenu(false); menu.focus(); } });

  const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) { canvas.remove(); readZone(); return; }

  /* ---------- shaders ---------- */

  const HEAD = '#version 300 es\nprecision highp float;\n';
  const NOISE = `
  float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
  float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
  float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*noise(p);p=p*2.03+7.1;a*=.5;}return s;}`;
  const QUAD = HEAD + 'out vec2 uv;void main(){uv=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(uv*2.-1.,1,1);}';

  const program = (vs, fs) => {
    const p = gl.createProgram();
    [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]].forEach(([type, src]) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(p, s);
    });
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const n = gl.getActiveUniform(p, i).name.replace('[0]', '');
      u[n] = gl.getUniformLocation(p, n);
    }
    return { p, u };
  };

  // The town: everything below is laid out in town units, then moved so that the place the camera looks at is the origin.
  const TOWN = `uniform vec4 uTown;uniform float uPower;
  float fed(float r){return smoothstep(-3.,3.,r-53.+56.*uPower);} // power comes back from the edge of town, behind the agent
  vec3 near(vec3 p){vec2 q=p.xz-uTown.xy;return vec3(uTown.z*q.x-uTown.w*q.y,p.y,uTown.w*q.x+uTown.z*q.y);}
  `;
  const HAZE = 'const vec3 HAZE=vec3(.085,.088,.150);\n';

  const sky = () => program(QUAD, HEAD + NOISE + HAZE + `
  in vec2 uv;out vec4 o;uniform float uT,uOn;uniform vec3 uF,uR,uU;uniform vec2 uShift;
  void main(){
    vec2 q=uv*2.-1.-uShift;vec3 d=normalize(uF+uR*q.x+uU*q.y);float y=max(d.y,0.);
    vec3 c=mix(HAZE*1.25+vec3(.10,.055,.02)*exp(-y*16.),vec3(.012,.022,.060),smoothstep(0.,.42,y)); // town glow on the horizon, blue hour above
    vec2 k=d.xz/(d.y+.12);float cloud=fbm(k*.8+uT*.006);
    c+=vec3(.050,.050,.085)*smoothstep(.45,.85,cloud)*smoothstep(0.,.1,y);
    vec2 g=k*34.;float st=hash(floor(g));
    c+=vec3(.8,.88,1.)*smoothstep(.978,1.,st)*smoothstep(.22,0.,length(fract(g)-.5))*smoothstep(.08,.3,y)*(1.-smoothstep(.35,.6,cloud))*1.6;
    o=vec4(c*uOn,1.);
  }`);

  // Streets: eight avenues and seven ring roads, the plan of a chariot wheel. Lamps throw pools of light on wet tar.
  const ground = () => program(HEAD + `uniform mat4 uVP;uniform vec2 uShift;uniform vec4 uTown;out vec3 P;out vec2 G;
  void main(){vec2 c=vec2(gl_VertexID&1,gl_VertexID>>1)*2.-1.;P=vec3(c.x*260.,0.,c.y*260.);
    G=vec2(uTown.z*P.x+uTown.w*P.z,-uTown.w*P.x+uTown.z*P.z)+uTown.xy;
    gl_Position=uVP*vec4(P,1.);gl_Position.xy+=uShift*gl_Position.w;}`,
  HEAD + NOISE + HAZE + `in vec3 P;in vec2 G;out vec4 o;uniform vec3 uEye,uGlow;uniform float uPower,uSolid,uFog;
  float fed(float r){return smoothstep(-3.,3.,r-53.+56.*uPower);}
  void main(){
    float r=length(G),a=atan(-G.y,G.x),k=floor(a/.7853982+.5),da=a-k*.7853982,spoke=mod(k,8.);
    float s=r*cos(da),t=r*sin(da),R=floor(r/7.+.5)*7.,dr=r-R;
    float ave=step(4.6,r)*step(r,53.),ring=step(6.9,R)*step(R,49.5),dead=step(.5,spoke)*step(spoke,1.5);
    float road=max(smoothstep(.86,.78,abs(t))*ave,smoothstep(.70,.62,abs(dr))*ring);
    bool sq=spoke<.5||spoke>2.5;float pd=length(vec2(s-21.,t)),plaza=max(sq?smoothstep(4.3,4.2,pd):0.,smoothstep(4.7,4.6,r));
    if(r<8.)pd=r;
    float fine=noise(G*9.),big=fbm(G*.35);
    vec3 alb=mix(vec3(.060,.062,.050)*(.5+big),vec3(.050,.050,.058)*(.7+.5*fine),road);
    float stones=smoothstep(.0,.10,abs(fract(pd*1.1)-.5))*.35+.65;alb=mix(alb,vec3(.115,.100,.090)*stones*(.75+.4*fine),plaza);
    float mark=road*(1.-plaza)*smoothstep(.05,.03,abs(t))*step(.5,fract(s*.9))*ave;
    float n=floor(6.2831853*max(R,7.)/2.6+.5),along=(fract(a/6.2831853*n+.5)-.5)*2.6,sl=(fract(s/2.2+.5)-.5)*2.2;
    float la=ave*exp(-(sl*sl+pow(abs(t)-.98,2.))*1.3)*(1.-plaza),lr=ring*exp(-(along*along+pow(dr-.85,2.))*1.3)*(1.-plaza)*step(1.4,abs(t));
    vec3 gold=vec3(1.,.56,.21),red=vec3(1.,.07,.03);
    vec3 c=alb*vec3(.55,.75,1.5)*.55+mark*vec3(.05);
    c+=(la*mix(gold,mix(red*.55,gold,fed(r)),dead)+lr*gold)*(alb*7.+.05)*(r<56.?1.:0.);
    c+=plaza*alb*gold*(.9+1.4*exp(-pow(pd-4.3,2.)*1.6));
    float puddle=smoothstep(.45,.68,fbm(G*.55+3.))*max(road,plaza);
    vec3 V=normalize(uEye-P),nn=normalize(vec3((noise(G*7.)-.5)*.10,1.,(noise(G*7.+9.)-.5)*.10)),L=vec3(0.,2.7,0.)-P;float d2=dot(L,L);L/=sqrt(d2);
    float fres=mix(.05,1.,pow(1.-max(dot(V,nn),0.),4.))*(.25+.75*puddle);
    c+=alb*uGlow*(max(L.y,0.)*4./(1.+d2*.35))+uGlow*fres*pow(max(dot(reflect(-V,nn),L),0.),mix(8.,30.,puddle))*.7+HAZE*fres*.8;
    float dist=length(P-uEye);
    c=mix(HAZE,c,exp(-dist*uFog));
    o=vec4(c*uSolid,1.);
  }`);

  // Houses, stair rooms and roof tanks. One small mesh each, drawn many times.
  const house = () => program(HEAD + TOWN + `
  layout(location=0) in vec3 aP;layout(location=1) in vec3 aN;layout(location=2) in vec4 aA;layout(location=3) in vec4 aB; // x z turn base, w h d seed
  uniform mat4 uVP;uniform vec2 uShift;uniform float uSolid;out vec3 P;out vec3 N;out vec3 Q;flat out vec4 K;flat out float D;flat out float F;
  void main(){
    float c=cos(aA.z),s=sin(aA.z),up=clamp(uSolid*2.4-length(aA.xy)*.026,0.,1.);up=1.-pow(1.-up,3.);
    Q=aP*aB.xyz;K=vec4(aB.xyz,fract(aB.w));D=floor(aB.w);F=fed(length(aA.xy));                // D: 0 house, 1 house without power, 2 roof things
    vec3 p=vec3(aA.x+c*Q.x+s*Q.z,(Q.y+aA.w)*up,aA.y-s*Q.x+c*Q.z);
    vec3 n=vec3(c*aN.x+s*aN.z,aN.y,-s*aN.x+c*aN.z);
    P=near(p);N=vec3(uTown.z*n.x-uTown.w*n.z,n.y,uTown.w*n.x+uTown.z*n.z);
    gl_Position=uVP*vec4(P,1.);gl_Position.xy+=uShift*gl_Position.w;
  }`, HEAD + NOISE + HAZE + `
  in vec3 P;in vec3 N;in vec3 Q;flat in vec4 K;flat in float D;flat in float F;out vec4 o;uniform vec3 uEye,uGlow;uniform float uFog;
  void main(){
    vec3 n=normalize(N);float side=abs(n.y)<.5?1.:0.,power=D>.5&&D<1.5?F:1.,h=K.w;
    bool wide=abs(abs(Q.x)-K.x*.5)>abs(abs(Q.z)-K.z*.5);float u=wide?Q.x:Q.z,w=wide?K.x:K.z;
    vec3 paint=mix(mix(vec3(.34,.27,.22),vec3(.22,.30,.31),step(.55,h)),vec3(.36,.24,.25),step(.82,h))*(.7+.45*noise(vec2(u,Q.y)*5.+h*50.));
    if(D>1.5)paint=vec3(.075,.078,.085);
    vec3 c=paint*vec3(.075,.105,.215)*(side>.5?.55+.45*max(dot(n,normalize(vec3(-.6,.3,.7))),0.):1.05);
    if(side>.5){
      float low=exp(-Q.y*1.25);if(D<1.5)c+=paint*mix(vec3(.30,.02,.01),vec3(1.05,.58,.22),power)*low;      // street light on the ground floor
      if(D<1.5){
        float cols=max(1.,floor(w/.44)),fx=(u/w+.5)*cols,fy=Q.y/.52;vec2 cell=floor(vec2(fx,fy)),q=fract(vec2(fx,fy))-.5;
        float r1=hash(cell+floor(h*917.)+(wide?3.:41.)*sign(wide?Q.z:Q.x)),lit=step(r1,.46)*step(Q.y,K.y-.12);
        lit*=.45+1.1*fract(r1*37.);
        float px=max(fwidth(fx),fwidth(fy)),pane=smoothstep(.27,.27-min(px,.2)-.02,abs(q.x))*smoothstep(.30,.30-min(px,.2)-.02,abs(q.y-.03));
        float bars=1.-.6*smoothstep(.05,.02,abs(q.x))*smoothstep(.35,.1,px);
        c=mix(c,c*.35,pane*.8);
        c+=vec3(1.,.60,.25)*mix(pane*bars*lit,.17,smoothstep(.5,1.4,px))*1.35*power;
        float slab=smoothstep(.10,.04,abs(fract(fy+.5)-.5)*.52)*smoothstep(.4,.1,px);c+=paint*slab*(.05+.25*low*power);
      }
    }else{
      vec2 e=vec2(K.x,K.z)*.5-abs(Q.xz);float edge=min(e.x,e.y);                 // roof: a parapet, stains, a lit stair
      c*=.75+.6*fbm(Q.xz*2.+h*30.);c*=mix(1.55,1.,smoothstep(.05,.09,edge))*mix(.6,1.,smoothstep(.09,.30,edge+step(edge,.09)));
    }
    vec3 L=vec3(0.,2.7,0.)-P;float d2=dot(L,L);
    c+=paint*uGlow*max(dot(n,L/sqrt(d2))*.75+.25,0.)*3.4/(1.+d2*.16);
    c=mix(HAZE,c,exp(-length(P-uEye)*uFog));
    o=vec4(c,1.);
  }`);

  // Street lamps and traffic. aK.x: 0 lamp (x, z, dead), 1 car on an avenue (avenue, start, speed), 2 car on a ring (radius, start, speed), 3 the agent's road (x, z, when)
  const lights = () => program(HEAD + TOWN + `layout(location=0) in vec4 aK;uniform mat4 uVP;uniform vec2 uShift;uniform float uT,uPx,uSolid,uFog,uAt;out vec4 C;
  void main(){
    vec3 p,col=vec3(1.,.62,.27)*2.3;float size=1.;
    if(aK.x<.5){p=vec3(aK.y,.95,aK.z);float dead=aK.w*(1.-fed(length(aK.yz)));col=mix(col,vec3(1.,.06,.03)*1.9*(.72+.28*sin(uT*3.+aK.y*5.)),dead);}
    else if(aK.x>2.5){float d=uAt-aK.w,head=exp(-max(d,0.)*70.);p=vec3(aK.y,.22,aK.z);size=d<0.?0.:.75+2.6*head;col=vec3(.30,1.,.84)*(.75+1.1*head);} // it glows, and leaves a line behind it
    else{float f=fract(aK.z+uT*aK.w*.004),lane=aK.w<0.?-.34:.34;size=.62;col=vec3(1.,.86,.66)*1.7;
      if(aK.x<1.5){float a=aK.y*.7853982,q=5.+f*48.;p=vec3(cos(a)*q-sin(a)*lane,.14,-sin(a)*q-cos(a)*lane);
        if(aK.y!=1.&&aK.y!=2.&&abs(q-21.)<4.4)size=0.;}
      else{float a=f*6.2831853,q=aK.y+lane;p=vec3(cos(a)*q,.14,-sin(a)*q);}}
    vec3 l=near(p);gl_Position=uVP*vec4(l,1.);float w=gl_Position.w;gl_Position.xy+=uShift*w;
    float px=uPx*size*.34/w;gl_PointSize=clamp(px,1.6,90.);
    C=vec4(col*min(1.,px/1.6*.8+.25)*exp(-w*uFog*.8)*smoothstep(.35,.9,uSolid)*step(.01,size),1.);
  }`, HEAD + 'in vec4 C;out vec4 o;void main(){float d=length(gl_PointCoord-.5)*2.;float a=max(1.-d,0.);o=vec4(C.rgb*(a*a*.55+smoothstep(.34,.18,d)*1.6),1.);}');

  // The plan of the town, drawn from the middle outwards while the page opens
  const wire = () => program(HEAD + TOWN + `
  layout(location=0) in vec3 aA;layout(location=1) in vec3 aB;layout(location=2) in vec2 aM; // t, delay
  uniform mat4 uVP;uniform vec2 uShift;uniform float uBuild,uSolid;out vec4 C;
  void main(){
    float p=clamp((uBuild*1.55-aM.y)/.55,0.,1.);
    gl_Position=uVP*vec4(near(mix(aA,aB,aM.x*p)),1.);gl_Position.xy+=uShift*gl_Position.w;
    C=vec4(vec3(1.,.78,.48)*(aM.x>p-.02&&p<1.?2.4:1.),step(.001,p)*(1.-uSolid)*.55);
  }`, HEAD + 'in vec4 C;out vec4 o;void main(){o=vec4(C.rgb*C.a,C.a);}');

  const beam = () => program(HEAD + `
  uniform mat4 uVP;uniform vec2 uShift;uniform vec3 uRight;out vec2 q;
  void main(){q=vec2(gl_VertexID&1,gl_VertexID>>1);
    vec3 P=vec3(0.,mix(.6,5.05,q.y),0.)+uRight*(q.x*2.-1.)*mix(2.5,1.25,q.y);
    gl_Position=uVP*vec4(P,1.);gl_Position.xy+=uShift*gl_Position.w;}`,
  HEAD + NOISE + `in vec2 q;out vec4 o;uniform vec3 uGlow;uniform float uT,uOn;
  void main(){float x=q.x*2.-1.;float a=exp(-x*x*5.)*(1.-x*x)*mix(.5,1.,q.y);
    a*=.45+.9*fbm(vec2(q.x*3.,q.y*2.-uT*.06));a*=smoothstep(0.,.12,q.y)*smoothstep(1.,.8,q.y);
    o=vec4(uGlow*a*.11*uOn,1.);}`);

  const point = () => program(HEAD + `
  layout(location=0) in vec4 aFrom;layout(location=1) in vec4 aTo;layout(location=2) in vec3 aS;
  uniform mat4 uVP;uniform vec2 uShift;uniform vec3 uMouse,uTint;
  uniform float uM,uT,uRot,uOn,uPx,uFlip,uGain,uBeat,uFar;out vec4 C;
  void main(){
    float m=clamp(uM*1.6-aS.x*.6,0.,1.);m=m*m*(3.-2.*m);
    vec3 p=mix(aFrom.xyz,aTo.xyz,m);
    float f=mix(aFrom.w,aTo.w,m),amb=step(1.5,max(aFrom.w,aTo.w));
    vec3 h=aS*6.2831;
    float burst=sin(m*3.14159)*(1.-amb)*smoothstep(.0,.5,distance(aFrom.xyz,aTo.xyz)); // grains that stay put stay calm
    vec3 flow=vec3(sin(p.y*2.3+h.x+uT*.6),cos(p.z*2.1+p.x*1.7+h.y+uT*.5),sin(p.x*2.2+h.z+uT*.55));
    p+=flow*burst*(.35+.75*aS.y);
    p+=flow*mix(.008,.05,aS.z*aS.z*aS.z)*(1.-amb);
    if(f>.05&&amb<.5)p+=vec3(sin(uT*9.+h.x*7.),cos(uT*11.+h.y*5.),sin(uT*8.+h.z*9.))*.022*f*step(.6,aS.y);
    float on=clamp(uOn*1.7-aS.y*.7,0.,1.);on=1.-pow(1.-on,3.);
    vec3 far=vec3(cos(h.x)*4.*aS.z,-2.1+aS.y*.2,sin(h.x)*4.*aS.z);     // rise off the plinth
    if(amb<.5)p=mix(far,p,on);else p+=vec3(sin(uT*.13+h.x),sin(uT*.17+h.y)*.6,cos(uT*.11+h.z))*.5;
    if(amb<.5)p*=1.+uBeat;
    float c=cos(uRot),s=sin(uRot);
    if(amb<.5)p=vec3(c*p.x+s*p.z,p.y,-s*p.x+c*p.z);
    p.y+=2.7;
    vec2 d=p.xy-uMouse.xy;float k=exp(-dot(d,d)*3.2)*uMouse.z*(1.-amb);
    float turn=h.x+uT*(aS.y-.5)*1.6;                                   // near the mouse each grain drifts its own way, so no hole opens
    p.xy+=vec2(cos(turn),sin(turn))*k*(.03+.24*aS.y);p.z+=k*(aS.x-.35)*1.3;
    if(uFlip>.5)p.y=-p.y;
    gl_Position=uVP*vec4(p,1.);
    float w=gl_Position.w/uFar,size=mix(.5,1.6,aS.z*aS.z*aS.z)*(1.+.5*f*(1.-amb));
    gl_PointSize=max(uPx*size*(uFlip>.5?2.6:1.)/w,1.);
    gl_Position.xy+=uShift*gl_Position.w;
    float tw=.72+.28*sin(uT*(1.+aS.y*2.5)+h.z*4.);
    vec3 col=mix(uTint*mix(vec3(1.2,.80,.50),vec3(.92,1.,1.12),smoothstep(.9,4.4,p.y)),vec3(1.,.07,.03)*1.6,clamp(f,0.,1.)*(1.-amb));
    float a=mix(.16+.5*aS.y*aS.y,.22,amb)*tw*on*uGain;
    a*=mix(1.25,.55,clamp((w-7.6)/3.6,0.,1.));                       // nearer grains brighter: gives volume
    a*=1.+k*.9+burst*.25;
    if(uFlip>.5)a*=.22*smoothstep(-5.2,-.8,p.y);
    C=vec4(col*a,1.);
  }`, HEAD + `in vec4 C;out vec4 o;void main(){float d=length(gl_PointCoord-.5)*2.;float a=max(1.-d,0.);o=vec4(C.rgb*a*a*(1.+a),1.);}`);

  const blur = () => program(QUAD, HEAD + `in vec2 uv;out vec4 o;uniform sampler2D uTex;uniform vec2 uDir;uniform float uCut;
  void main(){vec3 c=vec3(0.);float W=0.;
    for(int i=-6;i<=6;i++){float w=exp(-float(i*i)/14.);vec3 t=min(texture(uTex,uv+uDir*float(i)).rgb,vec3(6.));
      c+=max(t-uCut,0.)*w;W+=w;}
    o=vec4(c/W,1.);}`);

  // Last pass: bloom, film curve, and the liquid glass. Every glass panel and button on the page is a rounded box
  // here, so it bends the real scene behind it. Panels are one layer; buttons and droplets float above them.
  const GLASS = 30;
  const final = () => program(QUAD, HEAD + NOISE + `in vec2 uv;out vec4 o;
  uniform sampler2D uTex,uB1,uB2,uFrost;uniform float uT,uDim;
  uniform vec4 uBox[${GLASS}];uniform vec3 uPar[${GLASS}];uniform ivec3 uN;uniform vec2 uRes,uG;uniform vec3 uPtr;uniform vec4 uShade;
  vec3 box(vec2 p,vec4 b,float r){                                  // distance, and the way out
    vec2 q=p-b.xy,s=vec2(q.x<0.?-1.:1.,q.y<0.?-1.:1.),a=abs(q)-b.zw+r;
    float l=length(max(a,0.)),d=l+min(max(a.x,a.y),0.)-r;
    return vec3(d,(l>0.?max(a,0.)/l:(a.x>a.y?vec2(1.,0.):vec2(0.,1.)))*s);
  }
  vec3 look(vec2 u){return texture(uTex,u).rgb+texture(uB1,u).rgb*.6+texture(uB2,u).rgb*.95;}
  float rim(vec3 L,vec2 p,float bz){
    vec2 l=vec2(-.51,-.86),v=uPtr.xy-p;
    float a=dot(L.yz,l),s=.16+pow(max(a,0.),2.)*.95+pow(max(-a,0.),3.)*.5+uPtr.z*exp(-dot(v,v)/36000.)*.8;
    float x=clamp(-L.x/bz,0.,1.);
    return s*(smoothstep(1.5,.3,abs(L.x+1.1))*.72+pow(1.-x,5.)*.2*step(L.x,0.));
  }
  void main(){
    vec2 p=vec2(uv.x,1.-uv.y)*uRes;
    vec3 A=vec3(1e4,0.,0.),B=A;float bzA=24.,bzB=14.,fill=0.,sA=1.,sB=1.,clear=0.;           // sA, sB: how solid the glass is
    for(int i=0;i<uN.x;i++){vec3 t=box(p,uBox[i],uPar[i].x);if(t.x<A.x){A=t;sA=uPar[i].z;clear=uPar[i].y;}}
    for(int i=uN.x;i<uN.y;i++){vec3 t=box(p,uBox[i],uPar[i].x);if(t.x<B.x){B=t;sB=uPar[i].z;bzB=min(uPar[i].x,16.);fill=uPar[i].y*smoothstep(1.,-1.,t.x);}}
    for(int i=uN.y;i<uN.z;i++){                                     // droplets melt into what they touch
      vec3 t=box(p,uBox[i],uPar[i].x);float k=uPar[i].z,h=clamp(.5+.5*(B.x-t.x)/k,0.,1.);
      B=vec3(mix(B.x,t.x,h)-k*h*(1.-h),mix(B.yz,t.yz,h));bzB=mix(bzB,min(uPar[i].x,20.),h);sB=mix(sB,1.,h);
      fill=max(fill,uPar[i].y*smoothstep(k*.3,-k*.3,t.x));
    }
    sA*=uG.x;sB*=uG.y;
    float a=smoothstep(.8,-.8,A.x)*sA,b=smoothstep(.8,-.8,B.x)*sB;
    vec2 bend=-A.yz*pow(1.-clamp(-A.x/bzA,0.,1.),2.4)*54.*a-B.yz*pow(1.-clamp(-B.x/bzB,0.,1.),2.)*26.*b;
    bend*=vec2(1.,-1.)/uRes;
    vec3 c=look(uv+bend);
    if(a+b>0.){
      c.r=look(uv+bend*.8).r;c.b=look(uv+bend*1.2).b;                // red and blue bend differently
      vec3 f=texture(uFrost,uv+bend).rgb+texture(uB2,uv+bend).rgb*.9;
      c=mix(c,f,max(a*(.9-clear),b*.3));
    }
    c*=mix(1.,.62,smoothstep(.3,.95,length(uv-.5)*1.3));
    c*=uDim*.80;
    c=c*(2.51*c+.03)/(c*(2.43*c+.59)+.14);                        // filmic curve
    c=pow(clamp(c,0.,1.),vec3(1./2.0));
    vec2 q=(p-uShade.xy)/uShade.zw;                                // shade behind the text on the first and last screens
    c=mix(c,vec3(.024,.021,.024),uShade.z<0.?smoothstep(0.,.46,(p.y-uShade.y)/uShade.w)*-.88*uShade.z:.86*smoothstep(1.,.12,length(q)));
    c*=1.-.38*sA*exp(-max(A.x,0.)/20.)*(1.-a);                   // soft shadow under the panels
    c=mix(c,c*(.46+clear*.2)+vec3(.032,.028,.029),a);
    c+=b*vec3(.078,.064,.050);
    c=mix(c,vec3(.960,.925,.865),fill*b);
    c+=vec3(1.,.92,.80)*(rim(A,p,bzA)*sA*(1.-b)+rim(B,p,bzB)*sB*(1.-fill*.6));
    c+=(hash(uv*917.+fract(uT))-.5)*.022;                          // grain, hides banding in the dark
    o=vec4(max(c,vec3(.020,.018,.021)),1.);
  }`);

  /* ---------- geometry ---------- */

  // The town, seen as the wheel in the mark: eight avenues for spokes, ring roads, and squares where the projects stand.
  // Avenue 1 is the broken spoke: it has no power until the agent comes home on the last screen.
  const DEAD = 1, SQUARES = [0, 7, 6, 5, 4, 3], spot = (r, a) => [Math.cos(a) * r, -Math.sin(a) * r];
  const homesAt = [], tanks = [], lamps = [], lines = [];
  const free = (x, z, room) => { // clear of the avenues and the squares
    const r = Math.hypot(x, z), a = Math.atan2(-z, x), k = Math.round(a / (TAU / 8)), da = a - k * (TAU / 8);
    if (Math.abs(r * Math.sin(da)) < 1.05 + room || r < 5 + room) return false;
    return SQUARES.every((q) => { const [sx, sz] = spot(21, (q * TAU) / 8); return Math.hypot(x - sx, z - sz) > 4.6 + room; });
  };
  for (let band = 0; band < 8; band++) for (const row of [0, 1]) {
    const r = (band + 1) * 7 + (row ? 4.95 : 2.05), count = Math.floor((TAU * r) / 1.95), town = band < 6;
    for (let i = 0; i < count; i++) {
      if (!town && rnd() < 0.55 + 0.3 * (band - 6)) continue; // the edge of town thins out
      const a = ((i + 0.5 + (rnd() - 0.5) * 0.2) / count) * TAU, w = 1.2 + rnd() * 0.55, d = 1.35 + rnd() * 0.75, [x, z] = spot(r + (rnd() - 0.5) * 0.4, a);
      if (!free(x, z, 0.75)) continue;
      const floors = 1 + ((rnd() * (rnd() < 0.12 ? 6 : 3.4)) | 0), h = Math.min(floors, r > 14 && r < 30 ? 4 : 6) * 0.52 + 0.16, turn = a + TAU / 4 + (rnd() - 0.5) * 0.08;
      const off = Math.abs(Math.atan2(Math.sin(a - (DEAD * TAU) / 8), Math.cos(a - (DEAD * TAU) / 8))) * r < 3.6 ? 1 : 0;
      homesAt.push(x, z, turn, 0, w, h, d, off + rnd() * 0.99);
      const put = (u, v) => [x + Math.cos(turn) * u + Math.sin(turn) * v, z - Math.sin(turn) * u + Math.cos(turn) * v];
      if (rnd() < 0.6) homesAt.push(...put(w * 0.2, d * 0.22), turn, h, 0.5, 0.42, 0.55, 2 + rnd() * 0.9); // stair room
      if (rnd() < 0.75) tanks.push(...put(-w * 0.24, -d * 0.2 + rnd() * 0.3), 0, h + 0.06, 0.34, 0.36, 0.34, 2.5); // the black water tank on every roof
    }
  }
  for (let k = 0; k < 8; k++) {
    const a = (k * TAU) / 8, c = Math.cos(a), n = Math.sin(a), square = SQUARES.includes(k);
    for (let s = 5.5; s < 53; s += 2.2) { const q = Math.round(s / 2.2) * 2.2; if (square && Math.abs(q - 21) < 4.4) continue; for (const t of [-0.98, 0.98]) lamps.push(0, c * q - n * t, -n * q - c * t, k === DEAD ? 1 : 0); }
    if (square) for (let i = 0; i < 14; i++) { const [x, z] = spot(21, a), b = ((i + 0.5) / 14) * TAU; lamps.push(0, x + Math.cos(b) * 4.45, z + Math.sin(b) * 4.45, 0); }
    for (let i = 0; i < 16; i++) lamps.push(1, k, rnd(), (rnd() < 0.5 ? -1 : 1) * (3 + rnd() * 5));
    for (let i = 0; i < 12; i++) lines.push(...[0, 1].flatMap((t) => [c * (4.6 + i * 4), 0, -n * (4.6 + i * 4), c * (8.6 + i * 4), 0, -n * (8.6 + i * 4), t, i * 0.06]));
  }
  for (let R = 7; R < 50; R += 7) {
    const n = Math.floor((TAU * R) / 2.6 + 0.5);
    for (let i = 0; i < n; i++) { const [x, z] = spot(R + 0.85, (i / n) * TAU); if (free(x, z, 0.1)) lamps.push(0, x, z, 0); }
    for (let i = 0; i < R; i++) lamps.push(2, R, rnd(), (rnd() < 0.5 ? -1 : 1) * (60 / R + rnd() * 1.5));
    for (let i = 0; i < 96; i++) { const p = spot(R, (i / 96) * TAU), q = spot(R, ((i + 1) / 96) * TAU); lines.push(...[0, 1].flatMap((t) => [p[0], 0, p[1], q[0], 0, q[1], t, R / 70 + rnd() * 0.12])); }
  }
  for (let i = 0; i < 260; i++) { const [x, z] = spot(58 + rnd() ** 1.6 * 150, rnd() * TAU); lamps.push(0, x, z, 0); } // villages, far off
  // The agent's road: out of the hub, square to square by the ring road, then down the dead avenue from the far end.
  // One unit of "when" is one section of the page.
  for (let i = 0; i <= 2700; i++) {
    const at = i / 300, arc = clamp(at, 1, 6) - 1 + clamp(at - 6) * 2;
    lamps.push(3, ...spot(21 * clamp(at) + 29 * clamp(at - 7) - 50 * clamp(at - 8), (-arc * TAU) / 8), at);
  }
  const cube = [], drum = [];
  for (const [ax, sg] of [[0, 1], [0, -1], [1, 1], [2, 1], [2, -1]]) for (const [i, j] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) {
    const p = [0, 0, 0], n = [0, 0, 0]; p[ax] = sg / 2; n[ax] = sg; p[(ax + 1) % 3] = i / 2; p[(ax + 2) % 3] = j / 2; p[1] += 0.5; cube.push(...p, ...n);
  }
  for (let i = 0; i < 12; i++) {
    const [a, b] = [i, i + 1].map((k) => (k / 12) * TAU), at = (q, y) => [Math.cos(q) / 2, y, Math.sin(q) / 2], n = (q) => [Math.cos(q), 0, Math.sin(q)];
    drum.push(...at(a, 0), ...n(a), ...at(b, 0), ...n(b), ...at(b, 1), ...n(b), ...at(a, 0), ...n(a), ...at(b, 1), ...n(b), ...at(a, 1), ...n(a), 0, 1, 0, 0, 1, 0, ...at(a, 1), 0, 1, 0, ...at(b, 1), 0, 1, 0);
  }

  /* ---------- particle shapes: xyz + "this is the part that failed" ---------- */

  const N = small ? 16000 : 60000;
  const g = () => (rnd() + rnd() + rnd() - 1.5) / 1.5; // soft bell curve, -1..1
  const ball = (x, y, z, r, f = 0) => {
    const u = rnd() * 2 - 1, a = rnd() * TAU, s = Math.sqrt(1 - u * u), q = r * (rnd() < 0.8 ? 1 : Math.cbrt(rnd()));
    return [x + q * s * Math.cos(a), y + q * u, z + q * s * Math.sin(a), f];
  };
  const hoop = (r, tube, f = 0, a = rnd() * TAU) => {
    const b = rnd() * TAU, q = r + Math.cos(b) * tube;
    return [Math.cos(a) * q, Math.sin(a) * q, Math.sin(b) * tube, f];
  };
  const ease = (t) => t * t * (3 - 2 * t);

  // A part gives one grain: 4 numbers, or 4 for each state the shape can switch between.
  function make(parts, states = 1) {
    const W4 = states * 4, out = new Float32Array(N * W4), sum = parts.reduce((s, p) => s + p[0], 0);
    let acc = 0, k = 0;
    const list = parts.map(([w, fn]) => [(acc += w / sum), fn]);
    for (let i = 0; i < N; i++) {
      const r = (i + 0.5) / N;
      while (list[k][0] < r) k++;
      out.set(list[k][1](), i * W4);
    }
    // Shuffle so every grain travels when the shape changes
    for (let i = N - 1; i > 0; i--) {
      const j = (rnd() * (i + 1)) | 0;
      for (let c = 0; c < W4; c++) { const t = out[i * W4 + c]; out[i * W4 + c] = out[j * W4 + c]; out[j * W4 + c] = t; }
    }
    if (states === 1) return out;
    return Array.from({ length: states }, (_, s) => new Float32Array(N * 4).map((_, i) => out[(i >> 2) * W4 + s * 4 + (i & 3)]));
  }

  // Seen from above, the grains are light running along the streets. Home: the dead avenue burns red. Last screen: all gold.
  const plan = (broken) => {
    const drop = 2.7; // the shader lifts every shape by this much
    const street = () => { const i = (rnd() * 8) | 0, bad = broken && i === DEAD, r = 5 + rnd() ** 0.8 * 45, t = g() * (bad ? 1.1 : 0.7), a = (i * TAU) / 8; return [Math.cos(a) * r - Math.sin(a) * t, 0.4 + rnd() ** 3 * (bad ? 5 : 1.6) - drop, -Math.sin(a) * r - Math.cos(a) * t, bad ? 1 : 0]; };
    const ring = () => { const R = 7 * (1 + ((Math.sqrt(rnd()) * 7) | 0)), [x, z] = spot(R + g() * 0.6, rnd() * TAU); return [x, 0.4 + rnd() ** 3 * 1.4 - drop, z, 0]; };
    const hub = () => { const [x, z] = spot(4.4 * Math.sqrt(rnd()), rnd() * TAU); return [x, 0.3 + rnd() ** 4 * 9 - drop, z, 0]; };
    return make([[broken ? 46 : 40, street], [38, ring], [14, hub]]);
  };

  // Killpoint: a target. Its 42 discs are actions, each killed right after it went through. States: before, then the repeats under each guard.
  // By tool: 0-14 keep no record and take no key, 15-16 and 24-41 can be looked up, 17-23 honour a key. The first 21 do harm when repeated.
  const scope = () => {
    const twice = [() => false, () => true, (i) => i < 17 || i > 23, () => false];
    const at = (i) => { const [n, k, r] = i < 6 ? [6, i, 0.44] : i < 20 ? [14, i - 6, 0.94] : [22, i - 20, 1.42], a = ((k + 0.5) / n) * TAU; return [Math.cos(a) * r, Math.sin(a) * r]; };
    const disc = (extra) => () => {
      const i = (rnd() * 42) | 0, a = rnd() * TAU, r = 0.14 * (rnd() < 0.5 ? 1 : Math.sqrt(rnd())), [x, y] = at(i), z = (rnd() < 0.5 ? -1 : 1) * 0.03;
      return twice.flatMap((again, s) => {
        const two = extra && again(i), q = s === 3 && i < 15 ? 0.14 : r, d = two ? 0.085 : 0; // stopped for a person: an empty ring
        return [x + Math.cos(a) * q + d, y + Math.sin(a) * q + d, z + d * 2.4, two && i < 21 ? 1 : 0];
      });
    };
    const all = (p) => twice.flatMap(() => [...p, 0]);
    const hair = () => { const t = mix(1.5, 2.08, rnd()), b = g() * 0.018, k = (rnd() * 4) | 0, v = k % 2 ? -t : t; return all(k < 2 ? [v, b, g() * 0.02] : [b, v, g() * 0.02]); };
    return make([[42, disc(false)], [34, disc(true)], [13, () => all(hoop(1.74, 0.035).slice(0, 3))], [4, () => all(hoop(1.18, 0.008).slice(0, 3))], [3, () => all(hoop(0.69, 0.008).slice(0, 3))], [7, hair]], 4);
  };

  // RBAC-RAG: a padlock. Its three columns are ten right results each, for three ways to search. What a search misses falls out, red.
  // States: the caller may see less and less.
  const lock = () => {
    const recall = [[0.987, 0.987, 0.992], [0.091, 0.905, 1], [0.01, 0.746, 1], [0.001, 0.327, 1]];
    const all = (p) => recall.flatMap(() => [...p, 0]);
    const X = 1.38, LOW = -1.5, TOP = 0.42, R = 0.24;
    const bar = () => {
      const k = (rnd() * 3) | 0, u = rnd(), face = rnd() < 0.6, x = (k - 1) * 0.82 + (rnd() * 2 - 1) * 0.31;
      const y = LOW + 0.17 + (Math.floor(u * 10) + 0.3 + rnd() * 0.42) * 0.158, z = face ? 0.2 : (rnd() * 2 - 1) * 0.2;
      return recall.flatMap((row) => (u < row[k] ? [x, y, z, 0] : [(k - 1) * 0.95 + g() * 0.75, -1.98 + rnd() * rnd() * 0.3, 0.35 + g() * 0.6, 1]));
    };
    const body = () => { // a box with rounded corners: outline at the front and back, and the wall between
      const wide = 2 * (X - R), tall = TOP - LOW - 2 * R, arc = (TAU / 4) * R, t = rnd() * 2 * (wide + tall + 2 * arc), z = rnd() < 0.7 ? (rnd() < 0.5 ? -1 : 1) * 0.36 + g() * 0.015 : (rnd() * 2 - 1) * 0.36;
      const half = wide + tall + 2 * arc, m = t % half, flip = t > half ? -1 : 1, cy = (TOP + LOW) / 2, hy = (TOP - LOW) / 2;
      let x, y;
      if (m < wide) [x, y] = [m - wide / 2, hy];
      else if (m < wide + arc) { const a = TAU / 4 - (m - wide) / R; [x, y] = [X - R + Math.cos(a) * R, hy - R + Math.sin(a) * R]; }
      else if (m < wide + arc + tall) [x, y] = [X, hy - R - (m - wide - arc)];
      else { const a = -(m - wide - arc - tall) / R; [x, y] = [X - R + Math.cos(a) * R, R - hy + Math.sin(a) * R]; }
      return all([x * flip + g() * 0.012, cy + y * flip + g() * 0.012, z]);
    };
    const shackle = () => {
      const leg = 0.42, t = rnd() * (2 * leg + Math.PI * 0.82), b = rnd() * TAU, q = 0.82 + Math.cos(b) * 0.13, z = Math.sin(b) * 0.13;
      if (t < 2 * leg) return all([(t < leg ? -1 : 1) * q, TOP + (t % leg), z]);
      const a = (t - 2 * leg) / 0.82;
      return all([Math.cos(a) * q, TOP + leg + Math.sin(a) * q, z]);
    };
    return make([[52, bar], [26, body], [22, shackle]], 4);
  };

  // UpgradeGate: a gate with two doors. States: PASS open, UNDECIDED stuck halfway, FAIL shut and red.
  const gate = () => {
    const turn = [1.2, 0.62, 0], all = (p) => turn.flatMap(() => [...p, 0]), LOW = -1.95, TOP = 1.02;
    const block = (x, y, w, t, d) => () => { // edges and a light skin
      const p = [rnd() * 2 - 1, rnd() * 2 - 1, rnd() * 2 - 1], edge = rnd() < 0.6, by = edge ? [w, t, d] : [t * d, w * d, w * t];
      let ax = 0, q = rnd() * (by[0] + by[1] + by[2]); while (ax < 2 && (q -= by[ax]) > 0) ax++; // longer edges and larger faces get more grains
      for (let k = 0; k < 3; k++) if (edge ? k !== ax : k === ax) p[k] = p[k] < 0 ? -1 : 1;
      return all([x + p[0] * w, y + p[1] * t, p[2] * d]);
    };
    const door = () => {
      const side = rnd() < 0.5 ? -1 : 1, W = 1.16, kind = rnd();
      let u = rnd() * W, y = mix(LOW + 0.06, TOP - 0.06, rnd());
      if (kind < 0.62) u = (((rnd() * 6) | 0) / 5) * (W - 0.04) + 0.02 + g() * 0.018; // upright bars
      else if (kind < 0.9) y = [LOW + 0.08, -0.45, TOP - 0.08][(rnd() * 3) | 0] + g() * 0.03;
      else { const a = rnd() * TAU; u = W * 0.5 + Math.cos(a) * 0.3; y = -0.45 + Math.sin(a) * 0.3; }
      const z = g() * 0.03;
      return turn.flatMap((a, s) => [side * (1.18 - u * Math.cos(a) - z * Math.sin(a)), y, -u * Math.sin(a) + z, s === 2 ? 1 : 0]);
    };
    return make([[13, block(-1.42, -0.46, 0.2, 1.49, 0.2)], [13, block(1.42, -0.46, 0.2, 1.49, 0.2)], [13, block(0, 1.17, 1.95, 0.13, 0.27)], [8, block(0, 1.43, 1.45, 0.1, 0.22)], [5, block(0, 1.63, 0.9, 0.08, 0.18)], [48, door]], 3);
  };

  // AgentPulse: a heart drawn by 17 good answers, one heartbeat line each. A red line is a false alarm: 1 of them, or 16 with the drift signal on.
  const pulse = () => {
    const rows = 17, noisy = 11, quiet = 4, size = 1.5;
    const inside = (x, y) => { const q = x * x + y * y - 1; return q * q * q - x * x * y * y * y <= 0; };
    const bump = (x, c, w) => Math.exp(-(((x - c) / w) ** 2));
    const row = (r) => () => {
      const y = mix(-0.88, 1.06, r / (rows - 1)), c = 0.42 * Math.sin(r * 2.4) * (y < -0.3 ? 0.4 : 1);
      let x; do x = rnd() < 0.3 ? c + g() * 0.16 : (rnd() * 2 - 1) * 1.16; while (!inside(x, y));
      const beat = 0.21 * bump(x, c, 0.032) - 0.08 * bump(x, c + 0.07, 0.03) - 0.04 * bump(x, c - 0.06, 0.025) + 0.045 * bump(x, c + 0.24, 0.06);
      const wild = 0.055 * Math.sin(x * 31 + r * 2) + 0.045 * Math.sin(x * 67 + r), a = g() * 0.006, z = g() * 0.03 + 0.3 * Math.sqrt(clamp(1 - x * x * 0.7 - y * y * 0.6));
      const put = (bad) => [x * size, (y + (bad ? wild : beat) + a) * size - 0.12, z, bad ? 1 : 0];
      return [...put(r === noisy), ...put(r !== quiet)];
    };
    const rim = () => {
      const a = rnd() * TAU; let q = 1.5; while (!inside(Math.cos(a) * q, Math.sin(a) * q)) q -= 0.004;
      q += 0.05; const p = [Math.cos(a) * q * size + g() * 0.03, Math.sin(a) * q * size - 0.12 + g() * 0.03, g() * 0.09, 0];
      return [...p, ...p];
    };
    return make([...Array.from({ length: rows }, (_, r) => [4, row(r)]), [22, rim]], 2);
  };

  // Steps stacked on a false one. The red blocks above it are the ones each checker catches: 0, 0, 2 or 9 of 10.
  const tower = () => {
    const H = 0.25, n = 12, caught = [[], [], [4, 9], [2, 3, 4, 5, 6, 8, 9, 10, 11]];
    const slab = (i, f) => () => {
      const s = [0.86 - i * 0.02, H * 0.42, 0.6 - i * 0.014], p = [0, 0, 0], ax = (rnd() * 3) | 0;
      const sgn = () => (rnd() < 0.5 ? -1 : 1);
      if (rnd() < 0.42) { for (let k = 0; k < 3; k++) p[k] = k === ax ? rnd() * 2 - 1 : sgn(); } // edges
      else { const face = rnd() < 0.55 ? 2 : rnd() < 0.5 ? 0 : 1; for (let k = 0; k < 3; k++) p[k] = k === face ? sgn() : rnd() * 2 - 1; }
      let x = p[0] * s[0], y = p[1] * s[1]; const z = p[2] * s[2];
      const tilt = f ? 0.2 : i > 1 ? -0.03 * (i - 1) : 0, ox = f ? 0.34 : i > 1 ? 0.008 * (i - 1) ** 2 + 0.05 : 0;
      const c = Math.cos(tilt), q = Math.sin(tilt);
      [x, y] = [x * c - y * q + ox, x * q + y * c - 1.5 + (i + 0.5) * (H + 0.02) + (i > 1 ? 0.12 : f ? 0.05 : 0)];
      if (f && rnd() < 0.09) { x += rnd() * 0.7; y -= rnd() * 0.3; }
      return caught.flatMap((list) => [x, y, z, f || (list.includes(i) ? 0.85 : 0)]);
    };
    const parts = [];
    for (let i = 0; i < n; i++) parts.push([i === 1 ? 11 : 8, slab(i, i === 1 ? 1 : 0)]);
    return make(parts, 4);
  };

  // Halfway: a file torn in half. States: before, then after a crash and a retry at three different moments.
  const sheet = () => {
    const X = 1.12, Y = 1.45, fold = 0.42, LEFT = -0.72;
    const word = (text) => {
      const c = document.createElement('canvas'), q = c.getContext('2d', { willReadFrequently: true }), ink = [];
      c.width = 260; c.height = 130;
      q.font = '700 104px Consolas, "Roboto Mono", Menlo, monospace'; q.textBaseline = 'alphabetic'; q.fillText(text, 4, 92);
      const d = q.getImageData(0, 0, 260, 130).data;
      for (let y = 0; y < 130; y++) for (let x = 0; x < 260; x++) if (d[(y * 260 + x) * 4 + 3] > 128) ink.push([x / 150, (92 - y) / 150]);
      return (row) => { const [x, y] = ink[(rnd() * ink.length) | 0]; return [LEFT + x + rnd() / 150, 0.52 - row * 0.62 + y + rnd() / 150, 0.05 + g() * 0.03]; };
    };
    const one = word('one'), ex = word('x');
    const corners = [[-X, -Y], [X, -Y], [X, Y - fold], [X - fold, Y], [-X, Y], [-X, -Y]];
    const edge = () => {
      let i = (rnd() * 6) | 0, t = rnd(), a, b;
      if (i === 5) [a, b] = rnd() < 0.5 ? [[X - fold, Y], [X - fold, Y - fold]] : [[X - fold, Y - fold], [X, Y - fold]];
      else [a, b] = [corners[i], corners[i + 1]];
      return [mix(a[0], b[0], t) + g() * 0.012, mix(a[1], b[1], t) + g() * 0.012, (rnd() < 0.5 ? -1 : 1) * 0.05 + g() * 0.01];
    };
    const gaps = [0.16, 0, 0.42, 0.42]; // a safe retry leaves the file whole
    const seam = (x) => 0.36 + 0.07 * (Math.abs((((x + 9) * 3.2) % 2) - 1) * 2 - 1);
    const tear = (p, s) => { const [x, y, z, f] = p, q = gaps[s]; return y > seam(x) ? [x - q * 0.35 - (y - 0.4) * q * 0.22, y + q * 0.55 + x * q * 0.22, z, f] : [x + q * 0.2, y - q * 0.3, z, f]; };
    const all = (p, f = 0) => [0, 1, 2, 3].flatMap((s) => tear([...p, f], s));
    const rip = () => { const x = (rnd() * 2 - 1) * X, up = rnd() < 0.5 ? 0.012 : -0.012, e = edge(); return gaps.flatMap((q, s) => tear(q ? [x, seam(x) + up, g() * 0.05, 0] : [...e, 0], s)); };
    const paper = () => { const x = (rnd() * 2 - 1) * X, y = (rnd() * 2 - 1) * Y; return x - (X - fold) + (y - (Y - fold)) > fold ? edge() : [x, y, g() * 0.05]; };
    return make([
      [26, () => all(edge())],
      [9, rip],
      [12, () => all(paper())],
      [9, () => { const i = (rnd() * 4) | 0; return all([LEFT - 0.2 + g() * 0.02, 0.62 - i * 0.62 + g() * 0.02, 0.06]); }], // line marks
      [26, () => { const p = one(0), a = rnd() * TAU, r = 0.4 + rnd() * 1.5; // the old text, spilled when the file is emptied
        return [...tear([...p, 0], 0), ...p, 0, Math.cos(a) * r + 0.3, -1.75 + rnd() * rnd() * 1.1, Math.sin(a) * r * 0.7 + 0.5, 1, ...tear([...p, 0], 3)]; }],
      [12, () => { const p = ex(1); return [...tear([...edge(), 0], 0), ...p, 0, ...tear([...p, 0], 2), ...tear([...p, 0], 3)]; }],
      [12, () => { const p = ex(1); return [...tear([...edge(), 0], 0), ...p, 0, ...tear([...p, 0], 2), ...tear([...ex(2), 1], 3)]; }],
    ], 4);
  };

  // On a phone the panel covers the lower half of a shape, so these are smaller and higher there.
  const lift = (build) => () => { const list = build(); if (small) list.forEach((d) => d.forEach((v, i) => { if (i % 4 < 3) d[i] = v * 0.7 + (i % 4 === 1 ? 0.55 : 0); })); return list; };

  // Shapes are built when first needed, or in quiet moments after the page has opened.
  const groups = [
    [['broken'], () => [plan(true)]], [['scope', 'scope.a', 'scope.b', 'scope.c'], lift(scope)], [['lock', 'lock.b', 'lock.c', 'lock.d'], lift(lock)],
    [['gate', 'gate.b', 'gate.c'], lift(gate)], [['pulse', 'pulse.on'], lift(pulse)],
    [['tower', 'tower.self', 'tower.other', 'tower.prm'], tower], [['sheet', 'sheet.a', 'sheet.b', 'sheet.c'], lift(sheet)], [['whole'], () => [plan(false)]],
  ];
  // A few grains stay behind as dust in the air (w = 2 marks them)
  const dust = Array.from({ length: Math.round(N * 0.014) }, () => [(rnd() - 0.5) * 15, rnd() * 6 - 2.4, 5 - rnd() * 13, 2]).flat();
  const shapes = {};
  const shapeOf = (name) => {
    if (!shapes[name]) {
      const [names, build] = groups.find(([n]) => n.includes(name)), list = build();
      names.forEach((n, k) => { list[k].set(dust); shapes[n] = list[k]; });
    }
    return shapes[name];
  };
  groups.forEach(([n], k) => setTimeout(() => shapeOf(n[0]), 700 + k * 220));
  const seeds = new Float32Array(N * 3).map(() => rnd());

  /* ---------- GL setup ---------- */

  let P, VAO, buf, fbo;
  const half = gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float');

  function vao(data, layout, stride, usage = gl.STATIC_DRAW) {
    const v = gl.createVertexArray(), b = gl.createBuffer();
    gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, usage);
    let off = 0;
    layout.forEach((size, i) => { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, size, gl.FLOAT, false, stride * 4, off * 4); off += size; });
    return v;
  }

  let from = shapeOf('broken').slice(), to = shapes.broken, morph = 1, shapeName = 'broken';

  function setup() {
    P = { sky: sky(), ground: ground(), house: house(), lights: lights(), wire: wire(), beam: beam(), point: point(), blur: blur(), final: final() };
    VAO = { none: gl.createVertexArray(), wire: vao(new Float32Array(lines), [3, 3, 2], 8), lights: vao(new Float32Array(lamps), [4], 4) };
    for (const [name, mesh, list] of [['house', cube, homesAt], ['tank', drum, tanks]]) {
      VAO[name] = vao(new Float32Array(mesh), [3, 3], 6);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(list), gl.STATIC_DRAW);
      for (const i of [2, 3]) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 32, (i - 2) * 16); gl.vertexAttribDivisor(i, 1); }
    }
    VAO.point = gl.createVertexArray(); gl.bindVertexArray(VAO.point);
    buf = [from, to, seeds].map((d, i) => {
      const b = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, d, i < 2 ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, i < 2 ? 4 : 3, gl.FLOAT, false, 0, 0);
      return b;
    });
    fbo = null;
  }

  let W = 0, H = 0, quality = small ? 1.25 : 1.5;

  function target(w, h) {
    const tex = gl.createTexture(), f = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, half ? gl.RGBA16F : gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, f, w, h, free() { gl.deleteTexture(tex); gl.deleteFramebuffer(f); } };
  }

  function resize() {
    const s = Math.min(devicePixelRatio || 1, quality);
    const w = Math.max(2, Math.round(canvas.clientWidth * s)), h = Math.max(2, Math.round(canvas.clientHeight * s));
    if (fbo && w === W && h === H) return;
    W = canvas.width = w; H = canvas.height = h;
    if (fbo) { fbo.all.forEach((t) => t.free()); gl.deleteFramebuffer(fbo.ms); fbo.rb.forEach((r) => gl.deleteRenderbuffer(r)); }
    const color = half ? gl.RGBA16F : gl.RGBA8;
    const most = gl.getInternalformatParameter(gl.RENDERBUFFER, color, gl.SAMPLES);
    const samples = Math.min(4, most && most.length ? most[0] : 0);
    const ms = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, ms);
    const rb = [[color, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].map(([fmt, at]) => {
      const r = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, r);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, fmt, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, r);
      return r;
    });
    const q = (d) => [Math.max(2, (w / d) | 0), Math.max(2, (h / d) | 0)];
    const t = { ms, rb, scene: target(w, h), a: target(...q(4)), b: target(...q(4)), c: target(...q(12)), d: target(...q(12)), e: target(...q(4)), f: target(...q(4)), g: target(...q(8)), h: target(...q(8)) };
    t.all = [t.scene, t.a, t.b, t.c, t.d, t.e, t.f, t.g, t.h];
    fbo = t;
  }

  /* ---------- liquid glass: reads where the page's panels and buttons are, every frame ---------- */

  const slabs = [...document.querySelectorAll('.play, .sum, .panels, .top nav')];
  const pills = [...document.querySelectorAll('main .btn, fieldset:not(.line) label')];
  const nav = header.querySelector('nav'), lens = $('#hold');
  // A droplet slides to its target like a spring. It moves inside `home`, so scrolling never shakes it.
  const drops = [
    { home: nav, to: () => nav.querySelector('[aria-current]'), fill: 0.1 },
    ...[...document.querySelectorAll('fieldset')].map((f) => ({ home: f, to: () => { const i = f.querySelector(':checked'); return i && i.parentElement; }, fill: f.matches('.line') ? 0.1 : 0.94 })),
  ];
  const hovers = matchMedia('(hover:hover)').matches; // a tap leaves :hover stuck on phones
  const homes = [...document.querySelectorAll('.home')];
  const warm = new WeakMap(); // how lit each button is, eased
  const ptr = { x: -999, y: -999, on: 0, goal: 0 }; // lights the glass edges near the mouse
  const boxes = new Float32Array(GLASS * 4), pars = new Float32Array(GLASS * 3);
  const drop = { at: 0, v: 0, to: null }; // the phone menu: a drop that pours out of its button
  let glassDt = 0;

  // The page's text scrolls under the header buttons, and the scene is behind that text. So each button carries
  // its own copy of the glass, taken from the finished frame.
  const chips = [...header.querySelectorAll('.btn')].map((btn) => {
    const chip = document.createElement('canvas');
    btn.prepend(chip);
    return { btn, chip, ctx: chip.getContext('2d') };
  });
  function copyGlass() {
    const k = canvas.width / canvas.clientWidth;
    chips.forEach(({ btn, chip, ctx }) => {
      const q = btn.getBoundingClientRect(), w = Math.round(q.width * k), h = Math.round(q.height * k);
      if (!w) return;
      if (chip.width !== w || chip.height !== h) { chip.width = w; chip.height = h; }
      ctx.drawImage(canvas, q.left * k, q.top * k, q.width * k, q.height * k, 0, 0, w, h);
    });
  }

  function pour(u) {
    const dt = Math.min(glassDt, 0.034), vh = canvas.clientHeight; glassDt = 0;
    let n = 0;
    const put = (x, y, w, h, r, fill = 0, k = 1) => { // fill: how white (for a panel, how clear). k: strength of a panel or button, stickiness of a droplet
      if (n >= GLASS || w < 1 || y + h < -60 || y > vh + 60) return;
      boxes.set([x + w / 2, y + h / 2, w / 2, h / 2], n * 4); pars.set([Math.min(r, w / 2, h / 2), fill, k], n * 3); n++;
    };
    const rect = (el) => el.getBoundingClientRect();
    const count = [0, 0, 0], phone = innerWidth <= 900, open = phone && header.classList.contains('open');
    const page = phone ? clamp(1 - drop.at * 2.5) : 1; // the page's own glass clears away while the menu is open
    if (S.burst < 1) { // the door is a lens; opening it, the lens swells past the edges of the screen
      const q = rect(lens), g = q.width * ease(S.burst) * 9;
      if (q.width) S.door = [q.left, q.top, q.width];
      if (S.door) put(S.door[0] - g / 2, S.door[1] - g / 2, S.door[2] + g, S.door[2] + g, 9999);
      count[1] = count[2] = n;
    } else {
      if (open) drop.to = rect(nav);
      if (still) drop.at = +open; else { drop.v += ((open - drop.at) * 190 - drop.v * 21) * dt; drop.at += drop.v * dt; }
      if (phone && drop.to && drop.at > 0.02) {
        const m = drop.at, a = rect(menu), b = drop.to, w = Math.max(20, mix(a.width, b.width, m)), h = Math.max(20, mix(a.height, b.height, m));
        put(mix(a.right, b.right, m) - w, mix(a.top, b.top, m), w, h, 28, 0.5, clamp(m * 5 - 0.4));
      }
      if (page > 0) slabs.forEach((el) => { if (phone && el === nav) return; const q = rect(el); put(q.left, q.top, q.width, q.height, el === nav ? 22 : phone ? 24 : 30, 0, page); });
      count[0] = n;
      const pill = (el, k) => {
        const q = rect(el); if (!q.width || q.bottom < -60 || q.top > vh + 60) return;
        const goal = el.matches('.solid') ? 0.94 : hovers && el.matches('.btn:hover') ? 0.9 : 0;
        const v = mix(warm.get(el) ?? goal, goal, still ? 1 : 1 - Math.exp(-dt * 12)); warm.set(el, v);
        put(q.left, q.top, q.width, q.height, 99, v, k);
      };
      chips.forEach((c) => pill(c.btn, 1));
      if (page > 0) pills.forEach((el) => pill(el, page));
      count[1] = n;
      drops.forEach((d) => {
        const mine = d.home === nav, el = phone && mine !== open ? null : d.to(), H = rect(d.home), q = el && rect(el), on = q && q.width > 0;
        if (mine && phone && drop.at < 0.6) { d.at = null; d.size = 0; return; }
        if (!H.width || H.bottom < -80 || H.top > vh + 80) return;
        if (on) { d.goal = [q.left - H.left, q.top - H.top, q.width, q.height]; }
        if (!d.goal) return;
        if (!d.at || still) { d.at = [...d.goal]; d.v = [0, 0, 0, 0]; d.size = d.size ?? 0; }
        for (let k = 0; k < 4; k++) { d.v[k] += ((d.goal[k] - d.at[k]) * 210 - d.v[k] * 21) * dt; d.at[k] += d.v[k] * dt; }
        d.size = mix(d.size, on ? 1 : 0, still ? 1 : 1 - Math.exp(-dt * 11));
        if (d.size < 0.02) { d.at = null; return; }
        const fast = Math.min(26, Math.hypot(d.v[0], d.v[1]) * 0.05), pad = (1 - d.size) * d.at[3] * 0.5;
        put(H.left + d.at[0] + pad, H.top + d.at[1] + pad, d.at[2] - pad * 2, d.at[3] - pad * 2, 99, d.fill * d.size, 3 + fast);
      });
      count[2] = n;
    }
    gl.uniform4fv(u.uBox, boxes); gl.uniform3fv(u.uPar, pars); gl.uniform3i(u.uN, ...count);
    const home = homes.map(rect).find((q) => q.bottom > 0 && q.top < vh), W = innerWidth, y = home && home.top, H = home && home.height;
    if (!home) gl.uniform4f(u.uShade, -1e5, -1e5, 1, 1);
    else if (W <= 900) gl.uniform4f(u.uShade, 0, y + H * 0.38, Math.min(-0.001, -page), H * 0.62);
    else gl.uniform4f(u.uShade, home.left + W * 0.09 + 170, y + H * 0.85, W * 0.46, H * 0.56);
    gl.uniform2f(u.uRes, canvas.clientWidth, vh); gl.uniform2f(u.uG, S.glass, S.burst < 1 ? S.build ** 0.3 * (1 - S.burst) + (entered ? 0 : 0.6 * (1 - S.build ** 0.3)) : S.glass);
    gl.uniform3f(u.uPtr, ptr.x, ptr.y, ptr.on);
  }

  /* ---------- state ---------- */

  const looks = { // camera swing, brightness (dense shapes need less)
    broken: { yaw: 0 }, scope: { yaw: 0.12, gain: 0.8 }, lock: { yaw: -0.1, gain: 0.8 }, gate: { yaw: 0.14 },
    pulse: { yaw: -0.18 }, tower: { yaw: 0.2 }, sheet: { yaw: -0.08, gain: 0.8 }, whole: { yaw: 0 },
  };
  const lookOf = (name) => looks[name.split('.')[0]];
  const calm = ['whole', 'scope', 'scope.c', 'lock', 'gate', 'gate.b', 'sheet', 'sheet.a']; // nothing has failed here, so no red light
  const SAND = [1.08, 0.88, 0.64];
  const S = { y: 0, build: 0, solid: 0, on: 0, dim: 1, yaw: 0, sx: 0, sy: 0, mx: 0, my: 0, push: 0, bad: 1, gain: 1, hush: 1, burst: 0, glass: 0 };
  const goal = { dim: 1, hush: 1, sx: 0, sy: 0, mx: 0, my: 0, push: 0 };
  let entered = false, holding = false, auto = false, T = 0, last = 0, raf = 0;

  // Freeze the grains where they are now, then send them to the new shape.
  function morphTo(name) {
    if (name === shapeName) return;
    const now = new Float32Array(N * 4);
    for (let i = 0; i < N; i++) {
      const m = ease(clamp(morph * 1.6 - seeds[i * 3] * 0.6));
      for (let c = 0; c < 4; c++) now[i * 4 + c] = mix(from[i * 4 + c], to[i * 4 + c], m);
    }
    from = now; to = shapeOf(name); shapeName = name; morph = still ? 1 : 0;
    [from, to].forEach((d, i) => { gl.bindBuffer(gl.ARRAY_BUFFER, buf[i]); gl.bufferSubData(gl.ARRAY_BUFFER, 0, d); });
  }

  let current = null;
  onZone = (z) => {
    current = z;
    morphTo(z.dataset.shape);
    place();
  };
  function place() {
    if (!current) return;
    const tall = innerWidth <= 900 || innerWidth < innerHeight;
    const text = 'dim' in current.dataset && !header.classList.contains('open'); // reading: the scene steps back, the grains most of all
    goal.dim = text ? 0.42 : 1; goal.hush = text ? 0.5 : 1;
    goal.sx = tall ? 0 : current.classList.contains('home') ? 0.44 : text ? -0.1 : -0.28;
    goal.sy = tall ? (current.classList.contains('home') ? 0.46 : 0.34) : 0;
    if (still) { settle(); draw(); }
  }
  onMenu = place; // with the menu open there is no text to read, so the scene brightens
  function settle() {
    S.build = S.solid = S.on = S.burst = S.glass = 1; S.dim = goal.dim; S.hush = goal.hush; S.sx = goal.sx; S.sy = goal.sy;
    const look = lookOf(shapeName);
    S.yaw = look.yaw; S.gain = look.gain || 1; S.bad = calm.includes(shapeName) ? 0 : 1;
  }

  /* ---------- frame ---------- */

  function step(dt) {
    T += dt; glassDt = dt;
    ptr.on = mix(ptr.on, ptr.goal, 1 - Math.exp(-dt * 9));
    if (!entered) {
      S.build = clamp(S.build + (holding || auto ? dt / (auto ? 0.8 : 1.5) : -dt / 0.8));
      $('#ring').style.strokeDashoffset = 1 - S.build;
      if (S.build >= 1) finishIntro();
    } else {
      S.build = 1;
      S.burst = clamp(S.burst + dt / 0.75);
      if (S.burst === 1) S.glass = clamp(S.glass + dt / 0.9);
      S.solid = clamp(S.solid + dt / 2.2);
      if (S.solid > 0.3) S.on = clamp(S.on + dt / 2.4);
    }
    morph = clamp(morph + dt / 1.7);
    const k = 1 - Math.exp(-dt * 3), fast = 1 - Math.exp(-dt * 7), look = lookOf(shapeName);
    for (const n of ['dim', 'hush', 'sx', 'sy']) S[n] = mix(S[n], goal[n], k);
    for (const n of ['mx', 'my', 'push']) S[n] = mix(S[n], goal[n], fast);
    S.yaw = mix(S.yaw, look.yaw, k * 0.6);
    S.gain = mix(S.gain, look.gain || 1, k);
    S.bad = mix(S.bad, calm.includes(shapeName) ? 0 : 1, k);
    S.y = mix(S.y, scrollY, 1 - Math.exp(-dt * 5));
  }

  // The flight. Every section has a place in town; between two sections the page scrolls the drone from one to the next.
  // r, a: the place it looks at. yaw: the side it looks from. e: how steeply it looks down.
  const high = (dist, e) => ({ x: 0, z: 0, dist, e, up: 0, high: 1 });
  const stops = [...document.querySelectorAll('main > section')].map((el, i) => {
    const square = SQUARES[i - 1], [x, z] = spot(21, ((square || 0) * TAU) / 8);
    if (square !== undefined) return { el, x, z, yaw: TAU / 4 - ((i - 1) * TAU) / 8, dist: 9.6, e: 0.17, up: 2.6, high: 0 };
    return { el, yaw: i ? -TAU / 2 : 0, ...(el.id === 'more' ? high(34, 0.62) : el.id === 'about' ? high(50, 0.8) : high(74, 0.98)) };
  });
  function flight() {
    const lag = scrollY - S.y, tops = stops.map((s) => s.el.getBoundingClientRect().top + lag), vh = innerHeight;
    let i = tops.length - 1; while (i > 0 && tops[i] > vh * 1.05) i--;
    const a = stops[Math.max(0, i - 1)], b = stops[i], t = i ? ease(clamp(1.05 - tops[i] / vh)) : 1, out = { at: i && i - 1 + t };
    for (const k of ['x', 'z', 'yaw', 'dist', 'e', 'up', 'high']) out[k] = mix(a[k], b[k], t);
    const hop = Math.sin(Math.PI * t) * (1 - out.high); // rise over the roofs on the way
    out.dist += hop * 9; out.e += hop * 0.28;
    const end = i + 1 < tops.length ? tops[i + 1] : tops[i] + vh, along = clamp((vh * 0.55 - tops[i]) / Math.max(1, end - tops[i]));
    out.turn = (along - 0.5) * 0.42 * t * (1 - out.high); // and drift round the square while a section is read
    return out;
  }

  function camera() {
    const asp = W / H, tall = asp < 1, way = flight();
    const out = 1 - ease(S.solid), dist = way.dist * (tall ? 1.32 : 1) * (1 + out * 0.35);
    const yaw = S.yaw * (1 - way.high) + way.turn + S.mx * 0.07, e = way.e + S.my * 0.03;
    const eye = [Math.sin(yaw) * dist * Math.cos(e), way.up + dist * Math.sin(e), Math.cos(yaw) * dist * Math.cos(e)], at = [0, way.up, 0];
    const norm = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };
    const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const f = norm(at.map((v, i) => v - eye[i])), r = norm(cross(f, [0, 1, 0])), u = cross(r, f);
    const tan = 0.385, near = 0.4, far = 420, A = -(far + near) / (far - near), B = (-2 * far * near) / (far - near);
    const rows = [[...r.map((v) => v / (tan * asp)), -dot(r, eye) / (tan * asp)], [...u.map((v) => v / tan), -dot(u, eye) / tan], [...f.map((v) => -v * A), dot(f, eye) * A + B], [...f, -dot(f, eye)]];
    const vp = new Float32Array(16);
    for (let c = 0; c < 4; c++) for (let q = 0; q < 4; q++) vp[c * 4 + q] = rows[q][c];
    // cursor on the plane the shape stands in
    const nx = (S.mx - S.sx) * tan * asp, ny = (S.my - S.sy) * tan;
    const d = f.map((v, i) => v + r[i] * nx + u[i] * ny), t = -eye[2] / d[2];
    return { vp, eye, r, f, u, wide: tan * asp, tan, dist, way, mouse: [eye[0] + d[0] * t, eye[1] + d[1] * t, S.push * (1 - way.high)] };
  }

  function draw() {
    resize();
    if (still) S.y = scrollY;
    const cam = camera(), low = 1 - cam.way.high, pulseGlow = 0.9 + 0.1 * Math.sin(T * 0.9);
    const lit = S.on * pulseGlow, glow = SAND.map((v, i) => (v * 0.85 + [0.32, 0.02, 0][i] * S.bad) * lit * low);
    const use = (p) => {
      gl.useProgram(p.p);
      if (p.u.uVP) gl.uniformMatrix4fv(p.u.uVP, false, cam.vp);
      if (p.u.uShift) gl.uniform2f(p.u.uShift, S.sx, S.sy);
      if (p.u.uT) gl.uniform1f(p.u.uT, T);
      if (p.u.uSolid) gl.uniform1f(p.u.uSolid, S.solid);
      if (p.u.uGlow) gl.uniform3fv(p.u.uGlow, glow);
      if (p.u.uEye) gl.uniform3fv(p.u.uEye, cam.eye);
      if (p.u.uTown) gl.uniform4f(p.u.uTown, cam.way.x, cam.way.z, Math.cos(cam.way.yaw), Math.sin(cam.way.yaw));
      if (p.u.uPower) gl.uniform1f(p.u.uPower, clamp(cam.way.at - 8));
      if (p.u.uFog) gl.uniform1f(p.u.uFog, 0.17 / (cam.dist + 5));
      return p.u;
    };
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo.ms);
    gl.viewport(0, 0, W, H);
    gl.clearColor(0, 0, 0, 1); gl.depthMask(true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);

    let u = use(P.sky);
    gl.uniform1f(u.uOn, 0.12 + 0.35 * S.build + 0.53 * S.solid);
    gl.uniform3fv(u.uF, cam.f); gl.uniform3fv(u.uR, cam.r.map((v) => v * cam.wide)); gl.uniform3fv(u.uU, cam.u.map((v) => v * cam.tan));
    gl.bindVertexArray(VAO.none); gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.DEPTH_TEST);
    if (S.solid > 0) {
      use(P.house);
      gl.bindVertexArray(VAO.house); gl.drawArraysInstanced(gl.TRIANGLES, 0, cube.length / 6, homesAt.length / 8);
      gl.bindVertexArray(VAO.tank); gl.drawArraysInstanced(gl.TRIANGLES, 0, drum.length / 6, tanks.length / 8);
      use(P.ground); gl.bindVertexArray(VAO.none); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
    u = use(P.wire); gl.uniform1f(u.uBuild, S.build);
    gl.bindVertexArray(VAO.wire); gl.drawArrays(gl.LINES, 0, lines.length / 8);
    u = use(P.lights); gl.uniform1f(u.uPx, H * 1.3); gl.uniform1f(u.uAt, cam.way.at);
    gl.bindVertexArray(VAO.lights); gl.drawArrays(gl.POINTS, 0, lamps.length / 4);

    if (S.on > 0) {
      u = use(P.beam); gl.uniform3fv(u.uRight, cam.r); gl.uniform1f(u.uOn, S.on * low);
      gl.bindVertexArray(VAO.none); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      u = use(P.point);
      gl.uniform3fv(u.uMouse, cam.mouse); gl.uniform3fv(u.uTint, SAND);
      gl.uniform1f(u.uM, morph); gl.uniform1f(u.uBeat, shapeName.startsWith('pulse') && !still ? 0.045 * morph * (Math.exp(-(((T * 1.1 % 1 - 0.15) * 14) ** 2)) + 0.6 * Math.exp(-(((T * 1.1 % 1 - 0.36) * 14) ** 2))) : 0); gl.uniform1f(u.uOn, S.on); gl.uniform1f(u.uRot, (still ? 0.3 : Math.sin(T * 0.32) * 0.5) * low);
      gl.uniform1f(u.uFar, mix(1, cam.dist / 8.6, cam.way.high));
      gl.uniform1f(u.uPx, H * (W < H ? 0.036 : 0.034)); gl.uniform1f(u.uGain, (small ? 1.7 : 0.92) * S.gain * S.hush * mix(1, 0.55, cam.way.high));
      gl.bindVertexArray(VAO.point);
      gl.disable(gl.DEPTH_TEST); gl.uniform1f(u.uFlip, 1); if (low > 0.5) gl.drawArrays(gl.POINTS, 0, N / 3 | 0); // a third is enough for a reflection
      gl.enable(gl.DEPTH_TEST); gl.uniform1f(u.uFlip, 0); gl.drawArrays(gl.POINTS, 0, N);
    }
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);

    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo.ms); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fbo.scene.f);
    gl.blitFramebuffer(0, 0, W, H, 0, 0, W, H, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindVertexArray(VAO.none);
    const pass = (src, dst, x, y, cut) => {
      u = use(P.blur); gl.bindFramebuffer(gl.FRAMEBUFFER, dst.f); gl.viewport(0, 0, dst.w, dst.h);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src.tex);
      gl.uniform1i(u.uTex, 0); gl.uniform2f(u.uDir, x / dst.w, y / dst.h); gl.uniform1f(u.uCut, cut);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    pass(fbo.scene, fbo.a, 1, 0, 0.12); pass(fbo.a, fbo.b, 0, 1, 0);
    pass(fbo.b, fbo.c, 1, 0, 0); pass(fbo.c, fbo.d, 0, 1, 0);
    pass(fbo.scene, fbo.e, 1, 0, 0); pass(fbo.e, fbo.f, 0, 1, 0); // frosted view, for behind the glass
    pass(fbo.f, fbo.g, 1, 0, 0); pass(fbo.g, fbo.h, 0, 1, 0);
    u = use(P.final); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H);
    [[fbo.scene, 'uTex'], [fbo.b, 'uB1'], [fbo.d, 'uB2'], [fbo.h, 'uFrost']].forEach(([t, n], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.uniform1i(u[n], i); });
    gl.uniform1f(u.uDim, S.dim);
    pour(u);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    copyGlass();
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const gap = Math.max(0, now - last) / 1000; // the first frame can carry a time from before a long task
    last = now;
    step(Math.min(gap, 0.05));
    draw();
    if (S.on === 1) tune();
  }

  // Every few seconds, time five frames on the GPU. Too slow for 60 fps: draw fewer pixels.
  const probe = new Uint8Array(4);
  let count = 0, best = 99;
  function tune() {
    if (++count % 200 > 5) return;
    const t = performance.now();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, probe);
    if (count % 200 === 0) { best = 99; return; } // first read also waits for older work
    best = Math.min(best, performance.now() - t);
    if (count % 200 === 5 && best > 15) quality = Math.max(0.7, Math.min(quality, devicePixelRatio || 1) * Math.sqrt(12 / best));
  }
  function start() { cancelAnimationFrame(raf); last = performance.now(); raf = requestAnimationFrame(frame); }

  /* ---------- entry ---------- */

  function finishIntro() {
    if (entered) return;
    entered = true;
    document.body.classList.remove('intro');
    main.inert = header.inert = false;
    place();
    enter.classList.add('gone');
    setTimeout(() => { enter.hidden = true; }, 700);
    try { sessionStorage.setItem('entered', '1'); } catch { /* private mode */ }
  }
  function openIntro() {
    enter.hidden = false; document.body.classList.add('intro'); main.inert = header.inert = true;
    const hold = $('#hold'), press = () => { holding = true; }, stop = () => { holding = false; }, skip = () => { auto = true; };
    hold.addEventListener('pointerdown', press);
    ['pointerup', 'pointercancel'].forEach((e) => addEventListener(e, stop));
    hold.addEventListener('contextmenu', (e) => e.preventDefault());
    hold.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') press(); });
    hold.addEventListener('keyup', stop); hold.addEventListener('blur', stop);
    hold.addEventListener('click', (e) => { if (e.detail === 0 && !e.pointerType) auto = auto || S.build === 0; }); // screen readers send a bare click
    $('#skip-intro').addEventListener('click', skip);
    addEventListener('wheel', skip, { once: true, passive: true }); // anyone already scrolling wants in
    addEventListener('keydown', (e) => { if (e.key === 'Escape') skip(); });
    setTimeout(skip, 2200); // nobody should get stuck at the door
  }

  /* ---------- start ---------- */

  try { setup(); resize(); } catch (e) { console.warn('3D scene off:', e.message); canvas.remove(); onZone = () => {}; readZone(); return; }

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); cancelAnimationFrame(raf); document.documentElement.classList.remove('gl'); });
  canvas.addEventListener('webglcontextrestored', () => { half && gl.getExtension('EXT_color_buffer_float'); setup(); document.documentElement.classList.add('gl'); still ? draw() : start(); });

  addEventListener('resize', () => { if (entered) place(); });
  if (!still) {
    addEventListener('pointermove', (e) => { goal.mx = (e.clientX / innerWidth) * 2 - 1; goal.my = 1 - (e.clientY / innerHeight) * 2; goal.push = 1;
      if (e.pointerType !== 'mouse') return;
      ptr.x = e.clientX; ptr.y = e.clientY; ptr.goal = 1;
    }, { passive: true });
    document.addEventListener('pointerleave', () => { goal.push = 0; ptr.goal = 0; });
    addEventListener('pointerup', (e) => { if (e.pointerType === 'touch') goal.push = 0; });
    document.addEventListener('visibilitychange', () => (document.hidden ? cancelAnimationFrame(raf) : start()));
  }

  let seen = false;
  try { seen = !!sessionStorage.getItem('entered'); } catch { /* private mode */ }
  readZone();
  document.documentElement.classList.add('gl');
  if (still) {
    entered = true; settle(); draw();
    document.fonts.ready.then(draw); // the font can move the buttons after the first picture
    ['scroll', 'resize', 'change', 'click', 'mouseover'].forEach((e) => addEventListener(e, () => requestAnimationFrame(draw), { passive: true }));
    return;
  }
  if (seen || location.hash || scrollY > 40) { entered = true; S.build = S.burst = S.glass = 1; S.solid = 0.6; } else openIntro();
  S.sx = goal.sx; S.sy = goal.sy; S.y = scrollY;
  if (!entered) S.sx = goal.sx = S.sy = goal.sy = 0; // the building goes up centred, then slides into place
  start();
})();
