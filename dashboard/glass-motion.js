"use strict";

(() => {
  const staticGlass = matchMedia(
    "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)"
  );
  const finePointer = matchMedia("(hover: hover) and (pointer: fine)");
  const nav = document.querySelector(".side-nav");
  const pill = nav.querySelector(".glass-selection");

  if (typeof pill.animate === "function" && typeof ResizeObserver === "function") {
    const dashboard = document.getElementById("dashboard");
    let target;
    let glide;

    function syncSelection(animate) {
      const link = nav.querySelector('[aria-current="page"]');
      // Offsets ignore the link's press scale, unlike getBoundingClientRect().
      const w = link?.offsetWidth;
      const h = link?.offsetHeight;
      if (staticGlass.matches || dashboard.hidden || !w || !h) {
        glide?.cancel();
        pill.hidden = true;
        nav.classList.remove("has-glass-selection");
        target = undefined;
        return;
      }

      const x = link.offsetLeft;
      const y = link.offsetTop;
      if (target?.link === link && x === target.x && y === target.y && w === target.w && h === target.h) return;

      // Redirect from the live shape (including any in-flight animation), not
      // from the previous tab's resting position.
      const from = animate && target && target.link !== link ? pill.getBoundingClientRect() : null;
      const origin = from && nav.getBoundingClientRect();
      glide?.cancel();
      target = { link, x, y, w, h };
      const end = `translate(${x}px, ${y}px)`;
      pill.style.width = `${w}px`;
      pill.style.height = `${h}px`;
      pill.style.transform = end;
      pill.hidden = false;
      nav.classList.add("has-glass-selection");

      if (from?.width) {
        const startX = from.left - origin.left - nav.clientLeft;
        const startY = from.top - origin.top - nav.clientTop;
        const centerX = (startX + from.width / 2 + x + w / 2) / 2;
        const centerY = (startY + from.height / 2 + y + h / 2) / 2;
        const stretch = Math.min(8, Math.abs(x - startX) * 0.04);
        const midW = (from.width + w) / 2 + stretch;
        const midH = h * 0.95;
        const midX = centerX - midW / 2;
        const midY = centerY - midH / 2 + Math.min(2, Math.hypot(x - startX, y - startY) * 0.015);
        glide = pill.animate([
          { transform: `translate(${startX}px, ${startY}px) scale(${from.width / w}, ${from.height / h})` },
          { transform: `translate(${midX}px, ${midY}px) scale(${midW / w}, ${midH / h})`, offset: 0.44 },
          { transform: `${end} scale(1, 1)` },
        ], { duration: 280, easing: "cubic-bezier(0.24, 0.74, 0.32, 1)" });
      }
    }

    // Navigation, history and session handling stay owned by dashboard.js.
    const selection = new MutationObserver(() => syncSelection(true));
    selection.observe(nav, { subtree: true, attributes: true, attributeFilter: ["aria-current"] });
    selection.observe(dashboard, { attributes: true, attributeFilter: ["hidden"] });
    const geometry = new ResizeObserver(() => syncSelection(false));
    geometry.observe(nav);
    nav.querySelectorAll(".nav-link").forEach((link) => geometry.observe(link));
    document.fonts?.ready.then(() => syncSelection(false));
    staticGlass.addEventListener("change", () => syncSelection(false));
    syncSelection(false);
  }

  document.querySelectorAll(".glass-interactive").forEach((control) => {
    const sheen = document.createElement("span");
    sheen.className = "glass-sheen";
    sheen.setAttribute("aria-hidden", "true");
    const light = document.createElement("span");
    light.className = "glass-specular";
    sheen.append(light);
    control.prepend(sheen);

    let frame = 0;
    let pointerX;
    let pointerY;
    function track(event) {
      if (event.pointerType === "touch" || !finePointer.matches || staticGlass.matches || control.matches(":disabled")) return;
      pointerX = event.clientX;
      pointerY = event.clientY;
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        const rect = control.getBoundingClientRect();
        // Move a pre-painted highlight, never the gradient or the SVG filter.
        const x = Math.round(pointerX - (rect.left + rect.width / 2));
        const y = Math.round(pointerY - (rect.top + rect.height / 2));
        light.style.transform = `translate(${x}px, ${y}px)`;
      });
    }
    function reset() {
      cancelAnimationFrame(frame);
      frame = 0;
      light.style.removeProperty("transform");
    }
    control.addEventListener("pointerenter", track, { passive: true });
    control.addEventListener("pointermove", track, { passive: true });
    control.addEventListener("pointerleave", reset);
    control.addEventListener("pointercancel", reset);
    control.addEventListener("blur", reset);
  });
})();
