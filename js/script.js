console.clear();

const scene = new THREE.Scene();

// ─── Cinematic composition ────────────────────────────────────────────────────
const COMPOSITION = {
  fov: 48,          // narrower than 60° — natural focal length, less distortion
  targetY: -0.32,   // heart centroid; generator reads as supporting base below
  cameraY: 0.028,   // barely elevated — subtle depth, heart feels lifted
  cameraZ: 2.82,    // paired with FOV for balanced hero framing + negative space
};

const camera = new THREE.PerspectiveCamera(COMPOSITION.fov, window.innerWidth / window.innerHeight, 0.01, 1000);
camera.position.set(0, COMPOSITION.cameraY, COMPOSITION.cameraZ);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x010006);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0;
document.body.appendChild(renderer.domElement);

// ─── Bloom ────────────────────────────────────────────────────────────────────
let composer = null;
let bloomPass = null;
if (typeof THREE.EffectComposer !== 'undefined') {
  composer = new THREE.EffectComposer(renderer);
  composer.addPass(new THREE.RenderPass(scene, camera));
  bloomPass = new THREE.UnrealBloomPass(
    new THREE.Vector2(window.innerWidth, window.innerHeight),
    0.36,  // strength  — detail lives in embers; bloom is accent only
    0.28,  // radius
    0.48   // threshold — heart crest passes; support energy stays below
  );
  composer.addPass(bloomPass);
}

// ─── Energy ember rendering ───────────────────────────────────────────────────
const energyMaterials = [];

function createEmberTexture(size, { corePower = 1.0, featherPower = 1.0, irregularity = 0.10 } = {}) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(size, size);
  const half = size * 0.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half + 0.5) / half;
      const dy = (y - half + 0.5) / half;
      const angle = Math.atan2(dy, dx);
      const r = Math.sqrt(dx * dx + dy * dy);
      const edgeWarp = 1 + Math.sin(angle * 3.0 + r * 7.5) * irregularity
        + Math.sin(angle * 5.0 - r * 4.5) * irregularity * 0.55;
      const rr = r / Math.max(edgeWarp, 0.72);
      const hotCore = Math.exp(-rr * rr * (5.8 * corePower)) * 0.92;
      const feather = Math.pow(Math.max(0, 1 - rr * 0.92), 2.4 * featherPower) * 0.62;
      const alpha = Math.min(1, hotCore + feather * (1 - rr * 0.35));
      const i = (y * size + x) * 4;
      img.data[i] = 255;
      img.data[i + 1] = 255;
      img.data[i + 2] = 255;
      img.data[i + 3] = Math.floor(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const texture = new THREE.CanvasTexture(canvas);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

const emberMaps = {
  core: createEmberTexture(128, { corePower: 1.15, featherPower: 0.95, irregularity: 0.08 }),
  halo: createEmberTexture(128, { corePower: 0.55, featherPower: 1.35, irregularity: 0.12 }),
  star: createEmberTexture(64, { corePower: 0.75, featherPower: 1.1, irregularity: 0.04 }),
};

function sampleParticleScale() {
  const r = Math.random();
  if (r < 0.50) return 0.58 + Math.random() * 0.14;
  if (r < 0.80) return 0.80 + Math.random() * 0.18;
  if (r < 0.95) return 1.05 + Math.random() * 0.24;
  return 1.30 + Math.random() * 0.38;
}

function particleScaleFromSeed(seed) {
  if (seed < 0.50) return 0.58 + seed * 0.22;
  if (seed < 0.80) return 0.80 + (seed - 0.50) * 0.55;
  if (seed < 0.95) return 1.05 + (seed - 0.80) * 1.1;
  return 1.30 + (seed - 0.95) * 3.5;
}

function fillParticleSizes(array, count, offset = 0) {
  for (let i = 0; i < count; i++) array[offset + i] = sampleParticleScale();
}

function attachParticleSizes(geometry, sizes) {
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
}

function createEnergyPointsMaterial({
  baseSize = 0.012,
  opacity = 0.85,
  map = emberMaps.core,
  depthScale = 1.0,
  blending = THREE.AdditiveBlending,
} = {}) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uMap: { value: map },
      uBaseSize: { value: baseSize },
      uOpacity: { value: opacity },
      uDepthScale: { value: depthScale },
      uPointScale: { value: 1 },
    },
    vertexShader: `
      attribute float aSize;
      attribute vec3 color;
      uniform float uBaseSize;
      uniform float uPointScale;
      uniform float uDepthScale;
      varying vec3 vColor;
      void main() {
        vColor = color;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        float sizeScale = max(aSize, 0.001);
        float depthMix = clamp(1.55 / max(-mvPosition.z, 0.16), 0.0, 1.0);
        float depthFactor = mix(0.86, 1.16, depthMix * uDepthScale);
        gl_PointSize = uBaseSize * sizeScale * depthFactor * uPointScale / max(-mvPosition.z, 0.001);
        gl_Position = projectionMatrix * mvPosition;
      }
    `,
    fragmentShader: `
      uniform sampler2D uMap;
      uniform float uOpacity;
      varying vec3 vColor;
      void main() {
        vec2 uv = gl_PointCoord - vec2(0.5);
        vec4 tex = texture2D(uMap, gl_PointCoord);
        float mask = tex.a;
        if (mask < 0.003) discard;
        float core = exp(-dot(uv, uv) * 13.0) * 0.20;
        vec3 ember = vColor * (0.62 + mask * 0.52 + core);
        gl_FragColor = vec4(ember, mask * uOpacity);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending,
  });
  energyMaterials.push(material);
  return material;
}

function updateEnergyPointScale() {
  const pointScale = window.innerHeight * renderer.getPixelRatio()
    / (2 * Math.tan((camera.fov * Math.PI / 180) * 0.5));
  energyMaterials.forEach(material => {
    material.uniforms.uPointScale.value = pointScale;
  });
}

// ─── OrbitControls ────────────────────────────────────────────────────────────
const controls = new THREE.OrbitControls(camera, renderer.domElement);
controls.enableDamping   = true;
controls.dampingFactor   = 0.05;   // weighted, deliberate feel
controls.enablePan       = false;  // no panning — keep heart centred
controls.autoRotate      = true;
controls.autoRotateSpeed = 0.08;   // keep the first read close to the frontal reference
controls.minDistance     = 1.65;
controls.maxDistance     = 4.35;
controls.minPolarAngle   = Math.PI * 0.22;   // limit wide-angle edge distortion
controls.maxPolarAngle   = Math.PI * 0.78;
controls.target.set(0, COMPOSITION.targetY, 0);
controls.update();

// Auto-rotation: fade out on grab, resume after 3 s idle
const AUTO_SPEED = 0.08;
let resumeTimer = null;

controls.addEventListener('start', () => {
  clearTimeout(resumeTimer);
  gsap.killTweensOf(controls);
  gsap.to(controls, { autoRotateSpeed: 0, duration: 0.4, ease: 'power2.out' });
});

controls.addEventListener('end', () => {
  clearTimeout(resumeTimer);
  resumeTimer = setTimeout(() => {
    gsap.to(controls, { autoRotateSpeed: AUTO_SPEED, duration: 2.0, ease: 'power2.inOut' });
  }, 3000);
});

// ─── Star field ───────────────────────────────────────────────────────────────
const starField = (() => {
  const COUNT = 4000;
  const pos = new Float32Array(COUNT * 3);
  const col = new Float32Array(COUNT * 3);
  for (let i = 0; i < COUNT; i++) {
    pos[i * 3]     = (Math.random() - 0.5) * 80;
    pos[i * 3 + 1] = (Math.random() - 0.5) * 80;
    pos[i * 3 + 2] = (Math.random() - 0.5) * 80;
    const b    = 0.4 + Math.random() * 0.6;
    const warm = Math.random() > 0.55;
    col[i * 3]     = b * (warm ? 1.00 : 0.72);
    col[i * 3 + 1] = b * 0.85;
    col[i * 3 + 2] = b * (warm ? 0.72 : 1.00);
  }
  const sizes = new Float32Array(COUNT);
  fillParticleSizes(sizes, COUNT);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));
  attachParticleSizes(geo, sizes);
  const pts = new THREE.Points(geo, createEnergyPointsMaterial({
    baseSize: 0.12, opacity: 0.85, map: emberMaps.star,
    depthScale: 0.85, blending: THREE.AdditiveBlending,
  }));
  scene.add(pts);
  return pts;
})();

// ─── Heart group ──────────────────────────────────────────────────────────────
const group = new THREE.Group();
scene.add(group);

let heart = null, sampler = null, originHeart = null;

// ─── Particle materials ───────────────────────────────────────────────────────
let positions = [], colors = [], sizes = [];
const geometry = new THREE.BufferGeometry();
geometry.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(0), 1));

group.add(new THREE.Points(geometry, createEnergyPointsMaterial({
  baseSize: 0.0135, opacity: 0.86, map: emberMaps.core, depthScale: 1.05,
})));

group.add(new THREE.Points(geometry, createEnergyPointsMaterial({
  baseSize: 0.034, opacity: 0.14, map: emberMaps.halo, depthScale: 0.92,
})));

// ─── Palette & look hierarchy ─────────────────────────────────────────────────
// soft rose → pink → magenta → warm highlight (support systems use deeper stops)
const palette = [
  new THREE.Color('#fff0f6'),
  new THREE.Color('#ffdceb'),
  new THREE.Color('#ffb8d0'),
  new THREE.Color('#ff8cb8'),
  new THREE.Color('#ff5c94'),
  new THREE.Color('#e8387a'),
  new THREE.Color('#b82058'),
];

const LOOK = {
  support: 0.58,
  energy: 0.68,
  heartBody: 0.82,
  heartOutline: 1.0,
  heartCrest: 1.12,
};

function heartClamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function heartEase(v) {
  v = heartClamp01(v);
  return v * v * (3 - 2 * v);
}

// ─── Energy generator ─────────────────────────────────────────────────────────
const energyRing = (() => {
  const ring = new THREE.Group();
  ring.position.y = -0.76;
  ring.userData.formationStart = null;
  ring.userData.formationDuration = 4.8;
  ring.userData.layers = [];
  ring.userData.energyDiscs = [];


  [
    { inner: 0.0, outer: 0.22, y: -0.15, opacity: 0.18, speed: 0.020, pulse: 0.010 },
    { inner: 0.22, outer: 0.58, y: -0.11, opacity: 0.08, speed: -0.026, pulse: 0.014 },
    { inner: 0.58, outer: 1.35, y: -0.06, opacity: 0.03, speed: 0.018, pulse: 0.018 },
  ].forEach((discConfig, index) => {
    const geo = new THREE.RingGeometry(discConfig.inner, discConfig.outer, 128, 3);
    const mat = new THREE.MeshBasicMaterial({
      color: index === 0 ? 0xff0a54 : (index === 1 ? 0xff4f8c : 0xff77ae),
      transparent: true,
      opacity: discConfig.opacity,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const disc = new THREE.Mesh(geo, mat);
    disc.rotation.x = Math.PI * 0.5;
    disc.position.y = discConfig.y;
    ring.add(disc);
    ring.userData.energyDiscs.push({ mesh: disc, config: discConfig });
  });

  const configs = [
    { index: 0, count: 2000, radius: 0.15, stretch: 0.42, width: 0.005, y: -0.15, speed: -0.14, phase: 0.0, size: 0.0125, halo: 0.024, wobble: 0.002, ripple: 0.002, pulseSpeed: 2.5, pulseFreq: 12.0, pulsePower: 0.28, maxR: 0.65, maxG: 0.32, maxB: 0.52, driftFreq: 0.50, driftAmp: -0.008 },
    { index: 1, count: 2500, radius: 0.32, stretch: 0.35, width: 0.008, y: -0.11, speed:  0.08, phase: 0.8, size: 0.0095, halo: 0.028, wobble: 0.002, ripple: 0.004, pulseSpeed: 1.6, pulseFreq: 18.0, pulsePower: 0.18, maxR: 0.45, maxG: 0.18, maxB: 0.34, driftFreq: 0.35, driftAmp: -0.018 },
    { index: 2, count: 8000, radius: 0.65, stretch: 0.62, width: 0.045, y: -0.06, speed:  0.025, phase: 1.6, size: 0.019, halo: 0.048, wobble: 0.002, ripple: 0.010, pulseSpeed: 0.95, pulseFreq: 28.0, pulsePower: 0.25, maxR: 0.58, maxG: 0.24, maxB: 0.42, driftFreq: 0.28, driftAmp: 0.022 },
    { index: 3, count: 3500, radius: 1.05, stretch: 0.26, width: 0.010, y: -0.02, speed: -0.05, phase: 2.5, size: 0.012, halo: 0.032, wobble: 0.002, ripple: 0.008, pulseSpeed: 1.3, pulseFreq: 16.0, pulsePower: 0.12, maxR: 0.36, maxG: 0.14, maxB: 0.26, driftFreq: 0.20, driftAmp: 0.010 },
    { index: 4, count: 6000, radius: 1.45, stretch: 0.48, width: 0.012, y:  0.03, speed:  0.015, phase: 3.4, size: 0.010, halo: 0.026, wobble: 0.002, ripple: 0.006, pulseSpeed: 1.8, pulseFreq: 22.0, pulsePower: 0.10, maxR: 0.30, maxG: 0.10, maxB: 0.22, driftFreq: 0.18, driftAmp: 0.035 },
  ];

  // GALAXY PASS: Rich cosmic color palette for fantasy astronomical look
  const galaxyPalette = [
    new THREE.Color('#00f0ff'), // Electric Cyan
    new THREE.Color('#7b2cbf'), // Deep Violet
    new THREE.Color('#ff00aa'), // Neon Pink
    new THREE.Color('#ffa500'), // Radiant Gold
    new THREE.Color('#00ffaa'), // Neon Green / Mint
    new THREE.Color('#ff0055'), // Bright Magenta
    new THREE.Color('#ffffff'), // Luminous White Star
  ];

  configs.forEach(config => {
    const pos = new Float32Array(config.count * 3);
    const start = new Float32Array(config.count * 3);
    const target = new Float32Array(config.count * 3);
    const col = new Float32Array(config.count * 3);
    const baseCol = new Float32Array(config.count * 3);
    const angleData = new Float32Array(config.count);
    const radiusData = new Float32Array(config.count);
    const heightData = new Float32Array(config.count);
    const delay = new Float32Array(config.count);
    const sizeData = new Float32Array(config.count);
    const layerGroup = new THREE.Group();

    for (let i = 0; i < config.count; i++) {
      let angle = Math.random() * Math.PI * 2;
      let radius = config.radius + (Math.random() - 0.5) * config.width;
      
      // GALAXY PASS: Structured spiral arms, swirls, and gradients
      if (config.index === 2) {
        // Primary 2-armed spiral arms
        const arm = Math.floor(Math.random() * 2);
        const spiralAngle = Math.random() * Math.PI * 3.5;
        radius = config.radius * (0.35 + (spiralAngle / (Math.PI * 3.5)) * 0.95);
        angle = spiralAngle + arm * Math.PI + (Math.random() - 0.5) * 0.22;
      } else if (config.index === 1) {
        // Inner 3-armed swirl core
        const arm = Math.floor(Math.random() * 3);
        const spiralAngle = Math.random() * Math.PI * 2.0;
        radius = config.radius * (0.45 + (spiralAngle / (Math.PI * 2.0)) * 0.85);
        angle = spiralAngle + arm * (Math.PI * 2 / 3) + (Math.random() - 0.5) * 0.18;
      } else if (config.index === 3) {
        // Thin framing rings with gaps
        angle = Math.floor(Math.random() * 4) * (Math.PI * 0.5) + (Math.random() - 0.5) * 1.0;
        radius = config.radius + (Math.random() - 0.5) * config.width;
      } else if (config.index === 4) {
        // Soft outer halo dust with power-based density falloff
        const randDist = Math.pow(Math.random(), 1.55);
        radius = config.radius * (0.30 + randDist * 1.1);
        angle = Math.random() * Math.PI * 2;
      }
      
      // Galaxy has physical thickness for 3D volume — not a flat disc
      const yThickness = config.index === 0 ? 0.018 : config.index <= 2 ? 0.038 : 0.055;
      const height = config.y + (Math.random() - 0.5) * yThickness;
      const scatterAngle = Math.random() * Math.PI * 2;
      const scatterRadius = 0.12 + Math.random() * 0.78;

      angleData[i] = angle;
      radiusData[i] = radius;
      heightData[i] = height;

      target[i * 3]     = Math.cos(angle) * radius;
      target[i * 3 + 1] = height;
      target[i * 3 + 2] = Math.sin(angle) * radius * config.stretch;

      start[i * 3]     = Math.cos(scatterAngle) * scatterRadius;
      start[i * 3 + 1] = -0.03 + Math.random() * 0.34;
      start[i * 3 + 2] = Math.sin(scatterAngle) * scatterRadius * (0.35 + Math.random() * 0.75);

      pos[i * 3]     = start[i * 3];
      pos[i * 3 + 1] = start[i * 3 + 1];
      pos[i * 3 + 2] = start[i * 3 + 2];
      delay[i] = Math.random() * 0.38;

      // GALAXY PASS: 8% of particles are giant stars
      const isGiant = i % 12 === 0;
      if (isGiant) {
        sizeData[i] = sampleParticleScale() * 3.6;
      } else {
        sizeData[i] = sampleParticleScale();
      }

      const c = isGiant
        ? new THREE.Color('#ffffff')
        : galaxyPalette[(i + Math.floor(Math.random() * galaxyPalette.length)) % galaxyPalette.length];
      const glow = isGiant ? (0.65 + Math.random() * 0.30) : (0.28 + Math.random() * 0.18);
      baseCol[i * 3]     = c.r * glow;
      baseCol[i * 3 + 1] = c.g * glow;
      baseCol[i * 3 + 2] = c.b * glow;
      col[i * 3]     = baseCol[i * 3];
      col[i * 3 + 1] = baseCol[i * 3 + 1];
      col[i * 3 + 2] = baseCol[i * 3 + 2];
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));
    attachParticleSizes(geo, sizeData);

    layerGroup.add(new THREE.Points(geo, createEnergyPointsMaterial({
      // PART A: Increase core opacity for visible depth layering
      baseSize: config.size, opacity: 0.70, map: emberMaps.core, depthScale: 1.02,
    })));

    layerGroup.add(new THREE.Points(geo, createEnergyPointsMaterial({
      // PART A: Increase halo opacity for visible aura around each cluster
      baseSize: config.halo, opacity: 0.09, map: emberMaps.halo, depthScale: 0.94,
    })));

    ring.userData.layers.push({
      group: layerGroup,
      positionAttribute: geo.attributes.position,
      colorAttribute: geo.attributes.color,
      start,
      target,
      baseCol,
      angleData,
      radiusData,
      heightData,
      delay,
      config,
    });
    ring.add(layerGroup);
  });

  const SPARK_COUNT = 220;
  const sparkPos = new Float32Array(SPARK_COUNT * 3);
  const sparkCol = new Float32Array(SPARK_COUNT * 3);
  const sparkSize = new Float32Array(SPARK_COUNT);
  const sparkAngle = new Float32Array(SPARK_COUNT);
  const sparkRadius = new Float32Array(SPARK_COUNT);
  const sparkSpeed = new Float32Array(SPARK_COUNT);
  const sparkLayer = new Uint8Array(SPARK_COUNT);

  for (let i = 0; i < SPARK_COUNT; i++) {
    const configIndex = Math.floor(Math.random() * configs.length);
    const config = configs[configIndex];
    const c = palette[(i + 3) % palette.length];

    sparkAngle[i] = Math.random() * Math.PI * 2;
    sparkRadius[i] = config.radius + (Math.random() - 0.5) * config.width * 1.6;
    sparkSpeed[i] = 0.32 + Math.random() * 0.42;
    sparkLayer[i] = configIndex;
    sparkSize[i] = sampleParticleScale();
    // PART A: Brighter orbit sparks for visible dust between rings
    sparkCol[i * 3]     = c.r * 0.72;
    sparkCol[i * 3 + 1] = c.g * 0.52;
    sparkCol[i * 3 + 2] = c.b * 0.64;
  }

  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
  sparkGeo.setAttribute('color',    new THREE.BufferAttribute(sparkCol, 3));
  attachParticleSizes(sparkGeo, sparkSize);
  const sparkMat = createEnergyPointsMaterial({
    // PART A: Raise orbit spark opacity so interstitial dust is visible
    baseSize: 0.013, opacity: 0.62, map: emberMaps.core, depthScale: 1.0,
  });
  ring.add(new THREE.Points(sparkGeo, sparkMat));

  ring.userData.orbitSparks = {
    positionAttribute: sparkGeo.attributes.position,
    material: sparkMat,
    angle: sparkAngle,
    radius: sparkRadius,
    speed: sparkSpeed,
    layer: sparkLayer,
    configs,
  };

  group.add(ring);
  return ring;
})();

// ─── Master cinematic timeline ────────────────────────────────────────────────
const cinematicTimeline = (() => {
  const stages = [
    { id: 'portal-particles-appear', label: 'Stage 1: Portal particles appear', duration: 1.05 },
    { id: 'portal-forms',            label: 'Stage 2: Portal forms',            duration: energyRing.userData.formationDuration },
    { id: 'portal-stabilizes',       label: 'Stage 3: Portal stabilizes',       duration: 1.65 },
    { id: 'portal-charges',          label: 'Stage 4: Portal charges',          duration: 3.10 },
    { id: 'portal-full-power',       label: 'Stage 5: Portal full power',       duration: Infinity },
  ];

  let cursor = 0;
  stages.forEach(stage => {
    stage.start = cursor;
    if (Number.isFinite(stage.duration)) cursor += stage.duration;
    stage.end = cursor;
  });

  const state = {
    startTime: null,
    elapsed: 0,
    stage: stages[0],
    portal: {
      formationElapsed: 0,
      formationDuration: energyRing.userData.formationDuration,
      chargeProgress: 0,
      energyPulsePower: 0,
      streamIntensity: 0,
    },
    heart: {
      materializationDelay: 0.45,
      materializationDuration: 28.5,
      progress: 0,
      revealY: -1,
      revealSoftness: 0.20,
      constructionGlow: 0,
      heartbeatPower: 0,
      ambientPower: 0,
      idlePower: 0,
    },
  };

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function easeInOut(v) {
    // Premium cubic ease-in-out curve
    return v < 0.5 ? 4 * v * v * v : 1 - Math.pow(-2 * v + 2, 3) / 2;
  }

  function progress(id) {
    const stage = stages.find(s => s.id === id);
    if (!stage) return 0;
    if (!Number.isFinite(stage.duration)) return state.elapsed >= stage.start ? 1 : 0;
    return clamp01((state.elapsed - stage.start) / stage.duration);
  }

  function update(t) {
    if (state.startTime === null) state.startTime = t;
    state.elapsed = t - state.startTime;
    state.stage = stages.find(stage => state.elapsed >= stage.start && state.elapsed < stage.end) || stages[stages.length - 1];

    const formStage = stages[1];
    const fullPowerStage = stages[4];
    const chargeProgress = easeInOut(progress('portal-charges'));
    const fullPower = progress('portal-full-power');
    const streamFeed = easeInOut(clamp01((chargeProgress - 0.34) / 0.66));
    const heartProgress = easeInOut(clamp01(
      (state.elapsed - fullPowerStage.start - state.heart.materializationDelay) / state.heart.materializationDuration
    ));
    const idleProgress = easeInOut(clamp01(
      (state.elapsed - fullPowerStage.start - state.heart.materializationDelay - state.heart.materializationDuration) / 2.4
    ));

    state.portal.formationElapsed = Math.max(0, state.elapsed - formStage.start);
    state.portal.formationDuration = formStage.duration;
    state.portal.chargeProgress = chargeProgress;
    state.portal.energyPulsePower = Math.max(chargeProgress * 0.42 + Math.pow(chargeProgress, 1.65) * 0.58, fullPower)
      * (1 - heartProgress * 0.72);
    state.portal.streamIntensity = Math.max(streamFeed, fullPower)
      * (1 - idleProgress * 0.55)
      * (1 - heartProgress * 0.88);
    state.heart.progress = heartProgress;
    state.heart.revealY = -1.08 + heartProgress * 1.56;
    state.heart.constructionGlow = Math.sin(heartProgress * Math.PI);
    state.heart.heartbeatPower = idleProgress;
    state.heart.ambientPower = idleProgress;
    state.heart.idlePower = idleProgress;

    return state;
  }

  return { stages, state, update, progress };
})();

function updateEnergyRing(t) {
  const timeline = cinematicTimeline.update(t);
  const breath = 1 + Math.sin(t * 0.85) * 0.022 + Math.sin(t * 0.31) * 0.004;
  const intensityLife = 1 + Math.sin(t * 0.27) * 0.008 + Math.sin(t * 0.13 + 0.6) * 0.005;
  const glowLife = Math.sin(t * 0.21) * 0.006 + Math.sin(t * 0.09) * 0.004;
  const formationElapsed = timeline.portal.formationElapsed;
  const formationDuration = timeline.portal.formationDuration;
  const energyPulsePower = timeline.portal.energyPulsePower;
  const chargeProgress = timeline.portal.chargeProgress;
  const heartProgress = timeline.heart.progress;
  const idlePower = timeline.heart.idlePower;
  // PART A: Raise generatorPower floor so the galaxy is never fully dim
  const generatorPower = 0.40 + chargeProgress * 0.30 + timeline.portal.streamIntensity * 0.14 + idlePower * 0.10;
  // PART A: Reduce final stage dimming so galaxy stays active and rich
  const supportDim = LOOK.support * (1 - heartProgress * 0.22);
  const generatorSettle = 1 - heartProgress * 0.32;

  // PASS G: Photographed exposure curve and unified atmospheric breath
  const atmosBreath = Math.sin(t * 0.45) * 0.012 + Math.cos(t * 0.18) * 0.006;
  renderer.toneMappingExposure = 0.80 + chargeProgress * 0.04 + timeline.heart.constructionGlow * 0.05 - idlePower * 0.03 + atmosBreath;
  if (bloomPass) bloomPass.strength = 0.35 + chargeProgress * 0.03 + timeline.heart.constructionGlow * 0.04 - idlePower * 0.02 + atmosBreath * 0.3;

  energyRing.userData.energyDiscs.forEach((disc, index) => {
    const { mesh, config } = disc;
    const fieldWave = Math.sin(t * 0.72 + index * 1.1);

    mesh.rotation.z += config.speed * (0.78 + fieldWave * 0.08 + Math.sin(t * 0.17 + index) * 0.012) * generatorSettle;
    mesh.scale.setScalar(1 + fieldWave * config.pulse * 0.6 * generatorSettle);
    mesh.material.opacity = config.opacity * (0.34 + generatorPower * 0.48) * intensityLife * supportDim;
  });

  energyRing.userData.layers.forEach((layer, layerIndex) => {
    const { config } = layer;
    const pos = layer.positionAttribute.array;
    const colors = layer.colorAttribute.array;

    const speedLife = 1 + Math.sin(t * 0.19 + config.phase) * 0.012;
    // Differential rotation: no rigid group spin — each particle orbits independently
    layer.group.rotation.set(0, 0, 0);

    for (let i = 0; i < layer.delay.length; i++) {
      const local = Math.max(0, Math.min(1, formationElapsed / formationDuration - layer.delay[i]));
      const ease = 1 - Math.pow(1 - local, 3);
      const angle = layer.angleData[i];
      const baseR = layer.radiusData[i];
      // Kepler: angular velocity ∝ 1/√r  →  inner particles orbit faster than outer
      const angVel = config.speed * 0.006 / Math.sqrt(Math.max(0.04, baseR));
      const currentAngle = angle + t * angVel * generatorSettle;
      const breatheScale = 1.0 + Math.sin(t * 0.75 + config.phase) * 0.035 * ease;
      const breatheY = Math.cos(t * 0.5 + config.phase) * 0.016 * ease;
      const ripple = Math.sin(angle * 4 + t * 0.9 + config.phase) * config.ripple * 0.55;
      
      // GALAXY PASS: Config-driven radial drift for spirals, swirls, and leakage
      const radialDrift = Math.sin(t * config.driftFreq + angle * 2.0) * config.driftAmp * ease;
      const radius = (baseR + ripple * ease) * breatheScale + radialDrift;
      
      // GALAXY PASS: Spiral brightness ripples expanding outward across clusters
      const pulseA = Math.max(0, Math.cos(angle * 2.0 - radius * 5.0 - t * config.pulseSpeed - config.phase));
      const pulse = Math.pow(pulseA, config.pulseFreq) * config.pulsePower * energyPulsePower * generatorSettle * supportDim;

      layer.target[i * 3]     = Math.cos(currentAngle) * radius;
      layer.target[i * 3 + 1] = layer.heightData[i] + breatheY;
      layer.target[i * 3 + 2] = Math.sin(currentAngle) * radius * config.stretch;

      pos[i * 3]     = layer.start[i * 3]     + (layer.target[i * 3]     - layer.start[i * 3])     * ease;
      pos[i * 3 + 1] = layer.start[i * 3 + 1] + (layer.target[i * 3 + 1] - layer.start[i * 3 + 1]) * ease;
      pos[i * 3 + 2] = layer.start[i * 3 + 2] + (layer.target[i * 3 + 2] - layer.start[i * 3 + 2]) * ease;

      const bandDepth = 0.74 + layerIndex * 0.028 + Math.sin(t * 0.24 + angle) * 0.008;
      
      // GALAXY PASS: Local high-frequency sparks and edge-dissolving fadeout
      let sparkFlicker = 1.0;
      if (i % 17 === 0) {
        // Use local heartProgress (available in this scope) instead of stableStage
        const localStable = heartEase(Math.max(0, (heartProgress - 0.92) / 0.08));
        sparkFlicker = 1.0 + Math.max(0, Math.sin(t * 8.0 + i)) * 0.35 * localStable;
      }
      // GALAXY PASS: Even more active and twinkling
      const twinkle = 0.76 + Math.sin(t * 18.0 + i * 5.7) * 0.24;
      const colorLife = (1 + Math.sin(t * 0.22 + i * 0.031 + config.phase) * 0.006) * sparkFlicker * twinkle;
      const edgeFade = Math.max(0, Math.min(1, (1.10 - radius) / 0.55));
      
      colors[i * 3]     = Math.min(config.maxR * 1.08, (layer.baseCol[i * 3]     * bandDepth * colorLife + pulse) * supportDim * edgeFade);
      colors[i * 3 + 1] = Math.min(config.maxG * 1.08, (layer.baseCol[i * 3 + 1] * bandDepth * colorLife + pulse * 0.16) * supportDim * edgeFade);
      colors[i * 3 + 2] = Math.min(config.maxB * 1.08, (layer.baseCol[i * 3 + 2] * bandDepth * colorLife + pulse * 0.22) * supportDim * edgeFade);
    }

    layer.positionAttribute.needsUpdate = true;
    layer.colorAttribute.needsUpdate = true;
  });

  const sparks = energyRing.userData.orbitSparks;
  const sparkPos = sparks.positionAttribute.array;
  const sparkVisible = generatorSettle * (0.28 + chargeProgress * 0.32) * supportDim;
  for (let i = 0; i < sparks.angle.length; i++) {
    const config = sparks.configs[sparks.layer[i]];
    const sparkSpeedLife = 1 + Math.sin(t * 0.16 + i * 0.08) * 0.018;
    const angle = sparks.angle[i] + t * sparks.speed[i] * 0.55 * sparkSpeedLife * (i % 2 ? -1 : 1) * generatorSettle;
    const radius = sparks.radius[i] + Math.sin(t * 0.29 + i * 0.11) * 0.0015;

    sparkPos[i * 3]     = Math.cos(angle) * radius;
    sparkPos[i * 3 + 1] = config.y;
    sparkPos[i * 3 + 2] = Math.sin(angle) * radius * config.stretch;
  }
  sparks.positionAttribute.needsUpdate = true;
  if (sparks.material) sparks.material.uniforms.uOpacity.value = sparkVisible * (0.96 + Math.sin(t * 0.25) * 0.025);

  energyRing.rotation.z = Math.sin(t * 0.45) * 0.008 * generatorSettle;
  energyRing.scale.set(breath, 1, breath);
}

// ─── Energy fountain (plasma volume — no vertical stream) ─────────────────────
const portalParticleStream = (() => {
  const COUNT = 880;
  const pos = new Float32Array(COUNT * 3);
  const col = new Float32Array(COUNT * 3);
  const baseCol = new Float32Array(COUNT * 3);
  const anchor = new Float32Array(COUNT * 3);
  const age = new Float32Array(COUNT);
  const duration = new Float32Array(COUNT);
  const orbitSpeed = new Float32Array(COUNT);
  const orbitPhase = new Float32Array(COUNT);
  const vortexStr = new Float32Array(COUNT);
  const radialBias = new Float32Array(COUNT);
  const heightBias = new Float32Array(COUNT);
  const turbulence = new Float32Array(COUNT);
  const spinDir = new Float32Array(COUNT);
  const particleSize = new Float32Array(COUNT);
  const active = new Uint8Array(COUNT);
  
  // STREAM PASS: Custom physics attributes for realistic energy flow
  const failed = new Uint8Array(COUNT);
  const speedCurve = new Float32Array(COUNT);
  const startY = new Float32Array(COUNT);
  const targetY = new Float32Array(COUNT);
  const failedDirX = new Float32Array(COUNT);
  const failedDirZ = new Float32Array(COUNT);
  
  const stream = new THREE.Group();

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));
  attachParticleSizes(geo, particleSize);
  geo.setDrawRange(0, 0);

  stream.add(new THREE.Points(geo, createEnergyPointsMaterial({
    baseSize: 0.012, opacity: 0.50, map: emberMaps.core, depthScale: 1.0,
  })));

  stream.add(new THREE.Points(geo, createEnergyPointsMaterial({
    baseSize: 0.038, opacity: 0.08, map: emberMaps.halo, depthScale: 0.92,
  })));

  group.add(stream);

  return {
    count: COUNT,
    cursor: 0,
    emitCarry: 0,
    lastTime: null,
    positionAttribute: geo.attributes.position,
    colorAttribute: geo.attributes.color,
    geometry: geo,
    baseCol,
    anchor,
    age,
    duration,
    orbitSpeed,
    orbitPhase,
    vortexStr,
    radialBias,
    heightBias,
    turbulence,
    spinDir,
    particleSize,
    active,
    failed,
    speedCurve,
    startY,
    targetY,
    failedDirX,
    failedDirZ
  };
})();

function spawnFountainParticle(stream, t, prefill) {
  const i = stream.cursor;
  const paletteColor = palette[(i + Math.floor(Math.random() * palette.length)) % palette.length];
  
  const genY = energyRing.position.y;
  // Start right above the generator basin
  const yStart = genY + 0.12 + (Math.random() - 0.5) * 0.04;
  // Target Y is near the heart centroid
  const yTarget = -0.38 + (Math.random() - 0.5) * 0.12;

  const angle = Math.random() * Math.PI * 2;
  const radius = 0.18 + Math.pow(Math.random(), 1.4) * 0.65; // scattered across the galaxy radius

  stream.cursor = (stream.cursor + 1) % stream.count;
  stream.active[i] = 1;
  stream.duration[i] = 2.8 + Math.random() * 2.2;
  stream.age[i] = prefill ? Math.random() * stream.duration[i] * 0.85 : 0;
  stream.orbitSpeed[i] = 0.42 + Math.random() * 0.58;
  stream.orbitPhase[i] = angle;
  stream.radialBias[i] = radius;
  stream.heightBias[i] = yStart; // store starting height
  stream.startY[i] = yStart;
  stream.targetY[i] = yTarget;
  stream.turbulence[i] = 0.02 + Math.random() * 0.03;
  stream.spinDir[i] = Math.random() > 0.45 ? 1 : -1;
  stream.particleSize[i] = sampleParticleScale() * 0.85; // slightly smaller fireflies
  
  // 15% failed particles
  stream.failed[i] = Math.random() < 0.15 ? 1 : 0;
  stream.speedCurve[i] = 0.72 + Math.random() * 0.88; // velocity curve
  
  const failAngle = Math.random() * Math.PI * 2;
  stream.failedDirX[i] = Math.cos(failAngle) * (0.08 + Math.random() * 0.12);
  stream.failedDirZ[i] = Math.sin(failAngle) * (0.08 + Math.random() * 0.12);

  stream.anchor[i * 3]     = Math.cos(angle) * radius;
  stream.anchor[i * 3 + 1] = yStart;
  stream.anchor[i * 3 + 2] = Math.sin(angle) * radius * 0.62;

  stream.baseCol[i * 3]     = paletteColor.r * (0.42 + Math.random() * 0.15);
  stream.baseCol[i * 3 + 1] = paletteColor.g * (0.24 + Math.random() * 0.10);
  stream.baseCol[i * 3 + 2] = paletteColor.b * (0.35 + Math.random() * 0.12);
}

let fountainPrefilled = false;

function updatePortalParticleStream(t) {
  const timeline = cinematicTimeline.state;
  const activation = timeline.portal.streamIntensity;
  const heartPull = timeline.heart.progress;
  const stream = portalParticleStream;
  const dt = stream.lastTime === null ? 0 : Math.min(0.05, t - stream.lastTime);
  const pos = stream.positionAttribute.array;
  const colors = stream.colorAttribute.array;
  const gatherOnly = 1 - heartPull * 0.95;
  const energyDim = LOOK.energy * (1 - heartPull * 0.38);

  stream.lastTime = t;

  if (activation > 0.02 && gatherOnly > 0.04) {
    if (!fountainPrefilled) {
      for (let n = 0; n < stream.count * 0.55; n++) spawnFountainParticle(stream, t, true);
      fountainPrefilled = true;
    }
    // Pulsing emitter rhythm synchronized with generator
    const streamBreath = 1.0 + Math.sin(t * 0.85) * 0.35;
    const emitRate = (8 + activation * 32) * gatherOnly * streamBreath;
    stream.emitCarry += dt * emitRate;
    while (stream.emitCarry >= 1) {
      spawnFountainParticle(stream, t, false);
      stream.emitCarry -= 1;
    }
  }

  for (let i = 0; i < stream.count; i++) {
    if (!stream.active[i]) continue;

    stream.age[i] += dt;
    const life = stream.age[i] / stream.duration[i];
    if (life >= 1) {
      stream.active[i] = 0;
      colors[i * 3] = 0; colors[i * 3 + 1] = 0; colors[i * 3 + 2] = 0;
      continue;
    }

    const p = stream.orbitPhase[i];
    const spin = stream.spinDir[i];
    const fade = (life < 0.28 ? life / 0.28 : life > 0.72 ? (1 - life) / 0.28 : 1) * gatherOnly;
    const heartAttract = heartEase(Math.max(0, (heartPull - 0.12) / 0.88)) * 0.28;
    const speedLife = 1 + Math.sin(t * 0.15 + p) * 0.025;
    const flowLife = 1 + Math.sin(t * 0.18 + p * 1.1) * 0.015;

    // Curved height progression with speed variance
    const progress = Math.pow(life, stream.speedCurve[i]);
    const y = stream.startY[i] + progress * (stream.targetY[i] - stream.startY[i]);

    // Volume convergence funnel; failed particles escape/expand
    const isFailed = stream.failed[i];
    const convergence = isFailed ? (1.0 + progress * 0.8) : (1.0 - progress * 0.82);
    const horizontalScale = convergence * (1.0 - heartAttract * 0.5);

    // Turbulence that dampens near the target
    const jitter = (1.0 - progress) * stream.turbulence[i];
    const turbX = Math.sin(t * 6.0 + i) * jitter;
    const turbY = Math.cos(t * 5.0 + i * 1.3) * jitter * 0.5;
    const turbZ = Math.cos(t * 6.0 + i) * jitter;

    // Sideways drift direction for failed particles
    const failDriftX = isFailed ? (progress * stream.failedDirX[i]) : 0;
    const failDriftZ = isFailed ? (progress * stream.failedDirZ[i]) : 0;

    const orbitR = stream.radialBias[i] * horizontalScale;
    const orbit = p + t * stream.orbitSpeed[i] * spin * 0.42 * speedLife;

    pos[i * 3]     = Math.cos(orbit) * orbitR + turbX + failDriftX;
    pos[i * 3 + 1] = y + turbY;
    pos[i * 3 + 2] = Math.sin(orbit) * orbitR * 0.62 + turbZ + failDriftZ;

    // Gaining brightness/energy as they approach the heart target
    const brightnessBoost = 1.0 + progress * 0.85;
    const densityMod = fade * (0.42 + activation * 0.22) * energyDim * flowLife * brightnessBoost;
    colors[i * 3]     = Math.min(0.48, stream.baseCol[i * 3]     * densityMod);
    colors[i * 3 + 1] = Math.min(0.28, stream.baseCol[i * 3 + 1] * densityMod);
    colors[i * 3 + 2] = Math.min(0.40, stream.baseCol[i * 3 + 2] * densityMod);
  }

  stream.geometry.setDrawRange(0, stream.count);
  stream.positionAttribute.needsUpdate = true;
  stream.colorAttribute.needsUpdate = true;
  if (stream.geometry.attributes.aSize) stream.geometry.attributes.aSize.needsUpdate = true;
}

// ─── Magnetic energy volume ───────────────────────────────────────────────────
const energyCloud = (() => {
  const COUNT = 1680;
  const pos = new Float32Array(COUNT * 3);
  const col = new Float32Array(COUNT * 3);
  const baseCol = new Float32Array(COUNT * 3);
  const angle = new Float32Array(COUNT);
  const radius = new Float32Array(COUNT);
  const height = new Float32Array(COUNT);
  const phase = new Float32Array(COUNT);
  const speed = new Float32Array(COUNT);
  const vortex = new Float32Array(COUNT);
  const cellPhase = new Float32Array(COUNT);
  const heartTarget = new Float32Array(COUNT * 3);
  const silhouetteWeight = new Float32Array(COUNT);
  const sizeData = new Float32Array(COUNT);
  const cloud = new THREE.Group();

  for (let i = 0; i < COUNT; i++) {
    const a = Math.random() * Math.PI * 2;
    const h = Math.random();
    const heartShapeBias = Math.pow(Math.random(), 0.72);
    const r = 0.08 + heartShapeBias * 0.38;
    const c = palette[(i + Math.floor(Math.random() * palette.length)) % palette.length];
    const targetA = Math.random() * Math.PI * 2;
    const targetR = 0.06 + Math.pow(Math.random(), 0.55) * 0.28;
    const targetY = -0.48 + Math.random() * 0.88;

    angle[i] = a;
    radius[i] = r;
    height[i] = -0.42 + h * 0.88 + (Math.random() - 0.5) * 0.16;
    phase[i] = Math.random() * Math.PI * 2;
    speed[i] = 0.038 + Math.random() * 0.095;
    vortex[i] = Math.random() > 0.5 ? 1 : -1;
    cellPhase[i] = Math.random() * Math.PI * 2;
    silhouetteWeight[i] = Math.pow(Math.random(), 0.65);
    sizeData[i] = sampleParticleScale();

    heartTarget[i * 3]     = Math.cos(targetA) * targetR;
    heartTarget[i * 3 + 1] = targetY;
    heartTarget[i * 3 + 2] = Math.sin(targetA) * targetR * 0.68;

    baseCol[i * 3]     = c.r * (0.22 + Math.random() * 0.08);
    baseCol[i * 3 + 1] = c.g * (0.14 + Math.random() * 0.06);
    baseCol[i * 3 + 2] = c.b * (0.18 + Math.random() * 0.07);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));
  attachParticleSizes(geo, sizeData);

  cloud.add(new THREE.Points(geo, createEnergyPointsMaterial({
    baseSize: 0.0075, opacity: 0.44, map: emberMaps.core, depthScale: 0.98,
  })));

  cloud.add(new THREE.Points(geo, createEnergyPointsMaterial({
    baseSize: 0.032, opacity: 0.07, map: emberMaps.halo, depthScale: 0.90,
  })));

  group.add(cloud);
  return {
    count: COUNT,
    positionAttribute: geo.attributes.position,
    colorAttribute: geo.attributes.color,
    baseCol,
    angle,
    radius,
    height,
    phase,
    speed,
    vortex,
    cellPhase,
    heartTarget,
    silhouetteWeight,
  };
})();

function updateEnergyCloud(t) {
  const timeline = cinematicTimeline.state;
  const volumePresence = Math.max(timeline.portal.streamIntensity * 0.48, timeline.heart.progress * 0.55);
  const condense = timeline.heart.progress;
  const pos = energyCloud.positionAttribute.array;
  const colors = energyCloud.colorAttribute.array;

  const volumeStage = heartEase(Math.min(1, volumePresence * 1.2));
  const volumeDim = LOOK.energy * (1 - condense * 0.48);
  const outlinePull = heartEase(Math.max(0, (condense - 0.32) / 0.34));
  const interiorPull = heartEase(Math.max(0, (condense - 0.62) / 0.28));

  for (let i = 0; i < energyCloud.count; i++) {
    const p = energyCloud.phase[i];
    const sil = energyCloud.silhouetteWeight[i];
    const orbit = energyCloud.angle[i] + t * energyCloud.speed[i] * energyCloud.vortex[i] * 0.42;
    const breathe = 1 + Math.sin(t * 0.45 + p) * 0.06;
    const densityBreath = 1 + Math.sin(t * 0.22 + p) * 0.018;
    const circulation = Math.sin(orbit * 1.6 + t * 0.14 + energyCloud.cellPhase[i]) * 0.0025;
    const cloudR = energyCloud.radius[i] * breathe * (1 - outlinePull * sil * 0.38);

    const cloudX = Math.cos(orbit) * cloudR + circulation * Math.cos(p);
    const cloudY = energyCloud.height[i] + Math.sin(t * 0.50 + p) * 0.018;
    const cloudZ = Math.sin(orbit) * cloudR * 0.62 + circulation * Math.sin(p);

    const ix = energyCloud.heartTarget[i * 3];
    const iy = energyCloud.heartTarget[i * 3 + 1];
    const iz = energyCloud.heartTarget[i * 3 + 2];

    const outlineMix = outlinePull * sil;
    const interiorMix = interiorPull * (1 - sil) * 0.32;
    const softMix = heartEase(Math.min(0.95, outlineMix + interiorMix));

    pos[i * 3]     = cloudX * (1 - softMix) + ix * softMix;
    pos[i * 3 + 1] = cloudY * (1 - softMix) + iy * softMix;
    pos[i * 3 + 2] = cloudZ * (1 - softMix) + iz * softMix;

    const fade = Math.max(0, Math.min(1, volumeStage * (1 - condense * 0.35) * densityBreath * volumeDim));
    const glowBreath = 1 + Math.sin(t * 0.19 + p * 0.6) * 0.006;
    colors[i * 3]     = Math.min(0.24, energyCloud.baseCol[i * 3]     * fade * glowBreath);
    colors[i * 3 + 1] = Math.min(0.14, energyCloud.baseCol[i * 3 + 1] * fade * glowBreath);
    colors[i * 3 + 2] = Math.min(0.20, energyCloud.baseCol[i * 3 + 2] * fade * glowBreath);
  }

  energyCloud.positionAttribute.needsUpdate = true;
  energyCloud.colorAttribute.needsUpdate = true;
}

// ─── Volume drift sparks (Upward Reverse Rain) ─────────────────────────────────
const SPARK_COUNT = 4000;
const sparkGeo  = new THREE.BufferGeometry();
const sparkPos  = new Float32Array(SPARK_COUNT * 3);
const sparkCol  = new Float32Array(SPARK_COUNT * 3);
const sparkSizeArr = new Float32Array(SPARK_COUNT);
const sparkVel  = [];
const sparkLife = [];
const sparkOrbit = [];
const sparkPhase = [];

for (let i = 0; i < SPARK_COUNT; i++) {
  const angle = Math.random() * Math.PI * 2;
  const r = Math.random() * 0.75;
  sparkPos[i * 3]     = Math.cos(angle) * r;
  sparkPos[i * 3 + 1] = -0.76 + Math.random() * 0.88; // Spread vertically initially
  sparkPos[i * 3 + 2] = Math.sin(angle) * r * 0.62;
  sparkOrbit.push(0.04 + Math.random() * 0.10);
  sparkPhase.push(Math.random() * Math.PI * 2);
  sparkVel.push({
    x: (Math.random() - 0.5) * 0.0012,
    y: 0.0028 + Math.random() * 0.0034, // Upward speed bias
    z: (Math.random() - 0.5) * 0.0012,
  });
  sparkLife.push(Math.random());
  sparkSizeArr[i] = sampleParticleScale() * 1.05;
  const c = palette[i % palette.length];
  sparkCol[i * 3] = c.r * 0.95;  sparkCol[i * 3 + 1] = c.g * 0.65;  sparkCol[i * 3 + 2] = c.b * 0.85;
}
sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
sparkGeo.setAttribute('color',    new THREE.BufferAttribute(sparkCol, 3));
attachParticleSizes(sparkGeo, sparkSizeArr);
const sparkBaseCol = new Float32Array(sparkCol);
group.add(new THREE.Points(sparkGeo, createEnergyPointsMaterial({
  baseSize: 0.024, opacity: 0.72, map: emberMaps.core, depthScale: 0.96,
})));

// ─── Heart ambient particles ──────────────────────────────────────────────────
const heartAmbient = (() => {
  const COUNT = 280;
  const pos = new Float32Array(COUNT * 3);
  const col = new Float32Array(COUNT * 3);
  const baseCol = new Float32Array(COUNT * 3);
  const angle = new Float32Array(COUNT);
  const radius = new Float32Array(COUNT);
  const height = new Float32Array(COUNT);
  const speed = new Float32Array(COUNT);
  const phase = new Float32Array(COUNT);
  const sizeData = new Float32Array(COUNT);

  for (let i = 0; i < COUNT; i++) {
    const c = palette[(i + 2) % palette.length];
    angle[i] = Math.random() * Math.PI * 2;
    radius[i] = 0.14 + Math.random() * 0.34;
    height[i] = -0.58 + Math.random() * 1.00;
    speed[i] = 0.08 + Math.random() * 0.15;
    phase[i] = Math.random() * Math.PI * 2;
    sizeData[i] = sampleParticleScale();
    baseCol[i * 3]     = c.r * 0.30;
    baseCol[i * 3 + 1] = c.g * 0.20;
    baseCol[i * 3 + 2] = c.b * 0.26;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('color',    new THREE.BufferAttribute(col, 3));
  attachParticleSizes(geo, sizeData);
  group.add(new THREE.Points(geo, createEnergyPointsMaterial({
    baseSize: 0.011, opacity: 0.38, map: emberMaps.core, depthScale: 0.94,
  })));

  return {
    count: COUNT,
    positionAttribute: geo.attributes.position,
    colorAttribute: geo.attributes.color,
    baseCol,
    angle,
    radius,
    height,
    speed,
    phase,
  };
})();

function updateHeartAmbient(t) {
  const ambientPower = cinematicTimeline.state.heart.ambientPower;
  const pos = heartAmbient.positionAttribute.array;
  const colors = heartAmbient.colorAttribute.array;
  const visible = heartEase(Math.max(0, (ambientPower - 0.55) / 0.45));

  for (let i = 0; i < heartAmbient.count; i++) {
    const orbit = heartAmbient.angle[i] + t * heartAmbient.speed[i] * 0.35 * (i % 2 ? -1 : 1);
    const radius = heartAmbient.radius[i];

    pos[i * 3]     = Math.cos(orbit) * radius;
    pos[i * 3 + 1] = heartAmbient.height[i] + Math.sin(t * 0.40 + heartAmbient.phase[i]) * 0.006 * visible;
    pos[i * 3 + 2] = Math.sin(orbit) * radius * 0.62;

    const twinkle = visible * (0.18 + Math.sin(t * 0.17 + heartAmbient.phase[i]) * 0.008);
    colors[i * 3]     = heartAmbient.baseCol[i * 3]     * twinkle;
    colors[i * 3 + 1] = heartAmbient.baseCol[i * 3 + 1] * twinkle;
    colors[i * 3 + 2] = heartAmbient.baseCol[i * 3 + 2] * twinkle;
  }

  heartAmbient.positionAttribute.needsUpdate = true;
  heartAmbient.colorAttribute.needsUpdate = true;
}

// ─── Surface sampler particles ────────────────────────────────────────────────
const simplex = new SimplexNoise();
const _pos    = new THREE.Vector3();

class SparkPoint {
  constructor() {
    sampler.sample(_pos);
    this.color = palette[Math.floor(Math.random() * palette.length)];
    this.rand  = Math.random() * 0.03;
    this.seed  = Math.random();
    this.phase = Math.random() * Math.PI * 2;
    this.spin  = Math.random() > 0.5 ? 1 : -1;
    const volAngle = Math.random() * Math.PI * 2;
    const volR = 0.12 + Math.pow(Math.random(), 0.58) * 0.42;
    this.cloudAngle = volAngle;
    this.cloudRadius = volR;
    this.cloudHeight = -0.40 + Math.random() * 0.88;
    this.cloudDepth = (Math.random() - 0.5) * 0.44;
    this.magneticDelay = Math.random() * 0.22;
    // Born at a random position on the galaxy disc
    const gAngle = Math.random() * Math.PI * 2;
    const gR = 0.08 + Math.pow(Math.random(), 1.2) * 0.72;
    this.galaxyX = Math.cos(gAngle) * gR;
    this.galaxyY = energyRing.position.y + (-0.08 + Math.random() * 0.20);
    this.galaxyZ = Math.sin(gAngle) * gR * 0.52;
    this.pos   = _pos.clone();
    this.one   = null;
    this.two   = null;
  }
  update(a) {
    const n1 = simplex.noise4D(this.pos.x,       this.pos.y,       this.pos.z,       0.1) + 1.5;
    const n2 = simplex.noise4D(this.pos.x * 500, this.pos.y * 500, this.pos.z * 500, 1.0) + 1.0;
    const heartbeat = heartBeatAmount();
    this.one = this.pos.clone().multiplyScalar(1.008 + n1 * 0.08 * heartbeat + Math.sin(a * 0.0004 + this.phase) * 0.0012);
    this.two = this.pos.clone().multiplyScalar(1 + n2 * (heartbeat + 0.10) - heartbeat * 0.85 + Math.sin(a * 0.00035 + this.phase * 1.2) * 0.001);
  }
}

let spikes = [];
function init() {
  for (let i = 0; i < 8000; i++) spikes.push(new SparkPoint());
}

// ─── Heartbeat — lub-dub with natural rate variability ────────────────────────
const beat = { a: 0 };
(function pulse() {
  gsap.timeline({ onComplete: pulse, delay: 0.45 + Math.random() * 0.25 })
    .to(beat, { a: 0.48, duration: 0.22, ease: 'power3.in'  })
    .to(beat, { a: 0.26, duration: 0.14, ease: 'power2.out' })
    .to(beat, { a: 0.42, duration: 0.20, ease: 'power3.in'  })
    .to(beat, { a: 0.00, duration: 0.68, ease: 'power3.out' });
}());

function heartBeatAmount() {
  return beat.a * cinematicTimeline.state.heart.heartbeatPower * 0.58;
}

// ─── Render ───────────────────────────────────────────────────────────────────
const maxZ = 0.23, rateZ = 0.82;

function render(a) {
  const t = a * 0.001;

  updateEnergyPointScale();
  controls.update();                    // required for damping + autoRotate
  updateEnergyRing(t);
  updatePortalParticleStream(t);
  updateEnergyCloud(t);
  updateHeartAmbient(t);
  
  // Rotate starField very slowly
  starField.rotation.y = t * 0.015;

  // Upward Reverse Rain sparks — constant flow of rising energy from galaxy past heart
  const heartProgress = cinematicTimeline.state.heart.progress;
  const idlePower = cinematicTimeline.state.heart.idlePower;
  const sparkFieldPower = 0.58 + Math.sin(t * 0.5) * 0.12;
  for (let i = 0; i < SPARK_COUNT; i++) {
    // Rise upward
    sparkPos[i * 3 + 1] += sparkVel[i].y;
    
    // Gentle weave
    const driftPhase = t * 1.5 + sparkPhase[i];
    sparkPos[i * 3]     += Math.sin(driftPhase) * 0.0006;
    sparkPos[i * 3 + 2] += Math.cos(driftPhase) * 0.0005;
    
    sparkLife[i] += 0.0035;

    // Reset at the top (above heart) or when life expires
    if (sparkLife[i] > 1.0 || sparkPos[i * 3 + 1] > 0.65) {
      const ang = Math.random() * Math.PI * 2;
      const r = Math.random() * 0.72;
      sparkPos[i * 3]     = Math.cos(ang) * r;
      sparkPos[i * 3 + 1] = -0.76 + (Math.random() - 0.5) * 0.05; // Spawns directly at galaxy Y
      sparkPos[i * 3 + 2] = Math.sin(ang) * r * 0.62;
      sparkPhase[i] = Math.random() * Math.PI * 2;
      sparkLife[i] = 0;
    }
  }
  sparkGeo.attributes.position.needsUpdate = true;

  // Fade sparks in and out; dim when field is inactive
  const dispCol = sparkGeo.attributes.color.array;
  for (let i = 0; i < SPARK_COUNT; i++) {
    const life = sparkLife[i];
    const fade = (life < 0.15 ? life / 0.15
               : life > 0.82 ? (1 - life) / 0.18
               : 1.0) * sparkFieldPower;
    dispCol[i * 3]     = sparkBaseCol[i * 3]     * fade;
    dispCol[i * 3 + 1] = sparkBaseCol[i * 3 + 1] * fade;
    dispCol[i * 3 + 2] = sparkBaseCol[i * 3 + 2] * fade;
  }
  sparkGeo.attributes.color.needsUpdate = true;

  // Heart particles
  const heartReveal = cinematicTimeline.state.heart;
  const heartbeatPulse = heartBeatAmount();
  const fieldStage = heartEase(heartProgress / 0.42);
  const outlineStage = heartEase((heartProgress - 0.30) / 0.48);
  const interiorStage = heartEase((heartProgress - 0.76) / 0.22);
  const stableStage = heartEase((heartProgress - 0.92) / 0.08);
  positions = []; colors = []; sizes = [];
  spikes.forEach(g => {
    g.update(a);
    const { rand, color } = g;
    const centerDistance = Math.sqrt(g.pos.x * g.pos.x + (g.pos.y + 0.10) * (g.pos.y + 0.10));
    const interior = Math.max(0, Math.min(1, (0.22 - centerDistance) / 0.22));
    const outline = Math.max(0, Math.min(1, (centerDistance - 0.095) / 0.19));
    const depth = Math.max(0, Math.min(1, Math.abs(g.pos.z) / maxZ));
    const outlinePriority = heartEase(outline);
    const interiorPriority = heartEase(1 - outlinePriority) * heartEase(1 - interior * 0.68);
    // PART B: Silhouette-first density map — outline particles are ALWAYS kept.
    // Interior culling only applies deep inside; never along the contour.
    const shoulder = heartEase(Math.max(0, Math.min(1, (g.pos.y - 0.05) / 0.14)));
    const midCurve = heartEase(Math.max(0, 1.0 - Math.abs(g.pos.y + 0.08) / 0.22));
    const bottomTip = heartEase(Math.max(0, (-g.pos.y - 0.20) / 0.14));
    const silhouetteSupport = shoulder * 0.12 + midCurve * 0.08 + bottomTip * 0.14;
    // Keep almost all interior particles to make the heart completely full and solid
    const densityKeep = heartClamp01(
      0.022 + outlinePriority * 0.88 + depth * 0.08
      + interiorPriority * 0.72 + interior * 0.80
      + silhouetteSupport
    );
    const interiorShade = 1 - interior * 0.12; // Bright, solid interior glow
    if (g.seed > densityKeep) return;

    const settleDelay = g.magneticDelay + (1 - outlinePriority) * 0.24 + interior * 0.30 + g.seed * 0.08;
    const outlineJoin = heartEase((outlineStage - settleDelay * 0.62) / 0.56);
    const interiorJoin = heartEase((interiorStage - interior * 0.62 - (1 - outlinePriority) * 0.34 - g.magneticDelay * 0.8) / 0.52);
    const magneticJoin = heartClamp01(outlinePriority * outlineJoin + (1 - outlinePriority) * interiorJoin * 1.0);
    const upperCrest = heartEase(Math.max(0, Math.min(1, (g.pos.y + 0.02) / 0.16)));
    const outlineBand = heartEase((outlinePriority - 0.18) / 0.82);
    const silhouetteCore = outlineBand * (0.72 + upperCrest * 0.28);
    const crestBoost = 1 + upperCrest * outlineBand * (LOOK.heartCrest - 1) * (0.70 + stableStage * 0.85);
    const warmHighlight = upperCrest * outlineBand * (0.040 + stableStage * 0.040);
    const bodyDim = LOOK.heartBody * 0.68
      + outlineBand * (LOOK.heartOutline - LOOK.heartBody) * (0.82 + stableStage * 0.18);
    const fieldDust = fieldStage * (0.018 + outlinePriority * 0.020) * (1 - outlineStage * 0.45);
    const outlineDust = outlineJoin * outlineBand * 0.88;
    const interiorDust = interiorJoin * (1 - outlineBand) * 0.85;
    const dustVisibility = heartClamp01(fieldDust + outlineDust + interiorDust);
    const outlineGlow = silhouetteCore * outlineStage * (0.28 + heartbeatPulse * 0.06) * crestBoost;
    const centerMist = (1 - outlineBand) * interiorStage * 0.15;
    const exchange = Math.pow(Math.max(0, Math.sin(t * 0.18 + g.phase)), 12) * stableStage * 0.035;
    const idleBreath = Math.sin(t * 0.38 + g.phase) * 0.002 * (magneticJoin * 0.4 + stableStage * 0.4);
    const microDriftX = Math.sin(t * 0.24 + g.seed * 9 + g.phase) * 0.0014 * magneticJoin * (1 - outlineBand * 0.45);
    const microDriftY = Math.sin(t * 0.22 + g.phase * 1.3) * 0.0012 * magneticJoin * (1 - outlineBand * 0.40);
    const microDriftZ = Math.cos(t * 0.23 + g.seed * 7 + g.phase) * 0.0014 * magneticJoin * (1 - outlineBand * 0.45);
    const particleBrightness = 0.94 + Math.sin(g.phase * 2.3 + g.seed * 11.0) * 0.035;
    const glowLife = particleBrightness;

    // Quadratic Bezier: star born in galaxy → arc upward → arrive at heart target
    // flightT=0: particle rests on galaxy; flightT=1: particle near its heart position
    const flightT = heartEase(outlineJoin);
    const ft1 = 1 - flightT;
    // Control point: lean toward target, arc upward with per-particle variation
    const bezCtrlX = g.galaxyX * 0.35 + g.pos.x * 0.65 + Math.sin(g.phase * 3.7) * 0.12;
    const bezCtrlY = g.galaxyY + (g.pos.y - g.galaxyY) * 0.42 + 0.22 + g.seed * 0.14;
    const bezCtrlZ = g.galaxyZ * 0.35 + g.pos.z * 0.65 + Math.cos(g.phase * 2.9) * 0.10;
    const cloudX = ft1*ft1*g.galaxyX + 2*ft1*flightT*bezCtrlX + flightT*flightT*g.pos.x;
    const cloudY = ft1*ft1*g.galaxyY + 2*ft1*flightT*bezCtrlY + flightT*flightT*g.pos.y;
    const cloudZ = ft1*ft1*g.galaxyZ + 2*ft1*flightT*bezCtrlZ + flightT*flightT*g.pos.z;

    const contourSculpt = stableStage * outlineBand * magneticJoin;
    const absX = Math.abs(g.pos.x);
    const side = g.pos.x < -0.006 ? -1 : g.pos.x > 0.006 ? 1 : Math.sin(g.phase) < 0 ? -1 : 1;
    const upperRegion = heartEase((g.pos.y + 0.02) / 0.24);
    const notchClear = contourSculpt * upperRegion * (1 - heartEase(absX / 0.070));
    const lobeArc = contourSculpt * upperRegion
      * heartEase((absX - 0.045) / 0.115)
      * (1 - heartEase((absX - 0.245) / 0.095));
    const sideWall = contourSculpt * heartEase((absX - 0.15) / 0.12) * (1 - upperRegion * 0.35);
    const lowerTip = contourSculpt
      * heartEase((-g.pos.y - 0.235) / 0.18)
      * (1 - heartEase(absX / 0.155));
    const sculptX = side * (lobeArc * 0.012 + notchClear * 0.010 + sideWall * 0.006)
      - g.pos.x * lowerTip * 0.11;
    const sculptY = lobeArc * 0.010 - notchClear * 0.028 - lowerTip * 0.020;
    const sculptZ = -g.pos.z * contourSculpt * (0.035 + lowerTip * 0.025);
    const finalOneX = g.one.x + sculptX + microDriftX;
    const finalOneY = g.one.y + sculptY + idleBreath + heartbeatPulse * outlinePriority * 0.004;
    const finalOneZ = g.one.z + sculptZ + microDriftZ;
    const finalTwoX = g.two.x + sculptX * 0.82 + microDriftX * 0.7;
    const finalTwoY = g.two.y + sculptY * 0.82 + idleBreath * 0.8 + heartbeatPulse * outlinePriority * 0.003;
    const finalTwoZ = g.two.z + sculptZ * 0.82 + microDriftZ * 0.7;
    const absorbOne = magneticJoin * (1 - exchange * 0.08);
    const absorbTwo = heartClamp01(magneticJoin * 0.90 + stableStage * 0.08) * (1 - exchange * 0.06);
    // Wider depth range: front particles bright, rear particles dim — sells 3D volume
    const depthShade = 0.40 + depth * 0.38 + outlineBand * 0.18;
    // Keep interior airy but bright and dense
    const interiorAir = 1 - stableStage * (1 - outlineBand) * 0.08;
    const finalInteriorShade = interiorShade * interiorAir;
    const outlineSizeBoost = 1 + silhouetteCore * (0.18 + upperCrest * 0.10) + stableStage * outlineBand * 0.10;
    const interiorSizeSoftening = 1 - stableStage * (1 - outlineBand) * 0.18;
    const pScale = particleScaleFromSeed(g.seed) * outlineSizeBoost * interiorSizeSoftening;
    if (maxZ * rateZ + rand > g.one.z && g.one.z > -maxZ * rateZ - rand) {
      // Volumetric fill: push non-outline particles inwards to fill the hollow center of the mesh
      const pullIn = (1.0 - outlinePriority) * g.seed * 1.0;
      const targetOneX = finalOneX * (1.0 - pullIn);
      const targetOneY = (finalOneY + 0.32) * (1.0 - pullIn) - 0.32; // Centered around Y = -0.32
      const targetOneZ = finalOneZ * (1.0 - pullIn);

      positions.push(
        cloudX * (1 - absorbOne) + targetOneX * absorbOne,
        cloudY * (1 - absorbOne) + targetOneY * absorbOne,
        cloudZ * (1 - absorbOne) + targetOneZ * absorbOne
      );
      colors.push(
        Math.min(0.60, (color.r * dustVisibility * finalInteriorShade * depthShade * bodyDim + outlineGlow + centerMist + warmHighlight) * glowLife),
        Math.min(0.24, (color.g * dustVisibility * finalInteriorShade * depthShade * bodyDim + outlineGlow * 0.09 + centerMist * 0.05 + warmHighlight * 0.48) * glowLife),
        Math.min(0.44, (color.b * dustVisibility * finalInteriorShade * depthShade * bodyDim + outlineGlow * 0.22 + centerMist * 0.14 + warmHighlight * 0.38) * glowLife)
      );
      sizes.push(pScale);
    }
    if (maxZ * rateZ + rand * 2 > g.one.z && g.one.z > -maxZ * rateZ - rand * 2) {
      // Volumetric fill: push second pass particles inwards to fill the hollow center of the mesh
      const pullIn = (1.0 - outlinePriority) * g.seed * 1.0;
      const targetTwoX = finalTwoX * (1.0 - pullIn);
      const targetTwoY = (finalTwoY + 0.32) * (1.0 - pullIn) - 0.32;
      const targetTwoZ = finalTwoZ * (1.0 - pullIn);

      positions.push(
        cloudX * (1 - absorbTwo) + targetTwoX * absorbTwo,
        cloudY * (1 - absorbTwo) + targetTwoY * absorbTwo,
        cloudZ * (1 - absorbTwo) + targetTwoZ * absorbTwo
      );
      colors.push(
        Math.min(0.48, (color.r * dustVisibility * 0.66 * finalInteriorShade * depthShade * bodyDim + outlineGlow * 0.74 + centerMist * 0.30 + warmHighlight * 0.70) * glowLife),
        Math.min(0.18, (color.g * dustVisibility * 0.66 * finalInteriorShade * depthShade * bodyDim + outlineGlow * 0.065 + centerMist * 0.035 + warmHighlight * 0.36) * glowLife),
        Math.min(0.36, (color.b * dustVisibility * 0.66 * finalInteriorShade * depthShade * bodyDim + outlineGlow * 0.17 + centerMist * 0.10 + warmHighlight * 0.44) * glowLife)
      );
      sizes.push(pScale * 0.92);
    }
  });
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.setAttribute('color',    new THREE.BufferAttribute(new Float32Array(colors),    3));
  geometry.setAttribute('aSize',    new THREE.BufferAttribute(new Float32Array(sizes),     1));

  // Surface deformation
  const vs = heart.geometry.attributes.position.array;
  const heartbeat = heartBeatAmount();
  for (let i = 0; i < vs.length; i += 3) {
    const v = new THREE.Vector3(originHeart[i], originHeart[i + 1], originHeart[i + 2]);
    const n = simplex.noise4D(
      originHeart[i] * 1.5, originHeart[i + 1] * 1.5, originHeart[i + 2] * 1.5,
      a * 0.0005
    ) + 1;
    v.multiplyScalar(n * 0.08 * heartbeat);
    vs[i] = v.x;  vs[i + 1] = v.y;  vs[i + 2] = v.z;
  }
  heart.geometry.attributes.position.needsUpdate = true;

  if (composer) { composer.render(); } else { renderer.render(scene, camera); }
}

// ─── OBJ Loading & Loop Initialization ─────────────────────────────────────────
new THREE.OBJLoader().load('https://assets.codepen.io/127738/heart_2.obj', obj => {
  heart = obj.children[0];
  heart.geometry.rotateX(-Math.PI * 0.5);
  heart.geometry.scale(0.04, 0.04, 0.04);
  heart.geometry.translate(0, -0.4, 0);
  group.add(heart);
  heart.material = new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0 });
  originHeart = Array.from(heart.geometry.attributes.position.array);
  sampler = new THREE.MeshSurfaceSampler(heart).build();
  init();
  gsap.to(renderer, { toneMappingExposure: 0.82, duration: 3.0, ease: 'power2.inOut', delay: 0.2 });
  renderer.setAnimationLoop(render);
});

// ─── Resize ───────────────────────────────────────────────────────────────────
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (composer) composer.setSize(window.innerWidth, window.innerHeight);
  updateEnergyPointScale();
});
