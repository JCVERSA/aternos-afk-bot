"use strict";

// Hover animations for the existing Phosphor SVGs, in the spirit of
// pqoqubbw/icons (lucide-animated): the motion starts on pointer enter and
// returns to rest on pointer leave. Nothing in the DOM is replaced.
(() => {
  const motions = {
    "i-refresh": "spin",
    "i-restart": "spin",
    "i-settings": "wiggle",
    "i-play": "nudge",
    "i-stop": "press",
    "i-check": "pop",
    "i-error": "shake",
    "i-wait": "pulse",
    "i-logout": "slide",
    "i-overview": "pop",
    "i-terminal": "nudge",
  };

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  function iconOf(target) {
    const host = target.closest(".glass-interactive, .nav-link, .button");
    return host ? host.querySelector("svg.icon") : null;
  }

  function motionFor(svg) {
    const href = svg.querySelector("use")?.getAttribute("href") || "";
    return motions[href.slice(1)] || "pop";
  }

  function play(svg) {
    if (reduceMotion.matches || !svg) return;
    svg.classList.remove("is-icon-animated");
    // Restart the animation even if the pointer re-enters mid-flight.
    void svg.offsetWidth;
    svg.dataset.iconMotion = motionFor(svg);
    svg.classList.add("is-icon-animated");
  }

  function stop(svg) {
    if (!svg) return;
    svg.classList.remove("is-icon-animated");
    delete svg.dataset.iconMotion;
  }

  document.addEventListener("pointerenter", (event) => play(iconOf(event.target)), true);
  document.addEventListener("pointerleave", (event) => stop(iconOf(event.target)), true);

  // A command click gets one extra beat, like pressing the icon.
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-command]");
    const svg = button?.querySelector("svg.icon");
    if (!svg || reduceMotion.matches) return;
    const motion = button.dataset.command === "stop" ? "shake" : "spin";
    svg.classList.remove("is-icon-animated");
    void svg.offsetWidth;
    svg.dataset.iconMotion = motion;
    svg.classList.add("is-icon-animated");
  });
})();
