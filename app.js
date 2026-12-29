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

  // Generate a crisp procedural sample cover image (640x400)
  function generateSampleImageData() {
    const w = 640;
    const h = 400;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");

    // Rich sky gradient
    const sky = ctx.createLinearGradient(0, 0, w, h);
    sky.addColorStop(0, "#0f2042");
    sky.addColorStop(0.5, "#1b4d7a");
    sky.addColorStop(1, "#3885a8");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Subtle stars
    for (let i = 0; i < 65; i++) {
      const sx = (i * 97) % w;
      const sy = (i * 53) % (h * 0.52);
      const r = (i % 3 === 0) ? 1.8 : 1.0;
      ctx.fillStyle = `rgba(255, 255, 255, ${0.25 + (i % 5) * 0.12})`;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Glowing moon/sun disc
    const glow = ctx.createRadialGradient(470, 115, 10, 470, 115, 120);
    glow.addColorStop(0, "rgba(255, 232, 163, 0.95)");
    glow.addColorStop(0.3, "rgba(255, 184, 108, 0.35)");
    glow.addColorStop(1, "rgba(255, 184, 108, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(470, 115, 120, 0, Math.PI * 2);
    ctx.fill();

    // Layered mountains
    const drawRidge = (color, points) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(0, h);
      points.forEach(([x, y]) => ctx.lineTo(x, y));
      ctx.lineTo(w, h);
      ctx.closePath();
      ctx.fill();
    };

    drawRidge("#173452", [[0, 260], [110, 200], [210, 240], [340, 180], [460, 235], [560, 195], [640, 230]]);
    drawRidge("#10253b", [[0, 300], [90, 250], [220, 290], [320, 235], [440, 285], [540, 245], [640, 280]]);
    drawRidge("#091624", [[0, 340], [140, 305], [270, 330], [410, 295], [550, 325], [640, 305]]);

    // Subtle film-like grain so image behaves like a realistic cover photo
    const imgData = ctx.getImageData(0, 0, w, h);
    let seed = 4219;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < imgData.data.length; i += 4) {
      const n = Math.floor((rand() - 0.5) * 8);
      imgData.data[i] = Math.max(0, Math.min(255, imgData.data[i] + n));
      imgData.data[i + 1] = Math.max(0, Math.min(255, imgData.data[i + 1] + n));
      imgData.data[i + 2] = Math.max(0, Math.min(255, imgData.data[i + 2] + n));
      imgData.data[i + 3] = 255;
    }
    return imgData;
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
    const sample = generateSampleImageData();
    setCoverImage(sample, "sample-night.png", false);
    showToast("Sample 640×400 cover image generated");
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
