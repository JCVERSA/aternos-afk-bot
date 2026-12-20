"use strict";

// Remplace les icônes Phosphor statiques par line-md animées via Iconify
(() => {
  // Mapping : id Phosphor → icône line-md
  const iconMap = {
    "i-overview": "line-md:grid-3-twotone",
    "i-settings": "line-md:cog-loop",
    "i-terminal": "line-md:chevron-small-triple-right",
    "i-cpu": "line-md:loading-twotone-loop",
    "i-server": "line-md:laptop-twotone",
    "i-logout": "line-md:log-out",
    "i-refresh": "line-md:rotate-270",
    "i-restart": "line-md:rotate-90",
    "i-play": "line-md:play-filled-to-pause-transition",
    "i-stop": "line-md:pause-to-play-filled-transition",
    "i-check": "line-md:confirm-circle-twotone",
    "i-wait": "line-md:loading-alt-loop",
    "i-off": "line-md:switch-off-filled-to-switch-filled-transition",
    "i-error": "line-md:alert-circle-twotone",
  };

  // Charge Iconify si pas déjà présent
  if (!window.Iconify) {
    const script = document.createElement("script");
    script.src = "https://code.iconify.design/3/3.1.1/iconify.min.js";
    script.async = true;
    document.head.appendChild(script);
  }

  // Remplace tous les <use href="#i-xxx"> par des icônes Iconify
  function replaceIcons() {
    document.querySelectorAll("use").forEach((use) => {
      const href = use.getAttribute("href");
      if (!href || !href.startsWith("#")) return;

      const id = href.substring(1);
      const lineIcon = iconMap[id];
      if (!lineIcon) return;

      // Crée un span iconify pour remplacer le SVG
      const icon = document.createElement("span");
      icon.className = "iconify icon-animated";
      icon.setAttribute("data-icon", lineIcon);
      icon.setAttribute("aria-hidden", "true");

      // Remplace le parent <svg> complet
      const svg = use.closest("svg.icon");
      if (svg && svg.parentNode) {
        svg.parentNode.replaceChild(icon, svg);
      }
    });
  }

  // Attends que le DOM soit prêt
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", replaceIcons);
  } else {
    replaceIcons();
  }

  // Animation au hover sur boutons/nav-links
  document.addEventListener("mouseover", (e) => {
    const target = e.target.closest(".glass-interactive, .nav-link, .button");
    if (!target) return;

    const icon = target.querySelector(".iconify");
    if (icon) {
      icon.style.animation = "icon-bounce 0.6s ease";
      setTimeout(() => {
        icon.style.animation = "";
      }, 600);
    }
  });

  // Animation au click sur boutons de commande
  document.addEventListener("click", (e) => {
    const button = e.target.closest("[data-command]");
    if (!button) return;

    const icon = button.querySelector(".iconify");
    if (icon) {
      icon.style.animation = "icon-pulse 0.4s ease";
      setTimeout(() => {
        icon.style.animation = "";
      }, 400);
    }
  });
})();
