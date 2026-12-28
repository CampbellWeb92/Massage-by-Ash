// Run before the page content and independently of the external booking scripts.
(() => {
  "use strict";

  const AGE_GATE_KEY = "massageByAshAgeVerifiedSessionV4";

  const byId = (id) => document.getElementById(id);

  // Age gate
  const ageGate = byId("ageGateModal");
  const enterButton = byId("ageGateEnter");
  const exitButton = byId("ageGateExit");
  let previouslyFocusedElement = null;

  const getFocusableElements = () => {
    if (!ageGate) return [];
    return [...ageGate.querySelectorAll(
      'button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
    )].filter((element) =>
      !element.hasAttribute("disabled") &&
      !element.hidden &&
      element.getClientRects().length > 0
    );
  };

  const openAgeGate = () => {
    if (!ageGate) return;
    previouslyFocusedElement = document.activeElement;
    ageGate.hidden = false;
    ageGate.setAttribute("aria-hidden", "false");
    document.body.classList.add("modal-open");
    ageGate.classList.add("is-active");
    const keepFocusInDialog = () => {
      if (ageGate.classList.contains("is-active") && !ageGate.contains(document.activeElement)) {
        enterButton?.focus({ preventScroll: true });
      }
    };
    window.requestAnimationFrame(keepFocusInDialog);
    if (window.location.hash) {
      window.addEventListener("load", () => window.requestAnimationFrame(keepFocusInDialog), { once: true });
    }
  };

  const closeAgeGate = () => {
    if (!ageGate) return;
    ageGate.classList.remove("is-active");
    document.body.classList.remove("modal-open");
    window.setTimeout(() => {
      ageGate.hidden = true;
      ageGate.setAttribute("aria-hidden", "true");
      previouslyFocusedElement?.focus?.();
    }, 250);
  };

  const hasVerifiedAge = () => {
    try {
      return window.sessionStorage.getItem(AGE_GATE_KEY) === "true";
    } catch {
      return false;
    }
  };

  if (hasVerifiedAge()) {
    if (ageGate) {
      ageGate.hidden = true;
      ageGate.setAttribute("aria-hidden", "true");
    }
  } else {
    openAgeGate();
  }

  enterButton?.addEventListener("click", () => {
    try {
      window.sessionStorage.setItem(AGE_GATE_KEY, "true");
    } catch {
      // The gate can still close when storage is unavailable.
    }
    closeAgeGate();
  });

  exitButton?.addEventListener("click", () => {
    try {
      window.sessionStorage.removeItem(AGE_GATE_KEY);
    } catch {
      // Ignore storage restrictions.
    }

    if (window.history.length > 1 && document.referrer) {
      window.history.back();
    } else {
      window.location.replace("about:blank");
    }
  });

  ageGate?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      enterButton?.focus();
      return;
    }

    if (event.key !== "Tab") return;
    const focusable = getFocusableElements();
    if (!focusable.length) return;

    const first = focusable[0];
    const last = focusable[focusable.length - 1];

    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
})();
