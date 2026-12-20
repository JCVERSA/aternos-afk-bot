"use strict";

// Lottie animated icons to replace static Phosphor SVGs
// Using lottie-web (vanilla JS, no React)
(() => {
  // Load lottie-web from CDN
  if (!window.lottie) {
    const script = document.createElement("script");
    script.src = "https://cdnjs.cloudflare.com/ajax/libs/lottie-web/5.12.2/lottie.min.js";
    script.async = false; // Synchronous to ensure it loads before we use it
    document.head.appendChild(script);

    script.onload = () => initLottieIcons();
    return;
  }

  initLottieIcons();

  function initLottieIcons() {
    // Mapping: icon ID → LottieFiles URL (free animated icons)
    const lottieIcons = {
      "i-refresh": "https://assets4.lottiefiles.com/packages/lf20_xyadoh9h.json", // Rotating arrows
      "i-restart": "https://assets9.lottiefiles.com/packages/lf20_totrpejr.json", // Restart circle
      "i-settings": "https://assets2.lottiefiles.com/packages/lf20_dews3j6m.json", // Gear spinning
      "i-play": "https://assets3.lottiefiles.com/packages/lf20_yfsxtjjl.json", // Play button
      "i-stop": "https://assets5.lottiefiles.com/packages/lf20_l9bcfk19.json", // Stop button
      "i-check": "https://assets9.lottiefiles.com/packages/lf20_w51pcehl.json", // Checkmark draw
      "i-error": "https://assets1.lottiefiles.com/packages/lf20_tl52xzvn.json", // Error X
      "i-wait": "https://assets8.lottiefiles.com/packages/lf20_a2chheio.json", // Loading spinner
      "i-logout": "https://assets7.lottiefiles.com/packages/lf20_dhy4ne7r.json", // Logout arrow
      "i-overview": "https://assets3.lottiefiles.com/packages/lf20_qmfs6c3i.json", // Grid
      "i-terminal": "https://assets4.lottiefiles.com/packages/lf20_4zyitnvy.json", // Console
      "i-cpu": "https://assets2.lottiefiles.com/packages/lf20_tll0j4bb.json", // CPU chip
      "i-server": "https://assets1.lottiefiles.com/packages/lf20_vpd0deuk.json", // Server
    };

    // Replace all Phosphor <svg> with Lottie containers
    document.querySelectorAll("svg.icon").forEach((svg) => {
      const use = svg.querySelector("use");
      if (!use) return;

      const href = use.getAttribute("href");
      const iconId = href ? href.substring(1) : null;
      const lottieUrl = lottieIcons[iconId];

      if (!lottieUrl) return;

      // Create Lottie container
      const container = document.createElement("span");
      container.className = "lottie-icon";
      container.style.cssText = "display:inline-block;width:18px;height:18px;";

      // Replace SVG with Lottie
      svg.parentNode.replaceChild(container, svg);

      // Load Lottie animation
      const anim = window.lottie.loadAnimation({
        container: container,
        renderer: "svg",
        loop: iconId === "i-wait" || iconId === "i-refresh", // Loop loading/refresh
        autoplay: false,
        path: lottieUrl,
      });

      // Store reference for hover control
      container._lottieAnim = anim;
      container.dataset.iconId = iconId;
    });

    // Hover interactions: play on enter, reset on leave
    document.addEventListener("pointerenter", (e) => {
      const target = e.target.closest(".glass-interactive, .nav-link, .button");
      if (!target) return;

      const lottie = target.querySelector(".lottie-icon");
      if (lottie?._lottieAnim) {
        lottie._lottieAnim.goToAndPlay(0);
      }
    }, true);

    document.addEventListener("pointerleave", (e) => {
      const target = e.target.closest(".glass-interactive, .nav-link, .button");
      if (!target) return;

      const lottie = target.querySelector(".lottie-icon");
      if (lottie?._lottieAnim && !lottie.dataset.iconId.match(/wait|refresh/)) {
        lottie._lottieAnim.goToAndStop(0);
      }
    }, true);

    // Click interactions
    document.addEventListener("click", (e) => {
      const button = e.target.closest("[data-command]");
      if (!button) return;

      const lottie = button.querySelector(".lottie-icon");
      if (lottie?._lottieAnim) {
        lottie._lottieAnim.goToAndPlay(0);
      }
    });

    // Auto-play looping icons (wait, refresh when busy)
    const refreshButton = document.getElementById("refresh-button");
    if (refreshButton) {
      const observer = new MutationObserver(() => {
        const lottie = refreshButton.querySelector(".lottie-icon");
        if (!lottie?._lottieAnim) return;

        if (refreshButton.getAttribute("aria-busy") === "true") {
          lottie._lottieAnim.loop = true;
          lottie._lottieAnim.play();
        } else {
          lottie._lottieAnim.loop = false;
          lottie._lottieAnim.goToAndStop(0);
        }
      });
      observer.observe(refreshButton, { attributes: true });
    }
  }
})();
