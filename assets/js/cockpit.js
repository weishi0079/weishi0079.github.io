// Cockpit homepage. The world outside is one shader on a sphere; the markings on the monitor wall are one mesh;
// the text panels are ordinary HTML turned by the same camera through CSS 3D transforms.
const $ = s => document.querySelector(s);
const root = document.documentElement, canvas = $('#view'), world = $('#world'), stage = $('#stage');
const modeBtn = $('#mode'), hint = $('#hint');
const stations = [...document.querySelectorAll('.station')].map(el => ({ el, id: el.id, yaw: +el.dataset.bearing * Math.PI / 180 }));
const links = [...document.querySelectorAll('#nav a')];
const calm = matchMedia('(prefers-reduced-motion:reduce)');
const FOV = 60, DEG = Math.PI / 180;
const PHONE = matchMedia('(pointer:coarse)').matches;        // lighter textures and a half-size sky pass
const wrap = a => a - 2 * Math.PI * Math.round(a / (2 * Math.PI));   // shortest way round
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

const cam = { yaw: 0, pitch: 0, vel: 0, toYaw: 0, toPitch: 0, px: 0, py: 0, roll: 0 };
let flying = false, active = '', scene3d = null, raf = 0;
const store = { get() { try { return localStorage.getItem('view') } catch { return null } }, set(v) { try { localStorage.setItem('view', v) } catch {} } };

function markActive(id) {
  if (id === active) return;
  active = root.dataset.at = id;
  const order = [...stations].sort((a, b) => a.yaw - b.yaw), i = order.findIndex(s => s.id === id), n = order.length;
  [['#prev', -1], ['#next', 1]].forEach(([b, d]) => $(b).firstChild.textContent = links.find(a => a.hash === '#' + order[(i + d + n) % n].id).textContent);
  links.forEach(a => a.hash === '#' + id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current'));
}
function goTo(id) {
  const s = stations.find(s => s.id === id);
  if (!s) return;
  cam.toYaw = cam.yaw + wrap(s.yaw - cam.yaw); cam.toPitch = 0; cam.px = cam.py = 0;
  if (calm.matches) { cam.yaw = cam.toYaw; cam.pitch = 0; cam.vel = 0 }
  history.replaceState(null, '', id === 'home' ? location.pathname : '#' + id);
  wake();
}

/* ---------- scene ---------- */
// The night outside. Colours are as seen on the monitor.
const NIGHT = { uTop: '#020a1b', uMid: '#06182f', uLow: '#1b3448', uSunlow: '#2b4459', uLit: '#10233c', uShade: '#040b18', uSea: '#01050b', uHill: '#0b1521' };
const skyFrag = `
precision highp float;
varying vec3 vDir;
uniform float uTime,uBoot,uBank;
uniform vec3 uTop,uMid,uLow,uSunlow,uLit,uShade,uSea,uHill;
const vec2 GLOW=vec2(.3146,-.9492);   // bearing of the last light on the horizon
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*noise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
float noise3(vec3 p){float i=floor(p.z),f=fract(p.z);f=f*f*(3.-2.*f);return mix(noise(p.xy+i*17.3),noise(p.xy+(i+1.)*17.3),f);}
vec3 sky(vec3 d){
  float y=max(d.y,0.),s=dot(normalize(d.xz+1e-5),GLOW)*.5+.5;
  vec3 c=mix(uMid,uTop,smoothstep(.08,.70,y));
  return mix(mix(uLow,uSunlow,pow(s,2.5)),c,smoothstep(0.,mix(.16,.30,s),y));
}
vec3 tilt(vec3 d){
  float cb=cos(uBank),sb=sin(uBank);d.xy=mat2(cb,sb,-sb,cb)*d.xy;
  d.y+=.045;return normalize(d);
}
// The view outside, without the stars; w is how much of a star would show through
vec4 outside(vec3 d){
  float clear=0.;
  float az=atan(d.x,-d.z);vec2 rim=normalize(d.xz);
  float side=dot(rim,GLOW)*.5+.5;
  vec3 c;
  // Far shore, with a hill line that closes on itself all the way round
  float land=.75+.45*smoothstep(.45,1.1,abs(az-.1));
  float hill=(.010+.075*fbm(rim*3.2+5.)*fbm(rim*1.3+9.)*1.7+.004*noise(rim*40.))*land;
  float soft=fwidth(d.y);
  if(d.y>0.){
    c=sky(d);
    // High streaks
    vec2 p=d.xz/(d.y+.10);p.y-=uTime*.006;
    float n=fbm(p*vec2(1.0,3.3)+3.),e=fbm(p*vec2(1.0,3.3)+vec2(3.14,2.72));
    float cov=smoothstep(.36,.62,n)*.6*smoothstep(.02,.12,d.y);
    c=mix(c,mix(uShade,uLit,clamp(.25+side*.45+(n-e)*4.,0.,1.)),cov*.85);clear=1.-cov*.85;
    float ridge=1.-smoothstep(-soft,soft,d.y-hill);          // a clean skyline at any size
    c=mix(c,mix(uHill,mix(uHill,sky(vec3(d.x,.02,d.z)),.35),clamp(1.-d.y/hill,0.,1.)),ridge);clear*=1.-ridge;
  }else{
    // Still black water: the low sky fading into it, and faint long ripples
    float t=1./max(-d.y,.004),depth=-d.y;
    float rip=noise3(vec3(rim*7.,log2(t)*15.-uTime*.10))*.6+noise3(vec3(rim*19.,log2(t)*34.+uTime*.16))*.4;
    float calm=smoothstep(.0,.05,depth);
    c=mix(sky(vec3(d.x,.03,d.z))*.42,uSea,smoothstep(0.,.34,depth));
    c*=1.+(rip-.5)*mix(.25,1.1,calm);
    c+=uLow*.10*smoothstep(.62,.80,rip)*exp(-depth*6.);
  }
  return vec4(c,clear);
}
#ifdef SOFT
void main(){vec4 o=outside(tilt(normalize(vDir)));gl_FragColor=vec4(sqrt(o.rgb),o.w);}
#else
#ifdef HALF
uniform sampler2D uSoft;uniform vec2 uSize;
#endif
void main(){
  vec3 v=normalize(vDir),d=tilt(v);
#ifdef HALF
  vec4 o=texture2D(uSoft,gl_FragCoord.xy/uSize);vec3 c=o.rgb*o.rgb;
#else
  vec4 o=outside(d);vec3 c=o.rgb;
#endif
  if(d.y>0.){
    vec2 q=vec2(atan(d.x,-d.z)*30.,asin(d.y)*32.);vec2 i=floor(q);
    float h=hash(i);vec2 p=vec2(hash(i+7.1),hash(i+3.7))*.7+.15;
    c+=vec3(.75,.86,1.)*smoothstep(.07,0.,length(fract(q)-p))*step(.90,h)*(.25+hash(i+1.9))*smoothstep(.06,.3,d.y)*o.w;
  }
  // Panoramic monitor: flat-topped hexagons; radius 2pi/27 so they close up behind the seat
  const vec2 S=vec2(1.,1.7320508);
  vec2 q=vec2(asin(clamp(v.y,-1.,1.))+.03,min(abs(atan(v.x,-v.z)),3.1412))/.40307;
  vec4 hc=floor(vec4(q,q-vec2(.5,1.))/S.xyxy)+.5;
  vec4 hh=vec4(q-hc.xy*S,q-(hc.zw+.5)*S);
  bool near=dot(hh.xy,hh.xy)<dot(hh.zw,hh.zw);
  vec2 hp=abs(near?hh.xy:hh.zw),cell=near?hc.xy:hc.zw+.5;
  float seam=.5-max(dot(hp,S*.5),hp.x),h=hash(cell+20.);
  c*=.93+.12*h;
  c=mix(c*.45,c,smoothstep(.0008,.0036,seam));
  float on=smoothstep(h*.7,h*.7+.22,uBoot),flash=on*(1.-on)*4.;
  c=mix(vec3(.016,.022,.04)+vec3(.05,.08,.11)*smoothstep(.008,.002,seam),c,on)+vec3(.36,.36,.62)*flash*.35;
  gl_FragColor=vec4(pow(c,vec3(.70)),1.);
}
#endif`;

function buildScene(T) {
  const renderer = new T.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(FOV, 1, .02, 200);
  camera.rotation.order = 'YXZ';
  const uni = { uTime: { value: 0 }, uBoot: { value: 0 }, uBank: { value: 0 } };
  for (const k in NIGHT) { const n = parseInt(NIGHT[k].slice(1), 16); uni[k] = { value: new T.Vector3(...[n >> 16, n >> 8 & 255, n & 255].map(c => Math.pow(c / 255, 1 / .7))) } }
  const skyM = defines => new T.ShaderMaterial({
    uniforms: uni, defines, side: T.BackSide, depthWrite: false, fragmentShader: skyFrag,
    vertexShader: 'varying vec3 vDir;void main(){vDir=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}'
  });
  const dome = new T.Mesh(new T.SphereGeometry(100, 48, 32), skyM(PHONE ? { HALF: 1 } : {}));
  dome.renderOrder = 9;                                      // last of the solid things, so nothing is shaded behind the cockpit
  // On phones the slow clouds and water are worked out at half size; stars and monitor seams stay at full size
  const soft = PHONE && { scene: new T.Scene(), to: new T.WebGLRenderTarget(1, 1, { depthBuffer: false }) };
  if (soft) { soft.scene.add(new T.Mesh(dome.geometry, skyM({ SOFT: 1 }))); uni.uSoft = { value: soft.to.texture }; uni.uSize = { value: new T.Vector2() } }
  scene.add(dome);

  /* Things out on the water: painted cards that bank with the horizon */
  const outer = new T.Group(); scene.add(outer);
  const card = (tex, az, base, wide, high, dist) => {        // degrees; base is the elevation of the lower edge
    const D = Math.PI / 180, w = 2 * dist * Math.tan(wide / 2 * D), h = dist * (Math.tan((base + high) * D) - Math.tan(base * D));
    const m = new T.Mesh(new T.PlaneGeometry(w, h).translate(0, h / 2, 0), new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false }));
    m.position.set(Math.sin(az * D) * dist, Math.tan(base * D) * dist, -Math.cos(az * D) * dist); m.rotation.y = -az * D;
    m.renderOrder = -.5 - dist / 1000; outer.add(m); return m;
  };
  const shape = (g, pts, col) => { g.fillStyle = col; g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.closePath(); g.fill() };
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;

  // Coconut palms on small headlands, moonlit from the upper left. Each painting is drawn in a 1200-unit square
  const hex = c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16));
  const ramp = (...cs) => { cs = cs.map(hex); return t => { t = clamp(t, 0, .999) * (cs.length - 1); const i = t | 0, f = t - i; return `rgb(${cs[i].map((v, n) => Math.round(v + (cs[i + 1][n] - v) * f))})` } };
  const LEAFY = ramp('#03080c', '#081519', '#12292b', '#24453f', '#4d716a'), BARK = ramp('#05080c', '#10171d', '#252e35', '#46525a'), SAND = ramp('#0a1218', '#18242c', '#2d3b43');
  const grove = (key, palms, x0, x1) => {
    const { c, g, tex } = texture(PHONE ? 1024 : 1536, PHONE ? 1024 : 1536); g.scale(c.width / 1200, c.width / 1200); g.lineCap = 'round'; seed = key;
    // A leaflet: a thin curved blade that sags toward its tip
    const blade = (x, y, dx, dy, l, w, sag, col) => {
      const tx = x + dx * l, ty = y + dy * l + sag * l, mx = x + dx * l * .55, my = y + dy * l * .55 + sag * l * .12, n = Math.hypot(tx - x, ty - y) || 1, nx = -(ty - y) / n * w, ny = (tx - x) / n * w;
      g.fillStyle = col; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(mx + nx, my + ny, tx, ty); g.quadraticCurveTo(mx - nx, my - ny, x, y); g.fill();
    };
    const frond = (x, y, a, len, light, fall) => {
      const N = 54, pts = []; let vx = Math.cos(a), vy = Math.sin(a), px = x, py = y;
      for (let i = 0; i <= N; i++) { pts.push([px, py, vx, vy]); vy += fall * (.012 + .040 * i / N); const n = Math.hypot(vx, vy); vx /= n; vy /= n; px += vx * len / N; py += vy * len / N }
      for (const k of [-1, 1]) for (let i = 5; i <= N; i++) {
        const [qx, qy, ux, uy] = pts[i], t = i / N, open = (1.25 - .85 * t) * k, c = Math.cos(open), n = Math.sin(open), dx = ux * c - uy * n, dy = ux * n + uy * c;
        const l = len * .33 * Math.pow(Math.sin(Math.PI * (.10 + .84 * t)), .8) * (.86 + rnd() * .22);
        const lit = light + .20 * clamp(-dy, -.6, 1) - .10 * dx + .10 * t + (rnd() - .5) * .16;
        blade(qx, qy, dx, dy, l, 2.1 + len * .0075 * (1 - t * .5), .34 + rnd() * .16, LEAFY(lit));
      }
      g.strokeStyle = LEAFY(light + .34); g.beginPath(); g.lineWidth = len * .011; pts.forEach(([a, b], i) => i ? g.lineTo(a, b) : g.moveTo(a, b)); g.stroke();
    };
    const palm = ([bx, by, tx, ty, z]) => {
      const at = q => [bx + (tx - bx) * (q * q * .75 + q * .25), by + (ty - by) * q], n = 84;
      for (let i = 0; i < n; i++) {                          // ringed trunk, round in section
        const q = i / n, [x, y] = at(q), [x2, y2] = at(Math.min(1, (i + 1.5) / n)), w = z * (10.5 - 4 * q + 9 * Math.exp(-q * 16)) * (i % 4 ? 1 : 1.09), dim = i % 4 === 3 ? .16 : 0, age = (rnd() - .5) * .12;
        for (let c = 0; c < 7; c++) { const u = -1 + c * 2 / 7, v = u + 2 / 7 + .04, m = u + 1 / 7; shape(g, [[x + u * w, y], [x + v * w, y], [x2 + v * w * .98, y2], [x2 + u * w * .98, y2]], BARK(.74 - .62 * Math.abs(m + .42) - dim + age - .30 * Math.max(0, q - .8) * 5)) }
      }
      const fan = (n, from, to, lo, hi, light, fall) => { for (let i = 0; i < n; i++) frond(tx, ty, from + (to - from) * (i + .5) / n + (rnd() - .5) * .22, z * (lo + rnd() * (hi - lo)), light + (rnd() - .5) * .08, fall * (.85 + rnd() * .3)) };
      fan(8, -Math.PI * 1.12, Math.PI * .12, 215, 255, .10, 1.5);           // far side, in shadow
      fan(3, Math.PI * .22, Math.PI * .78, 110, 150, .08, .8);              // old fronds hanging against the trunk
      for (let i = 0; i < 7; i++) { const x = tx + (i - 3) * 9 * z + (rnd() - .5) * 5, y = ty + (13 + rnd() * 13) * z, r = 9.5 * z, q = g.createRadialGradient(x - r * .4, y - r * .5, r * .1, x, y, r); q.addColorStop(0, BARK(.62)); q.addColorStop(1, BARK(.08)); g.fillStyle = q; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill() }
      fan(7, -Math.PI * 1.06, Math.PI * .06, 220, 275, .27, 1.25); fan(5, -Math.PI * .88, -Math.PI * .12, 170, 225, .40, .95);
    };
    // Ground: dark bank, sand at the waterline, a few rocks
    const mid = (x0 + x1) / 2, half = (x1 - x0) / 2, rise = u => Math.pow(Math.max(0, 1 - u * u), .7);
    const bank = (h, y, drop) => { g.beginPath(); for (let i = 0; i <= 60; i++) { const u = -1 + i / 30; g.lineTo(mid + u * half, y - h * rise(u) * (.9 + .1 * Math.sin(i * 1.3 + key))) } for (let i = 60; i >= 0; i--) { const u = -1 + i / 30; g.lineTo(mid + u * half, y + drop * Math.sqrt(1 - u * u)) } g.fill() };
    let q = g.createLinearGradient(0, 1100, 0, 1185); q.addColorStop(0, '#02060aa0'); q.addColorStop(1, '#02060a00'); g.fillStyle = q; g.beginPath(); g.ellipse(mid, 1128, half * .97, 52, 0, 0, 7); g.fill();
    q = g.createLinearGradient(mid - half, 0, mid + half, 0); [.35, .9, .6, .2].forEach((v, i) => q.addColorStop(i / 3, SAND(v))); g.fillStyle = q; bank(26, 1122, 12);
    q = g.createLinearGradient(0, 1050, 0, 1118); q.addColorStop(0, LEAFY(.34)); q.addColorStop(1, LEAFY(.10)); g.fillStyle = q; bank(62, 1113, 1);
    palms.forEach(palm);
    // Undergrowth: broad-leaved shrubs built up from dark to lit, then grass along the bank
    const shrub = (x, y, r) => { for (let i = 0; i < 150; i++) { const f = i / 150, a = -Math.PI * rnd(), d = r * Math.sqrt(rnd()) * (1.05 - f * .25), u = x + Math.cos(a) * d * 1.35, v = y + Math.sin(a) * d * .9, b = a + (rnd() - .5) * 1.5; blade(u, v, Math.cos(b), Math.sin(b), r * (.26 + rnd() * .18), r * .055 + 1, .25, LEAFY(.06 + f * .30 + .20 * (y - v) / r - .10 * (u - x) / r + (rnd() - .5) * .14)) } };
    const top = x => 1113 - 56 * rise((x - mid) / half);
    for (let i = 0, n = Math.round(half / 42); i < n; i++) { const u = (i + .5) / n * 1.5 - .75 + (rnd() - .5) * .12, x = mid + u * half; shrub(x, top(x) + 14, (30 + rnd() * 34) * (1 - u * u * .5)) }
    for (let i = 0; i < half * 1.5; i++) { const x = mid + (rnd() * 2 - 1) * half * .93, y = top(x) + rnd() * 34 + 6, a = -Math.PI / 2 + (rnd() - .5) * 1.1; if (y < 1117) blade(x, y, Math.cos(a), Math.sin(a), 11 + rnd() * 16, 1.3, .12, LEAFY(.16 + rnd() * .36)) }
    for (let i = 0; i < 7; i++) { const x = mid + (rnd() * 1.7 - .85) * half, r = 7 + rnd() * 13, y = 1124 + rnd() * 5; shape(g, [[x - r * 1.3, y], [x - r * .8, y - r * .7], [x, y - r], [x + r, y - r * .5], [x + r * 1.4, y]], BARK(.16)); shape(g, [[x - r * .8, y - r * .7], [x, y - r], [x + r * .35, y - r * .72], [x - r * .5, y - r * .35]], BARK(.72)) }
    tex.needsUpdate = true; return tex;
  };
  const trio = grove(11, [[690, 1070, 590, 590, .80], [500, 1080, 330, 440, 1], [830, 1078, 930, 360, 1.08]], 130, 1100);
  const lone = grove(29, [[560, 1078, 700, 430, 1.05]], 300, 900), pair = grove(47, [[720, 1076, 850, 520, .88], [560, 1082, 420, 380, 1.05]], 200, 1020);
  // One palm to the left, the fuller groves to the right and behind
  const trees = [card(trio, 35, -12, 25, 27, 50), card(lone, -99, -8, 23, 25, 56), card(pair, 124, -9, 27, 29, 52), card(lone, 170, -7, 19, 21, 60)];
  trees.forEach((m, i) => { if (i === 3) m.scale.x = -1; m.material.side = T.DoubleSide });

  // Two mobile suits crossing the night sky: only the thruster lights and the trails they leave can be seen
  const PASS = 13, GAP = 6, TRAIL = 5.5, KNOTS = 110, FAR = 95, ease = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x) };
  const course = (i, n, u) => {                              // pass i, suit n, u from 0 to 1: a long sweep with one hard climb or dive
    const r = i * 2.4, way = i % 2 ? -1 : 1, turn = .42 + .12 * Math.sin(r * 1.7);
    const az = way * (-60 + 120 * u + 7 * Math.sin(u * 5 + r)) * DEG;
    const el = (22.5 + 1.6 * Math.sin(u * 4 + r) + 4.5 * way * (ease(turn, turn + .13, u) - .5) + (n ? 1.8 * Math.sin(u * 10 + r) : 0) - 13 * (az / DEG / 60) ** 2) * DEG;   // above the name ahead, lower to the sides
    return new T.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el)).multiplyScalar(FAR);
  };
  const suits = [[0, '150,200,255', .9], [1.5, '255,150,165', .62]].map(([late, rgb, power], n) => {
    const col = rgb.split(',').map(Number), geo = new T.BufferGeometry(), pos = new Float32Array(KNOTS * 6), info = new Float32Array(KNOTS * 6), index = [];
    for (let i = 0; i < KNOTS - 1; i++) index.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 2, i * 2 + 1, i * 2 + 3);
    geo.setAttribute('position', new T.BufferAttribute(pos, 3)); geo.setAttribute('info', new T.BufferAttribute(info, 3)); geo.setIndex(index);
    const tint = { value: new T.Vector3(...col.map(c => c / 255)) }, show = { value: 0 };
    const trail = new T.Mesh(geo, new T.ShaderMaterial({
      uniforms: { tint, show }, transparent: true, depthWrite: false, side: T.DoubleSide, blending: T.AdditiveBlending,
      vertexShader: 'attribute vec3 info;varying vec3 v;void main(){v=info;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
      fragmentShader: `uniform vec3 tint;uniform float show;varying vec3 v;void main(){float q=v.x*v.x,edge=1.-smoothstep(.7,1.,abs(v.x));
        float haze=exp(-q*7.)*pow(1.-v.y,1.7)*.34,core=exp(-q*70.)*pow(1.-v.y,3.)*.8,hot=exp(-q*16.)*exp(-v.y*26.);
        gl_FragColor=vec4((mix(tint*tint,vec3(.42,.40,.80),v.y)*haze+tint*core+vec3(1.)*hot)*v.z*edge*show,1.);}`
    }));
    trail.frustumCulled = false; trail.renderOrder = -.6; outer.add(trail);
    const { g, tex } = texture(256, 256), spot = (x, y, r, a, sx = 1, sy = 1) => { const q = g.createRadialGradient(0, 0, 0, 0, 0, r); q.addColorStop(0, `rgba(255,255,255,${a})`); q.addColorStop(.12, `rgba(${rgb},${a * .8})`); q.addColorStop(.4, `rgba(${rgb},${a * .18})`); q.addColorStop(1, `rgba(${rgb},0)`); g.save(); g.translate(x, y); g.scale(sx, sy); g.fillStyle = q; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.restore() };
    spot(128, 128, 120, .55); spot(128, 128, 34, 1); spot(128, 128, 126, .8, 1, .025); spot(128, 128, 70, .5, .03, 1); tex.needsUpdate = true;
    const size = 2 * FAR * Math.tan(1.9 * DEG) * (n ? .75 : 1), head = new T.Mesh(new T.PlaneGeometry(size, size), new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, blending: T.AdditiveBlending }));
    head.renderOrder = -.59; outer.add(head);
    const heat = x => ease(0, 1.8, x) * (1 - ease(PASS - 2, PASS, x)) * power;
    return (t, on) => {
      t += 5 - late; const cycle = PASS + GAP, i = Math.floor(t / cycle), now = t - i * cycle;
      const p = new T.Vector3(), q = new T.Vector3(), side = new T.Vector3();
      for (let k = 0; k < KNOTS; k++) {
        const f = k / (KNOTS - 1), age = f * f * TRAIL, born = now - age;    // knots bunch up behind the light, where the curve matters most
        p.copy(course(i, n, born / PASS)); q.copy(course(i, n, (born + .05) / PASS)).sub(p);
        side.crossVectors(p, q).normalize().multiplyScalar(FAR * (.0035 + .0085 * Math.sqrt(f)));
        const h = heat(born) * (.88 + .12 * Math.sin((born + i) * 21));
        for (const e of [0, 1]) { const o = (k * 2 + e) * 3, d = e ? 1 : -1; pos[o] = p.x + side.x * d; pos[o + 1] = p.y + side.y * d; pos[o + 2] = p.z + side.z * d; info[o] = d; info[o + 1] = age / TRAIL; info[o + 2] = h }
      }
      geo.attributes.position.needsUpdate = geo.attributes.info.needsUpdate = true; show.value = on;
      head.position.copy(course(i, n, now / PASS)); head.lookAt(0, 0, 0); head.material.opacity = on * heat(now) * (.9 + .1 * Math.sin(t * 33)); head.visible = head.material.opacity > .002;
    };
  });

  // The cockpit faces forward and stays put; the pilot's head turns inside it.
  const LAV = '#b4c4f4', BLUE = '#7fb4ff', TEAL = '#8fd0d6', PINK = '#ee9a9c', PLATE = '#3d6f96';
  const wide = (px, w = 400) => `${w} ${px}px Michroma, Saira, system-ui, sans-serif`;
  const mirror = f => { f(-1); f(1) };

  /* Markings on the monitor wall: strokes and fills built as one mesh on a sphere, so they stay sharp at any angle */
  const WALL = .62, GLASS = .56;                             // strength of the markings on the wall and on the displays
  const V3 = T.Vector3, RAD = 3;
  let ink = null, labels = [];
  const mark = new T.MeshBasicMaterial({ vertexColors: true, transparent: true, side: T.DoubleSide, depthWrite: false });
  function makeWall(kx) {
    const P = [], C = [], tint = new T.Color();
    const vert = (v, a) => { P.push(v.x * RAD, v.y * RAD, v.z * RAD); C.push(tint.r, tint.g, tint.b, a) };
    const line = (map, pts, w, col, a) => {                  // w in radians; one mitred ribbon, so corners stay crisp
      tint.set(col);
      const v = [], shut = pts.length > 2 && pts[0] === pts[pts.length - 1];
      for (let i = 1; i < pts.length; i++) {
        const A = pts[i - 1], B = pts[i], n = Math.max(1, Math.ceil(map(...A).angleTo(map(...B)) / .06));
        for (let j = 0; j < n; j++) v.push(map(A[0] + (B[0] - A[0]) * j / n, A[1] + (B[1] - A[1]) * j / n));
      }
      v.push(map(...pts[pts.length - 1]));
      const N = v.length - 1, side = v.slice(1).map((q, i) => v[i].clone().cross(q.clone().sub(v[i])).normalize());
      const off = v.map((_, i) => {
        const p = side[i ? i - 1 : shut ? N - 1 : 0], q = side[i < N ? i : shut ? 0 : N - 1], m = p.clone().add(q).normalize();
        return m.multiplyScalar(w / 2 / Math.max(.4, m.dot(p)));
      });
      for (let i = 0; i < N; i++) {
        const a1 = v[i].clone().add(off[i]), a2 = v[i].clone().sub(off[i]), b1 = v[i + 1].clone().add(off[i + 1]), b2 = v[i + 1].clone().sub(off[i + 1]);
        for (const q of [a1, a2, b1, b1, a2, b2]) vert(q, a);
      }
    };
    const fill = (map, pts, col, a) => { tint.set(col); a *= .62; const v = pts.map(p => map(...p)); for (let i = 2; i < v.length; i++) [v[0], v[i - 1], v[i]].forEach(q => vert(q, a)) };
    const ring = (map, pts, w, col, a) => line(map, [...pts, pts[0]], w, col, a);
    // Flat drawing plane tangent to the wall at a bearing and elevation, y down
    const plane = (az, la, k) => {
      const f = new V3(Math.sin(az) * Math.cos(la), Math.sin(la), -Math.cos(az) * Math.cos(la)), rt = new V3(Math.cos(az), 0, Math.sin(az)), up = rt.clone().cross(f);
      return (x, y) => f.clone().addScaledVector(rt, x * k).addScaledVector(up, -y * k).normalize();
    };
    const polar = (az, la) => { az *= DEG; la *= DEG; return new V3(Math.sin(az) * Math.cos(la), Math.sin(la), -Math.cos(az) * Math.cos(la)) };
    const chev = (map, x, y, w, h, t, col, a) => line(map, [[x - w, y - h], [x, y], [x + w, y - h]], t, col, a);
    const text = (str, dir, size, col = '#c3ccf6', a = .9) => {
      const { c, g, tex } = texture(1024, 128); tex.generateMipmaps = false; tex.minFilter = T.LinearFilter; const m = new T.Mesh(new T.PlaneGeometry(size * 16 * RAD, size * 2 * RAD), new T.MeshBasicMaterial({ map: tex, transparent: true, opacity: a, depthWrite: false }));
      m.position.copy(dir).multiplyScalar(RAD * .99); m.lookAt(0, 0, 0); m.userData.a = a; scene.add(m);
      const draw = () => { g.clearRect(0, 0, c.width, c.height); g.fillStyle = col; g.font = wide(58); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(str, 512, 64); tex.needsUpdate = true };
      draw(); labels.push({ m, draw, tex });
    };
    labels.forEach(({ m, tex }) => { scene.remove(m); m.geometry.dispose(); m.material.dispose(); tex.dispose() }); labels = [];
    const w1 = .0011, w2 = .0018, w3 = .0030;

    // ---- Ahead. x is distance from the centre line, y runs down; 186 is the aiming height
    const U = 2 * Math.tan(FOV / 2 * DEG) / 1110;
    const Y = y => (.28 + (y / 1110 - .17) * .88 - .5) * 1110;
    const flat = plane(0, 0, U);
    // The ladder is a true circle on the wall, all the way round each side: over the head, behind, and under the seat
    const LC = Math.atan(.603 * kx), LE = -(2.5 + 6.5 * kx) * DEG;   // how far it stands off the centre line; dip of its axis
    const loop = (t, o = 0) => { const c = Math.cos(LC + o), n = Math.sin(LC + o), u = Math.sin(t) * c; return new V3(n * Math.cos(LE) - u * Math.sin(LE), n * Math.sin(LE) + u * Math.cos(LE), -Math.cos(t) * c) };
    const lx = y => {                                        // where it crosses height y on the drawing plane ahead
      let a = 0, b = 3; const v = -Y(y) * U;
      for (let i = 0; i < 24; i++) { const m = (a + b) / 2; if (m * Math.cos(LE) + v * Math.sin(LE) < Math.sin(LC) * Math.hypot(m, v, 1)) a = m; else b = m }
      return a / U / kx;
    };
    mirror(k => {
      const F = (x, y) => flat(x * k * kx, Y(y));
      const G = (t, o) => { const d = loop(t, o); d.x *= k; return d }, yOf = d => ((d.y / d.z / U / 1110 + .22) / .88 + .17) * 1110;
      for (let i = 0; i < 450; i++) {
        const t = i * 2 * Math.PI / 450, d = loop(t), y = d.z < -.2 ? yOf(d) : -999;
        if ((y > 286 && y < 350) || (y > 950 && y < 1012)) continue;             // room for the two tags
        const L = i % 10 === 4, h = (L ? 24 : 14) * U * kx, u = Math.cos(t) * .0023;
        line(G, [[t - u, -h], [t + u, h]], L ? w3 : w2, LAV, L ? .85 : .5);
      }
      for (const y0 of [317, 981]) {
        const x = lx(y0) - (y0 < 500 ? 30 : 32);
        line(F, [[x + 56, y0 - 6], [x + 52, y0 - 17], [x + 38, y0 - 26], [x - 48, y0 - 16], [x - 54, y0 - 5]], w2, LAV, .85);
        line(F, [[x + 56, y0 + 6], [x + 50, y0 + 14], [x + 36, y0 + 26], [x - 48, y0 + 5], [x - 54, y0 + 3]], w2, LAV, .85);
        fill(F, [[x + 50, y0 - 14], [x + 38, y0 - 21], [x - 46, y0 - 12], [x - 48, y0 + 2], [x + 36, y0 + 21], [x + 50, y0 + 12]], PLATE, .35);
        for (let i = 0; i < 9; i++) line(F, [[x + 26 - i * 6, y0 - 3], [x + 26 - i * 6, y0 + 3]], w1, LAV, .5);
      }
      // Overlapping plates climbing the wall outside the ladder
      for (let i = 0, y = -130; y < 1180; y += 56, i++) {
        const c = lx(y) + (i % 2 ? 82 : 116), h = 25, w = 56, t = -8 + (y > 700 ? 6 : 0);
        const slab = [[c - w, y - h + 8 - t], [c - w + 12, y - h - t], [c + w - 10, y - h + 6 + t], [c + w, y + t], [c + w - 8, y + h + t], [c - w + 4, y + h - t - 4]];
        fill(F, slab, PLATE, .24); ring(F, slab, w1, '#6f9cc4', .42);
        if (i % 3 === 1) line(F, [[c - w, y - t], [c + w, y + t]], w1, '#02060c', .35);
      }
      for (const [x, y] of [[885, 405], [860, 945], [900, 165]]) {
        const slab = [[x - 92, y - 18], [x - 70, y - 46], [x + 88, y - 2], [x + 92, y + 28], [x - 80, y + 46], [x - 92, y + 14]];
        fill(F, slab, PLATE, .22); ring(F, slab, w1, '#6f9cc4', .42);
        line(F, [[x - 88, y], [x + 88, y + 12]], w1, '#02060c', .35); line(F, [[x - 20, y - 18], [x + 6, y - 14]], w2, '#02060c', .4);
      }
      for (let i = 0, x = 226; x < 640; i++, x += 9 + i * 4.6) line(F, [[x, 233], [x + 36, 213]], w2, TEAL, .8 - i * .03);
      for (const y of [18, 42, 66, 316, 340, 364, 388]) line(F, [[112 + Math.abs(y - 186) * .05, y], [172, y + 3]], w1, TEAL, .5);
      line(F, [[195, 186], [252, 186]], w1, TEAL, 0); line(F, [[372, 186], [430, 185]], w1, LAV, .55); line(F, [[446, 185], [520, 184]], w1, LAV, .3);
      for (const g of [-34, -23, -11, 11, 22, 33, 45]) {      // aiming ring
        const c = Math.cos(g * DEG), n = Math.sin(g * DEG), q = t => [c * t, 186 + n * t];
        line(F, [q(362), q(390)], w3, BLUE, .85); line(F, [q(398), q(410)], w1, BLUE, .5);
      }
      line(F, [[226, 290], [220, 295], [226, 300]], w1, LAV, .7);
      for (let i = 0; i < 4; i++) fill(F, [[178 + i * 9, 424], [183 + i * 9, 424], [183 + i * 9, 429], [178 + i * 9, 429]], LAV, .5);
      line(F, [[312, 440], [240, 498]], w3, PLATE, .8);
      for (const y of [435, 694, 822]) for (const o of [-2, 3]) line(F, [[438 - (y > 500 ? 34 : 0), y + o], [406 - (y > 500 ? 34 : 0), y + o]], w2, PLATE, .9);
      // Arrow head where the rail ends
      ring(F, [[394, 538], [382, 526], [340, 553], [340, 566], [382, 602], [394, 590]], w2, LAV, .85);
      fill(F, [[388, 544], [380, 536], [346, 558], [346, 564], [380, 592], [388, 584]], PLATE, .45);
      line(F, [[374, 553], [362, 562], [374, 572]], w3, LAV, .8);
      line(F, [[400, 528], [388, 516]], w3, LAV, .7); line(F, [[396, 602], [384, 613]], w3, LAV, .7);
      line(F, [[330, 538], [313, 557], [330, 577]], w3, PINK, .75);
      // Emblems either side of the caption
      ring(F, [[166, 612], [178, 604], [234, 624], [234, 632], [178, 655], [166, 648]], w2, LAV, .8);
      line(F, [[186, 612], [212, 628], [186, 646]], w3, LAV, .85); line(F, [[172, 618], [172, 640]], w2, LAV, .6);
      const em = [[84, 622], [94, 612], [108, 610], [120, 616], [146, 606], [146, 650], [120, 641], [108, 647], [94, 645], [84, 636]];
      ring(F, em, w2, LAV, .75); fill(F, [[89, 624], [97, 616], [120, 620], [140, 613], [140, 643], [120, 637], [97, 641], [89, 634]], PLATE, .4);
      for (const y of [584, 672]) { line(F, [[66, y - 11], [84, y - 11], [102, y - 2]], w2, LAV, .75); line(F, [[102, y + 3], [84, y + 11], [66, y + 11]], w2, LAV, .75); line(F, [[76, y], [92, y]], w1, LAV, .7) }
      for (let i = 0; i < 8; i++) { const x = 256 + (i % 4) * 18, y = 658 + (i > 3 ? 19 : 0); fill(F, [[x, y], [x + 10, y], [x + 10, y + 11], [x, y + 11]], LAV, .42) }
      for (const x of [156, 238]) for (const y of [574, 684]) line(F, [[x, y], [x, y + 9]], w1, LAV, .6);
    });
    const F0 = (x, y) => flat(x * kx, Y(y));
    line(F0, [[0, 306], [0, 360]], w1, LAV, .6); line(F0, [[0, 384], [0, 440]], w1, LAV, .5);
    chev(F0, 0, 472, 8, 12, w2, TEAL, .8); line(F0, [[-8, 460], [8, 460]], w2, TEAL, .8);
    for (const x of [-34, 20]) line(F0, [[x, 452], [x + 14, 452]], w2, PINK, .8);
    for (let i = -11; i <= 11; i++) line(F0, [[i * 5, -34], [i * 5, i % 5 ? -30 : -26]], w1, LAV, .5);
    chev(F0, 0, 607, 19, 15, w3, LAV, .85); chev(F0, 0, 645, 19, -15, w3, LAV, .85); chev(F0, 0, 672, 24, -21, w3, PINK, .7);
    line(F0, [[-34, 738], [-8, 706], [8, 706], [34, 738]], w2, LAV, .85); chev(F0, 0, 722, 12, -10, w3, LAV, .7);
    if (kx > .6) text('Front view', flat(0, Y(626)), .021 * kx);

    // ---- Both sides: the rail, the plate ring and its dotted circle
    const stops = [[22.8, -4.9], [45.7, -8.4], [64, -7.5], [90, -3], [158, -5]];
    const rail = az => { for (let i = 1; i < stops.length; i++) if (az <= stops[i][0]) { const [a, b] = stops[i - 1], [c, d] = stops[i]; let t = (az - a) / (c - a); if (i > 1) t = t * t * (3 - 2 * t); return b + (d - b) * t } return -5 };
    mirror(k => {
      const R = (az, o) => polar(az * k, rail(az) + o), start = 22.8 * (kx < 1 ? .5 + kx * .5 : 1);
      for (const [a, b] of [[start, 86.2], [93.8, 156]]) {
        for (let z = a; z < b - .01; z += 2) { const e = Math.min(z + 2, b); fill(R, [[z, -.75], [e, -.75], [e, .75], [z, .75]], '#04070d', .6) }
        const seg = []; for (let z = a; z < b; z += 1.5) seg.push(z); seg.push(b);
        for (const [o, w, col, al] of [[.95, w2, LAV, .85], [.65, w1, LAV, .5], [-.65, w1, LAV, .5], [-.95, w2, LAV, .85], [.12, w1, PINK, a > 80 ? .3 : .45]]) line(R, seg.map(z => [z, o]), w, col, al);
        for (let z = a + 2, i = 0; z < b; z += 2.4, i++) { const u = i % 2 ? 1 : -1, big = i % 4 < 2; line(R, [[z, u], [z, u * (big ? 2.1 : 1.6)]], big ? w3 : w1, LAV, .7) }
      }
      const S = plane(k * 90 * DEG, -3 * DEG, Math.tan(20 * DEG) / 232), at = (r, a) => [Math.cos(a) * r, Math.sin(a) * r];
      for (let i = 0; i < 44; i++) {
        const a = i * 2 * Math.PI / 44, h = Math.PI / 44 * .84, o = i % 2 ? 4 : -4, hot = [0, 5, 11, 16, 22, 27, 33, 38].includes(i);
        const cell = [at(216 + o, a - h * .75), at(238 + o, a - h), at(247 + o, a - h * .5), at(247 + o, a + h * .5), at(238 + o, a + h), at(216 + o, a + h * .75)];
        fill(S, cell, hot ? '#7fa3d4' : PLATE, hot ? .55 : .32); ring(S, cell, w1, hot ? LAV : '#6f9cc4', hot ? .7 : .42);
        if (hot && i % 11) { ring(S, [at(258, a - .05), at(296, a - .035), at(304, a), at(296, a + .035), at(258, a + .05)], w1, LAV, .8); fill(S, [at(260, a - .045), at(294, a - .03), at(300, a), at(294, a + .03), at(260, a + .045)], '#7fa3d4', .35); line(S, [at(310, a), at(326, a)], w1, LAV, .6) }
      }
      const circ = (r, n = 48) => [...Array(n + 1)].map((_, i) => at(r, i * 2 * Math.PI / n));
      line(S, circ(40), w2, PLATE, .95); line(S, circ(34), w1, LAV, .35);
      for (let i = 0; i < 4; i++) { line(S, [at(28, i * Math.PI / 2), at(34, i * Math.PI / 2)], w1, LAV, .7); line(S, [at(62, i * Math.PI / 2 + .75), at(84, i * Math.PI / 2 + .75)], w1, LAV, .5) }
      for (let i = 0; i < 132; i++) { const a = i * 2 * Math.PI / 132, c = at(385, a); fill(S, [[c[0] - 1.6, c[1] - 1.6], [c[0] + 1.6, c[1] - 1.6], [c[0] + 1.6, c[1] + 1.6], [c[0] - 1.6, c[1] + 1.6]], '#cfe6ee', .75) }
      for (const [a, b, c] of [[-1.57, 125, 185], [-1.57, 420, 500], [-2.33, 272, 345], [-2.33, 540, 640], [-.78, 420, 436], [.80, 420, 436], [2.36, 420, 436], [-.45, 470, 640]]) line(S, [at(b, a), at(c, a)], w1, LAV, .55);
      for (const x of [-186, 142]) for (let i = 0; i < 8; i++) { const u = x + (i % 4) * 10, v = 40 + (i > 3 ? 11 : 0); fill(S, [[u, v], [u + 7, v], [u + 7, v + 8], [u, v + 8]], LAV, .4) }
      text(k < 0 ? 'Left view' : 'Right view', S(0, 92), .013, '#c3ccf6', .7);
    });

    // ---- Behind
    const B = plane(Math.PI, 4 * DEG, Math.min(.0021, Math.tan(LC) / (kx < .55 ? 145 : 228)));   // drawn in on narrow screens, clear of the ladder
    mirror(k => {
      const Q = (x, y) => B(x * k, y);
      const big = [[44, -4], [62, -44], [78, -52], [134, -28], [138, 6], [58, 22]];
      ring(Q, big, w3, LAV, .9); fill(Q, [[52, -4], [66, -38], [78, -45], [128, -24], [131, 1], [62, 14]], PLATE, .45);
      line(Q, [[70, -8], [80, -20], [90, -8], [100, -20], [110, -8]], w2, LAV, .7);
      for (const u of [-1, 1]) { const w = [[20, u * 44 - 6], [84, u * 60 - 6], [88, u * 74 - 6], [30, u * 66 - 6], [16, u * 54 - 6]]; ring(Q, w, w2, LAV, .75); fill(Q, w, PLATE, .25) }
      ring(Q, [[152, -22], [170, -30], [200, -24], [206, -8], [200, 10], [166, 14], [152, 4]], w2, LAV, .75);
      for (const y of [-14, -6]) line(Q, [[166, y], [192, y]], w2, LAV, .6);
      for (const [x, y] of [[150, -84], [150, 66], [214, -50]]) line(Q, [[x, y], [x, y + 9]], w1, LAV, .6);
    });
    chev(B, 0, -88, 26, 24, w3, PINK, .8); chev(B, 0, 82, 26, -24, w3, PINK, .8);
    text('Rear view', B(0, -6), .021);

    // ---- Floor and ceiling lines
    for (const la of [-34, -46, -58, -70, 52]) { const pts = []; for (let z = 0; z <= 360; z += 4) pts.push([z, la]); line(polar, pts, la > 0 ? w1 : w2, '#6f86c8', la > 0 ? .25 : .5) }
    for (let z = 15; z < 360; z += 30) line(polar, [[z, -34], [z, -70]], w1, '#6f86c8', .35);
    for (let z = 0; z < 360; z += 10) line(polar, [[z, -32.8], [z, -35.2]], w2, LAV, .5);
    for (let z = 45; z < 360; z += 90) line(polar, [[z - 5, 34], [z + 5, 58]], w1, LAV, .3);

    if (ink) { scene.remove(ink); ink.geometry.dispose() }
    const geo = new T.BufferGeometry();
    geo.setAttribute('position', new T.Float32BufferAttribute(P, 3)); geo.setAttribute('color', new T.Float32BufferAttribute(C, 4));
    ink = new T.Mesh(geo, mark); ink.frustumCulled = false; scene.add(ink);
  }

  /* Hardware */
  function texture(w, h) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const tex = new T.CanvasTexture(c); tex.colorSpace = T.SRGBColorSpace; tex.anisotropy = 8;
    return { c, g: c.getContext('2d'), tex };
  }
  const seat = new T.Group(); scene.add(seat);
  scene.add(new T.HemisphereLight(0x7f97a8, 0x14121e, 1.2));
  const key = new T.DirectionalLight(0xa9d4e0, 1.1); key.position.set(-1, 3, .6); scene.add(key);
  const spill = new T.PointLight(0x7a6cff, .55, 1.6); spill.position.set(0, -.38, -.62); seat.add(spill);
  const std = (color, roughness = .65, metalness = .2) => new T.MeshStandardMaterial({ color, roughness, metalness });
  const frameM = std(0x20231f, .7), dark = std(0x23262b), mid = std(0x3a3e42), black = std(0x090a0d, .85);
  const add = (g, geo, mat, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.rotation.set(rx, ry, rz); g.add(m); return m };
  const block = (w, h, d, c = .012, hole) => {               // chamfered block, centred; hole: [width, height, dy]
    const s = new T.Shape(), b = Math.min(.005, d / 4), x = w / 2 - b, y = h / 2 - b;
    s.moveTo(-x + c, y); s.lineTo(x - c, y); s.lineTo(x, y - c); s.lineTo(x, -y + c); s.lineTo(x - c, -y); s.lineTo(-x + c, -y); s.lineTo(-x, -y + c); s.lineTo(-x, y - c); s.closePath();
    if (hole) { const [a, e, dy] = [hole[0] / 2 + b, hole[1] / 2 + b, hole[2] || 0], q = new T.Path(); q.moveTo(-a, dy - e); q.lineTo(-a, dy + e); q.lineTo(a, dy + e); q.lineTo(a, dy - e); q.closePath(); s.holes.push(q) }
    return new T.ExtrudeGeometry(s, { depth: d - 2 * b, bevelEnabled: true, bevelSize: b, bevelThickness: b, bevelSegments: 2 }).translate(0, 0, -d / 2 + b);
  };
  // Finishes for the parts under the pilot's hands and feet: something dim to reflect, plus grain, seams and scratches
  const room = new T.Scene(), lampBox = (col, w, h, d, x, y, z) => { const m = new T.Mesh(new T.BoxGeometry(w, h, d), new T.MeshBasicMaterial({ color: new T.Color(...col) })); m.position.set(x, y, z); room.add(m) };
  room.add(new T.Mesh(new T.SphereGeometry(12, 16, 12), new T.MeshBasicMaterial({ color: 0x070b14, side: T.BackSide })));
  lampBox([1.5, 2.4, 3.2], 7, .2, 1.6, 0, 6, -2); lampBox([1.3, 1.1, 3.4], 3, 2, .2, 0, 1, -7); lampBox([.7, 1.1, 1.7], .2, 5, 1.2, -7, 1, 1); lampBox([.7, 1.1, 1.7], .2, 5, 1.2, 7, 1, 1);
  const pmrem = new T.PMREMGenerator(renderer), envMap = pmrem.fromScene(room, .03).texture; pmrem.dispose();
  const paint = (w, h, base, draw, srgb = true) => {
    const { c, g, tex } = texture(w, h); if (!srgb) tex.colorSpace = T.NoColorSpace;
    g.fillStyle = base; g.fillRect(0, 0, w, h); draw(g, w, h); tex.needsUpdate = true; tex.wrapS = T.RepeatWrapping; return tex;
  };
  seed = 5;
  const speck = (g, w, h, n, a) => { for (let i = 0; i < n; i++) { g.fillStyle = `rgba(${rnd() > .5 ? '255,255,255' : '0,0,0'},${rnd() * a})`; g.fillRect(rnd() * w, rnd() * h, 1 + rnd() * 1.5, 1 + rnd() * 1.5) } };
  const fin = o => new T.MeshStandardMaterial({ envMap, ...o });
  const steel = fin({ color: 0x737a86, roughness: .34, metalness: .9 }), gun = fin({ color: 0x3a3f49, roughness: .45, metalness: .8 });
  const rubber = fin({ color: 0x0c0d11, roughness: .82, metalness: 0, envMapIntensity: .6 }), lens = fin({ color: 0x07080d, roughness: .12, metalness: .5, envMapIntensity: 1.3 });
  // Pedal plates: an outline and a side profile swept from toe to heel, with chamfered long edges
  const plan = [[-.150, .052, .052], [-.118, .096, .086], [-.020, .092, .078], [.050, .068, .064], [.115, .068, .064], [.150, .044, .044]];
  const span = (z, outer) => { for (let i = 1; i < plan.length; i++) if (z <= plan[i][0] + 1e-6) { const a = plan[i - 1], b = plan[i], c = outer ? 1 : 2; return a[c] + (b[c] - a[c]) * (z - a[0]) / (b[0] - a[0]) } return .044 };
  const sag = z => 3.6 * Math.max(0, -z - .055) ** 2 + 5 * Math.max(0, z - .095) ** 2;
  const loft = (l, r, y, z0, z1, t, b) => {
    const zs = [...Array(25)].map((_, i) => z0 + (z1 - z0) * i / 24).concat(plan.map(p => p[0]).filter(z => z > z0 && z < z1)).sort((a, c) => a - c), n = zs.length, P = [], uv = [], I = [];
    const ringOf = z => { const a = l(z), c = r(z), h = y(z); return [[a, h - t], [a, h - b], [a + b, h], [c - b, h], [c, h - b], [c, h - t]].map(([x, v]) => [x, v, z]) };
    const put = v => { P.push(...v); uv.push(v[0] / .2 + .5, v[2] / .3 + .5); return P.length / 3 - 1 }, rows = zs.map(ringOf);
    for (let e = 0; e < 6; e++) { const at = P.length / 3; rows.forEach(q => { put(q[e]); put(q[(e + 1) % 6]) }); for (let i = 0; i < n - 1; i++) { const a = at + i * 2; I.push(a, a + 2, a + 1, a + 1, a + 2, a + 3) } }
    for (const end of [0, 1]) { const at = P.length / 3; rows[end * (n - 1)].forEach(put); for (let i = 1; i < 5; i++) I.push(at, at + i + (end ? 1 : 0), at + i + (end ? 0 : 1)) }
    const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute(P, 3)); geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); geo.setIndex(I); geo.computeVertexNormals(); return geo;
  };
  const alloy = fin({ color: 0x4a5164, roughness: .36, metalness: .78 }), edge = new T.MeshBasicMaterial({ color: 0x3a3f66 }), neon = new T.MeshBasicMaterial({ color: 0x8c94ee });
  const cushion = fin({ color: 0x1b1d29, roughness: .8, metalness: 0, envMapIntensity: .7, bumpMap: paint(512, 512, '#808080', (g, w, h) => speck(g, w, h, 16000, .35), false), bumpScale: .8 });
  const comb = (g, w, h, ink, q, lw) => { g.strokeStyle = ink; g.lineWidth = lw; for (let y = 0, j = 0; y < h + q; y += q * 1.5, j++) for (let x = j % 2 * q * .866; x < w + q; x += q * 1.732) { g.beginPath(); for (let i = 0; i < 6; i++) g.lineTo(x + q * .86 * Math.sin(i * Math.PI / 3), y + q * .86 * Math.cos(i * Math.PI / 3)); g.closePath(); g.stroke() } };
  const pad = fin({
    map: paint(1024, 1536, '#12141d', (g, w, h) => { comb(g, w, h, '#2d3350', 24, 3); speck(g, w, h, 5000, .06) }),
    bumpMap: paint(1024, 1536, '#606060', (g, w, h) => comb(g, w, h, '#f0f0f0', 24, 6), false), bumpScale: 2, roughness: .5, metalness: .35
  });
  const ringGeo = (q, t) => new T.TorusGeometry(q, t, 10, 56).rotateX(Math.PI / 2);
  // Status lamp: a row of small cells behind smoked glass, sunk in a dark slot, brightest in the middle
  const cells = texture(1024, 64);
  { const g = cells.g; g.fillStyle = '#0b0a14'; g.fillRect(0, 0, 1024, 64);
    for (let i = 0; i < 25; i++) { const x = 20 + i * 39.6, d = Math.abs(i - 12) / 12, a = .10 + .72 * Math.pow(1 - d, 1.6), q = g.createLinearGradient(0, 14, 0, 50); q.addColorStop(0, `rgba(190,92,104,${a})`); q.addColorStop(.5, `rgba(238,140,142,${a})`); q.addColorStop(1, `rgba(150,66,92,${a})`); g.fillStyle = q; g.beginPath(); g.moveTo(x + 7, 14); g.lineTo(x + 33, 14); g.lineTo(x + 26, 50); g.lineTo(x, 50); g.fill() }
    cells.tex.needsUpdate = true }
  const cellMat = new T.MeshBasicMaterial({ map: cells.tex, color: 0xb8b0c0 });
  const lamp = (g, w, x, y, z, ry = 0) => {
    const q = new T.Group(); q.position.set(x, y, z); q.rotation.y = ry; g.add(q);
    add(q, block(w, .019, .007, .004, [w - .014, .008]), gun, 0, 0, .001); add(q, new T.PlaneGeometry(w - .012, .010), cellMat, 0, 0, .0008);
  };
  // Displays hang from the top edge of the main screen, tilted back toward the pilot
  const DW = .76, con = new T.Group(); con.rotation.x = -.50; seat.add(con);
  add(con, block(DW, .61, .035, .03, [.694, .539, .005]), frameM, 0, -.305, -.02);
  add(con, block(.27, .012, .014, .004), black, 0, -.006, .002);
  // The screen is glass: the sea shows through it, and the windows float on a second pane in front
  const pane = (tex, w, h) => {
    const mat = new T.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, toneMapped: false, side: T.DoubleSide });
    mat.onBeforeCompile = q => { q.fragmentShader = q.fragmentShader.replace('#include <map_fragment>', 'diffuseColor*=texture2D(map,vMapUv,-.7);') };   // favour the sharper mip level
    const m = new T.Mesh(new T.PlaneGeometry(w, h), mat); m.renderOrder = 2; return m;
  };
  const HD = PHONE ? 1 : 2, LIVE = [170, 660];                           // texture scale; top and height of the strip that keeps changing
  const main = texture(1440 * HD, 1120 * HD), over = texture(1440 * HD, 1120 * HD), live = texture(1440 * HD, LIVE[1] * HD);
  const back = pane(main.tex, .70, .5444), front = pane(over.tex, .70, .5444);
  back.position.set(0, -.300, .0005); front.position.set(0, -.300, .020); front.renderOrder = 3; con.add(back, front);
  const now3d = pane(live.tex, .70, .5444 * LIVE[1] / 1120); now3d.position.set(0, -.300 + .5444 * (.5 - (LIVE[0] + LIVE[1] / 2) / 1120), .001); now3d.renderOrder = 2.5; con.add(now3d);
  lamp(con, .20, 0, -.5895, -.0025);
  const aux = texture(720 * HD, 560 * HD);
  mirror(k => {
    const pod = new T.Group(); pod.position.set(k * .535, -.44, .012); pod.rotation.y = -k * .16; con.add(pod);
    add(pod, block(.29, .235, .03, .016, [.248, .192]), frameM, 0, 0, -.02);
    const scr = pane(aux.tex, .252, .196); scr.position.z = .0005; scr.scale.x = -k; pod.add(scr);
    add(con, block(.12, .04, .03, .006), dark, k * .41, -.44, -.03);
    add(con, block(.05, .10, .03, .008), dark, k * .53, -.60, -.02);
  });
  // Spine: a segmented rib lying on the round hull, from under the display down beneath the seat, and a curved cross rib that
  // carries the pedals. Both are lofted flat, then wrapped round the pilot's eye: along is in degrees, up points at the eye
  const HULL = 1.315, PEDAL = 61, spine = new T.Group(); seat.add(spine);
  const wrapped = (geo, f) => { const a = geo.attributes.position; for (let i = 0; i < a.count; i++) { const v = f(a.getX(i), a.getY(i), a.getZ(i)); a.setXYZ(i, v.x, v.y, v.z) } geo.computeVertexNormals(); return geo };
  function buildSpine(k) {
    spine.children.forEach(m => m.geometry.dispose()); spine.clear();
    const foot = new V3(0, -.600, -.03).applyEuler(con.rotation).multiplyScalar(k).add(con.position), from = Math.atan2(-foot.y, -foot.z) / DEG, near = foot.length() + .03;
    const reach = z => near + (HULL - near) * ease(from, Math.min(PEDAL - 4, from + 16), z);
    const down = (x, y, z) => { const r = reach(z) - y, a = z * DEG; return new V3(x, -Math.sin(a) * r, -Math.cos(a) * r) };
    const across = (x, y, z) => { const r = HULL - y, e = (x - PEDAL) * DEG, a = z * DEG; return new V3(Math.sin(a) * Math.cos(e) * r, Math.sin(e) * r, -Math.cos(a) * Math.cos(e) * r) };
    const wide = z => .024 + .046 * Math.cos(z * DEG);                               // narrows with the meridians toward the floor's pole
    const run = (a, b, l, r, up, t, c, mat) => add(spine, wrapped(loft(l, r, () => up, a, b, t, c), down), mat);
    const rib = (a, b, lo, hi, up, t, c, mat) => add(spine, wrapped(loft(() => lo, () => hi, () => up, a, b, t, c), across), mat);
    run(from, 86, z => -wide(z), z => wide(z), -.006, .026, .004, dark);
    const cuts = [from, 46, 52, 58, 64, 70, 76, 86].filter((z, i) => !i || z > from + 2);
    for (let i = 1; i < cuts.length; i++) {
      const a = cuts[i - 1] + (i > 1 ? .28 : 0), b = cuts[i] - .28;
      mirror(e => { const q = z => e * .011, o = z => e * (wide(z) - .004); run(a, b, e < 0 ? o : q, e < 0 ? q : o, .002, .010, .0025, alloy) });
      if (i > 1) mirror(e => { const q = z => e > 0 ? .016 : -wide(z) + .009, o = z => e > 0 ? wide(z) - .009 : -.016; run(cuts[i - 1] - .07, cuts[i - 1] + .07, q, o, -.003, .002, .0002, neon) });
    }
    run(from, 86, () => -.0085, () => .0085, -.003, .004, .001, black);
    mirror(e => run(from + 1, 85, () => e * .0092 - .0005, () => e * .0092 + .0005, -.002, .003, .0001, edge));
    // Cross rib, following the parallel the pedals sit on
    rib(-21, 21, -2.3, 2.3, -.012, .022, .003, dark);
    mirror(e => { const [a, b] = e < 0 ? [-20.5, -7] : [7, 20.5]; rib(a, b, -1.7, 1.7, -.002, .012, .002, alloy); rib(a + .8, b - .8, -.05, .05, -.0012, .002, .0002, neon) });
    // Collar where they cross
    const c = z => wide(z) + .010; run(PEDAL - 3.1, PEDAL + 3.1, z => -c(z), z => -.0125, .010, .030, .004, gun); run(PEDAL - 3.1, PEDAL + 3.1, () => .0125, c, .010, .030, .004, gun);
    mirror(e => { for (const z of [-2.3, 2.3]) { const m = add(spine, new T.CylinderGeometry(.0038, .0042, .003, 24), steel); m.position.copy(down(e * (wide(PEDAL + z) + .003), .011, PEDAL + z)); m.quaternion.setFromUnitVectors(new V3(0, 1, 0), down(0, 1, PEDAL + z).sub(down(0, 0, PEDAL + z)).normalize()) } });
  }
  // Control ball, drawn for a right hand: smooth where the palm lies, toward the pilot; on the far side the fingertips hook
  // into a dark scalloped hollow, and the thumb rests by a gilt-ringed button.
  // Points are named by angles: th down from the top, ph around it (0 pilot, pi fingertips, 3pi/2 thumb)
  const TAU = Math.PI * 2, AXES = new V3(.078, .074, .080);
  const orbAt = (th, ph, q = 1, lift = 0) => { const d = new V3(Math.sin(th) * Math.sin(ph), Math.cos(th), Math.sin(th) * Math.cos(ph)); return d.clone().multiply(AXES).multiplyScalar(q).addScaledVector(d, lift) };
  const sheet = (nu, nv, f, round) => {                     // f(u, v) -> point, u around, v down; round: take the ellipsoid's own normals, so pieces join without a crease
    const P = [], uv = [], I = [];
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { const c = f(i / nu, j / nv); P.push(c.x, c.y, c.z); uv.push(i / nu, j / nv) }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * (nv + 1) + j, b = a + nv + 1; I.push(a, a + 1, b, a + 1, b + 1, b) }
    const geo = new T.BufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute(P, 3)); geo.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); geo.setIndex(I); geo.computeVertexNormals();
    if (round) { const n = geo.attributes.normal, c = new V3(); for (let i = 0; i < n.count; i++) { c.fromArray(P, i * 3).divide(AXES).divide(AXES).normalize(); n.setXYZ(i, c.x, c.y, c.z) } }
    return geo;
  };
  const both = o => fin({ side: T.DoubleSide, ...o }), grain = paint(1024, 512, '#808080', (g, w, h) => speck(g, w, h, 16000, .30), false);
  const orbM = fin({ color: 0x646670, roughness: .5, metalness: .25, bumpMap: grain, bumpScale: .4 }), onyx = both({ color: 0x0f1117, roughness: .75, metalness: .05 });
  const gilt = both({ color: 0x9a8652, roughness: .42, metalness: .6, emissive: 0x141007 }), ember = new T.MeshBasicMaterial({ color: 0xd8604e });
  const padM = both({ color: 0x262a35, roughness: .85, metalness: 0, bumpMap: grain, bumpScale: 1, emissive: 0x05060a }), unit = (x, y, z) => new V3(x, y, z).normalize();
  const orb = new T.Group(); {
    const A = 2.06, B = 4.22, top = 1.02, bay = ph => 1.36 + .20 * Math.sqrt(Math.abs(Math.sin((ph - A) / (B - A) * Math.PI * 4)));                    // one bay per finger
    const mix = (a, b, t) => a + (b - a) * t, at = u => mix(A, B, u);
    add(orb, sheet(72, 64, (u, v) => orbAt(Math.PI * v, mix(B, A + TAU, u)), true), orbM);
    add(orb, sheet(48, 24, (u, v) => orbAt(top * v, at(u)), true), orbM); add(orb, sheet(160, 36, (u, v) => orbAt(mix(bay(at(u)), Math.PI, v), at(u)), true), orbM);
    add(orb, sheet(64, 12, (u, v) => orbAt(mix(top, 1.60, v), at(u), .87)), onyx);                                                                      // floor and walls of the hollow
    add(orb, sheet(160, 1, (u, v) => orbAt(bay(at(u)), at(u), mix(1, .86, v))), onyx); add(orb, sheet(48, 1, (u, v) => orbAt(top, at(u), mix(1, .86, v))), onyx);
    for (const e of [A, B]) add(orb, sheet(1, 12, (u, v) => orbAt(mix(top, bay(e), v), e, mix(1, .86, u))), onyx);
    for (let i = 0; i < 4; i++) { const p = orbAt(1.27, at((i + .5) / 4), .87), m = new T.Group(); m.position.copy(p); m.quaternion.setFromUnitVectors(new V3(0, 0, 1), p.clone().normalize()); orb.add(m); add(m, block(.017, .013, .005, .003), gun) }   // trigger under each fingertip
    for (const [a, b] of [[A - .20, A + .015], [B - .015, B + .20]]) add(orb, sheet(10, 24, (u, v) => { const m = (a + b) / 2, h = (b - a) / 2 * Math.sqrt(Math.sin(Math.PI * mix(.10, .97, v))); return orbAt(mix(.96, 1.60, v), m + (u * 2 - 1) * h, 1, .0014) }), gilt);
    const line = (a, b, ph) => add(orb, sheet(1, 40, (u, v) => { const th = mix(a, b, v); return orbAt(th, ph + (u - .5) * .022 / Math.max(.2, Math.sin(th)), 1, .0004) }), onyx);   // panel joints
    line(1.38, 2.75, Math.PI); line(1.60, 2.75, A - .09); line(1.60, 2.75, B + .09);
    add(orb, sheet(160, 1, (u, v) => orbAt(1.86 + .016 * v, u * TAU, 1, .0004)), onyx);
    const button = (th, ph, q) => { const n = orbAt(th, ph), m = new T.Group(); m.position.copy(n); m.quaternion.setFromUnitVectors(new V3(0, 1, 0), n.clone().divide(AXES).divide(AXES).normalize()); m.scale.setScalar(q); orb.add(m);
      add(m, new T.CylinderGeometry(.0150, .0162, .006, 48), onyx); add(m, ringGeo(.0132, .0021), gilt, 0, .0030, 0); add(m, new T.CylinderGeometry(.0092, .0098, .007, 40), gun, 0, .0022, 0); add(m, ringGeo(.0062, .0005), steel, 0, .0058, 0) };
    button(1.10, 4.46, .92);
    const c0 = unit(.10, .80, .62), e1 = new V3(1, 0, 0).addScaledVector(c0, -c0.x).normalize(), e2 = e1.clone().cross(c0).normalize();                // soft pad under the palm, flush with the shell
    const palm = (r, a, lift) => { const c = Math.cos(a), n = Math.sin(a), g = r / (Math.abs(c / .74) ** 3.2 + Math.abs(n / (n > 0 ? .80 : .62)) ** 3.2) ** (1 / 3.2), d = c0.clone().addScaledVector(e1, g * c * (1 - .16 * n)).addScaledVector(e2, g * n).normalize(); return d.clone().multiply(AXES).addScaledVector(d, lift) };
    add(orb, sheet(96, 20, (u, v) => palm(v, -u * TAU, .0005), true), padM); add(orb, sheet(120, 1, (u, v) => palm(1 + .035 * v, u * TAU, .0006)), onyx);
    for (const y of [-.16, 0, .16]) add(orb, sheet(24, 1, (u, v) => { const d = c0.clone().addScaledVector(e1, (u - .5) * .62).addScaledVector(e2, y + (v - .5) * .022).normalize(); return d.clone().multiply(AXES).addScaledVector(d, .0008) }), onyx);   // grip lines
    line(1.28, 2.75, .12); line(1.60, 2.75, 5.35); line(1.60, 2.75, 1.05);
  }
  // Armrests with ball controllers
  mirror(k => {
    const arm = new T.Group(); arm.position.set(k * .47, -.52, -.16); seat.add(arm);
    // The controller stands on its own turret; behind it the wrist hangs free, then a padded rest takes the forearm.
    // Rest and turret both stand off a rib that sweeps round the hull to the back of the seat; all of it curves about the pilot
    add(arm, new T.CylinderGeometry(.087, .070, .034, 10), gun, 0, -.022, -.374, .35); add(arm, ringGeo(.0835, .0010), neon, 0, -.0125, -.3705, .35);
    const lat = a => -51 + 13 * (Math.max(0, 110 - a) / 69) ** 2, aim = a => new V3(k * Math.sin(a * DEG) * Math.cos(lat(a) * DEG), Math.sin(lat(a) * DEG), -Math.cos(a * DEG) * Math.cos(lat(a) * DEG));
    const curve = (r0, roll) => (x, y, a) => {                                      // x across the band (outward is k), y toward the pilot, a the bearing
      const d = aim(a), t = aim(a + .5).sub(aim(a - .5)).normalize(), up = d.clone().negate().applyAxisAngle(t, k * roll), side = up.clone().cross(t).normalize();
      return d.multiplyScalar(r0).addScaledVector(side, x).addScaledVector(up, y);
    };
    const band = (f, a, b, l, r, y, t, c, mat) => add(seat, wrapped(loft(l, r, y, a, b, t, c), f), mat);
    const hull = curve(HULL, 0), flat = v => () => v, seam = [37, 45, 60, 75, 90, 105, 120, 135, 150, 162];
    band(hull, 37, 162, flat(-.078), flat(.078), flat(-.006), .026, .004, dark); band(hull, 37, 162, flat(-.009), flat(.009), flat(-.003), .004, .001, black);
    for (let i = 1; i < seam.length; i++) {
      band(hull, seam[i - 1] + .35, seam[i] - .35, flat(-.073), flat(-.012), flat(.002), .010, .0025, alloy); band(hull, seam[i - 1] + .35, seam[i] - .35, flat(.012), flat(.073), flat(.002), .010, .0025, alloy);
      if (i > 1) for (const x of [-.0425, .0425]) band(hull, seam[i - 1] - .08, seam[i - 1] + .08, flat(x - .020), flat(x + .020), flat(-.003), .002, .0002, neon);
    }
    const strut = (a, r0, r1, q0, q1, mat) => { const d = aim(a), m = add(seat, new T.CylinderGeometry(q0, q1, r1 - r0, 24), mat); m.position.copy(d).multiplyScalar((r0 + r1) / 2); m.quaternion.setFromUnitVectors(new V3(0, 1, 0), d.negate()) };
    strut(41.2, .90, HULL, .046, .060, dark); strut(41.2, HULL - .022, HULL, .125, .135, gun);
    for (const a of [67, 95]) { strut(a, .81, HULL, .011, .011, steel); strut(a, 1.0, HULL, .021, .026, gun) }
    const rest = curve(.80, .30), w = a => .046 + .010 * ease(58, 80, a), h = a => -.013 * Math.max(0, (65 - a) / 6) ** 2;                        // nose turned down
    band(rest, 58, 105, a => -w(a), w, a => h(a) - .008, .016, .005, dark);
    for (const [a, b] of [[58.5, 73.6], [74.4, 88.6], [89.4, 103.5]]) band(rest, a, b, a => -w(a) + .0075, a => w(a) - .0075, a => h(a) + .004, .014, .006, cushion);
    { const e = a => k > 0 ? w(a) - .003 : -w(a) - .006, lip = a => h(a) + .016 * Math.min(1, (a - 60) / 6, (104 - a) / 6);                      // outer lip
      band(rest, 61, 103.5, e, a => e(a) + .009, lip, .022, .003, gun); band(rest, 67, 97, a => e(a) + .0038, a => e(a) + .0052, a => lip(a) + .0006, .002, .0002, neon) }
    const ball = new T.Group(); ball.position.set(0, .088, -.35); ball.rotation.set(.35, k * .25, 0); arm.add(ball);
    // Neck: a squared post with a tell-tale, braced by a slanted strut
    add(ball, new T.CylinderGeometry(.034, .040, .010, 40), gun, 0, -.043, 0); add(ball, block(.052, .058, .048, .007), alloy, 0, -.074, 0); add(ball, block(.018, .070, .020, .004), gun, 0, -.080, -.034, -.42);
    add(ball, block(.074, .014, .070, .008), gun, 0, -.097, 0);
    add(ball, ringGeo(.0745, .0010), steel, 0, -.0940, .015); add(ball, ringGeo(.0600, .0007), black, 0, -.0942, .015);
    for (let i = 0; i < 10; i++) { const a = (i + .5) * Math.PI / 5; add(ball, new T.CylinderGeometry(.0030, .0030, .0036, 6), steel, Math.cos(a) * .0675, -.0935, .015 + Math.sin(a) * .0675) }
    for (const e of [-1, 1]) { add(ball, block(.015, .030, .004, .003), black, 0, -.074, e * .0245); add(ball, new T.SphereGeometry(.0024, 16, 12), ember, 0, -.069, e * .0268); add(ball, new T.CylinderGeometry(.0030, .0030, .0020, 6), steel, e * .029, -.0895, .027) }
    const cap = orb.clone(); cap.position.y = .034; cap.rotation.y = k * -.42; cap.scale.set(k * 1.06, 1.06, 1.06); ball.add(cap);
    // Pedal: two curved alloy plates on a carrier, hex-cell pads, light lines in the joints, a servo underneath
    const ped = new T.Group(); ped.position.set(k * .19, -1.10, -.615); ped.rotation.x = .35; seat.add(ped);
    const L = (z, d) => -span(z, k < 0) + d, R = (z, d) => span(z, k > 0) - d;
    const layer = (z0, z1, d, up, t, b, mat) => add(ped, loft(z => L(z, d), z => R(z, d), z => sag(z) + up, z0, z1, t, b), mat);
    const strip = (z0, z1, d, w, up, mat) => { for (const e of [z => L(z, d), z => R(z, d) - w]) add(ped, loft(e, z => e(z) + w, z => sag(z) + up, z0, z1, .002, .0002), mat) };
    layer(-.146, .146, .007, -.013, .016, .004, black);
    for (const [a, b] of [[-.150, .012], [.021, .150]]) layer(a, b, 0, 0, .012, .0030, alloy);
    layer(-.126, .000, .0175, .0012, .004, .0012, pad); layer(.033, .128, .0175, .0012, .004, .0012, pad);
    strip(-.128, .002, .0125, .0016, .0004, neon); strip(.031, .130, .0125, .0016, .0004, neon);
    add(ped, new T.BoxGeometry(.135, .002, .0022), neon, 0, sag(.016) - .010, .0165);                                  // glow in the joint
    for (let i = 0; i < 4; i++) for (const x of [-1, 1]) {                                                              // chevron grips, pointing at the toe
      const z = -.092 + i * .026, h = sag(z) + .0035;
      add(ped, block(.050, .0055, .0075, .0015), rubber, x * .0265, h, z, 0, x * -.38); add(ped, new T.BoxGeometry(.036, .0004, .0010), i ? edge : neon, x * .0265, h + .0029, z, 0, x * -.38);
    }
    const hub = new T.Group(); hub.position.set(0, sag(.08) + .001, .080); ped.add(hub);                                 // pressure sensor under the heel
    add(hub, new T.CylinderGeometry(.0225, .0240, .005, 6), gun); add(hub, new T.CylinderGeometry(.0165, .0175, .007, 48), alloy); add(hub, ringGeo(.0138, .0007), neon, 0, .0036, 0); add(hub, new T.CylinderGeometry(.0120, .0125, .008, 40), lens);
    // Raised fin along the outer edge keeps the foot in place
    { const e = z => k > 0 ? R(z, .0085) : L(z, .0015), h = z => sag(z) + .017 * Math.min(1, (z + .118) / .03, (.004 - z) / .05);
      add(ped, loft(e, z => e(z) + .007, h, -.118, .004, .022, .002), gun) }
    for (const x of [-1, 1]) {
      for (const z of [-.137, .139]) { add(ped, new T.CylinderGeometry(.0040, .0044, .0022, 24), steel, x * .036, sag(z) + .0008, z); add(ped, new T.CylinderGeometry(.0019, .0019, .0026, 6), black, x * .036, sag(z) + .0008, z) }
      add(ped, new T.CylinderGeometry(.013, .013, .022, 32), gun, x * .040, -.026, .140, 0, 0, Math.PI / 2);
      add(ped, block(.012, .020, .25, .004), gun, x * .050, -.034, .010);
    }
    add(ped, new T.CylinderGeometry(.0065, .0065, .11, 20), steel, 0, -.026, .140, 0, 0, Math.PI / 2);
    add(ped, new T.CylinderGeometry(.0095, .0095, .20, 24), steel, 0, -.10, -.075, .25); add(ped, new T.CylinderGeometry(.0185, .0200, .13, 32), gun, 0, -.17, -.093, .25);   // servo
    add(ped, new T.TorusGeometry(.0187, .0009, 8, 40).rotateX(Math.PI / 2), neon, 0, -.118, -.0797, .25);
  });
  // Seat back and headrest, seen when turning round
  add(seat, block(.52, .80, .14, .07), dark, 0, -.74, .40, .12); add(seat, block(.34, .62, .05, .05), black, 0, -.70, .325, .12);
  add(seat, block(.36, .24, .13, .05), mid, 0, -.265, .44, .06); add(seat, block(.25, .16, .04, .03), black, 0, -.265, .37, .06);
  mirror(k => { add(seat, block(.07, .28, .17, .02), dark, k * .215, -.275, .42, .06, k * -.35); lamp(seat, .060, k * .13, -.165, .372, Math.PI) });
  add(seat, block(.20, 1.2, .16, .03), black, 0, -.8, .58);
  add(seat, block(.46, .10, .46, .04), black, 0, -.92, .10);

  /* Screens */
  const path = (g, pts, close) => { g.beginPath(); pts.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); if (close) g.closePath() };
  const st = (g, col, w, pts, close) => { g.strokeStyle = col; g.lineWidth = w * .72; g.lineJoin = 'miter'; path(g, pts, close); g.stroke() };
  const fl = (g, col, pts) => { g.fillStyle = col; path(g, pts, true); g.fill() };
  const hexa = (x, y, q, t = 30) => [...Array(6)].map((_, i) => [x + q * Math.cos((i * 60 + t) * DEG), y + q * Math.sin((i * 60 + t) * DEG)]);
  const fade = (g, x0, y0, x1, y1, ...c) => { const q = g.createLinearGradient(x0, y0, x1, y1); c.forEach((v, i) => q.addColorStop(i / (c.length - 1), v)); return q };
  const glow = (g, col, blur) => { g.shadowColor = col === '#0000' ? col : col + '80'; g.shadowBlur = blur * .8 };
  const ringAt = (g, x, y, r0, col, w, a = 0, b = 2 * Math.PI) => { g.strokeStyle = col; g.lineWidth = w; g.beginPath(); g.arc(x, y, r0, a, b); g.stroke() };
  const dial = (g, x, y, q) => {                             // translucent rings, thin over broad
    g.fillStyle = '#0a081a70'; g.beginPath(); g.arc(x, y, q, 0, 7); g.fill();
    ringAt(g, x, y, q * .87, '#8a56704a', q * .15); ringAt(g, x, y, q * .69, '#9c647436', q * .15); ringAt(g, x, y, q * .545, '#6c425c40', q * .08);
    for (const [f, w, c] of [[.99, 2, '#a87890a0'], [.95, 1.5, '#a8789050'], [.79, 2, '#c08c90a0'], [.755, 1.5, '#c08c9050'], [.62, 3, '#c88c84b0'], [.585, 1.5, '#c88c8458'], [.50, 2.5, '#d0988aa0']]) ringAt(g, x, y, q * f, c, w);
    g.strokeStyle = '#1a102ab0'; g.lineWidth = q * .012; for (let i = 0; i < 48; i++) { if (i % 12 > 8) continue; const a = i * 7.5 * DEG; g.beginPath(); g.moveTo(x + Math.cos(a) * q * .82, y + Math.sin(a) * q * .82); g.lineTo(x + Math.cos(a) * q * (i % 4 ? .87 : .93), y + Math.sin(a) * q * (i % 4 ? .87 : .93)); g.stroke() }
  };
  const keycap = (g, x, y, q, t) => {
    fl(g, fade(g, x, y - q, x, y + q, '#8c90c470', '#4a4d8a58'), hexa(x, y, q, t)); fl(g, fade(g, x, y - q, x, y + q, '#50548e50', '#7075ac50'), hexa(x, y, q * .66, t)); st(g, '#b4b7e6a0', 2, hexa(x, y, q, t), true);
  };
  const SEG = ['abcdef', 'bc', 'abged', 'abgcd', 'fgbc', 'afgcd', 'afgedc', 'abc', 'abcdefg', 'abcdfg'];
  function digits(g, text, x, y, w, h) {                      // seven segments, unlit ones faintly visible
    for (const ch of text) {
      if (ch === ':' || ch === '.') { if (ch === ':') g.fillRect(x + 1, y + h * .28, 8, 8); g.fillRect(x + 1, y + h * (ch === ':' ? .66 : .92), 8, 8); x += 22; continue }
      const m = h / 2, bars = { a: [6, 0, w - 12, 8], g: [6, m - 4, w - 12, 8], d: [6, h - 8, w - 12, 8], f: [0, 6, 8, m - 10], b: [w - 8, 6, 8, m - 10], e: [0, m + 4, 8, m - 10], c: [w - 8, m + 4, 8, m - 10] };
      for (const k in bars) { g.globalAlpha = ch !== ' ' && SEG[+ch].includes(k) ? 1 : .10; const b = bars[k]; g.fillRect(x + b[0], y + b[1], b[2], b[3]) }
      g.globalAlpha = 1; x += w + 13;
    }
  }
  const upper = [[142, 209], [198, 150], [512, 140], [590, 201], [470, 410], [230, 410]], comm = [[117, 262], [204, 440], [140, 512], [-140, 512], [-204, 440], [-117, 262]];
  // Everything here is drawn with alpha, so each layer tints the one behind it
  const SOFT = '#7674c078', EDGE = '#b9baf2';
  function drawBase() {
    const g = main.g, cx = 720;
    g.setTransform(HD, 0, 0, HD, 0, 0); g.clearRect(0, 0, 1440, 1120);
    g.fillStyle = fade(g, 0, 0, 0, 1120, '#1b185e94', '#1311427c', '#08071c60', '#06051258', '#0f0d3678'); g.fillRect(0, 0, 1440, 1120);
    g.fillStyle = fade(g, 0, 0, 1440, 0, '#4a44a83c', '#4a44a800', '#4a44a800', '#4a44a800', '#4a44a83c'); g.fillRect(0, 0, 1440, 560); g.globalAlpha = GLASS;
    mirror(k => {
      g.setTransform(k * HD, 0, 0, HD, cx * HD, 0);
      fl(g, fade(g, 600, 0, 720, 0, '#6a63c800', '#6a63c840'), [[720, 0], [652, 0], [634, 70], [664, 330], [606, 440], [720, 520]]);
      fl(g, '#05040c78', [[720, 540], [640, 480], [560, 500], [640, 780], [560, 900], [720, 940]]);
      glow(g, '#7d78ff', 10);
      st(g, SOFT, 2, [[640, 60], [664, 330], [606, 440]]);
      for (const y of [110, 184, 254, 320]) keycap(g, 624, y, y > 230 ? 19 : 27, 30);
      for (const y of [148, 220, 288]) st(g, SOFT, 2, [[606, y - 8], [590, y + 8]]);
      st(g, '#a3a3e8cc', 7, [[486, 78], [448, 116], [156, 116], [62, 200], [0, 200]]); st(g, SOFT, 3, [[504, 94], [460, 134], [164, 134], [76, 216], [0, 216]]);
      st(g, SOFT, 1.5, [[470, 78], [440, 104], [150, 104]]);
      for (let i = 0; i < 7; i++) st(g, '#9a9ae69c', 2.5, [[26 + i * 19, 44], [40 + i * 19, 68]]);
      // Upper windows: a clear pane, brighter at one corner
      fl(g, fade(g, 200, 140, 470, 410, '#4a46a02e', '#07061c70', '#07061c48'), upper); st(g, '#8c8be09e', 2, upper, true);
      st(g, SOFT, 1.5, [[160, 214], [206, 164], [506, 154], [574, 206], [462, 398], [238, 398]], true);
      st(g, EDGE, 6, [[150, 200], [198, 150], [330, 146]]); st(g, '#a3a3e8c0', 4, [[566, 154], [622, 204], [566, 306]]);
      for (const y of [352, 366]) st(g, '#6fb4dc8c', 2, [[250, y], [440 - (y - 352) * 4, y]]);
      // Dial housings and the trough between them
      fl(g, fade(g, 330, 460, 560, 884, '#5a56a830', '#1c194838', '#5a56a824'), [[330, 470], [530, 452], [662, 800], [560, 884], [380, 880], [250, 800]]);
      glow(g, '#0000', 0); dial(g, 447, 716, 140); glow(g, '#7d78ff', 7);
      st(g, '#9b9ae2c4', 7, [[330, 470], [206, 790], [250, 832], [178, 934], [0, 934]]); st(g, SOFT, 3, [[356, 486], [236, 792], [276, 834], [196, 956], [0, 956]]); st(g, SOFT, 1.5, [[310, 470], [190, 786]]);
      st(g, '#9b9ae2a8', 5, [[330, 470], [530, 452], [662, 800], [560, 884], [380, 884]]); st(g, SOFT, 2, [[362, 492], [516, 478], [632, 792], [548, 862]]);
      for (let i = 0; i < 9; i++) st(g, SOFT, 2, [[330 + i * 24, 910], [342 + i * 24, 934]]);
      for (const [x, y] of [[372, 648], [330, 708], [356, 772]]) keycap(g, x, y, 30, 0);
      keycap(g, 84, 846, 26, 0); st(g, '#c3c5f6b0', 4, [[140, 810], [112, 884], [44, 884]]);
      for (let i = 0; i < 5; i++) { const x = 168 + i * 104; fl(g, '#4a46a03d', hexa(x, 1032, 44, 0)); st(g, '#8f93d8b0', 2.5, hexa(x, 1032, 44, 0), true); st(g, '#8f93d85c', 2, hexa(x, 1032, 32, 0), true); st(g, '#b9bdf6c0', 3, [[x - 11, 1032], [x + 11, 1032]]) }
      st(g, '#8f93d8b0', 3, [[676, 990], [700, 1032], [676, 1074]]);
      glow(g, '#0000', 0);
      for (let i = 0; i < 26; i++) { g.fillStyle = '#9a9ae65c'; g.fillRect(150 + (i % 3) * 7, 540 + i * 11, 5, 2) }   // fine tick columns
    });
    g.setTransform(HD, 0, 0, HD, cx * HD, 0); glow(g, '#7d78ff', 10);
    keycap(g, 0, 868, 30, 30); st(g, '#c76a7a66', 3, [[0, 540], [0, 800]]); st(g, SOFT, 1.5, [[-12, 540], [-12, 740]]); st(g, SOFT, 1.5, [[12, 540], [12, 740]]);
    glow(g, '#0000', 0); g.setTransform(HD, 0, 0, HD, 0, 0);
    g.fillStyle = '#aeb0ecd0'; g.font = wide(25); g.textBaseline = 'middle'; g.textAlign = 'left';
    g.fillText('Local time', cx - 510, 190); g.fillText('Heading', cx + 222, 190);
    g.textAlign = 'center'; g.font = wide(20); g.fillText('Wei Shi', cx, 1032);
    g.globalAlpha = 1; g.fillStyle = '#05031412'; for (let y = 0; y < 1120; y += 5) g.fillRect(0, y, 1440, 2);          // scan lines
    g.fillStyle = fade(g, 200, 0, 1100, 1120, '#ffffff00', '#c9ccff12', '#ffffff00', '#c9ccff0c', '#ffffff00'); g.fillRect(0, 0, 1440, 1120);
    main.tex.needsUpdate = true; dirty = true; drawOver();
  }
  let dirty = true;
  function drawMain() {
    const { g, tex } = live, cx = 720, now = new Date(), deg = ((Math.round(cam.yaw / DEG) % 360) + 360) % 360;
    const home = () => g.setTransform(HD, 0, 0, HD, 0, -LIVE[0] * HD);
    home(); g.clearRect(0, LIVE[0], 1440, LIVE[1]);
    const lcd = (text, x, w) => {                            // slanted digits with a soft halo
      g.setTransform(HD, 0, -.10 * HD, HD, (x + 32) * HD, -LIVE[0] * HD); g.fillStyle = '#8ad2f6b0'; digits(g, text, 0, 224, w, 96); home();
    };
    lcd(String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0'), cx - 510, 50); lcd(String(deg).padStart(3, '0'), cx + 222, 58);
    g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillStyle = '#7cc8f094'; g.font = wide(26); g.fillText('deg', cx + 442, 306);
    // Right dial: heading, with the pilot's elevation inside. Left dial: seconds
    const spin = (x, a) => ringAt(g, x, 716, 94, '#ffc0a87a', 5, a - .32 - Math.PI / 2, a + .32 - Math.PI / 2);
    spin(cx + 447, cam.yaw); spin(cx - 447, now.getSeconds() / 60 * 2 * Math.PI);
    g.textAlign = 'center'; g.fillStyle = '#f0705f9c'; g.font = wide(34); g.fillText(String(Math.round(cam.pitch / DEG)), cx + 447, 718);
    tex.needsUpdate = true;
  }
  // Front pane: the clear centre window
  function drawOver() {
    const { g, tex } = over, cx = 720;
    g.setTransform(HD, 0, 0, HD, 0, 0); g.clearRect(0, 0, 1440, 1120); g.setTransform(HD, 0, 0, HD, cx * HD, 0);
    g.globalAlpha = GLASS; fl(g, '#0c0a286b', comm);
    glow(g, '#7d78ff', 12); st(g, '#b9baf2c8', 3, comm, true); st(g, '#8f8fdc70', 1.5, [[126, 248], [220, 440], [148, 526], [-148, 526], [-220, 440], [-126, 248]], true);
    keycap(g, -128, 238, 24, 0); keycap(g, 128, 238, 24, 0); keycap(g, 0, 246, 20, 0); glow(g, '#0000', 0); g.globalAlpha = 1;
    tex.needsUpdate = true;
  }
  function drawAux() {
    const g = aux.g; g.setTransform(HD, 0, 0, HD, 0, 0);
    g.clearRect(0, 0, 720, 560); g.fillStyle = fade(g, 0, 0, 0, 560, '#1b185e94', '#0a08246c', '#1311427c'); g.fillRect(0, 0, 720, 560); g.globalAlpha = GLASS;
    fl(g, '#6f6abf30', [[0, 60], [430, 60], [640, 210], [640, 350], [430, 500], [0, 500]]);
    g.save(); path(g, [[0, 96], [420, 96], [600, 226], [600, 334], [420, 464], [0, 464]], true); g.clip(); dial(g, 400, 280, 250); g.fillStyle = '#4a457c70'; g.fillRect(0, 90, 120, 380); g.restore();
    glow(g, '#7d78ff', 10);
    st(g, '#a9abeac8', 7, [[0, 60], [430, 60], [470, 24]]); st(g, '#a9abeac8', 7, [[0, 500], [430, 500], [470, 536]]);
    st(g, '#9b9ae2b0', 5, [[430, 60], [640, 210], [640, 350], [430, 500]]); st(g, '#a9abeac8', 5, [[680, 170], [650, 210], [650, 350], [680, 390]]);
    for (const [a, b] of [[40, 150], [520, 410]]) { const q = [[500, a], [670, a - (a < 200 ? 10 : -10)], [650, b], [610, b]]; fl(g, '#0b092a66', q); st(g, '#a9abea9c', 3, q, true) }
    st(g, '#ff9d86b0', 3, hexa(400, 280, 84), true); st(g, '#d5d8ffc8', 5, [[400, 240], [436, 304], [364, 304]], true);
    keycap(g, 420, 160, 44, 0); keycap(g, 420, 400, 44, 0);
    for (let i = 0; i < 8; i++) { st(g, SOFT, 3, [[60 + i * 34, 20], [78 + i * 34, 42]]); st(g, SOFT, 3, [[60 + i * 34, 540], [78 + i * 34, 518]]) }
    glow(g, '#0000', 0); g.globalAlpha = 1; g.fillStyle = '#05031412'; for (let y = 0; y < 560; y += 5) g.fillRect(0, y, 720, 2);
    aux.tex.needsUpdate = true;
  }
  drawBase(); drawAux();

  let ratio = Math.min(devicePixelRatio || 1, 2), last = '', fitted = 0, hung = 0, f = 0, drawn = 0, queue = null;
  const eye = new V3(), screen = new V3(0, -.47, -1).normalize();
  document.fonts?.load('20px Michroma').then(() => { drawBase(); labels.forEach(l => l.draw()); wake() }).catch(() => {});
  return {
    resize() {
      const w = innerWidth, h = innerHeight;
      renderer.setPixelRatio(Math.min(ratio, Math.sqrt(7e6 / (w * h))));             // full sharpness up to about 7 megapixels
      renderer.setSize(w, h, false);
      if (soft) { renderer.getDrawingBufferSize(uni.uSize.value); soft.to.setSize(Math.ceil(uni.uSize.value.x / 2), Math.ceil(uni.uSize.value.y / 2)) }
      camera.aspect = w / h; camera.updateProjectionMatrix();
      const k = clamp(.92 * 2 * Math.tan(FOV / 2 * DEG) * camera.aspect / DW, .55, 1), kx = clamp(camera.aspect / 1.45, .42, 1);
      con.scale.setScalar(k); con.position.set(0, -.268, -1);
      if (Math.abs(k - hung) > .01) { hung = k; buildSpine(k) }
      if (Math.abs(kx - fitted) > .02) { fitted = kx; makeWall(kx) }
    },
    smooth() { return ratio <= 1.5 },
    slower() { if (ratio > .75) { ratio = Math.max(.75, ratio * .75); this.resize() } },
    render(t, boot) {
      uni.uTime.value = t; uni.uBoot.value = boot;
      uni.uBank.value = Math.sin(t * .21) * .014 + clamp(cam.vel * .05, -.16, .16);
      camera.rotation.set(cam.pitch + cam.py, -(cam.yaw + cam.px), cam.roll);
      seat.position.y = Math.sin(t * 1.3) * .002;
      outer.rotation.z = -uni.uBank.value;
      trees.forEach((m, i) => { m.rotation.z = Math.sin(t * .5 + i * 1.7) * .006 });
      const show = clamp((boot - .55) * 2.4, 0, 1);
      const out = clamp((boot - .45) * 2.2, 0, 1); suits.forEach(f => f(t, out)); for (const m of trees) m.material.opacity = out;   // the view outside arrives with the monitor
      mark.opacity = show * WALL; labels.forEach(({ m }) => m.material.opacity = m.userData.a * show * WALL);
      const sig = active + cam.yaw.toFixed(2) + cam.pitch.toFixed(2);
      // Redrawing the display means sending it to the graphics chip again, so on phones: seldom, and only while it is in view
      const due = PHONE ? performance.now() - drawn > 250 && camera.getWorldDirection(eye).dot(screen) > .5 : f++ % 4 === 0;
      if (dirty || (due && (sig !== last || PHONE || f % 60 === 1))) { dirty = false; last = sig; drawn = performance.now(); drawMain() }
      // Send what is still out of view during the opening, one piece a frame, so the first turn does not stall
      if (!queue) {
        queue = new Set(); renderer.compile(scene, camera);
        scene.traverse(({ material: m }) => { if (m) for (const k of ['map', 'bumpMap', 'envMap']) if (m[k]?.isCanvasTexture) queue.add(m[k]) });
        queue = [...queue];
      } else if (queue.length) renderer.initTexture(queue.pop());
      if (soft) { renderer.setRenderTarget(soft.to); renderer.render(soft.scene, camera); renderer.setRenderTarget(null) }
      renderer.render(scene, camera);
    }
  };
}

/* ---------- camera and panels ---------- */
let focal = 600;
function layout() {
  if (!flying) return;
  focal = innerHeight / 2 / Math.tan(FOV / 2 * DEG);        // a panel at this distance faces the eye at 1:1, so text stays sharp
  stage.style.perspective = focal + 'px';
  // ...but set a little behind the screen plane and enlarged to match: exactly on it, browsers miss clicks on the links
  const lift = innerHeight * -.075, far = focal + 60;
  for (const s of stations)
    s.el.style.transform = `rotateY(${-s.yaw}rad) translateZ(${-far}px) scale(${far / focal}) translate(-50%,-50%) translateY(${s.id === 'home' ? innerHeight * -.215 : lift}px)`;
  scene3d.resize(); wake();
}
let prev = 0, clock = 0, bootAt = 0, slow = 0, tight = 0;
function frame(now) {
  raf = 0;
  if (!flying) return;
  const raw = (now - prev) / 1000, dt = clamp(raw, 0, .05); prev = now;
  if (!calm.matches) clock += dt;
  bootAt += clamp(raw, 0, .4);
  // critically damped spring
  const k = 26, c = 2 * Math.sqrt(k);
  if (calm.matches || drag) { const n = drag ? 1 - Math.exp(-dt * 22) : 1; cam.vel *= .85; cam.yaw += (cam.toYaw - cam.yaw) * n; cam.pitch += (cam.toPitch - cam.pitch) * n }
  else { cam.vel += ((cam.toYaw - cam.yaw) * k - cam.vel * c) * dt; cam.yaw += cam.vel * dt; cam.pitch += (cam.toPitch - cam.pitch) * (1 - Math.exp(-dt * 5)) }
  cam.roll = clamp(-cam.vel * .012, -.05, .05);
  const y = cam.yaw + cam.px, p = cam.pitch + cam.py;
  world.style.transform = `translateZ(${focal}px) rotateZ(${cam.roll}rad) rotateX(${p}rad) rotateY(${y}rad)`;
  let best = stations[0], gap = 9;
  for (const s of stations) {
    const a = Math.abs(wrap(s.yaw - cam.yaw));
    s.el.classList.toggle('away', a > 80 * DEG);
    if (a < gap) { gap = a; best = s }
  }
  stations.forEach(s => s.el.classList.toggle('on', s === best && gap < 25 * DEG));   // a panel opens as you turn to it
  markActive(best.id);
  scene3d.render(clock + 40, calm.matches ? 1 : clamp(bootAt / 1.7, 0, 1));
  // Phones: a steady 60 is worth a little sharpness. (30 exactly is the phone saving power, not a heavy scene.)
  if (PHONE && bootAt > 3 && raw > .0205 && raw < .030 && !scene3d.smooth() && (tight += raw) > 1.2) { tight = 0; scene3d.slower() } else if (raw < .018) tight = Math.max(0, tight - .004);
  // Longer gaps mean the browser is throttling a covered window, not that the scene is heavy.
  if (raw > .036 && raw < .25) { if ((slow += raw * 1000) > 900) { slow = 0; scene3d.slower() } } else slow = Math.max(0, slow - 8);
  if (!calm.matches || drag) wake();
}
function wake() { if (flying && !raf && !document.hidden) raf = requestAnimationFrame(frame) }
document.addEventListener('visibilitychange', () => { prev = performance.now(); wake() });
addEventListener('resize', layout);

/* ---------- input ---------- */
let drag = null;
canvas.addEventListener('pointerdown', e => {
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: cam.yaw + cam.px, pitch: cam.pitch + cam.py };
  cam.yaw = cam.toYaw = drag.yaw; cam.pitch = cam.toPitch = drag.pitch; cam.px = cam.py = 0;
  canvas.setPointerCapture(e.pointerId); canvas.classList.add('drag'); hint.classList.add('gone'); wake();
});
canvas.addEventListener('pointermove', e => {
  if (drag) {
    const gain = (e.pointerType === 'mouse' ? 1 : 1.6) / focal;
    cam.toYaw = drag.yaw - (e.clientX - drag.x) * gain;
    cam.toPitch = clamp(drag.pitch + (e.clientY - drag.y) * gain, -72 * DEG, 60 * DEG);
  }
});
const settle = () => {                                      // ease onto a panel that is nearly in front
  const near = stations.find(s => Math.abs(wrap(s.yaw - cam.toYaw)) < (innerWidth < 700 ? 29 : 12) * DEG);
  if (near && Math.abs(cam.toPitch) < 14 * DEG) { cam.toYaw += wrap(near.yaw - cam.toYaw); cam.toPitch = 0 }
  wake();
};
let idle = 0;
const drop = e => {
  if (!drag) return;
  const tap = e.type === 'pointerup' && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 6;
  drag = null; cam.vel = 0; canvas.classList.remove('drag');
  // Tap the main display to look down at it, tap again to look back up
  const x = (e.clientX - innerWidth / 2) / focal, y = (innerHeight / 2 - e.clientY) / focal;
  if (tap && cam.pitch < -20 * DEG) { cam.toPitch = 0; return settle() }
  if (tap && Math.abs(wrap(cam.yaw)) < .2 && y < -.27 && Math.abs(x) < .4) { cam.toYaw = cam.yaw - wrap(cam.yaw); cam.toPitch = -36 * DEG; return wake() }
  settle();
};
canvas.addEventListener('pointerup', drop); canvas.addEventListener('pointercancel', drop);
canvas.addEventListener('wheel', e => {
  e.preventDefault();
  cam.toYaw += (e.deltaX + e.deltaY) * .0012; hint.classList.add('gone'); wake();
  clearTimeout(idle); idle = setTimeout(() => { if (!drag) settle() }, 300);
}, { passive: false });
links.forEach(a => a.addEventListener('click', e => { if (flying) { e.preventDefault(); goTo(a.hash.slice(1)) } }));
stations.forEach(s => {
  // A panel seen from the side turns to face you first; its links work once it is in front.
  s.el.addEventListener('click', e => { if (flying && s.id !== active) { e.preventDefault(); goTo(s.id) } }, true);
  s.el.addEventListener('focusin', e => { if (flying && s.id !== active && e.target.matches(':focus-visible')) goTo(s.id) });
});
// iOS will not scroll a box that sits in a moving 3D scene, so fingers scroll the panels from here, with a glide at the end
document.querySelectorAll('.panel').forEach(panel => {
  const body = panel.querySelector('.body');
  let id = null, y = 0, x = 0, top = 0, at = 0, v = 0, moved = false, glide = 0;
  panel.addEventListener('pointerdown', e => {
    if (!flying || e.pointerType === 'mouse' || !e.isPrimary) return;
    moved = !!glide; cancelAnimationFrame(glide); glide = 0;                             // a touch stops the glide without opening a link
    id = e.pointerId; x = e.clientX; y = e.clientY; top = body.scrollTop; at = e.timeStamp; v = 0;
  });
  panel.addEventListener('pointermove', e => {
    if (e.pointerId !== id) return;
    if (!moved) { if (Math.hypot(e.clientX - x, e.clientY - y) < 8) return; moved = true; y = e.clientY }
    if (!panel.hasPointerCapture(id)) panel.setPointerCapture(id);
    const want = clamp(top + y - e.clientY, 0, body.scrollHeight - body.clientHeight), dt = Math.max(1, e.timeStamp - at);
    v += ((y - e.clientY) / dt - v) * Math.min(1, dt / 40);                              // px per ms, smoothed
    top = want; y = e.clientY; at = e.timeStamp; body.scrollTop = top;
  });
  const lift = e => {
    if (e.pointerId !== id) return;
    id = null;
    if (e.type !== 'pointerup' || !moved || calm.matches || e.timeStamp - at > 80 || Math.abs(v) < .05) return;
    let last = performance.now();
    const roll = now => {
      const dt = Math.min(40, now - last); last = now; top += v * dt; v *= Math.exp(-dt / 325); body.scrollTop = top;
      glide = flying && Math.abs(v) > .02 && top > 0 && top < body.scrollHeight - body.clientHeight ? requestAnimationFrame(roll) : 0;
    };
    glide = requestAnimationFrame(roll);
  };
  panel.addEventListener('touchmove', e => { if (moved && e.cancelable) e.preventDefault() }, { passive: false });   // keep iOS from taking over a slow swipe
  panel.addEventListener('dragstart', e => { if (flying) e.preventDefault() });
  panel.addEventListener('pointerup', lift); panel.addEventListener('pointercancel', lift);
  panel.addEventListener('click', e => { if (moved && e.pointerType !== 'mouse' && e.detail) { e.preventDefault(); e.stopPropagation() } moved = false }, true);
});
stage.addEventListener('scroll', () => { stage.scrollLeft = stage.scrollTop = 0 });
const step = d => {
  const order = [...stations].sort((a, b) => a.yaw - b.yaw), i = order.findIndex(s => s.id === active);
  goTo(order[(i + d + order.length) % order.length].id);
};
$('#prev').addEventListener('click', () => step(-1)); $('#next').addEventListener('click', () => step(1));
addEventListener('keydown', e => {
  if (!flying || e.altKey || e.ctrlKey || e.metaKey || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  step(e.key === 'ArrowRight' ? 1 : -1);
});
addEventListener('hashchange', () => { if (flying) goTo(location.hash.slice(1) || 'home') });

/* ---------- switching views ---------- */
async function fly() {
  if (!scene3d) scene3d = buildScene(await import('https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.min.js'));
  scrollTo(0, 0);
  flying = true; root.classList.add('flight');
  modeBtn.textContent = 'Reading view'; hint.hidden = false;
  const s = stations.find(s => '#' + s.id === location.hash) || stations.find(s => s.id === 'home');
  cam.yaw = cam.toYaw = s.yaw; cam.vel = 0; bootAt = 0; prev = performance.now(); active = '';
  layout();
}
function land() {
  flying = false; root.classList.remove('flight'); hint.hidden = true; modeBtn.textContent = 'Cockpit view';
  links.forEach(a => a.removeAttribute('aria-current'));
  stations.forEach(s => { s.el.style.transform = ''; s.el.classList.remove('on', 'away') });
  world.style.transform = ''; stage.style.perspective = '';
}
modeBtn.addEventListener('click', async () => {
  if (flying) { land(); store.set('read') }
  else try { await fly(); store.set('fly') } catch (e) { console.error(e); land() }
});
calm.addEventListener('change', wake);
modeBtn.hidden = false;
if (store.get() === 'read') land();
else fly().catch(e => { console.warn('Cockpit view unavailable, showing the reading view.', e); land(); modeBtn.hidden = true });
