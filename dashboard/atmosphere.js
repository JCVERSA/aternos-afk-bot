/*!
 * Atmospheric midnight-navy background with slow drifting cyan-blue vertical
 * light folds and a concentrated lower-right luminous bloom.
 *
 * Runs only on desktop viewports with fine pointers and full motion/transparency.
 * Mobile viewports and reduced-motion / reduced-transparency / high-contrast
 * preferences leave the canvas hidden so the static CSS fallback applies.
 */
"use strict";

(() => {
  const canvas = document.getElementById("atmosphere-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) return;

  const staticMode = matchMedia([
    "(prefers-reduced-motion: reduce)",
    "(prefers-reduced-transparency: reduce)",
    "(prefers-contrast: more)",
    "(max-width: 720px)",
    "(pointer: coarse)",
  ].join(", "));

  // Pre-baked silk-fold sprites: each sprite is a tall softly-feathered
  // vertical light curtain with an asymmetric luminous crest and top-to-bottom
  // intensity ramp. Compositing them with "screen" produces layered spatial
  // glow where folds cross at negligible per-frame cost.
  function createFoldSprite(options) {
    const size = 256;
    const offscreen = document.createElement("canvas");
    offscreen.width = size;
    offscreen.height = size;
    const sctx = offscreen.getContext("2d");
    const img = sctx.createImageData(size, size);
    const data = img.data;
    const {
      ridgePos,
      ridgeWidth,
      veilPos,
      veilWidth,
      curveAmp,
      topFade,
      coreRgb,
      veilRgb,
    } = options;

    for (let y = 0; y < size; y++) {
      const v = y / (size - 1);
      // Smooth vertical ramp: quiet dark top fading into luminous lower third.
      const t = Math.max(0, Math.min(1, (v - topFade) / (1 - topFade)));
      const verticalRamp = t * t * (3 - 2 * t);
      // Soft feather at the bottom edge so tilted folds never show a cutoff line.
      const bottomEdge = v > 0.94 ? Math.max(0, (1 - v) / 0.06) : 1;
      const vWeight = (0.08 + 0.92 * verticalRamp) * bottomEdge;
      // Gentle draped fabric S-curve along the height of the fold.
      const bend = Math.sin(v * Math.PI * 1.15) * curveAmp;

      for (let x = 0; x < size; x++) {
        const u = x / (size - 1);
        // Window to zero at left/right boundaries so sprite edges never appear.
        const windowX = Math.pow(Math.sin(Math.PI * u), 1.45);
        const duRidge = (u - (ridgePos + bend)) / ridgeWidth;
        const duVeil = (u - (veilPos + bend * 0.65)) / veilWidth;
        const ridge = Math.exp(-(duRidge * duRidge));
        const veil = Math.exp(-(duVeil * duVeil));

        const strength = (ridge * 0.72 + veil * 0.42) * windowX * vWeight;
        const mix = ridge / (ridge + veil * 0.75 + 0.0001);
        const r = veilRgb[0] + (coreRgb[0] - veilRgb[0]) * mix;
        const g = veilRgb[1] + (coreRgb[1] - veilRgb[1]) * mix;
        const b = veilRgb[2] + (coreRgb[2] - veilRgb[2]) * mix;

        const idx = (y * size + x) * 4;
        data[idx] = Math.round(r);
        data[idx + 1] = Math.round(g);
        data[idx + 2] = Math.round(b);
        data[idx + 3] = Math.min(255, Math.round(strength * 255));
      }
    }

    sctx.putImageData(img, 0, 0);
    return offscreen;
  }

  let sprites = null;
  function ensureSprites() {
    if (sprites) return sprites;
    sprites = [
      // 0: Broad deep sapphire-cyan veil (builds atmospheric spatial depth)
      createFoldSprite({
        ridgePos: 0.56,
        ridgeWidth: 0.21,
        veilPos: 0.44,
        veilWidth: 0.32,
        curveAmp: 0.032,
        topFade: 0.06,
        veilRgb: [14, 72, 146],
        coreRgb: [36, 144, 214],
      }),
      // 1: Medium cyan-blue light curtain with a defined silk ridge
      createFoldSprite({
        ridgePos: 0.6,
        ridgeWidth: 0.125,
        veilPos: 0.44,
        veilWidth: 0.26,
        curveAmp: 0.042,
        topFade: 0.1,
        veilRgb: [22, 108, 182],
        coreRgb: [86, 206, 244],
      }),
      // 2: Luminous ice-cyan accent fold concentrated near the lower-right bloom
      createFoldSprite({
        ridgePos: 0.58,
        ridgeWidth: 0.095,
        veilPos: 0.46,
        veilWidth: 0.21,
        curveAmp: 0.028,
        topFade: 0.2,
        veilRgb: [36, 152, 218],
        coreRgb: [152, 232, 255],
      }),
    ];
    return sprites;
  }

  // 11 overlapping folds distributed across the frame, weighted toward the right
  // and lower-right quadrant so brightness builds cinematically rather than evenly.
  const FOLDS = [
    { sprite: 0, baseX: 0.06, width: 0.34, amp: 0.026, speed: 0.11, phase: 0.4, alpha: 0.22, tilt: -0.028, yOffset: 0.04 },
    { sprite: 1, baseX: 0.17, width: 0.24, amp: 0.032, speed: 0.14, phase: 1.9, alpha: 0.20, tilt: -0.018, yOffset: 0.08 },
    { sprite: 0, baseX: 0.29, width: 0.36, amp: 0.028, speed: 0.09, phase: 3.1, alpha: 0.25, tilt: -0.012, yOffset: 0.02 },
    { sprite: 1, baseX: 0.42, width: 0.26, amp: 0.035, speed: 0.125, phase: 4.5, alpha: 0.26, tilt: 0.008, yOffset: 0.06 },
    { sprite: 0, baseX: 0.55, width: 0.38, amp: 0.030, speed: 0.10, phase: 0.9, alpha: 0.32, tilt: 0.015, yOffset: 0.01 },
    { sprite: 1, baseX: 0.66, width: 0.27, amp: 0.038, speed: 0.135, phase: 2.6, alpha: 0.38, tilt: 0.022, yOffset: 0.03 },
    { sprite: 2, baseX: 0.74, width: 0.21, amp: 0.026, speed: 0.16, phase: 5.2, alpha: 0.34, tilt: 0.026, yOffset: 0.08 },
    { sprite: 0, baseX: 0.81, width: 0.34, amp: 0.025, speed: 0.105, phase: 1.3, alpha: 0.44, tilt: 0.030, yOffset: -0.02 },
    { sprite: 1, baseX: 0.87, width: 0.25, amp: 0.030, speed: 0.145, phase: 3.8, alpha: 0.48, tilt: 0.032, yOffset: 0.02 },
    { sprite: 2, baseX: 0.93, width: 0.20, amp: 0.022, speed: 0.17, phase: 0.2, alpha: 0.46, tilt: 0.028, yOffset: 0.05 },
    { sprite: 1, baseX: 0.99, width: 0.26, amp: 0.020, speed: 0.115, phase: 2.2, alpha: 0.40, tilt: 0.022, yOffset: 0.00 },
  ];

  // The soft folds don't need a full-resolution backing store. Cap it so the
  // cost doesn't grow with desktop size or device pixel ratio.
  const RENDER_SCALE = 0.72;
  const MAX_CANVAS_W = 1280;
  const MAX_CANVAS_H = 820;

  let width = 0;
  let height = 0;
  let baseGradient = null;
  let rafId = 0;
  let lastTimestamp = 0;
  let elapsed = 12; // Non-zero initial phase so frame 1 already shows natural overlap.
  let resizePending = true;

  function resize() {
    const vw = Math.max(1, window.innerWidth);
    const vh = Math.max(1, window.innerHeight);
    const targetW = Math.min(MAX_CANVAS_W, Math.max(320, Math.round(vw * RENDER_SCALE)));
    const targetH = Math.min(MAX_CANVAS_H, Math.max(240, Math.round(vh * RENDER_SCALE)));
    if (targetW === width && targetH === height) return;
    width = targetW;
    height = targetH;
    canvas.width = width;
    canvas.height = height;

    // Deep midnight-navy base subtly lifting toward the lower-right horizon.
    baseGradient = ctx.createLinearGradient(0, 0, width * 0.85, height);
    baseGradient.addColorStop(0, "#030711");
    baseGradient.addColorStop(0.52, "#050b18");
    baseGradient.addColorStop(0.84, "#071427");
    baseGradient.addColorStop(1, "#091b33");
  }

  function drawFrame(t) {
    if (!width || !height) resize();
    const bank = ensureSprites();

    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = baseGradient;
    ctx.fillRect(0, 0, width, height);

    // Screen-blended overlapping vertical light folds.
    ctx.globalCompositeOperation = "screen";
    const foldHeight = height * 1.22;

    for (let i = 0; i < FOLDS.length; i++) {
      const f = FOLDS[i];
      const sway =
        Math.sin(t * f.speed + f.phase) * f.amp +
        Math.sin(t * (f.speed * 0.53) + f.phase * 1.7) * (f.amp * 0.45);
      const centerX = (f.baseX + sway) * width;
      const breath = 1 + 0.065 * Math.sin(t * (f.speed * 0.72) + f.phase + 1.1);
      const foldW = f.width * width * breath;
      // Focal proximity boost: folds closer to the right third glow brighter.
      const focalBoost = 0.72 + 0.42 * Math.max(0, Math.min(1, (f.baseX + sway - 0.15) / 0.85));
      const pulse = 0.88 + 0.12 * Math.sin(t * (f.speed * 0.85) + f.phase * 2.1);

      ctx.save();
      ctx.globalAlpha = Math.min(0.85, f.alpha * focalBoost * pulse);
      ctx.translate(centerX, height * (0.48 + f.yOffset));
      ctx.rotate(f.tilt + Math.sin(t * f.speed * 0.6 + f.phase) * 0.008);
      ctx.drawImage(bank[f.sprite], -foldW * 0.5, -foldHeight * 0.5, foldW, foldHeight);
      ctx.restore();
    }

    // Concentrated lower-right corner luminous bloom (slow meditative breathing).
    const bloomX = width * (0.89 + 0.022 * Math.sin(t * 0.12));
    const bloomY = height * (0.95 + 0.015 * Math.cos(t * 0.095));
    const bloomR = Math.max(width, height) * 0.66;
    const bloomPulse = 0.92 + 0.08 * Math.sin(t * 0.19 + 0.7);

    const outerBloom = ctx.createRadialGradient(bloomX, bloomY, 0, bloomX, bloomY, bloomR);
    outerBloom.addColorStop(0, `rgba(128, 224, 255, ${(0.34 * bloomPulse).toFixed(3)})`);
    outerBloom.addColorStop(0.24, `rgba(54, 174, 232, ${(0.24 * bloomPulse).toFixed(3)})`);
    outerBloom.addColorStop(0.55, `rgba(18, 92, 168, ${(0.12 * bloomPulse).toFixed(3)})`);
    outerBloom.addColorStop(1, "rgba(4, 10, 22, 0)");

    ctx.globalAlpha = 1;
    ctx.fillStyle = outerBloom;
    ctx.fillRect(0, 0, width, height);

    // Subtle secondary lower-edge mist so the bloom sits naturally in the folds.
    const mistX = width * (0.64 + 0.03 * Math.sin(t * 0.08 + 2.3));
    const mistY = height * 1.04;
    const mistR = Math.max(width, height) * 0.52;
    const lowerMist = ctx.createRadialGradient(mistX, mistY, 0, mistX, mistY, mistR);
    lowerMist.addColorStop(0, "rgba(40, 146, 214, 0.16)");
    lowerMist.addColorStop(0.5, "rgba(14, 68, 134, 0.07)");
    lowerMist.addColorStop(1, "rgba(4, 10, 22, 0)");
    ctx.fillStyle = lowerMist;
    ctx.fillRect(0, 0, width, height);

    // Quiet top-left vignette so floating navigation and display headings keep crisp contrast.
    ctx.globalCompositeOperation = "source-over";
    const quietTop = ctx.createLinearGradient(0, 0, 0, height * 0.42);
    quietTop.addColorStop(0, "rgba(3, 7, 17, 0.52)");
    quietTop.addColorStop(1, "rgba(3, 7, 17, 0)");
    ctx.fillStyle = quietTop;
    ctx.fillRect(0, 0, width, height * 0.42);
  }

  function tick(now) {
    rafId = 0;
    if (staticMode.matches || document.hidden) {
      sync();
      return;
    }
    if (resizePending) {
      resize();
      resizePending = false;
    }
    if (lastTimestamp) {
      // Cap delta so waking from sleep or throttling never jumps the drift.
      elapsed += Math.min(0.1, (now - lastTimestamp) / 1000);
    }
    lastTimestamp = now;
    drawFrame(elapsed);
    canvas.hidden = false;
    rafId = requestAnimationFrame(tick);
  }

  function sync() {
    if (staticMode.matches) canvas.hidden = true;
    if (staticMode.matches || document.hidden) {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      lastTimestamp = 0;
    } else if (!rafId) {
      rafId = requestAnimationFrame(tick);
    }
  }

  staticMode.addEventListener("change", sync);
  document.addEventListener("visibilitychange", sync);
  window.addEventListener("resize", () => {
    resizePending = true;
  });

  sync();
})();
