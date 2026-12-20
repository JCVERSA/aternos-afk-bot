"use strict";

// Charge la mascotte sauvegardée sur la page de login
(() => {
  const storageKey = "afk-dashboard-mascot";
  let mascotName = "01_teacup"; // Défaut

  try {
    const saved = localStorage.getItem(storageKey);
    if (saved) mascotName = saved;
  } catch {
    // localStorage bloqué, on garde le défaut
  }

  const src = `/mascots/${mascotName}.webp`;

  // Met à jour toutes les mascottes sur la page de login
  const mascots = document.querySelectorAll(".brand-mascot, .auth-mascot-hero");
  mascots.forEach((img) => {
    img.src = src;
  });
})();
