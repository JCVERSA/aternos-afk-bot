/*!
 * Liquid Glass refraction for the dashboard.
 *
 * Adapted from stormaref/LiquidGlassSkill (MIT, Copyright (c) 2026 Aref Azizian).
 * The refraction field is a port of the fragment shader in liquid-glass-js
 * (https://github.com/dashersw/liquid-glass-js) — Copyright (c) 2025 Armagan
 * Amcalar, MIT. Permission is hereby granted, free of charge, to any person
 * obtaining a copy of this software to deal in it without restriction,
 * provided this notice travels with it; it is provided "as is", without
 * warranty of any kind. Keep this header on any copy or port.
 *
 * Full license texts: LIQUID-GLASS-LICENSE.txt.
 */
"use strict";

(() => {
  const GLASS_PRESET = {
    edgeIntensity: 0.015,
    rimIntensity: 0.028,
    baseIntensity: 0.05,
    edgeDistance: 0.5,
    rimDistance: 1.7,
    baseDistance: 0.2,
    cornerBoost: 0.06,
    rippleEffect: 0.26,
    blurRadius: 2,
    warp: false,
  };
  const SUPERSAMPLE = 2;
  const MAX_MAP_EDGE = 1400;
  const BLUR_STD_PER_RADIUS = 0.35;

  const filters = new Map();
  const records = new Map();
  let defs = null;
  let nextId = 0;
  let resizeDebounce;

  const transparencyQuery = matchMedia("(prefers-reduced-transparency: reduce)");
  const contrastQuery = matchMedia("(prefers-contrast: more)");

  // SVG-referenced backdrop filters render only in Chromium. Safari parses the
  // declaration but paints nothing, so feature queries cannot gate this.
  function isSupported() {
    const brands = navigator.userAgentData?.brands;
    if (brands) return brands.some((brand) => /Chromium|Google Chrome|Microsoft Edge/i.test(brand.brand));
    return /Chrome\//.test(navigator.userAgent);
  }

  function effectsAllowed() {
    return !transparencyQuery.matches && !contrastQuery.matches;
  }

  function releaseCurrentFilter(record) {
    if (!record.currentKey) return;
    const key = record.currentKey;
    record.currentKey = null;
    record.el.style.removeProperty("backdrop-filter");
    const entry = filters.get(key);
    if (entry && --entry.refs <= 0) {
      filters.delete(key);
      entry.node.remove();
    }
  }

  function schedule(record) {
    if (record.frame) return;
    record.frame = requestAnimationFrame(() => {
      record.frame = 0;
      rebuild(record);
    });
  }

  function rebuild(record) {
    const el = record.el;
    if (!el.isConnected) {
      dispose(record);
      return;
    }
    const w = Math.round(el.offsetWidth);
    const h = Math.round(el.offsetHeight);
    if (w < 2 || h < 2 || !effectsAllowed()) {
      releaseCurrentFilter(record);
      return;
    }
    const radius = Math.min(resolveRadius(getComputedStyle(el).borderTopLeftRadius, w, h), Math.min(w, h) / 2);
    const pageW = window.innerWidth;
    const pageH = window.innerHeight;
    const key = [w, h, radius, pageW, pageH, JSON.stringify(GLASS_PRESET)].join("|");
    if (key === record.currentKey) return;
    releaseCurrentFilter(record);
    const entry = acquireFilter(key, w, h, radius, pageW, pageH, GLASS_PRESET);
    record.currentKey = key;
    el.style.backdropFilter = `url(#${entry.id})`;
  }

  function acquireFilter(key, w, h, radius, pageW, pageH, cfg) {
    let entry = filters.get(key);
    // Reuse only while the node is attached: a detached defs <svg> makes url(#id) resolve to nothing.
    if (entry && entry.node.isConnected) {
      entry.refs++;
      return entry;
    }
    if (entry) filters.delete(key);
    const { mapUrl, scale } = buildDisplacementMap(w, h, radius, pageW, pageH, cfg);
    const id = `lg-filter-${nextId++}`;
    const svgNs = "http://www.w3.org/2000/svg";
    const filter = document.createElementNS(svgNs, "filter");
    filter.setAttribute("id", id);
    const marginPx = scale / 2 + 3 * cfg.blurRadius * BLUR_STD_PER_RADIUS;
    const mx = (marginPx / w) * 100;
    const my = (marginPx / h) * 100;
    filter.setAttribute("x", `${-mx}%`);
    filter.setAttribute("y", `${-my}%`);
    filter.setAttribute("width", `${100 + 2 * mx}%`);
    filter.setAttribute("height", `${100 + 2 * my}%`);
    filter.setAttribute("color-interpolation-filters", "sRGB");

    const feImage = document.createElementNS(svgNs, "feImage");
    feImage.setAttribute("href", mapUrl);
    feImage.setAttribute("x", "0");
    feImage.setAttribute("y", "0");
    feImage.setAttribute("width", String(w));
    feImage.setAttribute("height", String(h));
    feImage.setAttribute("preserveAspectRatio", "none");
    feImage.setAttribute("result", "map");

    const feDisplacement = document.createElementNS(svgNs, "feDisplacementMap");
    feDisplacement.setAttribute("in", "SourceGraphic");
    feDisplacement.setAttribute("in2", "map");
    feDisplacement.setAttribute("scale", String(scale));
    feDisplacement.setAttribute("xChannelSelector", "R");
    feDisplacement.setAttribute("yChannelSelector", "G");
    feDisplacement.setAttribute("result", "displaced");

    const feBlur = document.createElementNS(svgNs, "feGaussianBlur");
    feBlur.setAttribute("in", "displaced");
    feBlur.setAttribute("stdDeviation", String(cfg.blurRadius * BLUR_STD_PER_RADIUS));

    filter.append(feImage, feDisplacement, feBlur);
    ensureDefs().querySelector("defs").appendChild(filter);
    entry = { id, node: filter, refs: 1 };
    filters.set(key, entry);
    return entry;
  }

  function ensureDefs() {
    if (!defs || !defs.isConnected) {
      const svgNs = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(svgNs, "svg");
      svg.setAttribute("class", "liquid-glass-defs");
      svg.setAttribute("aria-hidden", "true");
      svg.appendChild(document.createElementNS(svgNs, "defs"));
      document.body.appendChild(svg);
      defs = svg;
    }
    return defs;
  }

  function connect(el) {
    if (records.has(el) || !el.classList.contains("liquid-glass")) return;
    const record = { el, currentKey: null, frame: 0, observer: null };
    record.observer = new ResizeObserver(() => schedule(record));
    record.observer.observe(el);
    records.set(el, record);
    schedule(record);
  }

  function dispose(record) {
    releaseCurrentFilter(record);
    cancelAnimationFrame(record.frame);
    record.observer.disconnect();
    records.delete(record.el);
  }

  function scan(root) {
    if (root.nodeType !== 1) return;
    if (root.matches(".liquid-glass")) connect(root);
    root.querySelectorAll(".liquid-glass").forEach(connect);
  }

  function scheduleAll() {
    records.forEach((record) => schedule(record));
  }

  // Port of the upstream shader field: R/G encode x/y offsets around neutral 128.
  function buildDisplacementMap(w, h, radius, pageW, pageH, cfg) {
    const ss = Math.max(0.25, Math.min(SUPERSAMPLE, MAX_MAP_EDGE / Math.max(w, h)));
    const bw = Math.max(1, Math.round(w * ss));
    const bh = Math.max(1, Math.round(h * ss));
    const r = radius * ss;
    const minDim = Math.min(w, h);
    const dx = new Float32Array(bw * bh);
    const dy = new Float32Array(bw * bh);
    let maxAbs = 0;

    for (let py = 0; py < bh; py++) {
      for (let px = 0; px < bw; px++) {
        const cx = (px + 0.5) / bw;
        const cy = (py + 0.5) / bh;
        const tx = Math.abs(px + 0.5 - bw / 2) - (bw / 2 - r);
        const ty = Math.abs(py + 0.5 - bh / 2) - (bh / 2 - r);
        const outside = Math.hypot(Math.max(tx, 0), Math.max(ty, 0));
        const inside = Math.min(Math.max(tx, ty), 0);
        const distPx = Math.max(-(outside + inside - r), 0) / ss;

        const edgeFall = Math.exp(-distPx * cfg.edgeDistance);
        const rimFall = Math.exp(-distPx * cfg.rimDistance);
        const baseFall = 1 - Math.exp(-distPx * cfg.baseDistance);
        const baseComponent = cfg.warp ? baseFall * cfg.baseIntensity : 0;
        const total = baseComponent + edgeFall * cfg.edgeIntensity + rimFall * cfg.rimIntensity;

        let nx = cx - 0.5;
        let ny = cy - 0.5;
        const len = Math.hypot(nx, ny);
        if (len > 0) {
          nx /= len;
          ny /= len;
        }
        const cornerNorm = Math.max(Math.min(cx, 1 - cx), Math.min(cy, 1 - cy)) * minDim;
        const corner = Math.exp(-cornerNorm * 0.3) * cfg.cornerBoost;
        const ripple = Math.sin((distPx / minDim) * 25) * cfg.rippleEffect * rimFall;
        const fx = (nx * (total + corner) - ny * ripple) * pageW;
        const fy = (ny * (total + corner) + nx * ripple) * pageH;

        const i = py * bw + px;
        dx[i] = fx;
        dy[i] = fy;
        maxAbs = Math.max(maxAbs, Math.abs(fx), Math.abs(fy));
      }
    }

    const scale = Math.max(maxAbs * 2, 1e-4);
    // feDisplacementMap decodes byte b as scale*(b/255 - 0.5); pre-subtract 128 bias so zero stays put.
    const bias = scale * (128 / 255 - 0.5);
    const canvas = document.createElement("canvas");
    canvas.width = bw;
    canvas.height = bh;
    const ctx = canvas.getContext("2d");
    const image = ctx.createImageData(bw, bh);
    const data = image.data;
    for (let i = 0; i < bw * bh; i++) {
      data[i * 4] = clampByte(255 * (0.5 + (dx[i] - bias) / scale));
      data[i * 4 + 1] = clampByte(255 * (0.5 + (dy[i] - bias) / scale));
      data[i * 4 + 2] = 128;
      data[i * 4 + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return { mapUrl: canvas.toDataURL("image/png"), scale };
  }

  function resolveRadius(computed, w, h) {
    const value = parseFloat(computed) || 0;
    return computed.trim().endsWith("%") ? (value / 100) * Math.min(w, h) : value;
  }

  function clampByte(value) {
    return Math.max(0, Math.min(255, Math.round(value)));
  }

  function start() {
    if (!isSupported() || !document.body) return;
    scan(document.body);
    new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        mutation.addedNodes.forEach(scan);
        for (const node of mutation.removedNodes) {
          if (node.nodeType !== 1) continue;
          for (const record of [...records.values()]) {
            if (!record.el.isConnected) dispose(record);
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener("resize", () => {
      clearTimeout(resizeDebounce);
      resizeDebounce = setTimeout(scheduleAll, 180);
    }, { passive: true });
    transparencyQuery.addEventListener("change", scheduleAll);
    contrastQuery.addEventListener("change", scheduleAll);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) scheduleAll(); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
