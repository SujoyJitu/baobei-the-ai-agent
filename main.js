import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { loadMixamoAnimation } from './loadMixamoAnimation.js';
import './style.css';
import './premium.css';
import './editorial.css';
import './reference.css';
import { createFx } from './fx.js';

// ---- Settings: file names must match the files inside /public ----
const MODEL_URL = '/character.vrm';
const ANIMATION_REGISTRY = [
  ...['idle','talking','thinking','waving','happy','bashful','nod','shake','thanks','laugh','surprised','clap','talk2','talk3','lookaround'].map((name) => ({ name, file: `/animations/${name}.fbx`, loop: ['idle','thinking','talking','talk2','talk3'].includes(name), kind: name.startsWith('talk') ? 'talk' : name === 'idle' ? 'idle' : 'gesture' })),
];
const EXPRESSIONS = { happy: 'happy', bashful: 'relaxed' }; // animation -> face expression
const SPEECH_PITCH = 1.15;
const SPEECH_RATE = 1.0;
const VOICE_STORAGE_KEY = 'ai-agent-speech-voice';
const FEMALE_HINTS = /nabanita|tanishaa|aria|jenny|zira|sonia|samantha|hazel|susan|female/i;
const MALE_HINTS = /pradeep|bashkar|david|mark|guy|ryan|male/i;

// ---- Scene ----
const canvas = document.getElementById('c');
const shell = document.querySelector('.app-shell');
const statusChip = document.getElementById('status-chip');
const statusLabel = document.getElementById('status-label');
const thinkingIndicator = document.getElementById('thinking-indicator');
const settingsToggle = document.getElementById('settings-toggle');
const settingsPanel = document.getElementById('settings-panel');
const wakeButton = document.getElementById('wake-button');
const loadProgress = document.getElementById('load-progress');
const loadStep = document.getElementById('load-step');
const agentOrb = document.getElementById('agent-orb');
const activity = document.getElementById('activity');
const caption = document.getElementById('caption');
const themeSelect = document.getElementById('theme-select');
const stopSpeechButton = document.getElementById('stop-speech');
const sleepButton = document.getElementById('sleep-button');
const wakeTitle = document.getElementById('wake-title');
const postureSlider = document.getElementById('posture');
const postureValue = document.getElementById('posture-value');
const fx = createFx(document.getElementById('fx-canvas'), shell);
let isAwake = false;
let audioLevel = 0;

themeSelect.value = localStorage.getItem('maya-theme') || 'cyber';
document.documentElement.dataset.theme = themeSelect.value;
themeSelect.addEventListener('change', () => {
  document.documentElement.dataset.theme = themeSelect.value;
  localStorage.setItem('maya-theme', themeSelect.value);
});
document.getElementById('quality-toggle').disabled = true;
document.querySelector('.quality-setting').title = 'Optional bloom is unavailable in this build.';

function setAgentState(state) {
  const labels = { idle: isAwake ? 'Awake' : 'Idle', listening: 'Listening', thinking: 'Thinking', speaking: 'Speaking' };
  statusChip.dataset.state = state;
  statusLabel.textContent = labels[state] || labels.idle;
  thinkingIndicator.hidden = state !== 'thinking';
  agentOrb.dataset.state = state;
  activity.hidden = !['listening', 'thinking'].includes(state);
  activity.dataset.step = state === 'listening' ? '1' : state === 'thinking' ? '2' : '3';
  fx.setState(state);
  sleepButton.hidden = !isAwake;
  window.MayaStage?.setState(state);
}
window.MayaStage = {
  setState(state) { shell.dataset.state = state; fx.setState(state); },
  setAudioLevel(level) { audioLevel = Math.max(0, Math.min(1, Number(level) || 0)); shell.style.setProperty('--audio-level', audioLevel); },
};

settingsToggle.addEventListener('click', () => {
  const open = settingsPanel.hidden;
  settingsPanel.hidden = !open;
  settingsToggle.setAttribute('aria-expanded', String(open));
  settingsToggle.setAttribute('aria-label', open ? 'Close settings' : 'Open settings');
});
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, window.innerWidth < 700 ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(30, window.innerWidth / window.innerHeight, 0.1, 20);
camera.position.set(0, 1.35, 3.0);

const cameraTarget = new THREE.Vector3(0, 1.2, 0);
camera.position.set(0, 1.2, 3.15);
camera.lookAt(cameraTarget);

const sun = new THREE.DirectionalLight(0xffffff, Math.PI);
sun.position.set(1, 2, 2);
scene.add(sun, new THREE.AmbientLight(0xffffff, 0.8));

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, window.innerWidth < 700 ? 1.5 : 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (vrm) frameCharacter();
});

// ---- State ----
let vrm = null;
let mixer = null;
const actions = {};
let posture = Number(localStorage.getItem('maya-posture'));
if (!Number.isFinite(posture)) posture = 0.85;
posture = Math.max(0, Math.min(1, posture));
postureSlider.value = String(Math.round(posture * 100));
postureValue.textContent = `${postureSlider.value}%`;
let current = null;
let currentName = null;
const postureBoneNames = ['hips','spine','chest','upperChest','neck','head'];
const restPose = new Map();
const poseEuler = new THREE.Euler(0, 0, 0, 'XYZ');
const poseQuat = new THREE.Quaternion();
const gazeQuat = new THREE.Quaternion();
const gazeOffset = new THREE.Quaternion();
const gazeTarget = new THREE.Object3D();
let gazeX = 0, gazeY = 0, targetGazeX = 0, targetGazeY = 0, lastPointerAt = 0;
const gazeScale = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0.25 : 1;
window.addEventListener('pointermove', event => { targetGazeX = (event.clientX / innerWidth * 2 - 1); targetGazeY = (1 - event.clientY / innerHeight * 2); lastPointerAt = performance.now(); });
window.addEventListener('pointerleave', () => { targetGazeX = 0; targetGazeY = 0; lastPointerAt = 0; });

function cacheRestPose() {
  postureBoneNames.forEach(name => {
    const node = vrm.humanoid.getNormalizedBoneNode(name);
    if (node) restPose.set(name, { node, quaternion: node.quaternion.clone(), position: node.position.clone() });
  });
  scene.add(gazeTarget);
  vrm.lookAt?.lookAt?.(gazeTarget);
}

// Correct torso lean and leg offsets after each animation mixer update.
function correctPosture(delta) {
  const strength = posture;
  restPose.forEach((rest, name) => {
    const node = rest.node;
    if (name === 'hips') { node.position.x = rest.position.x; node.position.z = rest.position.z; }
    if (['hips','spine','chest','upperChest','neck'].includes(name)) {
      poseEuler.setFromQuaternion(node.quaternion, 'XYZ');
      poseEuler.x *= 1 - strength;
      poseEuler.y *= 1 - strength;
      poseEuler.z = 0;
      node.quaternion.setFromEuler(poseEuler);
    }
  });
  const now = performance.now();
  if (!lastPointerAt || now - lastPointerAt > 4000) { targetGazeX = 0; targetGazeY = 0; }
  const smoothing = 1 - Math.exp(-delta * 7);
  gazeX += (targetGazeX - gazeX) * smoothing;
  gazeY += (targetGazeY - gazeY) * smoothing;
  const yaw = gazeX * 25 * Math.PI / 180 * gazeScale;
  const pitch = gazeY * 15 * Math.PI / 180 * gazeScale;
  for (const [name, factor] of [['neck', .4], ['head', 1], ['upperChest', .2]]) {
    const rest = restPose.get(name);
    if (!rest) continue;
    gazeOffset.setFromEuler(poseEuler.set(pitch * factor, yaw * factor, 0, 'YXZ'));
    rest.node.quaternion.multiply(gazeOffset);
  }
  // Aim the VRM eye target in front of Maya toward the pointer direction.
  gazeTarget.position.set(gazeX * 2.1, 1.5 + gazeY * 1.5, 4);
  vrm.lookAt?.update?.(delta);
}

// Keep the camera fixed and frame Maya away from the desktop chat panel.
function frameCharacter() {
  if (!vrm) return;
  const desktop = window.innerWidth > 720;
  // Place Maya in her own desktop stage, then center her on narrow screens.
  vrm.scene.position.x = desktop ? -0.52 : 0;
  camera.clearViewOffset();
  camera.position.set(0, 1.35, 3.0);
  cameraTarget.set(0, 1.2, 0);
  camera.lookAt(cameraTarget);
}

// ---- Play an animation with smooth cross-fade ----
function play(name) {
  const next = actions[name];
  if (!next || name === currentName) return;

  next.reset();
  next.setLoop(ANIMATION_REGISTRY.find(item => item.name === name)?.loop ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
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
    frameCharacter();
    cacheRestPose();
    loadProgress.style.width = '20%';
    loadStep.textContent = 'Character loaded, preparing animations';

    mixer = new THREE.AnimationMixer(vrm.scene);
    loadStep.textContent = 'Loading character animations';
    let loaded = 0;
    const results = await Promise.allSettled(ANIMATION_REGISTRY.map(async (item) => {
      const clip = await loadMixamoAnimation(item.file, vrm);
      loaded++;
      loadProgress.style.width = `${20 + loaded / ANIMATION_REGISTRY.length * 80}%`;
      return [item, clip];
    }));
    const availableAnimations = [];
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') { const [item, clip] = result.value; actions[item.name] = mixer.clipAction(clip); availableAnimations.push(item); }
      else console.warn(`Skipping unavailable animation ${ANIMATION_REGISTRY[index].file}`);
    });
    buildAnimationButtons(availableAnimations);

    // one-shot animation shesh hole abar idle
    mixer.addEventListener('finished', () => play('idle'));

    play('idle');
    status.textContent = '';
    shell.classList.add('ready');
    wakeButton.hidden = false;
    loadStep.textContent = 'Ready when you are';
    wakeTitle.textContent = 'Maya is ready';
    loadProgress.style.width = '100%';
  } catch (err) {
    console.error(err);
    status.textContent = 'Could not load Maya. Refresh to try again.';
  }
}

function buildAnimationButtons(items) {
  const container = document.querySelector('.animation-controls');
  container.replaceChildren();
  items.forEach(({ name }) => {
    const button = document.createElement('button'); button.type = 'button'; button.dataset.anim = name;
    button.textContent = name[0].toUpperCase() + name.slice(1); button.addEventListener('click', () => play(name)); container.append(button);
  });
}

// Apply posture strength live without rebuilding animation clips.
postureSlider.addEventListener('input', () => {
  posture = Number(postureSlider.value) / 100;
  postureValue.textContent = `${postureSlider.value}%`;
  localStorage.setItem('maya-posture', String(posture));
});

// ---- Buttons + mouth slider ----
document.getElementById('mouth').addEventListener('input', (e) => {
  vrm?.expressionManager?.setValue('aa', parseFloat(e.target.value));
});

// ---- Render loop ----
const clock = new THREE.Clock();
let animationFrame = 0;
function animate() {
  if (document.hidden) { animationFrame = 0; return; }
  animationFrame = requestAnimationFrame(animate);
  const delta = clock.getDelta();
  mixer?.update(delta);
  if (vrm) {
    correctPosture(delta);
    updateBlink(delta);
    updateMouth(delta);
    vrm.update(delta);
  }
  renderer.render(scene, camera);
}
let listening = false;
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { cancelAnimationFrame(animationFrame); animationFrame = 0; }
  else if (!animationFrame) animate();
});
// ---- Kotha bola + mukh nara ----
let speaking = false;
let mouthTime = 0;
const VOWELS = ['aa', 'ih', 'ou', 'ee', 'oh'];

function closeMouth() {
  VOWELS.forEach((v) => vrm?.expressionManager?.setValue(v, 0));
}

function updateMouth(delta) {
  if (!speaking || !vrm?.expressionManager) { window.MayaStage.setAudioLevel(0); return; }
  mouthTime += delta;
  closeMouth();
  const open = 0.15 + 0.6 * Math.abs(Math.sin(mouthTime * 11));
  window.MayaStage.setAudioLevel(open);
  const vowel = VOWELS[Math.floor(mouthTime * 6) % VOWELS.length];
  vrm.expressionManager.setValue(vowel, open);
}

const voiceSelect = document.getElementById('voice');
const speechMessage = document.getElementById('speech-message');
let availableVoices = [];
let speechRun = 0;

function refreshVoices() {
  availableVoices = speechSynthesis.getVoices();
  const saved = localStorage.getItem(VOICE_STORAGE_KEY);
  voiceSelect.replaceChildren(new Option('Auto (female)', ''));
  availableVoices.forEach((voice) => voiceSelect.add(new Option(`${voice.name} (${voice.lang})`, voice.voiceURI)));
  if (saved && availableVoices.some((v) => v.voiceURI === saved)) voiceSelect.value = saved;
  else {
    const preferred = availableVoices.find((v) => FEMALE_HINTS.test(v.name) && !MALE_HINTS.test(v.name));
    if (preferred) voiceSelect.value = preferred.voiceURI;
  }
}
speechSynthesis.onvoiceschanged = refreshVoices;
refreshVoices();
voiceSelect.addEventListener('change', () => {
  if (voiceSelect.value) localStorage.setItem(VOICE_STORAGE_KEY, voiceSelect.value);
  else localStorage.removeItem(VOICE_STORAGE_KEY);
});

function speak(text, options = {}) {
  const run = ++speechRun;
  speechSynthesis.cancel();
  speaking = false;
  closeMouth();
  speechMessage.textContent = '';
  const isBangla = /[\u0980-\u09FF]/.test(text);
  const lang = options.lang || (isBangla ? 'bn-BD' : 'en-US');
  const matching = availableVoices.filter((v) => v.lang.toLowerCase().startsWith(isBangla ? 'bn' : 'en'));
  if (isBangla && !matching.length) speechMessage.textContent = 'Bengali voice is not available in this browser. Microsoft Edge usually has one.';
  const manual = availableVoices.find((v) => v.voiceURI === voiceSelect.value);
  const voice = (manual && matching.includes(manual) ? manual : null)
    || matching.find((v) => FEMALE_HINTS.test(v.name) && !MALE_HINTS.test(v.name))
    || matching.find((v) => !MALE_HINTS.test(v.name))
    || null;
  const sentences = text.match(/[^.!?。！？]+[.!?。！？]*/g)?.map((s) => s.trim()).filter(Boolean) || [text];
  let index = 0;
  const finish = () => {
    if (run !== speechRun) return;
    speaking = false; stopSpeechButton.hidden = true; caption.textContent = ''; closeMouth(); setAgentState('idle'); play('idle'); options.onEnd?.();
  };
  const next = () => {
    if (run !== speechRun) return;
    if (index >= sentences.length) return finish();
    const utterance = new SpeechSynthesisUtterance(sentences[index++]);
    utterance.lang = voice?.lang || lang;
    utterance.pitch = options.pitch ?? SPEECH_PITCH;
    utterance.rate = options.rate ?? SPEECH_RATE;
    if (voice) utterance.voice = voice;
    const captionText = sentences[index - 1];
    caption.textContent = captionText;
    utterance.onboundary = (event) => {
      if (event.name === 'word') caption.innerHTML = `${escapeHTML(captionText.slice(0, event.charIndex))}<mark>${escapeHTML(captionText.slice(event.charIndex, event.charIndex + (event.charLength || 1)))}</mark>${escapeHTML(captionText.slice(event.charIndex + (event.charLength || 1)))}`;
    };
    utterance.onstart = () => { if (run === speechRun) { speaking = true; stopSpeechButton.hidden = false; setAgentState('speaking'); play('talking'); } };
    utterance.onend = next;
    utterance.onerror = (event) => { if (event.error !== 'canceled' && event.error !== 'interrupted') finish(); else finish(); };
    speechSynthesis.speak(utterance);
  };
  if (sentences.length) next(); else finish();
}
window.speak = speak;

const textInput = document.getElementById('text');
const sendButton = document.getElementById('speak');
const chatLog = document.getElementById('chat-log');
const micButton = document.getElementById('mic');
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let waiting = false;
const history = [];

async function askAI(userText) {
  const clean = userText.trim();
  if (!clean || waiting) return;
  waiting = true; textInput.disabled = true; sendButton.disabled = true;
  setAgentState('thinking'); speechMessage.textContent = '';
  history.push({ role: 'user', content: clean });
  const messages = history.slice(-10);
  play('thinking');
  addMessage('user', clean);
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    let response;
    try { response = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages }), signal: controller.signal }); }
    finally { clearTimeout(timeout); }
    const data = await response.json();
    if (response.status === 429) { showError('Maya is taking a short break. Please try again in a minute.'); return; }
    if (response.status === 403) { showError('Maya could not access the AI service. Check the server API key and permissions.'); return; }
    if (response.status >= 500) { showError('Maya’s service is temporarily unavailable. Please try again shortly.'); return; }
    if (!response.ok) { showError('Maya could not process that message. Please try again.'); return; }
    const reply = data.reply || 'Sorry, something went wrong.';
    document.getElementById('suggestions').hidden = true;
    history.push({ role: 'assistant', content: reply });
    while (history.length > 10) history.shift();
    addMessage('maya', reply);
    if (data.emotion === 'happy') play('happy');
    else if (data.emotion === 'bashful') play('bashful');
    const emotion = data.emotion;
    speak(reply, { onEnd: () => {
      if (emotion !== 'neutral') play(emotion);
      else play('idle');
      if (emotion !== 'happy' && emotion !== 'bashful') {
        vrm?.expressionManager?.setValue('happy', 0); vrm?.expressionManager?.setValue('relaxed', 0);
      }
      waiting = false; textInput.disabled = false; sendButton.disabled = false;
    } });
  } catch {
    showError('Could not connect to Maya. Check your connection and try again.');
  }
}
function addMessage(who, text) {
  const bubble = document.createElement('div');
  bubble.className = `chat-bubble ${who}`;
  bubble.append(document.createTextNode(text));
  chatLog.append(bubble);
  chatLog.scrollTop = chatLog.scrollHeight;
}
function escapeHTML(text) { return text.replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c])); }
function showError(message) {
  speechMessage.textContent = message;
  setAgentState('idle'); play('idle'); waiting = false;
  textInput.disabled = false; sendButton.disabled = false;
}
sendButton.addEventListener('click', () => { const t = textInput.value; textInput.value = ''; if (t.trim()) document.getElementById('suggestions').hidden = true; askAI(t); });
document.querySelectorAll('.suggestions button').forEach(button => button.addEventListener('click', () => { textInput.value = button.textContent; sendButton.click(); }));
textInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); sendButton.click(); } });

if (!Recognition) {
  micButton.hidden = true;
  document.getElementById('mic-note').textContent = 'Use Chrome or Edge';
} else {
  recognition = new Recognition(); recognition.continuous = false; recognition.interimResults = true;
  recognition.onresult = event => {
    let interim = ''; let final = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      if (event.results[i].isFinal) final += event.results[i][0].transcript; else interim += event.results[i][0].transcript;
    }
    if (interim) textInput.value = interim;
    if (final.trim()) { textInput.value = final.trim(); listening = false; micButton.classList.remove('listening'); sendButton.click(); }
  };
  recognition.onerror = event => { listening = false; micButton.classList.remove('listening'); setAgentState('idle'); speechMessage.textContent = event.error === 'not-allowed' ? 'Microphone permission was denied.' : event.error === 'no-speech' ? 'No speech heard. Try again.' : 'Voice input failed. Try again.'; };
  recognition.onend = () => { listening = false; micButton.classList.remove('listening'); if (!waiting && !speaking) setAgentState('idle'); };
  micButton.addEventListener('click', () => {
    if (speaking || speechSynthesis.speaking) { speechSynthesis.cancel(); speaking = false; closeMouth(); speechRun++; waiting = false; textInput.disabled = false; sendButton.disabled = false; play('idle'); }
    if (listening) { recognition.stop(); setAgentState('idle'); return; }
    // Microphone access requires HTTPS or localhost.
    recognition.lang = document.getElementById('mic-language').value;
    try { recognition.start(); listening = true; micButton.classList.add('listening'); setAgentState('listening'); }
    catch { chatLog.textContent = 'Voice input could not start. Try again.'; }
  });
}
function cancelSpeech() { speechSynthesis.cancel(); speechRun++; speaking = false; listening = false; try { recognition?.stop(); } catch {} closeMouth(); caption.textContent = ''; setAgentState('idle'); play('idle'); waiting = false; textInput.disabled = false; sendButton.disabled = false; }
stopSpeechButton.addEventListener('click', cancelSpeech);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { cancelSpeech(); return; }
  if (event.key === '/' && document.activeElement !== textInput) { event.preventDefault(); textInput.focus(); }
  if (event.code === 'Space' && document.activeElement !== textInput && !event.repeat) { event.preventDefault(); if (!listening) micButton.click(); }
});
document.addEventListener('keyup', (event) => { if (event.code === 'Space' && listening) { event.preventDefault(); recognition?.stop(); } });
wakeButton.addEventListener('click', () => {
  shell.classList.add('awake');
  isAwake = true;
  setAgentState('idle');
  const card = document.getElementById('loading-screen');
  card.classList.add('leaving');
  setTimeout(() => { card.hidden = true; card.classList.remove('leaving'); }, 360);
  play('waving');
  const greeting = /[\u0980-\u09FF]/.test(navigator.language) ? 'হ্যালো, আমি মায়া। তোমার কীভাবে সাহায্য করতে পারি?' : 'Hi, I’m Maya. What can I help you with today?';
  addMessage('maya', greeting);
  speak(greeting);
});
sleepButton.addEventListener('click', () => {
  cancelSpeech();
  isAwake = false;
  shell.classList.remove('awake');
  setAgentState('idle');
  const card = document.getElementById('loading-screen');
  card.hidden = false;
  card.classList.remove('leaving');
  wakeButton.hidden = false;
  wakeTitle.textContent = 'Maya is ready';
  loadStep.textContent = 'Ready when you are';
});
init();
animate();
