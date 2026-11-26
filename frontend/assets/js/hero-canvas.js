/** Animated "data + fitted curve" background for the hero. Pauses off-screen / hidden, respects reduced motion. */
const mulberry32 = (a) => () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

export function startHeroCanvas(canvas) {
  const ctx = canvas.getContext?.("2d");
  if (!ctx) return () => {};
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  const rand = mulberry32(11);
  const pts = Array.from({ length: 80 }, () => ({ u: rand(), j: (rand() - 0.5) * 2, r: 1 + rand() * 1.8, ph: rand() * 6.28 }));
  let w = 0, h = 0, raf = 0, visible = true;

  const resize = () => {
    const r = canvas.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = r.width; h = r.height; canvas.width = Math.max(1, w * dpr); canvas.height = Math.max(1, h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  const wave = (u, t, k) => Math.sin(u * 6.2 + t * 0.35 + k) * 0.5 + Math.sin(u * 2.4 - t * 0.2 + k * 2) * 0.32;
  const yAt = (u, t, k) => h * (0.58 + wave(u, t, k) * 0.26 - k * 0.025);

  function draw(now) {
    const t = now / 1000;
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1; ctx.strokeStyle = "rgba(96,165,250,.07)";
    for (let x = 0; x <= w; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y <= h; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
    [[0, 2.2, "rgba(59,130,246,.95)"], [1.3, 1.4, "rgba(34,211,238,.45)"], [2.6, 1.2, "rgba(96,165,250,.25)"]].forEach(([k, lw, col]) => {
      ctx.beginPath(); ctx.lineWidth = lw; ctx.strokeStyle = col;
      for (let i = 0; i <= 160; i++) { const u = i / 160, x = u * w, y = yAt(u, t, k); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    });
    pts.forEach((p) => {
      const x = p.u * w, y = yAt(p.u, t, 0) + p.j * h * 0.07 + Math.sin(t * 0.8 + p.ph) * 4;
      ctx.beginPath(); ctx.fillStyle = "rgba(147,197,253,.75)"; ctx.arc(x, y, p.r, 0, 6.2832); ctx.fill();
    });
  }
  const loop = (now) => { if (visible && !document.hidden) draw(now); raf = requestAnimationFrame(loop); };

  resize(); draw(performance.now());
  window.addEventListener("resize", resize);
  let io;
  if ("IntersectionObserver" in window) { io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; }); io.observe(canvas); }
  if (!reduce) raf = requestAnimationFrame(loop);
  return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); io?.disconnect(); };
}
