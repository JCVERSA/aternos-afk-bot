"use strict";

(() => {
  // Dashboard-sized exports of the original PNGs in assets/ at c2e7a5b5c76f50e8f2e8fd0f844afdaa126086f1.
  const mascots = [
    "01_teacup", "02_lightbulb", "03_cactus", "04_mitten", "05_soft_serve",
    "06_dumpling", "07_paper_lantern", "08_sun_disc", "09_snail_shell", "10_padlock",
    "11_cupcake", "12_scallop_shell", "13_paper_bag", "14_cassette_tape", "15_cookie",
    "16_avocado_half", "17_pretzel", "18_mailbox", "19_lighthouse", "20_thread_spool",
    "21_popsicle", "22_rain_boot", "23_pine_cone", "24_ocean_wave", "25_toast_slice",
    "26_bauhaus_stack", "27_memphis_blob", "28_swiss_quarter_circle", "29_woven_textile", "30_cyanotype",
    "31_mochi", "32_voxel_sprite", "33_low_poly_rock", "34_toy_block", "35_watercolor_blob",
    "36_chalk_drawing", "37_hardcover_book", "38_macrame", "39_kintsugi_bowl", "40_boba_cup",
    "41_art_deco_fan", "42_tree_ring_slice", "43_coiled_spring", "44_lollipop", "45_ringed_planet",
    "46_molar_tooth", "47_straw_sun_hat", "48_kitchen_sponge", "49_candle_stub", "50_impasto_blob",
    "01_cloche-laiton", "01_sunrise-demi-disque", "02_monoline", "02_poire",
    "03_cube-rouge-pixel", "03_fantome-risographie", "04_fleur-papier-decoupe", "04_pilier-ivoire",
    "05_champignon-pate-a-modeler", "05_macaron", "06_cone-menthe", "06_robot-pixel-art",
    "07_boite-isometrique", "07_pot-denim", "08_explosion-pop-art", "08_feuille-jade",
    "09_nuage-violet-duveteux", "09_vase-art-nouveau", "10_etoile-chrome-y2k", "10_trio-bulles",
    "11_diamant-bleu", "11_patch-brode", "12_enso-encre", "12_tonneau-bois",
    "13_ecrou-blueprint", "13_pomme-de-terre", "14_banane", "14_vitrail",
    "15_bateau-origami", "15_gumdrop-fraise", "16_arche-pierre", "16_tonneau-linogravure",
    "17_ecran-retro", "17_gourde-verre-souffle", "18_collage-papier-dechire", "18_gland",
    "19_blob-aurore", "19_gelule-bicolore", "20_quille-rubber-hose", "20_slime-jaune",
    ...[1, 2].flatMap((grid) => Array.from({ length: 20 }, (_, i) =>
      `mascotte_grille${grid}_${String(i + 1).padStart(2, "0")}`)),
  ];

  const images = document.querySelectorAll(".brand-mascot");
  const button = document.getElementById("brand-mascot");
  const status = document.getElementById("mascot-status");
  const storageKey = "afk-dashboard-mascot";
  let current = 0;

  try {
    current = Math.max(0, mascots.indexOf(localStorage.getItem(storageKey)));
  } catch { /* Storage can be blocked; the button still works in this page. */ }

  const preloader = new Image();
  function preloadNext() {
    preloader.src = `/mascots/${mascots[(current + 1) % mascots.length]}.webp`;
  }

  function showMascot() {
    const src = `/mascots/${mascots[current]}.webp`;
    images.forEach((image) => { image.src = src; });
  }

  if (current !== 0) showMascot();
  preloadNext();
  button.addEventListener("click", () => {
    current = (current + 1) % mascots.length;
    showMascot();
    preloadNext();
    status.textContent = `Mascotte ${current + 1} sur ${mascots.length}`;
    try {
      localStorage.setItem(storageKey, mascots[current]);
    } catch { /* No persistence when storage is blocked. */ }
  });
})();
