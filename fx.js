// Draw a light particle layer behind the transparent 3D scene.
export function createFx(canvas, shell) {
  const ctx = canvas.getContext('2d');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let width = 0, height = 0, particles = [], frame = 0, state = 'idle', active = true;
  const colors = { idle: [91, 220, 235], listening: [75, 188, 255], thinking: [174, 115, 255], speaking: [255, 139, 175] };
  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, innerWidth < 700 ? 1.5 : 2);
    width = innerWidth; height = innerHeight;
    canvas.width = Math.floor(width * ratio); canvas.height = Math.floor(height * ratio);
    canvas.style.width = `${width}px`; canvas.style.height = `${height}px`; ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    const count = width < 700 ? 25 : 60;
    particles = Array.from({ length: count }, () => ({ x: Math.random() * width, y: Math.random() * height, r: Math.random() * 2 + .5, speed: Math.random() * .22 + .08, phase: Math.random() * 6 }));
  }
  function setState(next) { state = next; shell.dataset.state = next; }
  function draw() {
    frame = requestAnimationFrame(draw);
    if (!active || reduced) return;
    ctx.clearRect(0, 0, width, height);
    const [r, g, b] = colors[state] || colors.idle;
    const speed = state === 'thinking' ? 2.4 : state === 'listening' ? 1.5 : .7;
    for (const p of particles) {
      p.y -= p.speed * speed; p.x += Math.sin(p.phase + performance.now() * .0002) * .14;
      if (p.y < -5) { p.y = height + 5; p.x = Math.random() * width; }
      const alpha = .12 + .28 * (0.5 + .5 * Math.sin(p.phase + performance.now() * .001));
      ctx.beginPath(); ctx.fillStyle = `rgba(${r},${g},${b},${alpha})`; ctx.shadowBlur = 12; ctx.shadowColor = `rgb(${r},${g},${b})`; ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.shadowBlur = 0;
    if (state === 'listening') { const radius = 28 + (performance.now() % 1800) / 1800 * 90; ctx.beginPath(); ctx.strokeStyle = `rgba(${r},${g},${b},${1 - (radius - 28) / 90})`; ctx.lineWidth = 1; ctx.arc(width * .4, height * .52, radius, 0, Math.PI * 2); ctx.stroke(); }
  }
  resize(); addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { active = !document.hidden; if (active && !reduced) draw(); else cancelAnimationFrame(frame); });
  if (!reduced) draw();
  return { setState };
}
