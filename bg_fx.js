/**
 * StegLab — Subtle Animated Dark-Blue Background Effect
 * Renders drifting micro-particles, faint binary bit sparks, and soft
 * glowing connection lines behind the frosted-glass UI.
 */
(() => {
  const canvas = document.getElementById("bg-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const reducedMotion = window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let rafId = null;
  let particles = [];
  const mouse = { x: -9999, y: -9999, active: false };

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = window.innerWidth;
    height = window.innerHeight;
    canvas.width = Math.floor(width * dpr);
    canvas.height = Math.floor(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const targetCount = Math.min(72, Math.max(30, Math.floor((width * height) / 22000)));
    particles = [];
    for (let i = 0; i < targetCount; i++) {
      const isBit = i % 5 === 0;
      particles.push({
        x: Math.random() * width,
        y: Math.random() * height,
        vx: (Math.random() - 0.5) * 0.34,
        vy: (Math.random() - 0.5) * 0.34 - 0.08,
        r: Math.random() * 1.9 + 0.9,
        alpha: Math.random() * 0.42 + 0.16,
        hue: Math.random() > 0.42 ? "139, 170, 217" : "233, 239, 247",
        isBit,
        bitChar: Math.random() > 0.5 ? "1" : "0",
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  function stepAndDraw(t) {
    ctx.clearRect(0, 0, width, height);

    const linkDist = 135;
    const mouseDist = 165;

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      if (!reducedMotion) {
        p.x += p.vx;
        p.y += p.vy;
        if (p.x < -20) p.x = width + 20;
        if (p.x > width + 20) p.x = -20;
        if (p.y < -20) p.y = height + 20;
        if (p.y > height + 20) p.y = -20;
      }

      // Soft connection lines between nearby particles
      for (let j = i + 1; j < particles.length; j++) {
        const q = particles[j];
        const dx = p.x - q.x;
        const dy = p.y - q.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < linkDist * linkDist) {
          const d = Math.sqrt(d2);
          const opacity = (1 - d / linkDist) * 0.16;
          ctx.strokeStyle = `rgba(139, 170, 217, ${opacity.toFixed(3)})`;
          ctx.lineWidth = 0.8;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(q.x, q.y);
          ctx.stroke();
        }
      }

      // Interactive soft glow line toward mouse cursor
      if (mouse.active) {
        const mdx = p.x - mouse.x;
        const mdy = p.y - mouse.y;
        const md = Math.hypot(mdx, mdy);
        if (md < mouseDist) {
          const opacity = (1 - md / mouseDist) * 0.32;
          ctx.strokeStyle = `rgba(233, 239, 247, ${opacity.toFixed(3)})`;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(mouse.x, mouse.y);
          ctx.stroke();
        }
      }

      const pulse = 0.78 + 0.22 * Math.sin(t * 0.0018 + p.phase);
      const a = p.alpha * pulse;

      if (p.isBit) {
        ctx.font = "600 10px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillStyle = `rgba(${p.hue}, ${(a * 0.65).toFixed(3)})`;
        ctx.fillText(p.bitChar, p.x - 3, p.y + 3);
      } else {
        ctx.fillStyle = `rgba(${p.hue}, ${a.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    if (!reducedMotion) {
      rafId = requestAnimationFrame(stepAndDraw);
    }
  }

  function start() {
    if (rafId !== null) return;
    rafId = requestAnimationFrame(stepAndDraw);
  }

  function stop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
  }

  window.addEventListener("resize", resize);
  window.addEventListener("mousemove", (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.active = true;
  }, { passive: true });
  window.addEventListener("mouseleave", () => {
    mouse.active = false;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      stop();
    } else if (!reducedMotion) {
      start();
    }
  });

  resize();
  if (reducedMotion) {
    stepAndDraw(0);
  } else {
    start();
  }
})();
