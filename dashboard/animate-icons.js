"use strict";

// Anime les icônes SVG Phosphor existantes (inspiré de animateicons)
// Ne remplace rien, ajoute juste des animations CSS
(() => {
  // Mapping : icône ID → animation CSS
  const animations = {
    "i-refresh": "spin",
    "i-restart": "spin-reverse",
    "i-settings": "rotate-pulse",
    "i-play": "bounce",
    "i-stop": "shake",
    "i-check": "scale-in",
    "i-error": "shake",
    "i-wait": "pulse",
    "i-logout": "slide-right",
  };

  // Ajoute une classe d'animation temporaire
  function animateIcon(svg, animationClass, duration = 600) {
    if (!svg || svg.classList.contains("animating")) return;

    svg.classList.add("animating", animationClass);
    setTimeout(() => {
      svg.classList.remove("animating", animationClass);
    }, duration);
  }

  // Détecte l'icône utilisée dans un SVG
  function getIconId(svg) {
    const use = svg.querySelector("use");
    if (!use) return null;
    const href = use.getAttribute("href");
    return href ? href.substring(1) : null;
  }

  // Animation au hover sur éléments interactifs
  document.addEventListener("mouseover", (e) => {
    const target = e.target.closest(".glass-interactive, .nav-link, .button");
    if (!target) return;

    const svg = target.querySelector("svg.icon");
    if (!svg) return;

    const iconId = getIconId(svg);
    const animation = animations[iconId];

    if (animation) {
      animateIcon(svg, `icon-${animation}`, 600);
    } else {
      // Animation par défaut pour toutes les autres icônes
      animateIcon(svg, "icon-bounce", 400);
    }
  });

  // Animation au click sur boutons de commande
  document.addEventListener("click", (e) => {
    const button = e.target.closest("[data-command], .button.primary");
    if (!button) return;

    const svg = button.querySelector("svg.icon");
    if (!svg) return;

    const iconId = getIconId(svg);

    // Animation spécifique selon la commande
    if (button.dataset.command === "start") {
      animateIcon(svg, "icon-bounce", 500);
    } else if (button.dataset.command === "stop") {
      animateIcon(svg, "icon-shake", 500);
    } else if (button.dataset.command === "restart") {
      animateIcon(svg, "icon-spin", 800);
    } else {
      animateIcon(svg, "icon-scale-in", 400);
    }
  });

  // Animation continue pour refresh busy
  const refreshButton = document.getElementById("refresh-button");
  if (refreshButton) {
    const observer = new MutationObserver((mutations) => {
      mutations.forEach((mutation) => {
        if (mutation.attributeName === "aria-busy") {
          const svg = refreshButton.querySelector("svg.icon");
          if (refreshButton.getAttribute("aria-busy") === "true") {
            svg?.classList.add("icon-spinning");
          } else {
            svg?.classList.remove("icon-spinning");
          }
        }
      });
    });

    observer.observe(refreshButton, { attributes: true });
  }
})();
