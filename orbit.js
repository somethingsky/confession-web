import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
const { gsap } = globalThis;
import { EffectComposer } from './vendor/postprocessing/EffectComposer.js';
import { RenderPass } from './vendor/postprocessing/RenderPass.js';
import { ShaderPass } from './vendor/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from './vendor/postprocessing/UnrealBloomPass.js';
import { OutputPass } from './vendor/postprocessing/OutputPass.js';

const host = document.querySelector('#viewport');
const status = document.querySelector('#status');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
// Keep the globe's key light physically aligned with the distant Sun shown in the scene.
const sun = new THREE.Vector3(0.035, 0.018, -1).normalize();
const bloomLayer = 1;
const earthRadius = 2.6;
const groups = {
  LEO: { label: '低地轨道', color: 0x49dfff },
  MEO: { label: '中地轨道', color: 0x518dff },
  GEO: { label: '地球同步轨道', color: 0xb697ff },
};
const surfaceVertex = `
  varying vec2 texUV;
  varying vec3 norm;
  varying vec3 world;
  void main() {
    texUV = uv;
    world = (modelMatrix * vec4(position, 1.)).xyz;
    norm = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.);
  }`;
const output = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

function surface(fragment, uniforms, options = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: surfaceVertex,
    fragmentShader: fragment,
    uniforms: { sun: { value: sun }, ...uniforms },
    ...options,
  });
}


function starfield(scene) {
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 48, 32), surface(`
    varying vec3 world;
    float hash(vec3 p) {
      p = fract(p * .3183099 + .13);
      p *= 17.;
      return fract(p.x*p.y*p.z*(p.x+p.y+p.z));
    }
    uniform float time;
    float noise(vec3 p) {
      vec3 i=floor(p), f=fract(p);
      f=f*f*(3.-2.*f);
      return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),
                     mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
                 mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),
                     mix(hash(i+vec3(0,1,1)),hash(i+1.),f.x),f.y),f.z);
    }
    // An elliptical cloud on the celestial sphere, without a billboard edge.
    float envelope(vec3 d, vec3 center, vec2 width) {
      vec3 axis = normalize(cross(vec3(0.,1.,0.), center));
      vec3 up = cross(center, axis);
      vec2 q = vec2(dot(d, axis), dot(d, up)) / width;
      return exp(-dot(q, q)) * smoothstep(.65, .92, dot(d, center));
    }
    void main(){
      vec3 d=normalize(world);
      vec3 a=normalize(vec3(-.51,.25,-1.));
      vec3 b=normalize(vec3(.47,.32,-1.));
      vec3 c=normalize(vec3(.40,-.21,1.));
      vec3 p=d+vec3(.0,time*.00023,0.);
      float broad=noise(p*6.1+vec3(5.7,2.1,.4));
      float folds=noise(p*18.+vec3(.7,8.2,1.9)+broad*.8);
      float threads=noise(p*55.+vec3(7.2,.3,2.8)+folds*1.7);
      float grit=noise(p*126.+vec3(2.3,6.4,3.1));
      float bandAxis=dot(d,normalize(vec3(-.36,.89,.24)));
      float band=exp(-38.*bandAxis*bandAxis);
      float ribbons=smoothstep(.32,.8,broad*.49+folds*.36+threads*.15);
      float lane=smoothstep(.29,.68,folds*.54+threads*.36+grit*.10);
      float strands=pow(1.-abs(2.*threads-1.),3.);
      
      float cyan=envelope(d,a,vec2(.36,.16));
      float pink=envelope(d,b,vec2(.31,.18));
      float farCloud=envelope(d,c,vec2(.37,.18));
      float dust=ribbons*(.34+.66*lane);
      vec3 rgb=vec3(.00033,.00061,.00165);
      rgb+=band*dust*vec3(.006,.011,.024);
      rgb+=cyan*dust*mix(vec3(.009,.025,.071),vec3(.017,.092,.124),lane);
      rgb+=pink*dust*mix(vec3(.043,.016,.058),vec3(.155,.056,.066),lane);
      rgb+=farCloud*dust*vec3(.025,.046,.086);
      
      // The surrounding shells stay soft, while the brighter ridges are broken by dust.
      float coreA=envelope(d,normalize(vec3(-.48,.24,-1.)),vec2(.15,.068));
      float coreB=envelope(d,normalize(vec3(.51,.32,-1.)),vec2(.095,.055));
      float structure=smoothstep(.40,.80,folds*.46+threads*.36+grit*.18);
      float rim=lane*(.24+.76*strands);
      rgb+=coreA*(.048+.57*structure*rim)*vec3(.38,.85,1.);
      rgb+=coreB*(.034+.39*structure*rim)*vec3(1.,.56,.42);
      float knotA=envelope(d,normalize(vec3(-.47,.246,-1.)),vec2(.047,.028));
      float knotB=envelope(d,normalize(vec3(.53,.31,-1.)),vec2(.039,.022));
      rgb+=(knotA*vec3(.18,.49,.62)+knotB*vec3(.52,.25,.17))*(.14+.86*structure)*rim;
      gl_FragColor=vec4(rgb,1.);
      ${output}
    }`, { time: { value: 0 } }, { side: THREE.BackSide, depthWrite: false }));
  sky.renderOrder = -2;
  scene.add(sky);

  let seed = 71263;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const coords = [], sizes = [], colors = [], phases = [];
  const tint = new THREE.Color();
  for (let i = 0; i < 22000; i++) {
    const y = random() * 2 - 1;
    const a = random() * Math.PI * 2;
    const r = Math.sqrt(1-y*y);
    coords.push(1140*r*Math.cos(a), 1140*y, 1140*r*Math.sin(a));
    sizes.push(0.62 + 4.2 * Math.pow(random(), 11));
    tint.setHSL(.53 + random() * .17, .10 + random() * .24, .34 + random() * .58);
    colors.push(tint.r, tint.g, tint.b);
    phases.push(random() * Math.PI * 2);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(coords, 3));
  geo.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
  geo.setAttribute('tint', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('phase', new THREE.Float32BufferAttribute(phases, 1));
  const stars = new THREE.Points(geo, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { dpr: { value: Math.min(devicePixelRatio, 1.65) }, time: { value: 0 } },
    vertexShader: `uniform float dpr; uniform float time;
      attribute float size; attribute vec3 tint; attribute float phase;
      varying vec3 c; varying float twinkle;
      void main(){
        c=tint; twinkle=.78+.22*sin(time*(.45+phase*.08)+phase);
        gl_PointSize=size*dpr*twinkle;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `varying vec3 c; varying float twinkle; void main(){
      float r=length(gl_PointCoord-.5)*2.;
      float core=1.-smoothstep(.05,.72,r);
      gl_FragColor=vec4(c,core*twinkle);
      ${output} }`,
  }));
  stars.renderOrder = -1;
  scene.add(stars);

  const dustPosition = new Float32Array(1100 * 3);
  for (let i = 0; i < dustPosition.length; i += 3) {
    const yy = random() * 2 - 1, aa = random() * Math.PI * 2, rr = Math.sqrt(1 - yy * yy);
    dustPosition[i] = 1080 * rr * Math.cos(aa);
    dustPosition[i + 1] = 1080 * yy;
    dustPosition[i + 2] = 1080 * rr * Math.sin(aa);
  }
  const dustGeometry = new THREE.BufferGeometry();
  dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPosition, 3));
  const dust = new THREE.Points(dustGeometry, new THREE.PointsMaterial({
    color: 0x8eb8df, size: .62, transparent: true, opacity: .13, depthWrite: false,
  }));
  scene.add(dust);

  return time => {
    // The nebula drifts while the background stars stay in place.
    sky.material.uniforms.time.value = time;
    sky.rotation.y = time * .00042;
    sky.rotation.x = Math.sin(time * .00031) * .0025;
    dust.rotation.y = time * .00018;
    dust.rotation.z = time * .00008;
    stars.material.uniforms.time.value = time;
  };
}

function makePlanetTexture(kind) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  const palettes = {
    mercury: ['#8d8982', '#5d5a57', '#c0b9aa'],
    venus: ['#d8bd8d', '#a77c4e', '#f0d8aa'],
    mars: ['#b85e3d', '#713c32', '#e49a65'],
    jupiter: ['#c9a982', '#795b4a', '#ead4b2'],
    saturn: ['#d5bd91', '#8d7559', '#f0dfb8'],
    uranus: ['#7cb9c0', '#4c8998', '#b0d9d7'],
    neptune: ['#315fa8', '#193c83', '#5f9cdb'],
  };
  const colors = palettes[kind];
  const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
  gradient.addColorStop(0, colors[2]);
  gradient.addColorStop(.48, colors[0]);
  gradient.addColorStop(1, colors[1]);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let seed = kind.split('').reduce((a, c) => a * 31 + c.charCodeAt(0), 17);
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  if (['jupiter', 'saturn', 'uranus', 'neptune', 'venus'].includes(kind)) {
    const rows = kind === 'jupiter' ? 34 : kind === 'saturn' ? 28 : 22;
    for (let i = 0; i < rows; i++) {
      const y = i / rows * canvas.height;
      const h = canvas.height / rows * (.25 + rand() * .95);
      ctx.globalAlpha = .08 + rand() * (kind === 'jupiter' ? .25 : .15);
      ctx.fillStyle = i % 2 ? colors[1] : colors[2];
      ctx.fillRect(0, y, canvas.width, h);
      if (kind === 'jupiter' && i % 6 === 2) {
        ctx.globalAlpha = .35;
        ctx.fillStyle = '#a95743';
        ctx.beginPath();
        ctx.ellipse(180 + rand() * 420, y + h * .6, 26 + rand() * 40, 8 + rand() * 12, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    if (kind === 'venus') {
      for (let i = 0; i < 18; i++) {
        ctx.globalAlpha = .06 + rand() * .08;
        ctx.strokeStyle = '#fff0c9';
        ctx.lineWidth = 5 + rand() * 18;
        ctx.beginPath();
        const y = rand() * canvas.height;
        ctx.moveTo(0, y);
        ctx.bezierCurveTo(190, y - 20, 490, y + 30, canvas.width, y - 8);
        ctx.stroke();
      }
    }
  } else {
    for (let i = 0; i < (kind === 'mercury' ? 150 : 75); i++) {
      const x = rand() * canvas.width, y = rand() * canvas.height;
      const r = (kind === 'mercury' ? 2 : 3) + rand() * (kind === 'mercury' ? 11 : 18);
      ctx.globalAlpha = .08 + rand() * .22;
      ctx.fillStyle = rand() > .5 ? colors[1] : colors[2];
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha *= .7;
      ctx.strokeStyle = colors[1];
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(x - r * .12, y - r * .1, r * .72, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  for (let i = 0; i < 4200; i++) {
    ctx.globalAlpha = rand() * .075;
    ctx.fillStyle = rand() > .5 ? '#ffffff' : '#1b1b1b';
    ctx.fillRect(rand() * canvas.width, rand() * canvas.height, 1 + rand() * 2, 1 + rand() * 2);
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function makeGlowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,248,220,1)');
  g.addColorStop(.12, 'rgba(255,220,150,.82)');
  g.addColorStop(.34, 'rgba(255,151,75,.28)');
  g.addColorStop(1, 'rgba(255,110,35,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeLensFlareTexture(kind = 'ghost') {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);
  ctx.globalCompositeOperation = 'lighter';
  if (kind === 'streak') {
    ctx.save();
    ctx.filter = 'blur(11px)';
    const haze = ctx.createLinearGradient(0, 128, 256, 128);
    haze.addColorStop(0, 'rgba(255,166,90,0)');
    haze.addColorStop(.32, 'rgba(255,190,125,.10)');
    haze.addColorStop(.5, 'rgba(255,236,205,.62)');
    haze.addColorStop(.68, 'rgba(255,174,102,.12)');
    haze.addColorStop(1, 'rgba(255,150,80,0)');
    ctx.fillStyle = haze;
    ctx.fillRect(0, 112, 256, 32);
    ctx.restore();
    const sharp = ctx.createLinearGradient(0, 128, 256, 128);
    sharp.addColorStop(0, 'rgba(255,190,130,0)');
    sharp.addColorStop(.42, 'rgba(255,218,178,.12)');
    sharp.addColorStop(.5, 'rgba(255,250,225,.88)');
    sharp.addColorStop(.58, 'rgba(255,190,130,.16)');
    sharp.addColorStop(1, 'rgba(255,150,80,0)');
    ctx.fillStyle = sharp;
    ctx.fillRect(0, 125, 256, 6);
    const vertical = ctx.createLinearGradient(128, 0, 128, 256);
    vertical.addColorStop(0, 'rgba(255,210,160,0)');
    vertical.addColorStop(.5, 'rgba(255,230,195,.30)');
    vertical.addColorStop(1, 'rgba(255,180,120,0)');
    ctx.fillStyle = vertical;
    ctx.fillRect(125, 0, 6, 256);
  } else {
    const radius = kind === 'core' ? 124 : 116;
    const gradient = ctx.createRadialGradient(128, 128, 0, 128, 128, radius);
    if (kind === 'core') {
      gradient.addColorStop(0, 'rgba(255,255,242,.98)');
      gradient.addColorStop(.045, 'rgba(255,239,205,.82)');
      gradient.addColorStop(.16, 'rgba(255,188,112,.30)');
      gradient.addColorStop(.42, 'rgba(255,142,73,.10)');
      gradient.addColorStop(1, 'rgba(255,120,60,0)');
    } else {
      gradient.addColorStop(0, 'rgba(225,246,255,.48)');
      gradient.addColorStop(.10, 'rgba(120,206,255,.20)');
      gradient.addColorStop(.30, 'rgba(170,125,255,.12)');
      gradient.addColorStop(.62, 'rgba(255,178,130,.055)');
      gradient.addColorStop(1, 'rgba(120,190,255,0)');
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 256, 256);
    if (kind === 'ring') {
      ctx.strokeStyle = 'rgba(160,220,255,.24)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(128, 128, 62, 0, Math.PI * 2);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,186,130,.14)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(128, 128, 83, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  ctx.globalCompositeOperation = 'source-over';
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

function makeForegroundStreakTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  // Broad blurred envelope gives the near-lens streak a shallow-DOF appearance.
  ctx.save();
  ctx.filter = 'blur(13px)';
  const blur = ctx.createLinearGradient(0, 64, 512, 64);
  blur.addColorStop(0, 'rgba(100,180,255,0)');
  blur.addColorStop(.42, 'rgba(130,205,255,.20)');
  blur.addColorStop(.82, 'rgba(205,235,255,.62)');
  blur.addColorStop(1, 'rgba(255,248,226,.88)');
  ctx.fillStyle = blur;
  ctx.beginPath();
  ctx.moveTo(0, 62);
  ctx.quadraticCurveTo(350, 47, 512, 64);
  ctx.quadraticCurveTo(350, 81, 0, 66);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  const sharp = ctx.createLinearGradient(0, 64, 512, 64);
  sharp.addColorStop(0, 'rgba(100,180,255,0)');
  sharp.addColorStop(.62, 'rgba(130,210,255,.10)');
  sharp.addColorStop(.9, 'rgba(225,246,255,.74)');
  sharp.addColorStop(1, 'rgba(255,255,242,1)');
  ctx.fillStyle = sharp;
  ctx.beginPath();
  ctx.moveTo(0, 63);
  ctx.quadraticCurveTo(380, 58, 512, 64);
  ctx.quadraticCurveTo(380, 70, 0, 65);
  ctx.closePath();
  ctx.fill();
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function makeSunTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 384;
  const ctx = canvas.getContext('2d');
  const base = ctx.createLinearGradient(0, 0, 0, canvas.height);
  base.addColorStop(0, '#fff1b8');
  base.addColorStop(.3, '#ffc66f');
  base.addColorStop(.68, '#f58a36');
  base.addColorStop(1, '#d95b26');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  let seed = 81721;
  const rand = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 125; i++) {
    const x = rand() * canvas.width, y = rand() * canvas.height;
    const rx = 8 + rand() * 48, ry = 3 + rand() * 17;
    ctx.globalAlpha = .035 + rand() * .11;
    ctx.fillStyle = rand() > .5 ? '#fff4ca' : '#9e3c20';
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, rand() * .5, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 48; i++) {
    const y = rand() * canvas.height;
    ctx.globalAlpha = .04 + rand() * .08;
    ctx.strokeStyle = '#fff0bd';
    ctx.lineWidth = 1 + rand() * 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(180, y + rand() * 24 - 12, 520, y + rand() * 28 - 14, canvas.width, y);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function solarSystemBackdrop(scene) {
  const group = new THREE.Group();
  group.name = 'distant-solar-system';
  scene.add(group);
  const glowTexture = makeGlowTexture();

  // The Earth remains the local origin. The Sun is one compressed AU away.
  // Planetary semi-major axes preserve their correct order and spacing trend:
  // r = 48 * AU^0.72. Planet radii are intentionally exaggerated for visibility.
  const sunPosition = new THREE.Vector3(34, 16, -88);
  const sunGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color: 0xffd08a, transparent: true, opacity: .82,
    blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  sunGlow.position.copy(sunPosition);
  sunGlow.scale.set(18, 18, 1);
  sunGlow.layers.enable(bloomLayer);
  group.add(sunGlow);
  const corona = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeLensFlareTexture('core'), color: 0xffc078, transparent: true,
    opacity: .58, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  corona.position.copy(sunPosition);
  corona.scale.set(24, 24, 1);
  corona.layers.enable(bloomLayer);
  group.add(corona);
  const solarStreak = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeLensFlareTexture('streak'), color: 0xffd29b, transparent: true,
    opacity: .27, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
  }));
  solarStreak.position.copy(sunPosition);
  solarStreak.scale.set(34, 7, 1);
  solarStreak.material.rotation = -.16;
  solarStreak.layers.enable(bloomLayer);
  group.add(solarStreak);
  const sunTexture = makeSunTexture();
  const sunCore = new THREE.Mesh(new THREE.SphereGeometry(1.65, 48, 32),
    new THREE.MeshBasicMaterial({ map: sunTexture, toneMapped: false }));
  sunCore.position.copy(sunPosition);
  sunCore.layers.enable(bloomLayer);
  group.add(sunCore);

  const bodies = [
    { name:'Mercury', kind:'mercury', au:.387, e:.2056, phase:2.15, radius:.24, tint:0xaaa39a },
    { name:'Venus', kind:'venus', au:.723, e:.0068, phase:-1.15, radius:.34, tint:0xe2c38e },
    { name:'Mars', kind:'mars', au:1.524, e:.0934, phase:1.38, radius:.30, tint:0xc97857 },
    { name:'Jupiter', kind:'jupiter', au:5.203, e:.0489, phase:-.54, radius:.92, tint:0xd8b28c },
    { name:'Saturn', kind:'saturn', au:9.537, e:.0565, phase:2.72, radius:.78, tint:0xd8c39b },
    { name:'Uranus', kind:'uranus', au:19.19, e:.046, phase:-2.20, radius:.56, tint:0x8acbd0 },
    { name:'Neptune', kind:'neptune', au:30.07, e:.009, phase:.92, radius:.58, tint:0x477fd0 },
  ];
  const earthDistance = sunPosition.length();
  const earthDirection = sunPosition.clone().negate().normalize();
  const orbitSide = new THREE.Vector3(-earthDirection.z, 0, earthDirection.x).normalize();
  const distanceForAU = au => earthDistance * Math.pow(au, .58);
  const planets = [];
  const orbitLines = [];
  for (const body of bodies) {
    const orbitRadius = distanceForAU(body.au);
    const inclination = ({ Mercury:.122, Venus:.059, Mars:.032, Jupiter:.023, Saturn:.043, Uranus:.013, Neptune:.030 })[body.name];
    const orbitPoints = [];
    for (let i=0;i<=256;i++) {
      const a=i/256*Math.PI*2;
      const r = orbitRadius * (1 - body.e * body.e) / (1 + body.e * Math.cos(a));
      const radial = earthDirection.clone().multiplyScalar(Math.cos(a))
        .addScaledVector(orbitSide, Math.sin(a)).multiplyScalar(r);
      radial.y += Math.sin(a*2.0)*r*inclination;
      orbitPoints.push(sunPosition.clone().add(radial));
    }
    const orbit = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(orbitPoints),
      new THREE.LineBasicMaterial({ color:0x7898bd, transparent:true, opacity:body.au>3?.045:.075, depthWrite:false })
    );
    group.add(orbit);
    orbitLines.push(orbit);

    const initialRadius = orbitRadius * (1 - body.e * body.e) / (1 + body.e * Math.cos(body.phase));
    const initial = earthDirection.clone().multiplyScalar(Math.cos(body.phase))
      .addScaledVector(orbitSide, Math.sin(body.phase)).multiplyScalar(initialRadius);
    initial.y += Math.sin(body.phase*2)*initialRadius*inclination;
    const x = sunPosition.x + initial.x;
    const y = sunPosition.y + initial.y;
    const z = sunPosition.z + initial.z;
    const texture = makePlanetTexture(body.kind);
    const material = new THREE.MeshStandardMaterial({
      map:texture, roughness:.94, metalness:0,
      emissive:new THREE.Color(body.tint), emissiveIntensity:.025,
    });
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(body.radius,32,24),material);
    mesh.position.set(x,y,z);
    mesh.rotation.z = body.name.length*.07;
    mesh.userData.celestialName = body.name;
    group.add(mesh);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map:glowTexture,color:body.tint,transparent:true,opacity:.10,
      blending:THREE.AdditiveBlending,depthWrite:false,toneMapped:false,
    }));
    halo.position.copy(mesh.position);
    halo.scale.set(body.radius*3.8,body.radius*3.8,1);
    group.add(halo);
    if(body.name==='Saturn'){
      const ring=new THREE.Mesh(
        new THREE.RingGeometry(body.radius*1.18,body.radius*1.92,96),
        new THREE.MeshBasicMaterial({color:0xcdbb9c,transparent:true,opacity:.54,side:THREE.DoubleSide,depthWrite:false})
      );
      ring.position.copy(mesh.position);
      ring.rotation.set(Math.PI/2.28,.12,.18);
      group.add(ring);
    }
    planets.push({mesh,halo,phase:body.phase,speed:.0008/Math.pow(body.au,1.5),inclination,orbitRadius,eccentricity:body.e,body});
  }

  return {
    group,
    update(time) {
      for (const planet of planets) {
        const a=planet.phase+time*planet.speed;
        const p=planet.mesh.position;
        const r = planet.orbitRadius * (1 - planet.eccentricity * planet.eccentricity) /
          (1 + planet.eccentricity * Math.cos(a));
        const radial = earthDirection.clone().multiplyScalar(Math.cos(a))
          .addScaledVector(orbitSide, Math.sin(a)).multiplyScalar(r);
        radial.y += Math.sin(a*2)*r*planet.inclination;
        p.copy(sunPosition).add(radial);
        planet.mesh.rotation.y=time*(.08/Math.sqrt(planet.body.au));
        planet.halo.position.copy(p);
      }
      sunCore.rotation.y=time*.012;
      sunGlow.material.rotation=Math.sin(time*.035)*.025;
      corona.material.rotation=Math.sin(time*.021)*.018;
      corona.material.opacity=.52+.05*Math.sin(time*.48);
      solarStreak.material.rotation=-.16+Math.sin(time*.017)*.012;
    },
    sunPosition:sunPosition.clone(),
  };
}

function createCinematicLensFlare(camera, sunPosition, moon) {
  const group = new THREE.Group();
  group.name = 'cinematic-lens-flare';
  camera.add(group);
  const coreMap = makeLensFlareTexture('core');
  const ghostMap = makeLensFlareTexture('ghost');
  const ringMap = makeLensFlareTexture('ring');
  const definitions = [
    { map: coreMap, factor: 1.02, size: 1.18, color: 0xffd7a4, opacity: .34 },
    { map: ringMap, factor: .56, size: .82, color: 0x9bdcff, opacity: .20 },
    { map: ghostMap, factor: -.24, size: 1.12, color: 0xffb37b, opacity: .17 },
    { map: ringMap, factor: -.68, size: .56, color: 0x92c9ff, opacity: .14 },
    { map: ghostMap, factor: 1.42, size: .42, color: 0xffd5b1, opacity: .12 },
  ];
  const sprites = definitions.map(item => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: item.map, color: item.color, transparent: true, opacity: item.opacity,
      blending: THREE.AdditiveBlending, depthTest: false, depthWrite: false, toneMapped: false,
    }));
    sprite.scale.set(item.size, item.size, 1);
    sprite.frustumCulled = false;
    sprite.renderOrder = 1000;
    group.add(sprite);
    return { sprite, ...item };
  });
  const projected = new THREE.Vector3();
  const cameraSun = new THREE.Vector3();
  const cameraWorld = new THREE.Vector3();
  const direction = new THREE.Vector3();
  const hit = new THREE.Vector3();
  const ray = new THREE.Ray();
  const earthSphere = new THREE.Sphere(new THREE.Vector3(), earthRadius * 1.055);
  const moonSphere = new THREE.Sphere(new THREE.Vector3(), .70);
  let enabled = true;
  return {
    setVisible(value) { enabled = value; group.visible = value; },
    update() {
      if (!enabled) return;
      camera.updateMatrixWorld();
      camera.getWorldPosition(cameraWorld);
      cameraSun.copy(sunPosition).applyMatrix4(camera.matrixWorldInverse);
      projected.copy(sunPosition).project(camera);
      const inFront = cameraSun.z < 0 && projected.z > -1 && projected.z < 1;
      const onScreen = Math.abs(projected.x) < 1.28 && Math.abs(projected.y) < 1.28;
      if (!inFront || !onScreen) {
        sprites.forEach(({ sprite }) => { sprite.visible = false; });
        return;
      }
      direction.copy(sunPosition).sub(cameraWorld);
      const sunDistance = direction.length();
      ray.set(cameraWorld, direction.normalize());
      moonSphere.center.copy(moon.position);
      const earthHit = ray.intersectSphere(earthSphere, hit);
      const earthOccludes = earthHit && hit.distanceTo(cameraWorld) < sunDistance;
      const moonHit = ray.intersectSphere(moonSphere, hit);
      const moonOccludes = moonHit && hit.distanceTo(cameraWorld) < sunDistance;
      if (earthOccludes || moonOccludes) {
        sprites.forEach(({ sprite }) => { sprite.visible = false; });
        return;
      }
      const depth = 8;
      const halfHeight = depth * Math.tan(THREE.MathUtils.degToRad(camera.fov * .5));
      const halfWidth = halfHeight * camera.aspect;
      const x = projected.x * halfWidth;
      const y = projected.y * halfHeight;
      const edgeFade = THREE.MathUtils.clamp(1.12 - Math.max(Math.abs(projected.x), Math.abs(projected.y)) * .25, .55, 1);
      for (const item of sprites) {
        item.sprite.visible = true;
        item.sprite.position.set(x * item.factor, y * item.factor, -depth);
        item.sprite.material.opacity = item.opacity * edgeFade;
        item.sprite.scale.set(item.size * (1 + .08 * (1 - edgeFade)), item.size * (1 + .08 * (1 - edgeFade)), 1);
      }
    },
  };
}

function createMeteors(scene) {
  let seed = (Date.now() ^ 0x93317) >>> 0;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const pool = [];
  const white = new THREE.MeshBasicMaterial({ color: 0xd9f5ff, toneMapped: false });
  for (let i = 0; i < 5; i++) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
    const line = new THREE.Line(geometry, new THREE.LineBasicMaterial({
      color: i % 2 ? 0x91cfff : 0xb5f3ff, transparent: true, opacity: 0,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    line.frustumCulled = false;
    const head = new THREE.Mesh(new THREE.SphereGeometry(.055, 8, 6), white);
    head.visible = false;
    line.visible = false;
    line.layers.enable(bloomLayer);
    head.layers.enable(bloomLayer);
    scene.add(line, head);
    pool.push({
      line, head, active: false, nextSpawn: 3.5 + random() * 16,
      start: new THREE.Vector3(), direction: new THREE.Vector3(),
      duration: 0, length: 0, startTime: 0,
    });
  }
  return time => {
    for (const meteor of pool) {
      if (!meteor.active && time >= meteor.nextSpawn) {
        meteor.active = true;
        meteor.startTime = time;
        meteor.duration = 1.0 + random() * 1.5;
        meteor.length = 1.2 + random() * 2.2;
        // Meteors live on a distant celestial shell, never in the Earth-Moon orbital volume.
        meteor.start.set((random() - .5) * 240, (random() - .5) * 150, -220 - random() * 180);
        meteor.direction.set(.3 + random() * .8, -.22 - random() * .48, (random() - .5) * .10).normalize();
        meteor.line.visible = true;
        meteor.head.visible = true;
      }
      if (!meteor.active) continue;
      const progress = (time - meteor.startTime) / meteor.duration;
      if (progress >= 1) {
        meteor.active = false;
        meteor.line.visible = false;
        meteor.head.visible = false;
        meteor.line.material.opacity = 0;
        meteor.nextSpawn = time + 10 + random() * 24;
        continue;
      }
      const headPosition = meteor.start.clone().addScaledVector(meteor.direction, meteor.length * 1.25 * progress);
      const tailPosition = headPosition.clone().addScaledVector(meteor.direction, -meteor.length * (1.05 + .2 * progress));
      const attr = meteor.line.geometry.attributes.position;
      attr.setXYZ(0, tailPosition.x, tailPosition.y, tailPosition.z);
      attr.setXYZ(1, headPosition.x, headPosition.y, headPosition.z);
      attr.needsUpdate = true;
      meteor.head.position.copy(headPosition);
      meteor.line.material.opacity = Math.sin(Math.PI * progress) * .46;
      meteor.head.scale.setScalar(.55 + Math.sin(Math.PI * progress) * .8);
    }
  };
}

function createForegroundMeteors(camera) {
  let seed = (Date.now() ^ 0x71a93d) >>> 0;
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296);
  const streakMap = makeForegroundStreakTexture();
  const headMap = makeLensFlareTexture('core');
  const pool = [];
  const palette = [0xb9e9ff, 0xffd5ae, 0x9bdcff];
  for (let i = 0; i < 3; i++) {
    const streak = new THREE.Sprite(new THREE.SpriteMaterial({
      map: streakMap, color: palette[i % palette.length], transparent: true,
      opacity: 0, blending: THREE.AdditiveBlending, depthTest: false,
      depthWrite: false, toneMapped: false,
    }));
    const head = new THREE.Sprite(new THREE.SpriteMaterial({
      map: headMap, color: palette[i % palette.length], transparent: true,
      opacity: 0, blending: THREE.AdditiveBlending, depthTest: false,
      depthWrite: false, toneMapped: false,
    }));
    streak.frustumCulled = false;
    head.frustumCulled = false;
    streak.renderOrder = 1100 + i;
    head.renderOrder = 1110 + i;
    camera.add(streak, head);
    pool.push({
      streak, head, active: false, nextSpawn: 2.8 + random() * 8,
      start: new THREE.Vector2(), end: new THREE.Vector2(),
      depth: 3.2 + random() * 2.6, duration: 0, startTime: 0,
      angle: 0, width: 0, colorIndex: i,
    });
  }
  const position = new THREE.Vector3();
  return time => {
    const halfHeightAt = depth => depth * Math.tan(THREE.MathUtils.degToRad(camera.fov * .5));
    for (const meteor of pool) {
      if (!meteor.active && time >= meteor.nextSpawn) {
        meteor.active = true;
        meteor.startTime = time;
        meteor.duration = .58 + random() * .72;
        meteor.depth = 2.9 + random() * 3.3;
        const halfH = halfHeightAt(meteor.depth);
        const halfW = halfH * camera.aspect;
        const vertical = random() > .78;
        if (vertical) {
          const x = (random() - .5) * halfW * 1.45;
          const sign = random() > .5 ? 1 : -1;
          meteor.start.set(x - sign * halfW * .18, sign * halfH * 1.24);
          meteor.end.set(x + sign * halfW * .12, -sign * halfH * 1.24);
        } else {
          const y = (random() - .5) * halfH * 1.45;
          const sign = random() > .5 ? 1 : -1;
          meteor.start.set(-sign * halfW * 1.25, y + (random() - .5) * halfH * .28);
          meteor.end.set(sign * halfW * 1.25, y - (random() - .5) * halfH * .42);
        }
        const dx = meteor.end.x - meteor.start.x;
        const dy = meteor.end.y - meteor.start.y;
        meteor.angle = Math.atan2(dy, dx);
        // Closer streaks are larger and softer; farther ones are finer and sharper.
        meteor.width = meteor.depth * (.22 + random() * .07);
        meteor.streak.material.rotation = meteor.angle;
        meteor.streak.visible = true;
        meteor.head.visible = true;
      }
      if (!meteor.active) continue;
      const progress = (time - meteor.startTime) / meteor.duration;
      if (progress >= 1) {
        meteor.active = false;
        meteor.streak.visible = false;
        meteor.head.visible = false;
        meteor.streak.material.opacity = 0;
        meteor.head.material.opacity = 0;
        meteor.nextSpawn = time + 4.5 + random() * 10.5;
        continue;
      }
      const eased = progress * progress * (3 - 2 * progress);
      const x = THREE.MathUtils.lerp(meteor.start.x, meteor.end.x, eased);
      const y = THREE.MathUtils.lerp(meteor.start.y, meteor.end.y, eased);
      const envelope = Math.pow(Math.sin(Math.PI * progress), .62);
      const nearSoftness = THREE.MathUtils.clamp((6.2 - meteor.depth) / 3.3, 0, 1);
      position.set(x, y, -meteor.depth);
      meteor.streak.position.copy(position);
      meteor.streak.scale.set(meteor.width, meteor.width * (.13 + nearSoftness * .10), 1);
      meteor.streak.material.opacity = envelope * (.34 + nearSoftness * .18);
      meteor.head.position.copy(position);
      meteor.head.scale.setScalar(meteor.depth * (.045 + nearSoftness * .018));
      meteor.head.material.opacity = envelope * (.42 + nearSoftness * .20);
    }
  };
}

function satellites(scene, dpr) {
  // Distances are compressed for composition. Altitudes identify the simulated orbits.
  const planes = [
    ['LEO', 2.98, 29, 42, 18, 550], ['LEO', 3.08, 57, -38, 16, 950],
    ['LEO', 3.20, 83, 76, 14, 1400], ['LEO', 3.12, 97, -105, 14, 1200],
    ['MEO', 3.78, 49, 12, 10, 8063], ['MEO', 4.36, 63, -61, 10, 20200],
    ['GEO', 5.02, 0, 0, 8, 35786], ['GEO', 5.06, 2, 70, 8, 35786],
  ];
  const objects = [];
  const tracks = [];
  let particleSeed = 4817;
  const particleRandom = () => ((particleSeed = (Math.imul(1664525, particleSeed) + 1013904223) >>> 0) / 4294967296);
  const x = new THREE.Vector3(1, 0, 0);
  const y = new THREE.Vector3(0, 1, 0);
  const point = new THREE.Vector3();
  const sample = (track, angle, eccentricity = 0) => {
    const radius = track.radius * (1 - eccentricity * eccentricity) /
      (1 + eccentricity * Math.cos(angle));
    return point.set(radius * Math.cos(angle), 0, radius * Math.sin(angle))
      .applyQuaternion(track.orientation);
  };
  const place = (track, start, span) => Array.from({ length: 100 }, (_, i) =>
    sample(track, start + span * i / 99).clone());

  for (const [i, [kind, radius, tilt, node, count, altitude]] of planes.entries()) {
    const color = new THREE.Color(groups[kind].color);
    const orientation = new THREE.Quaternion().setFromAxisAngle(y, node * Math.PI / 180)
      .multiply(new THREE.Quaternion().setFromAxisAngle(x, tilt * Math.PI / 180));
    const track = { kind, radius, tilt, altitude, orientation, color };
    track.arc = new THREE.Line(new THREE.BufferGeometry().setFromPoints(place(track, i * .73, 2.75)),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: .105, depthWrite: false }));
    track.highlight = new THREE.Line(new THREE.BufferGeometry().setFromPoints(place(track, 0, Math.PI * 2)),
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: .62, depthWrite: false }));
    track.highlight.layers.enable(bloomLayer);
    track.highlight.visible = false;
    tracks.push(track);
    scene.add(track.arc, track.highlight);
    for (let j = 0; j < count; j++) {
      objects.push({
        track, name: kind + '–' + String(objects.length + 1).padStart(2, '0'),
        position: new THREE.Vector3(),
        phase: j / count * Math.PI * 2 + i * .72 + .13 * Math.sin(j * 13),
        speedFactor: .78 + particleRandom() * .46,
        eccentricity: .008 + particleRandom() * .024,
        trailFactor: .72 + particleRandom() * .56,
      });
    }
  }

  const count = objects.length;
  const particlePositions = new Float32Array(count * 3);
  const particleStyles = new Float32Array(count);
  const particleSizes = new Float32Array(count);
  const particleColors = new Float32Array(count * 3);
  const particlePhases = new Float32Array(count);
  objects.forEach(({ track }, i) => {
    track.color.toArray(particleColors, i * 3);
    particleSizes[i] = .72 + particleRandom() * .62;
    particlePhases[i] = particleRandom() * Math.PI * 2;
  });
  const particles = new THREE.BufferGeometry();
  const particlePosition = new THREE.BufferAttribute(particlePositions, 3).setUsage(THREE.DynamicDrawUsage);
  const particleStyle = new THREE.BufferAttribute(particleStyles, 1).setUsage(THREE.DynamicDrawUsage);
  particles.setAttribute('position', particlePosition);
  particles.setAttribute('style', particleStyle);
  particles.setAttribute('size', new THREE.BufferAttribute(particleSizes, 1));
  particles.setAttribute('tint', new THREE.BufferAttribute(particleColors, 3));
  particles.setAttribute('phase', new THREE.BufferAttribute(particlePhases, 1));
  const heads = new THREE.Points(particles, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    uniforms: { dpr: { value: dpr }, time: { value: 0 } },
    vertexShader: `
      uniform float dpr; uniform float time;
      attribute float style; attribute float size; attribute vec3 tint; attribute float phase;
      varying vec3 vTint; varying float vStyle; varying float vPulse;
      void main(){
        vStyle=style; vTint=tint;
        vPulse=.86+.14*sin(time*(1.0+phase*.12)+phase);
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
        gl_PointSize=(style>1.5?21.:10.5)*size*dpr*vPulse;
      }`,
    fragmentShader: `
      varying vec3 vTint; varying float vStyle; varying float vPulse;
      void main(){
        if(vStyle < .5) discard;
        float r=length(gl_PointCoord-.5)*2.;
        if(r>1.) discard;
        float core=1.-smoothstep(.025,.22,r);
        float halo=exp(-r*r*5.0)*(1.-smoothstep(.68,1.,r));
        vec3 coreColor=mix(vTint,vec3(.82,.98,1.),step(1.5,vStyle)*.72);
        float energy=(core*.96 + halo*.34)*vPulse;
        gl_FragColor=vec4(mix(vTint,coreColor*1.65,core),min(1.,energy));
        ${output}
      }`,
  }));
  heads.frustumCulled = false;
  heads.layers.enable(bloomLayer);
  scene.add(heads);

  const segments = 11;
  const positions = new Float32Array(count * segments * 6);
  const colors = new Float32Array(positions.length);
  const trailsGeometry = new THREE.BufferGeometry();
  const trailPosition = new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage);
  const trailColor = new THREE.BufferAttribute(colors, 3).setUsage(THREE.DynamicDrawUsage);
  trailsGeometry.setAttribute('position', trailPosition);
  trailsGeometry.setAttribute('color', trailColor);
  const trails = new THREE.LineSegments(trailsGeometry, new THREE.LineBasicMaterial({
    vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, opacity: .72,
  }));
  trails.frustumCulled = false;
  trails.layers.enable(bloomLayer);
  scene.add(trails);

  let filter = 'all';
  let selected = null;
  let orbitsVisible = true;
  const visible = object => filter === 'all' || filter === object.track.kind;
  function refreshStyles() {
    for (const track of tracks) {
      const highlight = selected?.track === track;
      track.arc.visible = orbitsVisible && !highlight && (filter === 'all' || filter === track.kind);
      track.highlight.visible = orbitsVisible && highlight;
    }
    for (const [i, object] of objects.entries()) {
      particleStyles[i] = visible(object) ? object === selected ? 2 : 1 : 0;
      const { color } = object.track;
      for (let j = 0; j <= segments; j++) {
        const strength = visible(object) ? (object === selected ? 2 : .58) * (1 - j / segments) ** 2.1 : 0;
        const rgb = [color.r * strength, color.g * strength, color.b * strength];
        if (j < segments) colors.set(rgb, (i * segments + j) * 6);
        if (j > 0) colors.set(rgb, (i * segments + j - 1) * 6 + 3);
      }
    }
    particleStyle.needsUpdate = true;
    trailColor.needsUpdate = true;
  }
  refreshStyles();

  return {
    objects, visible,
    setFilter(value) {
      filter = value;
      if (selected && !visible(selected)) selected = null;
      refreshStyles();
    },
    select(object) { selected = object; refreshStyles(); },
    setOrbitsVisible(value) { orbitsVisible = value; refreshStyles(); },
    update(time) {
      heads.material.uniforms.time.value = time;
      for (const [i, object] of objects.entries()) {
        const { track } = object;
        const baseSpeed = .53 * (3 / track.radius) ** 1.5;
        const speed = baseSpeed * object.speedFactor;
        const angle = object.phase + time * speed + .018 * Math.sin(time * .37 + object.phase);
        object.position.copy(sample(track, angle, object.eccentricity)).toArray(particlePositions, i * 3);
        const trailStep = speed * .022 * object.trailFactor;
        for (let j = 0; j < segments; j++) {
          const k = (i * segments + j) * 6;
          sample(track, angle - j * trailStep, object.eccentricity).toArray(positions, k);
          sample(track, angle - (j + 1) * trailStep, object.eccentricity).toArray(positions, k + 3);
        }
      }
      particlePosition.needsUpdate = true;
      trailPosition.needsUpdate = true;
    },
  };
}

function createPipeline(renderer, scene, camera, occluders) {
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), .6, .34, .52);
  const glow = new EffectComposer(renderer);
  glow.renderToScreen = false;
  glow.addPass(new RenderPass(scene, camera, undefined, 0x000000, 1));
  glow.addPass(bloom);
  const mix = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, glow: { value: null } },
    vertexShader: `varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: `uniform sampler2D tDiffuse,glow; varying vec2 vUv;
      void main(){vec4 base=texture2D(tDiffuse,vUv);gl_FragColor=vec4(base.rgb+texture2D(glow,vUv).rgb*.72,base.a);}`,
  });
  mix.uniforms.glow.value = glow.renderTarget2.texture;
  const final = new EffectComposer(renderer);
  final.addPass(new RenderPass(scene, camera));
  final.addPass(mix);
  final.addPass(new OutputPass());
  const dark = new THREE.MeshBasicMaterial({ color: 0 });
  const originals = occluders.map(mesh => mesh.material);
  return {
    resize(width, height, dpr) {
      glow.setPixelRatio(Math.min(dpr * .72, 1));
      glow.setSize(width, height);
      final.setPixelRatio(dpr);
      final.setSize(width, height);
    },
    render() {
      const mask = camera.layers.mask;
      const background = scene.background;
      camera.layers.set(bloomLayer);
      scene.background = null;
      for (const mesh of occluders) {
        mesh.layers.enable(bloomLayer);
        mesh.material = dark;
      }
      try {
        glow.render();
      } finally {
        camera.layers.mask = mask;
        scene.background = background;
        occluders.forEach((mesh,i) => { mesh.material = originals[i]; mesh.layers.disable(bloomLayer); });
      }
      final.render();
    },
  };
}

function bindNavigation(canvas, camera, controls, moon, swarm) {
  const tooltip = document.querySelector('#satellite-info');
  const filters = [...document.querySelectorAll('[data-orbit]')];
  const ray = new THREE.Raycaster();
  const coordinates = new THREE.Vector2();
  const projection = new THREE.Vector3();
  const toObject = new THREE.Vector3();
  const earthBound = new THREE.Sphere(new THREE.Vector3(), earthRadius);
  const moonBound = new THREE.Sphere(new THREE.Vector3(), .69);
  const hit = new THREE.Vector3();
  const delta = new THREE.Vector3();
  const lastFocus = new THREE.Vector3();
  const trackingTurn = new THREE.Quaternion();
  const previousDirection = new THREE.Vector3();
  const nextDirection = new THREE.Vector3();
  let following = null;
  let selected = null;
  let transition;
  let pointer = null;
  let pressed = null;

  function pick(x, y, tolerance = 13) {
    const rect = canvas.getBoundingClientRect();
    coordinates.set((x - rect.left) * 2 / rect.width - 1, 1 - (y - rect.top) * 2 / rect.height);
    ray.setFromCamera(coordinates, camera);
    moonBound.center.copy(moon.position);
    const earthDistance = ray.ray.intersectSphere(earthBound, hit) ? hit.distanceTo(ray.ray.origin) : Infinity;
    const moonDistance = ray.ray.intersectSphere(moonBound, hit) ? hit.distanceTo(ray.ray.origin) : Infinity;
    let satellite = null;
    let nearest = tolerance;
    for (const object of swarm.objects) {
      if (!swarm.visible(object)) continue;
      projection.copy(object.position).project(camera);
      if (projection.z < -1 || projection.z > 1) continue;
      const distance = Math.hypot(
        rect.left + (projection.x + 1) * rect.width / 2 - x,
        rect.top + (1 - projection.y) * rect.height / 2 - y,
      );
      if (distance >= nearest) continue;
      toObject.copy(object.position).sub(camera.position);
      const depth = toObject.length();
      const sight = ray.ray.set(camera.position, toObject.normalize());
      if (sight.intersectSphere(earthBound, hit) && hit.distanceTo(camera.position) < depth) continue;
      if (sight.intersectSphere(moonBound, hit) && hit.distanceTo(camera.position) < depth) continue;
      satellite = object;
      nearest = distance;
    }
    if (satellite) return satellite;
    if (moonDistance < earthDistance) return moon;
    return earthDistance < Infinity ? earthBound : null;
  }

  function focus(position, offset, target = null, minDistance = 3.35) {
    transition?.kill();
    const resumeAutoOrbit = controls.autoRotate;
    setAutoOrbit(false);
    following = null;
    const startOffset = camera.position.clone().sub(controls.target);
    const startTarget = controls.target.clone();
    const startDirection = startOffset.clone().normalize();
    const direction = offset.clone().normalize();
    const turn = new THREE.Quaternion().setFromUnitVectors(startDirection, direction);
    const rotation = new THREE.Quaternion();
    const progress = { t: 0 };
    controls.minDistance = Math.min(minDistance, controls.minDistance);
    const update = t => {
      controls.target.lerpVectors(startTarget, position, t);
      rotation.identity().slerp(turn, t);
      camera.position.copy(startDirection).applyQuaternion(rotation)
        .multiplyScalar(THREE.MathUtils.lerp(startOffset.length(), offset.length(), t)).add(controls.target);
    };
    const finish = () => {
      following = target;
      if (target) lastFocus.copy(position);
      controls.minDistance = minDistance;
      setAutoOrbit(resumeAutoOrbit);
      transition = undefined;
    };
    if (reduced) { update(1); finish(); return; }
    transition = gsap.to(progress, { t: 1, duration: 1.25, ease: 'power3.inOut',
      onUpdate: () => update(progress.t), onComplete: finish });
  }

  const autoOrbitButton = document.querySelector('#auto-orbit');
  function setAutoOrbit(enabled) {
    controls.autoRotate = enabled;
    autoOrbitButton?.setAttribute('aria-pressed', String(enabled));
  }
  setAutoOrbit(!reduced);
  function focusMoon() {
    selected = null;
    swarm.select(null);
    const offset = new THREE.Vector3(.55, .42, 1).normalize().multiplyScalar(3.25);
    focus(moon.position, offset, moon, 1.15);
  }
  function reset() {
    selected = null;
    swarm.select(null);
    setAutoOrbit(true);
    focus(new THREE.Vector3(.12, .06, 0), new THREE.Vector3(-.12, .99, host.clientWidth < 600 ? 12.4 : 8.0));
  }
  document.querySelector('#earth-view').addEventListener('click', reset);
  document.querySelector('#moon-view')?.addEventListener('click', focusMoon);
  autoOrbitButton?.addEventListener('click', () => setAutoOrbit(!controls.autoRotate));
  filters.forEach(button => button.addEventListener('click', () => {
    const filter = button.dataset.orbit;
    filters.forEach(item => item.setAttribute('aria-pressed', item === button));
    swarm.setFilter(filter);
    if (selected && !swarm.visible(selected)) reset();
  }));

  controls.addEventListener('start', () => {
    if (transition) { transition.kill(); transition = undefined; }
    if (controls.autoRotate) setAutoOrbit(false);
  });
  canvas.addEventListener('pointermove', event => {
    pointer = event.pointerType === 'mouse' ? [event.clientX, event.clientY] : null;
  });
  canvas.addEventListener('pointerleave', () => { pointer = null; });
  canvas.addEventListener('pointerdown', event => {
    pressed = event.isPrimary && event.button === 0 ? [event.clientX, event.clientY] : null;
  });
  canvas.addEventListener('pointercancel', () => { pressed = null; });
  canvas.addEventListener('pointerup', event => {
    const start = pressed;
    pressed = null;
    if (!start || !event.isPrimary || Math.hypot(event.clientX-start[0],event.clientY-start[1]) > 6) return;
    const target = pick(event.clientX, event.clientY, event.pointerType === 'touch' ? 21 : 13);
    if (target === earthBound) reset();
    else if (target === moon) {
      selected = null;
      swarm.select(null);
      focus(moon.position, sun.clone().multiplyScalar(2.9).add(new THREE.Vector3(.5,.15,1)), moon, 1.1);
    } else if (target) {
      selected = target;
      swarm.select(target);
      const offset = target.position.clone().normalize().multiplyScalar(1.8).add(new THREE.Vector3(0,.55,.6));
      focus(target.position, offset, target, 1.15);
    }
  });

  let previousObject = null;
  return () => {
    if (following) {
      previousDirection.copy(lastFocus).normalize();
      nextDirection.copy(following.position).normalize();
      trackingTurn.setFromUnitVectors(previousDirection, nextDirection);
      delta.copy(following.position);
      controls.target.sub(lastFocus).applyQuaternion(trackingTurn).add(delta);
      camera.position.sub(lastFocus).applyQuaternion(trackingTurn).add(delta);
      lastFocus.copy(following.position);
    }
    const hovered = pointer && !pressed ? pick(...pointer) : null;
    canvas.classList.toggle('has-target', Boolean(hovered));
    const info = hovered?.track ? hovered : selected;
    if (info !== previousObject) {
      tooltip.hidden = !info;
      if (info) {
        const { kind, altitude, tilt } = info.track;
        tooltip.querySelector('strong').textContent = info.name;
        tooltip.querySelector('.detail-description').textContent = groups[kind].label + ' · 轨道高度 ' + altitude.toLocaleString() + ' km · 倾角 ' + tilt + '°';
      }
      previousObject = info;
    }
  };
}

async function init() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  const dpr = Math.min(devicePixelRatio, 1.5);
  renderer.setPixelRatio(dpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  host.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  renderer.setClearColor(0x02040e);
  const camera = new THREE.PerspectiveCamera(42, 1, .06, 1800);
  // The camera is part of the scene graph so camera-space flare and foreground sprites render.
  scene.add(camera);
  camera.position.set(0, 1.05, host.clientWidth < 600 ? 12.4 : 8.0);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(.12, .06, 0);
  controls.enableDamping = true;
  controls.enablePan = false;
  controls.rotateSpeed = .58;
  controls.zoomSpeed = .82;
  controls.minDistance = 3.05;
  controls.maxDistance = 15.5;
  controls.autoRotate = true;
  controls.autoRotateSpeed = .28;
  controls.touches.TWO = THREE.TOUCH.DOLLY_PAN;
  controls.update();

  const loader = new THREE.TextureLoader();
  const [day, night, cloud, lunar] = await Promise.all([
    'earth-day-4k.jpg', 'earth-night.jpg', 'earth-clouds.jpg', 'moon_1024.jpg',
  ].map(async filename => {
    const map = await loader.loadAsync('./vendor/' + filename);
    map.colorSpace = THREE.SRGBColorSpace;
    map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    return map;
  }));
  const geometry = new THREE.SphereGeometry(2.6, 72, 48);
  const earth = new THREE.Mesh(geometry, surface(`
    uniform sampler2D day, night, cloud;
    uniform vec3 sun;
    varying vec2 texUV;
    varying vec3 norm, world;
    void main(){
      vec3 n=normalize(norm);
      vec3 v=normalize(cameraPosition-world);
      float light=dot(n,sun);
      float dayWeight=smoothstep(-.17,.19,light);
      vec3 dayRgb=texture2D(day,texUV).rgb;
      vec3 nightRgb=texture2D(night,texUV).rgb;
      float cloudMask=smoothstep(.12,.78,texture2D(cloud,texUV).r);
      float cloudShadow=1.0-cloudMask*.20;
      vec3 daylight=dayRgb*(.12+1.78*max(light,0.))*cloudShadow;
      vec3 dark=dayRgb*vec3(.018,.035,.085)+nightRgb*vec3(1.18,.91,.68)*2.05;
      float ocean=smoothstep(.025,.13,dayRgb.b-dayRgb.r);
      vec3 halfVector=normalize(sun+v);
      float specular=pow(max(dot(n,halfVector),0.),52.)*ocean*max(light,0.)*.22;
      float dusk=exp(-pow(light/.105,2.));
      float limb=pow(1.-max(dot(n,v),0.),2.8);
      vec3 atmosphere=limb*vec3(.018,.105,.23)*smoothstep(-.58,.48,light);
      vec3 twilight=dusk*vec3(.11,.045,.018);
      vec3 color=mix(dark,daylight,dayWeight)+twilight+specular*vec3(.72,.88,1.)+atmosphere;
      gl_FragColor=vec4(color,1.);
      ${output}
    }`, { day: { value: day }, night: { value: night }, cloud: { value: cloud } }));
  const cloudMaterial = surface(`
    uniform sampler2D cloud;
    uniform vec3 sun;
    uniform float opacity;
    varying vec2 texUV;
    varying vec3 norm;
    void main(){
      float d=dot(normalize(norm),sun);
      float density=smoothstep(.09,.66,texture2D(cloud,texUV).r);
      float lit=smoothstep(-.28,.48,d);
      vec3 rgb=mix(vec3(.035,.055,.10),vec3(.78,.88,1.),lit);
      float silverLining=pow(max(1.-abs(d),0.),5.)*.24;
      rgb+=silverLining*vec3(.35,.62,.9);
      gl_FragColor=vec4(rgb,density*opacity);
      ${output}
    }`, { cloud: { value: cloud }, opacity: { value: .52 } },
    { transparent: true, depthWrite: false });
  const clouds = new THREE.Mesh(geometry, cloudMaterial);
  clouds.scale.setScalar(1.012);
  const cloudsHigh = new THREE.Mesh(geometry, cloudMaterial.clone());
  cloudsHigh.material.uniforms.opacity.value = .12;
  cloudsHigh.scale.setScalar(1.022);
  cloudsHigh.rotation.y = .21;
  const globe = new THREE.Group();
  globe.rotation.z = -.21;
  globe.add(earth,clouds,cloudsHigh);
  scene.add(globe);

  const rim = new THREE.Mesh(geometry, surface(`
    uniform vec3 sun;
    varying vec3 norm,world;
    void main(){
      vec3 n=normalize(norm);
      float facing=abs(dot(n,normalize(cameraPosition-world)));
      float edge=pow(1.-facing,2.45);
      float light=smoothstep(-.72,.48,dot(n,sun));
      float terminator=exp(-pow(dot(n,sun)/.18,2.));
      vec3 blue=mix(vec3(.025,.12,.42),vec3(.12,.66,1.),light);
      vec3 scattering=blue+terminator*vec3(.18,.075,.028);
      gl_FragColor=vec4(scattering,edge*(.035+.39*light)+edge*terminator*.055);
      ${output}
    }`, {}, { side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  rim.scale.setScalar(1.06);
  scene.add(rim);
  const sunriseRim = new THREE.Mesh(geometry, surface(`
    uniform vec3 sun;
    varying vec3 norm,world;
    void main(){
      vec3 n=normalize(norm);
      vec3 v=normalize(cameraPosition-world);
      float viewEdge=pow(1.-max(dot(n,v),0.),2.7);
      float sunAngle=dot(n,sun);
      float twilightBand=exp(-pow((sunAngle-.004)/.092,2.));
      float upperGlow=exp(-pow((sunAngle-.10)/.24,2.));
      float sunlit=smoothstep(-.10,.42,sunAngle);
      float warmScatter=twilightBand*viewEdge;
      vec3 gold=vec3(1.0,.34,.075);
      vec3 amber=vec3(1.0,.63,.27);
      vec3 blue=vec3(.025,.19,.52);
      vec3 color=mix(blue,gold,clamp(twilightBand*1.12,0.,1.));
      color=mix(color,amber,clamp(upperGlow*.38+sunlit*.16,0.,.48));
      float alpha=viewEdge*(.028+warmScatter*1.08+upperGlow*.16+sunlit*.04);
      gl_FragColor=vec4(color,alpha);
      ${output}
    }`, {}, { side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  sunriseRim.scale.setScalar(1.043);
  sunriseRim.layers.enable(bloomLayer);
  scene.add(sunriseRim);
  const outerGlow = new THREE.Mesh(geometry, surface(`
    varying vec3 norm,world;
    void main(){
      vec3 n=normalize(norm);
      vec3 v=normalize(cameraPosition-world);
      float facing=abs(dot(n,v));
      float edge=pow(1.-facing,4.2);
      gl_FragColor=vec4(vec3(.035,.18,.42),edge*.105);
      ${output}
    }`, {}, { side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending }));
  outerGlow.scale.setScalar(1.105);
  scene.add(outerGlow);

  const moon = new THREE.Mesh(new THREE.SphereGeometry(.66, 56, 40), new THREE.MeshStandardMaterial({ map: lunar, roughness: 1, metalness: 0 }));
  const moonOrbitPoints = Array.from({ length: 257 }, (_, i) => {
    const a = i / 256 * Math.PI * 2;
    return new THREE.Vector3(14.0 * Math.cos(a), -1.55 * Math.sin(a), 14.8 * Math.sin(a));
  });
  const moonOrbit = new THREE.Line(new THREE.BufferGeometry().setFromPoints(moonOrbitPoints),
    new THREE.LineBasicMaterial({ color: 0x5baecb, transparent: true, opacity: .16, depthWrite: false }));
  scene.add(moonOrbit, moon, new THREE.HemisphereLight(0xb0c9ff, 0x282b48, .29));
  const light = new THREE.DirectionalLight(0xffebd3, 2.7);
  light.position.copy(sun).multiplyScalar(30);
  scene.add(light);
  const drift = starfield(scene);
  const solarBackdrop = solarSystemBackdrop(scene);
  const lensFlare = createCinematicLensFlare(camera, solarBackdrop.sunPosition, moon);
  const meteorDrift = createMeteors(scene);
  const swarm = satellites(scene, dpr);
  const counts = swarm.objects.reduce((result, object) => { result[object.track.kind]++; return result; }, { LEO: 0, MEO: 0, GEO: 0 });
  const total = swarm.objects.length;
  document.querySelector('#object-total').textContent = String(total).padStart(3, '0');
  document.querySelector('#header-object-count').textContent = String(total).padStart(3, '0');
  document.querySelector('#leo-count').textContent = String(counts.LEO).padStart(3, '0');
  document.querySelector('#meo-count').textContent = String(counts.MEO).padStart(3, '0');
  document.querySelector('#geo-count').textContent = String(counts.GEO).padStart(3, '0');
  const orbitToggle = document.querySelector('#orbit-toggle');
  const celestialToggle = document.querySelector('#celestial-toggle');
  celestialToggle?.addEventListener('click', () => {
    const enabled = celestialToggle.getAttribute('aria-pressed') !== 'true';
    celestialToggle.setAttribute('aria-pressed', String(enabled));
    solarBackdrop.group.visible = enabled;
    lensFlare.setVisible(enabled);
  });
  orbitToggle.addEventListener('click', () => {
    const enabled = orbitToggle.getAttribute('aria-pressed') !== 'true';
    orbitToggle.setAttribute('aria-pressed', String(enabled));
    swarm.setOrbitsVisible(enabled);
    moonOrbit.visible = enabled;
  });
  let paused = false;
  let timeScale = 1;
  const playToggle = document.querySelector('#play-toggle');
  playToggle.addEventListener('click', () => {
    paused = !paused;
    playToggle.setAttribute('aria-label', paused ? '播放动画' : '暂停动画');
    playToggle.querySelector('.play-icon').textContent = paused ? '▶' : 'Ⅱ';
    playToggle.querySelector('.play-text').textContent = paused ? '播放' : '暂停';
  });
  document.querySelectorAll('[data-speed]').forEach(button => button.addEventListener('click', () => {
    timeScale = Number(button.dataset.speed);
    document.querySelectorAll('[data-speed]').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
  }));
  const pipeline = createPipeline(renderer, scene, camera, [earth, moon]);
  const controlView = bindNavigation(renderer.domElement, camera, controls, moon, swarm);
  scene.background = new THREE.Color(0x02040e);
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = host;
    renderer.setSize(width,height,false);
    camera.aspect = width / Math.max(height,1);
    camera.fov = width < height ? Math.min(68, 49 + 18 * (1 - width / height)) : 42;
    camera.updateProjectionMatrix();
    pipeline.resize(width, Math.max(height,1), dpr);
  };
  new ResizeObserver(resize).observe(host);
  resize();
  status.hidden = true;
  document.querySelector('#hud').hidden = false;
  let previous;
  let time = 0;
  renderer.setAnimationLoop(now => {
    const dt = Math.min((now - (previous ?? now)) / 1000, .05);
    previous = now;
    if (!reduced && !paused) time += dt * timeScale;
    earth.rotation.y = 2.05 + time*.022;
    clouds.rotation.y = 2.05 + time*.035;
    cloudsHigh.rotation.y = .21 + time*.018;
    const a = -.65 + time*.009;
    moon.position.set(14.0*Math.cos(a), -1.55*Math.sin(a), 14.8*Math.sin(a));
    moon.rotation.y = time*.035;
    drift(time);
    solarBackdrop.update(time);
    meteorDrift(time);
    swarm.update(time);
    controlView();
    controls.update();
    // Project the flare only after controls have updated the current camera transform.
    lensFlare.update();
    pipeline.render();
  });
}

init().catch(error => {
  console.error(error);
  status.textContent = '星图暂时无法加载，请刷新页面或检查 WebGL 2 支持。';
});
