import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { loadMixamoAnimation } from './loadMixamoAnimation.js';

// ---- Settings: file names must match the files inside /public ----
const MODEL_URL = '/character.vrm';
const ANIMS = {
  idle: '/animations/idle.fbx',
  waving: '/animations/waving.fbx',
  thinking: '/animations/thinking.fbx',
  happy: '/animations/happy.fbx',
  bashful: '/animations/bashful.fbx',
  talking: '/animations/talking.fbx',
};
const LOOPING = new Set(['idle', 'thinking', 'talking']); // baki gulo ekbar cholbe, tarpor idle e fire jabe
const EXPRESSIONS = { happy: 'happy', bashful: 'relaxed' }; // animation -> face expression

// ---- Scene ----
const canvas = document.getElementById('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0f1a);

const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 20);
camera.position.set(0, 1.35, 3.0);

const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.2, 0);
controls.enablePan = false;
controls.update();

const sun = new THREE.DirectionalLight(0xffffff, Math.PI);
sun.position.set(1, 2, 2);
scene.add(sun, new THREE.AmbientLight(0xffffff, 0.8));

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---- State ----
let vrm = null;
let mixer = null;
const actions = {};
let current = null;
let currentName = null;

// ---- Play an animation with smooth cross-fade ----
function play(name) {
  const next = actions[name];
  if (!next || name === currentName) return;

  next.reset();
  next.setLoop(LOOPING.has(name) ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
  next.clampWhenFinished = true;
  next.play();
  if (current) next.crossFadeFrom(current, 0.4, false);

  current = next;
  currentName = name;

  // face expression
  const em = vrm.expressionManager;
  if (em) {
    ['happy', 'relaxed'].forEach((e) => em.setValue(e, 0));
    if (EXPRESSIONS[name]) em.setValue(EXPRESSIONS[name], 0.7);
  }
}
window.playAnimation = play; // pore AI part theke call korbo

// ---- Auto blink ----
let time = 0;
let nextBlinkAt = 2;
function updateBlink(delta) {
  const em = vrm.expressionManager;
  if (!em) return;
  time += delta;
  if (time >= nextBlinkAt) {
    const p = (time - nextBlinkAt) / 0.15; // 0 -> 1 over 0.15s
    em.setValue('blink', Math.sin(Math.min(p, 1) * Math.PI));
    if (p >= 1) {
      em.setValue('blink', 0);
      nextBlinkAt = time + 2 + Math.random() * 3;
    }
  }
}

// ---- Load character + animations ----
async function init() {
  const status = document.getElementById('status');
  try {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));

    const gltf = await loader.loadAsync(MODEL_URL);
    vrm = gltf.userData.vrm;
    VRMUtils.rotateVRM0(vrm); // VRM 0.x model hole camera r dike ghurabe
    scene.add(vrm.scene);

    mixer = new THREE.AnimationMixer(vrm.scene);
    const names = Object.keys(ANIMS);
    const clips = await Promise.all(names.map((n) => loadMixamoAnimation(ANIMS[n], vrm)));
    names.forEach((n, i) => (actions[n] = mixer.clipAction(clips[i])));

    // one-shot animation shesh hole abar idle
    mixer.addEventListener('finished', () => play('idle'));

    play('idle');
    status.textContent = '';
  } catch (err) {
    console.error(err);
    status.textContent = 'Error: ' + err.message + ' (F12 diye Console dekho)';
  }
}

// ---- Buttons + mouth slider ----
document.querySelectorAll('[data-anim]').forEach((btn) => {
  btn.addEventListener('click', () => play(btn.dataset.anim));
});
document.getElementById('mouth').addEventListener('input', (e) => {
  vrm?.expressionManager?.setValue('aa', parseFloat(e.target.value));
});

// ---- Render loop ----
const clock = new THREE.Clock();
function animate() {
  requestAnimationFrame(animate);
  const delta = clock.getDelta();
  mixer?.update(delta);
  if (vrm) {
    updateBlink(delta);
    updateMouth(delta);
    vrm.update(delta);
  }
  renderer.render(scene, camera);
}
// ---- Kotha bola + mukh nara ----
let speaking = false;
let mouthTime = 0;
const VOWELS = ['aa', 'ih', 'ou', 'ee', 'oh'];

function closeMouth() {
  VOWELS.forEach((v) => vrm?.expressionManager?.setValue(v, 0));
}

function updateMouth(delta) {
  if (!speaking || !vrm?.expressionManager) return;
  mouthTime += delta;
  closeMouth();
  const open = 0.15 + 0.6 * Math.abs(Math.sin(mouthTime * 11));
  const vowel = VOWELS[Math.floor(mouthTime * 6) % VOWELS.length];
  vrm.expressionManager.setValue(vowel, open);
}

function speak(text, lang = 'en-US') {
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = lang;
  const voice = speechSynthesis.getVoices().find((v) => v.lang.startsWith(lang.slice(0, 2)));
  if (voice) u.voice = voice;
  u.onstart = () => { speaking = true; play('talking'); };
  u.onend = u.onerror = () => { speaking = false; closeMouth(); play('idle'); };
  speechSynthesis.speak(u);
}
window.speak = speak;

document.getElementById('speak').addEventListener('click', () => {
  const t = document.getElementById('text').value.trim();
  if (!t) return;
  const isBangla = /[\u0980-\u09FF]/.test(t);   // Bangla akshor thakle bn-BD
  speak(t, isBangla ? 'bn-BD' : 'en-US');
});

init();
animate();