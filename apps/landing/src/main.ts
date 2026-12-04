import "./app.css";
import { heroScript } from "./demos/hero.ts";
import { fitStages, playWhenVisible, reducedMotion } from "./demos/stage.ts";
import { showStep, tourScript } from "./demos/tour.ts";
import { TOUR } from "./demos/tour-calls.ts";

const THEME_KEY = "torvel.landing.theme";

function initTheme() {
  const button = document.querySelector<HTMLButtonElement>("[data-theme-toggle]");
  button?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      // Storage can be off (private windows); the choice then lasts for this page only.
    }
  });
}

function initHero() {
  const root = document.querySelector<HTMLElement>('[data-demo="hero"]');
  if (!root) return;
  fitStages(root);
  playWhenVisible(root, heroScript);
}

function initTour() {
  const root = document.querySelector<HTMLElement>('[data-demo="tour"]');
  const figure = root?.querySelector<HTMLElement>(".tour-figure");
  if (!root || !figure) return;
  fitStages(figure);
  const tabs = [...root.querySelectorAll<HTMLButtonElement>("[data-tour-tab]")];
  const stages = [...figure.querySelectorAll<HTMLElement>(".fx-stage")];
  let index = 0;
  const select = (i: number) => {
    tabs.forEach((t, j) => {
      t.setAttribute("aria-selected", String(j === i));
      t.tabIndex = j === i ? 0 : -1;
      t.toggleAttribute("data-playing", j === i && !reducedMotion());
    });
    const step = TOUR[i];
    if (step) figure.setAttribute("aria-label", `${step.label}: ${step.ask}`);
  };
  const player = playWhenVisible(
    figure,
    tourScript(
      () => index,
      (i) => {
        index = Math.max(0, i);
        if (i >= 0) select(i);
      },
    ),
  );
  const choose = (i: number) => {
    index = i;
    select(i);
    const step = TOUR[i];
    if (reducedMotion() && step) for (const s of stages) showStep(s, step.id, 5);
    else player.restart();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => choose(i));
    tab.addEventListener("keydown", (e) => {
      const last = tabs.length - 1;
      const to = TAB_KEYS[e.key]?.(i, last);
      if (to === undefined) return;
      e.preventDefault();
      tabs[to]?.focus();
      choose(to);
    });
  });
}

/** Arrow keys, Home and End move between tabs, wrapping at the ends (the ARIA tabs pattern). */
const TAB_KEYS: Record<string, (i: number, last: number) => number> = {
  ArrowRight: (i, last) => (i === last ? 0 : i + 1),
  ArrowLeft: (i, last) => (i === 0 ? last : i - 1),
  Home: () => 0,
  End: (_, last) => last,
};

/** Sets a demo up only when it comes near the viewport, so loading the page does no demo work. */
function whenNear(selector: string, init: () => void) {
  const el = document.querySelector(selector);
  if (!el) return;
  const io = new IntersectionObserver(
    (entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      io.disconnect();
      init();
    },
    { rootMargin: "600px 0px" },
  );
  io.observe(el);
}

initTheme();
whenNear('[data-demo="hero"]', initHero);
whenNear('[data-demo="tour"]', initTour);
