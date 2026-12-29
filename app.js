/**
 * StegLab — UI Controller
 */
(() => {
  const {
    ENCRYPTION_OVERHEAD,
    calculateCapacityBytes,
    encode,
    decode,
    inspectHeader,
    buildDiffMap,
    buildBitPlane,
    formatBytes,
  } = globalThis.StegEngine;

  const textEncoder = new TextEncoder();

  const state = {
    payloadMode: "text",
    lsbDepth: 1,
    coverImageData: null,
    coverFilename: "cover",
    stegoImageData: null,
    secretFileBytes: null,
    secretFileName: "",
    decodeImageData: null,
    extractedFile: null,
    inspectorPrimary: null,
    inspectorCompareOrig: null,
    inspectorChannel: "all",
  };

  // Elements
  const $ = (id) => document.getElementById(id);

  // Toast
  let toastTimer = null;
  function showToast(message) {
    const el = $("toast");
    el.textContent = message;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  // Reliable clipboard helper (works on HTTPS, localhost, and file:// URLs)
  async function copyToClipboard(text, btn, successMsg) {
    if (!text) return false;
    let copied = false;

    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied) {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.top = "-9999px";
      ta.style.left = "-9999px";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      ta.setSelectionRange(0, text.length);
      try {
        copied = document.execCommand("copy");
      } catch {
        copied = false;
      }
      document.body.removeChild(ta);
    }

    if (copied) {
      if (btn) {
        const orig = btn.dataset.origLabel || btn.textContent;
        btn.dataset.origLabel = orig;
        btn.textContent = "Copied!";
        clearTimeout(btn._copyTimer);
        btn._copyTimer = setTimeout(() => {
          btn.textContent = orig;
        }, 1800);
      }
      showToast(successMsg);
    } else {
      showToast("Copy blocked by browser — press Ctrl/Cmd+C");
    }
    return copied;
  }

  // Mode Switcher (Image vs Text) & Sub-tabs
  const TAB_ORDER = ["encode", "decode", "inspector"];
  let lastImageTab = "encode";
  const imageTabsEl = $("image-tabs");
  const tabIndicatorEl = imageTabsEl ? imageTabsEl.querySelector(".tab-indicator") : null;

  function updateTabIndicator(skipTransition = false) {
    if (!imageTabsEl || !tabIndicatorEl || imageTabsEl.classList.contains("hidden")) return;
    const activeBtn = imageTabsEl.querySelector(".tab-btn.active");
    if (!activeBtn) return;

    const { offsetLeft, offsetTop, offsetWidth, offsetHeight } = activeBtn;
    if (offsetWidth === 0) return;

    if (skipTransition) {
      tabIndicatorEl.classList.add("no-transition");
    }
    tabIndicatorEl.style.width = `${offsetWidth}px`;
    tabIndicatorEl.style.height = `${offsetHeight}px`;
    tabIndicatorEl.style.transform = `translate3d(${offsetLeft}px, ${offsetTop}px, 0)`;
    imageTabsEl.classList.add("has-indicator");

    if (skipTransition) {
      // Force reflow before re-enabling transitions so next click animates smoothly
      void tabIndicatorEl.offsetWidth;
      tabIndicatorEl.classList.remove("no-transition");
    }
  }

  const TAB_ANIM_CLASSES = [
    "is-leaving",
    "slide-in-right",
    "slide-in-left",
    "slide-out-left",
    "slide-out-right",
  ];
  const prefersReducedMotion = window.matchMedia
    ? window.matchMedia("(prefers-reduced-motion: reduce)")
    : { matches: false };
  let tabCleanupTimer = null;

  function clearTabAnimations() {
    clearTimeout(tabCleanupTimer);
    tabCleanupTimer = null;
    document.querySelectorAll(".tab-panel").forEach((panel) => {
      panel.classList.remove(...TAB_ANIM_CLASSES);
    });
  }

  function switchMode(mode) {
    const isText = mode === "text";
    document.querySelectorAll(".mode-btn").forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    if (imageTabsEl) imageTabsEl.classList.toggle("hidden", isText);

    if (isText) {
      clearTabAnimations();
      document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("active", panel.id === "tab-text");
      });
    } else {
      switchTab(lastImageTab, { skipSlide: true });
    }
  }

  function switchTab(tabName, options = {}) {
    if (tabName === "text") {
      switchMode("text");
      return;
    }
    const prevTab = lastImageTab;
    const wasHidden = imageTabsEl ? imageTabsEl.classList.contains("hidden") : false;
    lastImageTab = tabName;

    document.querySelectorAll(".mode-btn").forEach((btn) => {
      const active = btn.dataset.mode === "image";
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
    if (imageTabsEl) imageTabsEl.classList.remove("hidden");

    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });

    const prevIndex = TAB_ORDER.indexOf(prevTab);
    const nextIndex = TAB_ORDER.indexOf(tabName);
    const shouldSlide =
      !options.skipSlide &&
      !wasHidden &&
      !prefersReducedMotion.matches &&
      prevIndex !== -1 &&
      nextIndex !== -1 &&
      prevIndex !== nextIndex;

    const outgoingPanel = shouldSlide ? $(`tab-${prevTab}`) : null;
    const incomingPanel = $(`tab-${tabName}`);

    clearTabAnimations();

    if (shouldSlide && outgoingPanel && incomingPanel) {
      const movingForward = nextIndex > prevIndex;
      const inClass = movingForward ? "slide-in-right" : "slide-in-left";
      const outClass = movingForward ? "slide-out-left" : "slide-out-right";

      document.querySelectorAll(".tab-panel").forEach((panel) => {
        if (panel === incomingPanel) {
          panel.classList.add("active");
        } else if (panel === outgoingPanel) {
          panel.classList.remove("active");
          panel.classList.add("is-leaving");
        } else {
          panel.classList.remove("active");
        }
      });

      // Restart both animations in sync for a smooth cross-slide
      void incomingPanel.offsetWidth;
      outgoingPanel.classList.add(outClass);
      incomingPanel.classList.add(inClass);

      tabCleanupTimer = setTimeout(() => {
        outgoingPanel.classList.remove("is-leaving", outClass);
        incomingPanel.classList.remove(inClass);
        tabCleanupTimer = null;
      }, 480);
    } else {
      document.querySelectorAll(".tab-panel").forEach((panel) => {
        panel.classList.toggle("active", panel.id === `tab-${tabName}`);
      });
    }

    updateTabIndicator(wasHidden || options.skipSlide);
  }

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchMode(btn.dataset.mode));
  });

  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Position sliding tab indicator on load, font load, and resize
  requestAnimationFrame(() => updateTabIndicator(true));
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => updateTabIndicator(true));
  }
  window.addEventListener("resize", () => updateTabIndicator(true));

  // Password visibility toggles
  document.querySelectorAll(".toggle-pw").forEach((btn) => {
    btn.addEventListener("click", () => {
      const input = $(btn.dataset.target);
      const isHidden = input.type === "password";
      input.type = isHidden ? "text" : "password";
      btn.textContent = isHidden ? "Hide" : "Show";
    });
  });

  // Helper: render ImageData to a canvas element
  function drawImageData(canvas, imageData) {
    canvas.width = imageData.width;
    canvas.height = imageData.height;
    const ctx = canvas.getContext("2d");
    ctx.putImageData(imageData, 0, 0);
  }

  // Helper: load image file into non-premultiplied RGBA ImageData (flattening alpha < 255 if needed)
  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type.startsWith("image/")) {
        reject(new Error("Please choose a valid image file (PNG, JPEG, WebP)."));
        return;
      }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement("canvas");
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext("2d", { willReadFrequently: true });
          ctx.drawImage(img, 0, 0);
          const raw = ctx.getImageData(0, 0, canvas.width, canvas.height);

          let hadTransparency = false;
          for (let i = 3; i < raw.data.length; i += 4) {
            if (raw.data[i] < 255) {
              hadTransparency = true;
              break;
            }
          }

          let finalData = raw;
          if (hadTransparency) {
            ctx.fillStyle = "#ffffff";
            ctx.fillRect(0, 0, canvas.width, canvas.height);
            ctx.drawImage(img, 0, 0);
            finalData = ctx.getImageData(0, 0, canvas.width, canvas.height);
            for (let i = 3; i < finalData.data.length; i += 4) {
              finalData.data[i] = 255;
            }
          }

          resolve({
            imageData: finalData,
            hadTransparency,
            filename: file.name,
            fileSize: file.size,
          });
        } catch (err) {
          reject(err);
        } finally {
          URL.revokeObjectURL(url);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error("Could not decode that image file."));
      };
      img.src = url;
    });
  }

  // Generate a unique procedural sample cover image (640x400) every click
  let lastSampleSceneIdx = -1;

  function makeSampleRng() {
    let seed = (Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0;
    if (globalThis.crypto && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      seed = (seed ^ buf[0]) >>> 0;
    }
    return () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function pick(rand, arr) {
    return arr[Math.floor(rand() * arr.length)];
  }

  function generateSampleImage() {
    const w = 640;
    const h = 400;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    const rand = makeSampleRng();

    const scenes = [
      {
        slug: "mountains",
        label: "Mountain Peaks",
        draw() {
          const palette = pick(rand, [
            { sky: ["#080d18", "#23407a", "#8baad9"], disc: ["#f0f4fa", "rgba(164, 192, 232, 0.35)"], ridges: ["#243d6b", "#17294a", "#0b1426"] },
            { sky: ["#1f1235", "#6d2f6e", "#f48c72"], disc: ["#fff2cc", "rgba(255, 168, 118, 0.4)"], ridges: ["#48234a", "#2b1530", "#140917"] },
            { sky: ["#091a24", "#124559", "#598392"], disc: ["#f8f3d4", "rgba(195, 224, 212, 0.34)"], ridges: ["#1a3f4f", "#102833", "#07141a"] },
            { sky: ["#161229", "#3c2a6b", "#9b72cf"], disc: ["#fceaff", "rgba(206, 159, 252, 0.36)"], ridges: ["#342354", "#211638", "#0e081a"] },
            { sky: ["#1f130d", "#8c3b20", "#f2a65a"], disc: ["#fff5d6", "rgba(255, 204, 128, 0.45)"], ridges: ["#5c2918", "#3b180e", "#1c0b06"] },
          ]);
          const sky = ctx.createLinearGradient(0, 0, rand() * w, h);
          sky.addColorStop(0, palette.sky[0]);
          sky.addColorStop(0.52, palette.sky[1]);
          sky.addColorStop(1, palette.sky[2]);
          ctx.fillStyle = sky;
          ctx.fillRect(0, 0, w, h);

          const starCount = 45 + Math.floor(rand() * 55);
          for (let i = 0; i < starCount; i++) {
            const sx = rand() * w;
            const sy = rand() * h * 0.56;
            const r = rand() > 0.8 ? 1.8 : 0.9 + rand() * 0.7;
            ctx.fillStyle = `rgba(255, 255, 255, ${(0.25 + rand() * 0.6).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(sx, sy, r, 0, Math.PI * 2);
            ctx.fill();
          }

          const dx = 90 + rand() * (w - 180);
          const dy = 65 + rand() * 95;
          const glow = ctx.createRadialGradient(dx, dy, 8, dx, dy, 125);
          glow.addColorStop(0, palette.disc[0]);
          glow.addColorStop(0.28, palette.disc[1]);
          glow.addColorStop(1, "rgba(0, 0, 0, 0)");
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(dx, dy, 125, 0, Math.PI * 2);
          ctx.fill();

          palette.ridges.forEach((color, idx) => {
            const base = 225 + idx * 45;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(0, h);
            const steps = 6 + Math.floor(rand() * 4);
            for (let s = 0; s <= steps; s++) {
              const px = (w / steps) * s;
              const py = base + (rand() - 0.5) * (88 - idx * 14);
              ctx.lineTo(px, py);
            }
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fill();
          });
        },
      },
      {
        slug: "aurora",
        label: "Aurora Borealis",
        draw() {
          const palette = pick(rand, [
            { sky: ["#040914", "#0a1c36"], ribbons: ["rgba(52, 211, 153, 0.34)", "rgba(56, 189, 248, 0.28)", "rgba(167, 139, 250, 0.2)"] },
            { sky: ["#070614", "#181038"], ribbons: ["rgba(192, 132, 252, 0.32)", "rgba(45, 212, 191, 0.28)", "rgba(244, 114, 182, 0.2)"] },
            { sky: ["#050d16", "#0d283b"], ribbons: ["rgba(110, 231, 183, 0.34)", "rgba(125, 211, 252, 0.26)", "rgba(34, 211, 238, 0.24)"] },
          ]);
          const sky = ctx.createLinearGradient(0, 0, 0, h);
          sky.addColorStop(0, palette.sky[0]);
          sky.addColorStop(1, palette.sky[1]);
          ctx.fillStyle = sky;
          ctx.fillRect(0, 0, w, h);

          for (let i = 0; i < 90; i++) {
            ctx.fillStyle = `rgba(255, 255, 255, ${(0.2 + rand() * 0.7).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(rand() * w, rand() * h * 0.65, 0.6 + rand() * 1.4, 0, Math.PI * 2);
            ctx.fill();
          }

          palette.ribbons.forEach((color, idx) => {
            const phase = rand() * Math.PI * 2;
            const yBase = 105 + idx * 32 + (rand() - 0.5) * 20;
            const amp = 26 + rand() * 32;
            const freq = 0.008 + rand() * 0.006;
            const grad = ctx.createLinearGradient(0, yBase - 65, 0, yBase + 95);
            grad.addColorStop(0, "rgba(0,0,0,0)");
            grad.addColorStop(0.5, color);
            grad.addColorStop(1, "rgba(0,0,0,0)");
            ctx.fillStyle = grad;
            ctx.beginPath();
            ctx.moveTo(0, yBase - 55);
            for (let x = 0; x <= w; x += 8) {
              ctx.lineTo(x, yBase + Math.sin(x * freq + phase) * amp - 45);
            }
            for (let x = w; x >= 0; x -= 8) {
              ctx.lineTo(x, yBase + Math.sin(x * freq + phase) * amp + 65);
            }
            ctx.closePath();
            ctx.fill();
          });

          // Distant hills silhouette
          ctx.fillStyle = "#060c14";
          ctx.beginPath();
          ctx.moveTo(0, h);
          for (let x = 0; x <= w; x += 24) {
            ctx.lineTo(x, 315 + Math.sin(x * 0.012 + rand() * 0.2) * 22 + (rand() - 0.5) * 14);
          }
          ctx.lineTo(w, h);
          ctx.closePath();
          ctx.fill();
        },
      },
      {
        slug: "ocean",
        label: "Ocean Horizon",
        draw() {
          const palette = pick(rand, [
            { sky: ["#162447", "#3f659d", "#dce6f5"], sea: ["#0d1e3b", "#193866", "#2c5b94"], sun: "#fff9ec" },
            { sky: ["#2b193d", "#c8553d", "#ffd27d"], sea: ["#14142b", "#2a2b52", "#474a7a"], sun: "#fff2c6" },
            { sky: ["#0b2545", "#134074", "#8da9c4"], sea: ["#081c2e", "#10324f", "#1e5178"], sun: "#eef6ff" },
            { sky: ["#1c1b3a", "#5f4b8b", "#f7a8b8"], sea: ["#0f1229", "#1e2347", "#3c4175"], sun: "#fff5f7" },
          ]);
          const horizon = 195 + Math.floor((rand() - 0.5) * 45);
          const sky = ctx.createLinearGradient(0, 0, 0, horizon);
          sky.addColorStop(0, palette.sky[0]);
          sky.addColorStop(0.62, palette.sky[1]);
          sky.addColorStop(1, palette.sky[2]);
          ctx.fillStyle = sky;
          ctx.fillRect(0, 0, w, horizon);

          const sunX = 120 + rand() * (w - 240);
          const sunR = 32 + rand() * 24;
          ctx.fillStyle = palette.sun;
          ctx.beginPath();
          ctx.arc(sunX, horizon - sunR * 0.25, sunR, 0, Math.PI * 2);
          ctx.fill();

          const sea = ctx.createLinearGradient(0, horizon, 0, h);
          sea.addColorStop(0, palette.sea[2]);
          sea.addColorStop(0.45, palette.sea[1]);
          sea.addColorStop(1, palette.sea[0]);
          ctx.fillStyle = sea;
          ctx.fillRect(0, horizon, w, h - horizon);

          // Shimmering water reflections
          for (let y = horizon + 4; y < h; y += 5) {
            const t = (y - horizon) / (h - horizon);
            const spread = 24 + t * 110;
            const segW = spread * (0.4 + rand() * 0.9);
            const segX = sunX - segW / 2 + (rand() - 0.5) * spread * 0.45;
            ctx.fillStyle = `rgba(255, 248, 232, ${(0.38 * (1 - t * 0.7) * (0.5 + rand() * 0.5)).toFixed(2)})`;
            ctx.fillRect(segX, y, segW, 2 + rand() * 1.5);
          }

          // Subtle wave lines
          ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
          for (let i = 0; i < 24; i++) {
            const wy = horizon + 10 + rand() * (h - horizon - 14);
            const wx = rand() * w;
            ctx.beginPath();
            ctx.moveTo(wx, wy);
            ctx.lineTo(wx + 25 + rand() * 75, wy);
            ctx.stroke();
          }
        },
      },
      {
        slug: "desert",
        label: "Desert Dunes",
        draw() {
          const palette = pick(rand, [
            { sky: ["#1a1423", "#683b58", "#f4a261"], sun: "#ffefd5", dunes: ["#c26d42", "#9e4d30", "#6e311f", "#3d1a11"] },
            { sky: ["#101c36", "#395b8c", "#d9c2a3"], sun: "#fffaf0", dunes: ["#b5946d", "#8f6f4c", "#634b33", "#36271b"] },
            { sky: ["#1e0f2f", "#733459", "#f28482"], sun: "#ffe8d6", dunes: ["#b56576", "#83465a", "#562c3e", "#2d1623"] },
          ]);
          const sky = ctx.createLinearGradient(0, 0, 0, h * 0.65);
          sky.addColorStop(0, palette.sky[0]);
          sky.addColorStop(0.6, palette.sky[1]);
          sky.addColorStop(1, palette.sky[2]);
          ctx.fillStyle = sky;
          ctx.fillRect(0, 0, w, h);

          const sunX = 110 + rand() * (w - 220);
          const sunY = 85 + rand() * 95;
          const sunGlow = ctx.createRadialGradient(sunX, sunY, 10, sunX, sunY, 130);
          sunGlow.addColorStop(0, palette.sun);
          sunGlow.addColorStop(0.35, "rgba(255, 210, 160, 0.3)");
          sunGlow.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = sunGlow;
          ctx.beginPath();
          ctx.arc(sunX, sunY, 130, 0, Math.PI * 2);
          ctx.fill();

          palette.dunes.forEach((color, idx) => {
            const y0 = 195 + idx * 44;
            const c1x = w * (0.2 + rand() * 0.2);
            const c1y = y0 - 50 + rand() * 90;
            const c2x = w * (0.6 + rand() * 0.2);
            const c2y = y0 - 50 + rand() * 90;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.moveTo(0, h);
            ctx.lineTo(0, y0 + (rand() - 0.5) * 28);
            ctx.bezierCurveTo(c1x, c1y, c2x, c2y, w, y0 + (rand() - 0.5) * 32);
            ctx.lineTo(w, h);
            ctx.closePath();
            ctx.fill();
          });
        },
      },
      {
        slug: "abstract",
        label: "Abstract Bokeh",
        draw() {
          const palette = pick(rand, [
            { bg: ["#080d18", "#23407a"], orbs: ["#8baad9", "#dce6f5", "#4c72b0", "#6ea8fe"] },
            { bg: ["#0b1320", "#1b4332"], orbs: ["#52b788", "#95d5b2", "#2d6a4f", "#74c69d"] },
            { bg: ["#140b24", "#462255"], orbs: ["#c77dff", "#ff9ebb", "#7b2cbf", "#a0c4ff"] },
            { bg: ["#1b120e", "#5e3023"], orbs: ["#f4a261", "#e9c46a", "#e76f51", "#ffd6a5"] },
            { bg: ["#071724", "#155e75"], orbs: ["#38bdf8", "#67e8f9", "#818cf8", "#e0f2fe"] },
          ]);
          const angle = rand() * Math.PI * 2;
          const grad = ctx.createLinearGradient(
            w / 2 + Math.cos(angle) * w,
            h / 2 + Math.sin(angle) * h,
            w / 2 - Math.cos(angle) * w,
            h / 2 - Math.sin(angle) * h
          );
          grad.addColorStop(0, palette.bg[0]);
          grad.addColorStop(1, palette.bg[1]);
          ctx.fillStyle = grad;
          ctx.fillRect(0, 0, w, h);

          // Overlapping soft translucent circles
          const count = 14 + Math.floor(rand() * 14);
          for (let i = 0; i < count; i++) {
            const ox = rand() * w;
            const oy = rand() * h;
            const or = 28 + rand() * 115;
            const color = pick(rand, palette.orbs);
            ctx.globalAlpha = 0.08 + rand() * 0.16;
            ctx.fillStyle = color;
            ctx.beginPath();
            ctx.arc(ox, oy, or, 0, Math.PI * 2);
            ctx.fill();
          }

          // Crisp minimalist rings
          ctx.globalAlpha = 0.28;
          ctx.lineWidth = 1.5;
          for (let i = 0; i < 4; i++) {
            ctx.strokeStyle = pick(rand, palette.orbs);
            ctx.beginPath();
            ctx.arc(80 + rand() * (w - 160), 60 + rand() * (h - 120), 28 + rand() * 75, 0, Math.PI * 2);
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
        },
      },
      {
        slug: "skyline",
        label: "Night Skyline",
        draw() {
          const palette = pick(rand, [
            { sky: ["#070b18", "#1d3557", "#457b9d"], b1: "#14213d", b2: "#0b132b", win: "#ffd166" },
            { sky: ["#120c1f", "#3d2c5e", "#b56576"], b1: "#241938", b2: "#130d1f", win: "#ffe5a5" },
            { sky: ["#08161a", "#173c46", "#3e7c85"], b1: "#0f2930", b2: "#071418", win: "#fef08a" },
          ]);
          const sky = ctx.createLinearGradient(0, 0, 0, h * 0.8);
          sky.addColorStop(0, palette.sky[0]);
          sky.addColorStop(0.55, palette.sky[1]);
          sky.addColorStop(1, palette.sky[2]);
          ctx.fillStyle = sky;
          ctx.fillRect(0, 0, w, h);

          for (let i = 0; i < 55; i++) {
            ctx.fillStyle = `rgba(255,255,255,${(0.2 + rand() * 0.65).toFixed(2)})`;
            ctx.beginPath();
            ctx.arc(rand() * w, rand() * h * 0.48, 0.8 + rand() * 1.1, 0, Math.PI * 2);
            ctx.fill();
          }

          const moonX = 90 + rand() * (w - 180);
          const moonY = 60 + rand() * 75;
          ctx.fillStyle = "rgba(255, 248, 224, 0.9)";
          ctx.beginPath();
          ctx.arc(moonX, moonY, 22 + rand() * 14, 0, Math.PI * 2);
          ctx.fill();

          const drawBuildings = (color, maxH, minH, withWindows) => {
            let bx = 0;
            while (bx < w) {
              const bw = 28 + Math.floor(rand() * 48);
              const bh = minH + Math.floor(rand() * (maxH - minH));
              ctx.fillStyle = color;
              ctx.fillRect(bx, h - bh, bw - 3, bh);
              if (withWindows) {
                for (let wy = h - bh + 12; wy < h - 18; wy += 14) {
                  for (let wx = bx + 6; wx < bx + bw - 11; wx += 10) {
                    if (rand() > 0.58) {
                      ctx.fillStyle = palette.win;
                      ctx.globalAlpha = 0.35 + rand() * 0.5;
                      ctx.fillRect(wx, wy, 4, 6);
                    }
                  }
                }
                ctx.globalAlpha = 1;
              }
              bx += bw;
            }
          };

          drawBuildings(palette.b1, 235, 110, false);
          drawBuildings(palette.b2, 185, 75, true);
        },
      },
    ];

    // Pick a different scene every click
    let idx = Math.floor(rand() * scenes.length);
    if (idx === lastSampleSceneIdx) {
      idx = (idx + 1 + Math.floor(rand() * (scenes.length - 1))) % scenes.length;
    }
    lastSampleSceneIdx = idx;

    const chosen = scenes[idx];
    chosen.draw();

    // Subtle film-like grain with fresh random noise so every image behaves like a realistic photo
    const imgData = ctx.getImageData(0, 0, w, h);
    for (let i = 0; i < imgData.data.length; i += 4) {
      const n = Math.floor((rand() - 0.5) * 10);
      imgData.data[i] = Math.max(0, Math.min(255, imgData.data[i] + n));
      imgData.data[i + 1] = Math.max(0, Math.min(255, imgData.data[i + 1] + n));
      imgData.data[i + 2] = Math.max(0, Math.min(255, imgData.data[i + 2] + n));
      imgData.data[i + 3] = 255;
    }

    const id = String(1000 + Math.floor(rand() * 9000));
    return {
      imageData: imgData,
      label: chosen.label,
      filename: `sample-${chosen.slug}-${id}.png`,
    };
  }

  // Drag-and-drop binder
  function bindDropzone(zone, input, onFile) {
    zone.addEventListener("click", () => input.click());
    zone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        input.click();
      }
    });
    input.addEventListener("change", () => {
      if (input.files && input.files[0]) {
        onFile(input.files[0]);
        input.value = "";
      }
    });
    ["dragenter", "dragover"].forEach((evt) => {
      zone.addEventListener(evt, (e) => {
        e.preventDefault();
        zone.classList.add("dragover");
      });
    });
    ["dragleave", "drop"].forEach((evt) => {
      zone.addEventListener(evt, (e) => {
        e.preventDefault();
        zone.classList.remove("dragover");
      });
    });
    zone.addEventListener("drop", (e) => {
      const file = e.dataTransfer && e.dataTransfer.files[0];
      if (file) onFile(file);
    });
  }

  // Estimate payload bytes currently queued
  function getPlannedPayloadBytes() {
    let baseBytes = 0;
    if (state.payloadMode === "text") {
      baseBytes = textEncoder.encode($("secret-text").value).length;
    } else if (state.secretFileBytes) {
      const nameBytes = textEncoder.encode(state.secretFileName || "secret.bin").length;
      baseBytes = 2 + nameBytes + state.secretFileBytes.length;
    }
    if (baseBytes === 0) return 0;
    const encrypted = $("encode-password").value.length > 0;
    return encrypted ? baseBytes + ENCRYPTION_OVERHEAD : baseBytes;
  }

  function updateCapacityUI() {
    const text = $("secret-text").value;
    const textBytes = textEncoder.encode(text).length;
    $("secret-text-stats").textContent = `${text.length} chars · ${formatBytes(textBytes)} UTF-8`;

    const encodeBtn = $("btn-encode");
    if (!state.coverImageData) {
      $("capacity-label").textContent = "0 B / 0 B (0%)";
      $("capacity-bar").style.width = "0%";
      $("capacity-bar").classList.remove("warn", "over");
      encodeBtn.disabled = true;
      return;
    }

    const cap = calculateCapacityBytes(
      state.coverImageData.width,
      state.coverImageData.height,
      state.lsbDepth
    );
    const used = getPlannedPayloadBytes();
    const pct = cap > 0 ? (used / cap) * 100 : 0;

    $("capacity-label").textContent = `${formatBytes(used)} / ${formatBytes(cap)} (${pct.toFixed(1)}%)`;
    const bar = $("capacity-bar");
    bar.style.width = `${Math.min(100, pct)}%`;
    bar.classList.toggle("over", used > cap);
    bar.classList.toggle("warn", used <= cap && pct >= 80);

    encodeBtn.disabled = used === 0 || used > cap;
  }

  function setCoverImage(imageData, name, hadTransparency = false) {
    state.coverImageData = imageData;
    state.coverFilename = name.replace(/\.[^.]+$/, "") || "cover";
    state.stegoImageData = null;

    $("encode-drop-empty").classList.add("hidden");
    $("encode-drop-preview").classList.remove("hidden");
    drawImageData($("encode-cover-preview"), imageData);
    $("encode-cover-meta").textContent =
      `${name} · ${imageData.width}×${imageData.height} px · ${(imageData.width * imageData.height).toLocaleString()} pixels`;

    $("transparency-notice").classList.toggle("hidden", !hadTransparency);
    $("encode-error").classList.add("hidden");
    $("encode-result-card").classList.add("hidden");
    updateCapacityUI();
  }

  // Encode dropzone
  bindDropzone($("encode-dropzone"), $("encode-image-input"), async (file) => {
    try {
      const loaded = await loadImageFile(file);
      setCoverImage(loaded.imageData, loaded.filename, loaded.hadTransparency);
    } catch (err) {
      $("encode-error").textContent = err.message;
      $("encode-error").classList.remove("hidden");
    }
  });

  // Sample image generator
  $("btn-generate-sample").addEventListener("click", () => {
    const sample = generateSampleImage();
    setCoverImage(sample.imageData, sample.filename, false);
    showToast(`Sample generated: ${sample.label} (640×400)`);
  });

  // Secret file dropzone
  bindDropzone($("secret-file-dropzone"), $("secret-file-input"), async (file) => {
    const buf = await file.arrayBuffer();
    state.secretFileBytes = new Uint8Array(buf);
    state.secretFileName = file.name;
    $("secret-file-label").innerHTML = `<strong>${escapeHtml(file.name)}</strong>`;
    $("secret-file-sublabel").textContent = `${formatBytes(state.secretFileBytes.length)} ready to embed`;
    updateCapacityUI();
  });

  // Payload mode toggle
  document.querySelectorAll("[data-payload-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.payloadMode = btn.dataset.payloadMode;
      document.querySelectorAll("[data-payload-mode]").forEach((b) =>
        b.classList.toggle("active", b === btn)
      );
      $("payload-text-panel").classList.toggle("hidden", state.payloadMode !== "text");
      $("payload-file-panel").classList.toggle("hidden", state.payloadMode !== "file");
      updateCapacityUI();
    });
  });

  // LSB depth selector
  document.querySelectorAll("[data-depth]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.lsbDepth = Number(btn.dataset.depth);
      document.querySelectorAll("[data-depth]").forEach((b) =>
        b.classList.toggle("active", b === btn)
      );
      updateCapacityUI();
    });
  });

  $("secret-text").addEventListener("input", updateCapacityUI);
  $("encode-password").addEventListener("input", updateCapacityUI);

  // Encode action
  $("btn-encode").addEventListener("click", async () => {
    const errBox = $("encode-error");
    errBox.classList.add("hidden");
    const btn = $("btn-encode");
    btn.disabled = true;
    const origLabel = btn.textContent;
    btn.textContent = "Encoding...";

    try {
      const result = await encode(state.coverImageData, {
        mode: state.payloadMode,
        text: $("secret-text").value,
        filename: state.secretFileName,
        fileBytes: state.secretFileBytes,
        lsbDepth: state.lsbDepth,
        password: $("encode-password").value,
      });

      state.stegoImageData = result.stegoImageData;
      const { metrics, info } = result;

      $("metric-psnr").textContent = Number.isFinite(metrics.psnr)
        ? `${metrics.psnr.toFixed(2)} dB`
        : "∞ dB";
      $("metric-psnr-note").textContent =
        !Number.isFinite(metrics.psnr) || metrics.psnr >= 45
          ? "Virtually indistinguishable"
          : metrics.psnr >= 35
            ? "Very high visual quality"
            : "Noticeable at close zoom";
      $("metric-mse").textContent = metrics.mse.toFixed(4);
      $("metric-changed").textContent = `${metrics.changedPixelsPct.toFixed(2)}%`;
      $("metric-changed-note").textContent =
        `${metrics.changedPixels.toLocaleString()} px · Max diff: ±${metrics.maxDiff}`;
      $("metric-payload").textContent = formatBytes(info.payloadLength);
      $("metric-payload-note").textContent =
        `${info.lsbDepth}-bit LSB · ${info.isEncrypted ? "AES-256-GCM" : "Unencrypted"}`;

      drawImageData($("result-orig-canvas"), state.coverImageData);
      drawImageData($("result-stego-canvas"), state.stegoImageData);
      $("encode-result-card").classList.remove("hidden");
      $("encode-result-card").scrollIntoView({ behavior: "smooth", block: "nearest" });
      showToast("Stego PNG encoded successfully");
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove("hidden");
    } finally {
      btn.textContent = origLabel;
      updateCapacityUI();
    }
  });

  // Download stego PNG
  $("btn-download-stego").addEventListener("click", () => {
    if (!state.stegoImageData) return;
    const canvas = document.createElement("canvas");
    drawImageData(canvas, state.stegoImageData);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${state.coverFilename}-stego.png`;
      a.click();
      URL.revokeObjectURL(url);
      showToast("Downloaded lossless stego PNG");
    }, "image/png");
  });

  // Quick-send encoded image to Decode tab
  $("btn-send-to-decode").addEventListener("click", () => {
    if (!state.stegoImageData) return;
    setDecodeImage(state.stegoImageData, `${state.coverFilename}-stego.png`);
    switchTab("decode");
    showToast("Loaded encoded image into Decode tab");
  });

  // Quick-send encoded image to Inspector tab
  $("btn-send-to-inspector").addEventListener("click", () => {
    if (!state.stegoImageData) return;
    state.inspectorPrimary = state.stegoImageData;
    state.inspectorCompareOrig = state.coverImageData;
    renderInspector();
    switchTab("inspector");
  });

  // Decode tab logic
  function setDecodeImage(imageData, name) {
    state.decodeImageData = imageData;
    state.extractedFile = null;

    $("decode-drop-empty").classList.add("hidden");
    $("decode-drop-preview").classList.remove("hidden");
    drawImageData($("decode-preview-canvas"), imageData);
    $("decode-preview-meta").textContent = `${name} · ${imageData.width}×${imageData.height} px`;

    $("decode-error").classList.add("hidden");
    $("decode-text-result").classList.add("hidden");
    $("decode-file-result").classList.add("hidden");
    $("btn-copy-secret").classList.add("hidden");
    $("decode-empty-state").classList.remove("hidden");

    const infoBox = $("decode-header-info");
    try {
      const header = inspectHeader(imageData);
      if (header) {
        infoBox.textContent =
          `Detected STG1 v${header.version} · ${header.lsbDepth}-bit LSB · ` +
          `${header.isFile ? "File" : "Text"} · ` +
          `${header.isEncrypted ? "AES-256-GCM Encrypted" : "Unencrypted"} · ` +
          `${formatBytes(header.payloadLength)}`;
        infoBox.classList.remove("hidden");
      } else {
        infoBox.classList.add("hidden");
      }
    } catch (err) {
      infoBox.textContent = err.message;
      infoBox.classList.remove("hidden");
    }

    $("btn-decode").disabled = false;
  }

  bindDropzone($("decode-dropzone"), $("decode-image-input"), async (file) => {
    try {
      const loaded = await loadImageFile(file);
      setDecodeImage(loaded.imageData, loaded.filename);
    } catch (err) {
      $("decode-error").textContent = err.message;
      $("decode-error").classList.remove("hidden");
    }
  });

  $("btn-decode").addEventListener("click", async () => {
    if (!state.decodeImageData) return;
    const errBox = $("decode-error");
    errBox.classList.add("hidden");

    const btn = $("btn-decode");
    btn.disabled = true;
    const origLabel = btn.textContent;
    btn.textContent = "Extracting...";

    try {
      const res = await decode(state.decodeImageData, $("decode-password").value);
      $("decode-empty-state").classList.add("hidden");

      if (res.mode === "text") {
        $("decode-file-result").classList.add("hidden");
        $("decode-text-result").classList.remove("hidden");
        $("btn-copy-secret").classList.remove("hidden");
        $("decoded-text").value = res.text;
        const byteCount = textEncoder.encode(res.text).length;
        $("decoded-text-meta").textContent =
          `${res.text.length} chars · ${formatBytes(byteCount)} · ${res.header.lsbDepth}-bit LSB`;
        showToast("Secret message extracted");
      } else {
        state.extractedFile = { filename: res.filename, bytes: res.fileBytes };
        $("decode-text-result").classList.add("hidden");
        $("btn-copy-secret").classList.add("hidden");
        $("decode-file-result").classList.remove("hidden");
        $("decoded-file-name").textContent = res.filename;
        $("decoded-file-size").textContent = formatBytes(res.fileBytes.length);
        showToast(`Extracted file: ${res.filename}`);
      }
    } catch (err) {
      errBox.textContent = err.message;
      errBox.classList.remove("hidden");
    } finally {
      btn.textContent = origLabel;
      btn.disabled = false;
    }
  });

  $("btn-copy-secret").addEventListener("click", () => {
    const val = $("decoded-text").value;
    if (!val) return;
    copyToClipboard(val, $("btn-copy-secret"), "Secret message copied to clipboard!");
  });

  $("btn-download-extracted").addEventListener("click", () => {
    if (!state.extractedFile) return;
    const blob = new Blob([state.extractedFile.bytes]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = state.extractedFile.filename || "extracted.bin";
    a.click();
    URL.revokeObjectURL(url);
  });

  // Inspector logic
  function renderInspector() {
    if (!state.inspectorPrimary) {
      $("inspector-empty").classList.remove("hidden");
      $("inspector-views").classList.add("hidden");
      return;
    }

    $("inspector-empty").classList.add("hidden");
    $("inspector-views").classList.remove("hidden");

    const bitIndex = Number($("inspector-bit").value);
    const amp = Number($("inspector-amp").value);
    const bitName = bitIndex === 0 ? "LSB" : bitIndex === 7 ? "MSB" : `Bit ${bitIndex}`;
    $("inspector-bit-label").textContent = `Bit ${bitIndex} (${bitName})`;
    $("inspector-amp-label").textContent = `${amp}×`;

    const plane = buildBitPlane(state.inspectorPrimary, bitIndex, state.inspectorChannel);
    drawImageData($("inspector-bitplane-canvas"), plane);
    $("inspector-left-caption").textContent =
      `Bit Plane ${bitIndex} (${bitName}) · ${state.inspectorChannel.toUpperCase()} Channel`;

    const diffWrapper = $("inspector-diff-wrapper");
    if (
      state.inspectorCompareOrig &&
      state.inspectorCompareOrig.width === state.inspectorPrimary.width &&
      state.inspectorCompareOrig.height === state.inspectorPrimary.height
    ) {
      diffWrapper.classList.remove("hidden");
      const diff = buildDiffMap(state.inspectorCompareOrig, state.inspectorPrimary, amp);
      drawImageData($("inspector-diff-canvas"), diff);
      $("inspector-right-caption").textContent = `Amplified Pixel Diff (${amp}× · Original vs Stego)`;
    } else {
      diffWrapper.classList.add("hidden");
    }
  }

  $("inspector-image-input").addEventListener("change", async (e) => {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    try {
      const loaded = await loadImageFile(file);
      state.inspectorPrimary = loaded.imageData;
      state.inspectorCompareOrig = null;
      renderInspector();
    } catch (err) {
      showToast(err.message);
    }
    e.target.value = "";
  });

  $("inspector-bit").addEventListener("input", renderInspector);
  $("inspector-amp").addEventListener("input", renderInspector);
  document.querySelectorAll("[data-channel]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.inspectorChannel = btn.dataset.channel;
      document.querySelectorAll("[data-channel]").forEach((b) =>
        b.classList.toggle("active", b === btn)
      );
      renderInspector();
    });
  });

  function escapeHtml(str) {
    return str.replace(/[&<>"']/g, (ch) => (
      { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]
    ));
  }

  // =========================================================================
  // Text Steganography (Zero-Width Unicode TSG1 & Emoji ESG1)
  // =========================================================================
  const TextEngine = globalThis.TextStegEngine;
  let textMethod = "emoji"; // "emoji" | "zw"
  let lastStegoText = "";
  let revealHiddenDots = false;

  function applyTextMethodUI() {
    const isEmoji = textMethod === "emoji";
    $("txt-secret-mode-note").textContent = isEmoji
      ? "(converted into 20–30 random unique emojis)"
      : "(hidden in a fresh random 15-word message)";
    $("txt-secret").placeholder = isEmoji
      ? "Type any secret message — it will become a fresh line of 20–30 unique emojis every time..."
      : "Type your secret message — it will be hidden inside a brand-new random 15-word sentence every time...";
    $("btn-txt-encode").textContent = isEmoji ? "Convert Into Emojis" : "Convert Into Random Words";
    $("btn-txt-reveal").classList.toggle("hidden", isEmoji);
    $("txt-encode-result").classList.add("hidden");
    $("txt-encode-error").classList.add("hidden");
    lastStegoText = "";
    revealHiddenDots = false;
    updateTextEncodeUI();
  }

  function updateTextEncodeUI() {
    const secret = $("txt-secret").value;
    const secretBytes = textEncoder.encode(secret).length;
    $("txt-secret-stats").textContent = `${secret.length} chars · ${formatBytes(secretBytes)} UTF-8`;
    $("btn-txt-encode").disabled = secret.length === 0;
  }

  function renderTextStegoOutput() {
    if (!lastStegoText) return;
    $("txt-stego-output").value =
      textMethod === "zw" && revealHiddenDots
        ? TextEngine.visualizeHidden(lastStegoText)
        : lastStegoText;
    $("btn-txt-reveal").textContent = revealHiddenDots ? "Hide Dots" : "Reveal Dots";
  }

  function updateTextDecodeInspector() {
    const raw = $("txt-decode-input").value;
    $("btn-txt-decode").disabled = raw.length === 0;
    const infoBox = $("txt-decode-header");
    if (!raw) {
      infoBox.classList.add("hidden");
      return;
    }
    try {
      const info = TextEngine.inspectText(raw);
      if (info.hasPayload && info.header) {
        if (info.method === "emoji") {
          infoBox.textContent =
            `Detected ESG${info.header.version} Emoji · ` +
            `${info.header.isEncrypted ? "AES-256-GCM Encrypted" : "Unencrypted"} · ` +
            `${formatBytes(info.header.payloadLength)} · ` +
            `${info.emojiCount} emojis`;
        } else if (info.emojiCount >= 2) {
          infoBox.textContent =
            `Detected TSG1 hidden message inside ${info.emojiCount} emojis · ` +
            `${info.header.isEncrypted ? "AES-256-GCM Encrypted" : "Unencrypted"} · ` +
            `${formatBytes(info.header.payloadLength)}`;
        } else {
          infoBox.textContent =
            `Detected TSG1 v${info.header.version} · ` +
            `${info.header.isEncrypted ? "AES-256-GCM Encrypted" : "Unencrypted"} · ` +
            `${formatBytes(info.header.payloadLength)} · ` +
            `${info.hiddenCharCount} invisible chars`;
        }
        infoBox.classList.remove("hidden");
      } else if (info.hiddenCharCount > 0) {
        infoBox.textContent = `${info.hiddenCharCount} zero-width chars found (no valid TSG1 header yet)`;
        infoBox.classList.remove("hidden");
      } else {
        infoBox.classList.add("hidden");
      }
    } catch (err) {
      infoBox.textContent = err.message;
      infoBox.classList.remove("hidden");
    }
  }

  if (TextEngine && $("btn-txt-encode")) {
    document.querySelectorAll("[data-text-method]").forEach((btn) => {
      btn.addEventListener("click", () => {
        textMethod = btn.dataset.textMethod;
        document.querySelectorAll("[data-text-method]").forEach((b) =>
          b.classList.toggle("active", b === btn)
        );
        applyTextMethodUI();
      });
    });

    $("txt-secret").addEventListener("input", updateTextEncodeUI);

    $("btn-txt-sample").addEventListener("click", () => {
      $("txt-secret").value = "Meet me at 6 PM — secret code 4829!";
      showToast(
        textMethod === "emoji"
          ? "Sample secret loaded for emoji encoding"
          : "Sample secret loaded — click Encode for a random 15-word message"
      );
      updateTextEncodeUI();
    });

    $("btn-txt-encode").addEventListener("click", async () => {
      const errBox = $("txt-encode-error");
      errBox.classList.add("hidden");
      const btn = $("btn-txt-encode");
      btn.disabled = true;
      const origLabel = btn.textContent;
      btn.textContent = textMethod === "emoji" ? "Converting..." : "Generating...";

      try {
        if (textMethod === "emoji") {
          const res = await TextEngine.encodeToEmojis(
            $("txt-secret").value,
            $("txt-encode-password").value
          );
          lastStegoText = res.emojiText;
          revealHiddenDots = false;
          renderTextStegoOutput();
          $("txt-output-stats").textContent =
            `${res.emojiCount} unique emojis · Hidden: ${res.hiddenCharCount} invisible chars · ` +
            `${res.isEncrypted ? "AES-256-GCM" : "Unencrypted"}`;
          $("txt-encode-result").classList.remove("hidden");
          showToast(`Converted into ${res.emojiCount} unique emojis!`);
        } else {
          const res = await TextEngine.encodeInRandomText(
            $("txt-secret").value,
            $("txt-encode-password").value
          );
          lastStegoText = res.stegoText;
          revealHiddenDots = false;
          renderTextStegoOutput();
          $("txt-output-stats").textContent =
            `${res.wordCount} random words · Hidden: ${res.hiddenCharCount} invisible chars · ` +
            `${res.isEncrypted ? "AES-256-GCM" : "Unencrypted"}`;
          $("txt-encode-result").classList.remove("hidden");
          showToast("Hidden inside a fresh random 15-word message!");
        }
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      } finally {
        btn.textContent = origLabel;
        updateTextEncodeUI();
      }
    });

    $("btn-txt-reveal").addEventListener("click", () => {
      revealHiddenDots = !revealHiddenDots;
      renderTextStegoOutput();
    });

    $("btn-txt-copy").addEventListener("click", () => {
      if (!lastStegoText) return;
      copyToClipboard(
        lastStegoText,
        $("btn-txt-copy"),
        textMethod === "emoji"
          ? "Emoji message copied (hidden secret included)!"
          : "15-word message copied (hidden secret included)!"
      );
    });

    $("btn-txt-send-decode").addEventListener("click", () => {
      if (!lastStegoText) return;
      $("txt-decode-input").value = lastStegoText;
      $("txt-decode-error").classList.add("hidden");
      $("txt-decode-output-wrap").classList.add("hidden");
      $("btn-txt-copy-secret").classList.add("hidden");
      $("txt-decode-empty").classList.remove("hidden");
      updateTextDecodeInspector();
      showToast("Loaded encoded output into Decode panel");
    });

    $("txt-decode-input").addEventListener("input", updateTextDecodeInspector);

    $("btn-txt-decode").addEventListener("click", async () => {
      const errBox = $("txt-decode-error");
      errBox.classList.add("hidden");
      const btn = $("btn-txt-decode");
      btn.disabled = true;
      const origLabel = btn.textContent;
      btn.textContent = "Extracting...";

      try {
        const res = await TextEngine.decodeText(
          $("txt-decode-input").value,
          $("txt-decode-password").value
        );
        $("txt-decode-empty").classList.add("hidden");
        $("txt-decode-output-wrap").classList.remove("hidden");
        $("btn-txt-copy-secret").classList.remove("hidden");
        $("txt-decoded-secret").value = res.secretText;
        const byteCount = textEncoder.encode(res.secretText).length;
        const modeLabel = res.method === "emoji"
          ? `ESG${res.header.version} Emoji · ${res.emojiCount} emojis`
          : `TSG1 Invisible · ${res.hiddenCharCount} invisible chars`;
        $("txt-decoded-meta").textContent =
          `${res.secretText.length} chars · ${formatBytes(byteCount)} · ` +
          `${res.header.isEncrypted ? "AES-256-GCM" : "Unencrypted"} · ${modeLabel}`;
        showToast("Hidden message extracted!");
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      } finally {
        btn.textContent = origLabel;
        btn.disabled = $("txt-decode-input").value.length === 0;
      }
    });

    $("btn-txt-copy-secret").addEventListener("click", () => {
      const val = $("txt-decoded-secret").value;
      if (!val) return;
      copyToClipboard(val, $("btn-txt-copy-secret"), "Secret message copied to clipboard!");
    });

    applyTextMethodUI();
    updateTextDecodeInspector();
  }

  updateCapacityUI();
})();
