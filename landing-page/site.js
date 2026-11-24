const menu = document.querySelector(".menu-toggle");
const nav = document.querySelector("#site-nav");
const header = menu.closest("header");

function setMenu(open) {
  menu.setAttribute("aria-expanded", String(open));
  nav.classList.toggle("is-open", open);
}

menu.addEventListener("click", () =>
  setMenu(menu.getAttribute("aria-expanded") === "false"),
);
nav.addEventListener("click", (event) => {
  if (event.target.closest("a")) setMenu(false);
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menu.getAttribute("aria-expanded") === "true") {
    setMenu(false);
    menu.focus();
  }
});

document.addEventListener("click", (event) => {
  if (!header.contains(event.target)) setMenu(false);
});
header.addEventListener("focusout", (event) => {
  if (!header.contains(event.relatedTarget)) setMenu(false);
});
matchMedia("(max-width: 800px)").addEventListener("change", () =>
  setMenu(false),
);

const waitlistDialog = document.querySelector("#waitlist-dialog");
const waitlistForm = waitlistDialog.querySelector("form");
const waitlistStatus = waitlistForm.querySelector(".waitlist-status");

for (const link of document.querySelectorAll(
  '[data-account-action][href="/login"]',
)) {
  const trigger = document.createElement("button");
  trigger.type = "button";
  trigger.className = link.className;
  if (link.id) trigger.id = link.id;
  trigger.textContent = link.textContent;
  trigger.setAttribute("aria-haspopup", "dialog");
  trigger.setAttribute("aria-controls", waitlistDialog.id);
  link.replaceWith(trigger);
  trigger.addEventListener("click", () => {
    waitlistStatus.textContent = "";
    waitlistDialog.showModal();
  });
}

waitlistDialog
  .querySelector(".waitlist-close")
  .addEventListener("click", () => waitlistDialog.close());
waitlistDialog.addEventListener("click", (event) => {
  if (event.target !== waitlistDialog) return;
  const bounds = waitlistDialog.getBoundingClientRect();
  if (
    event.clientX < bounds.left ||
    event.clientX > bounds.right ||
    event.clientY < bounds.top ||
    event.clientY > bounds.bottom
  )
    waitlistDialog.close();
});
waitlistForm.addEventListener("submit", (event) => {
  event.preventDefault();
  waitlistStatus.textContent = "This preview doesn’t submit your details yet.";
});

const jobEnding = document.querySelector("#prompt-job");
const jobEndings = [jobEnding.textContent, "an account executive.", "an SDR."];
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const holdDuration = 2200;
let jobIndex = 0;
let visibleCharacters = jobEndings[0].length;
let deleting = true;
let animationTimer;

function animateEnding() {
  const ending = jobEndings[jobIndex];
  visibleCharacters += deleting ? -1 : 1;
  jobEnding.textContent = ending.slice(0, visibleCharacters);

  if (deleting && visibleCharacters === 0) {
    jobIndex = (jobIndex + 1) % jobEndings.length;
    deleting = false;
    animationTimer = setTimeout(animateEnding, 250);
  } else if (!deleting && visibleCharacters === ending.length) {
    deleting = true;
    animationTimer = setTimeout(animateEnding, holdDuration);
  } else {
    animationTimer = setTimeout(animateEnding, deleting ? 42 : 78);
  }
}

function resetPromptAnimation() {
  clearTimeout(animationTimer);
  jobIndex = 0;
  visibleCharacters = jobEndings[0].length;
  deleting = true;
  jobEnding.textContent = jobEndings[0];
  if (!reducedMotion.matches) {
    animationTimer = setTimeout(animateEnding, holdDuration);
  }
}

reducedMotion.addEventListener("change", resetPromptAnimation);
resetPromptAnimation();

const assistantSlot = document.querySelector(".assistant-slot");
const assistantCurrent = document.querySelector(".assistant-current");
const assistantWordmark = assistantCurrent.querySelector(".assistant-wordmark");
const assistantLogo = assistantCurrent.querySelector(".assistant-logo");
const assistantName = assistantCurrent.querySelector(".assistant-name");
const assistants = [
  {
    name: "Claude",
    logo: "claude-logo.svg",
    wordmark: "claude-wordmark.svg",
    brand: "claude",
  },
  {
    name: "ChatGPT",
    logo: "chatgpt-logo.svg",
    brand: "chatgpt",
  },
  { name: "Grok Bot", logo: "grok-bot-logo.svg", brand: "grok" },
  { name: "Muse", logo: "muse-logo.svg", brand: "muse" },
];
let assistantIndex = 0;
let assistantTimer;
let assistantSwapTimer;

for (const assistant of assistants.slice(1)) {
  const image = new Image();
  image.src = `/landing-assets/assets/${assistant.logo}`;
  if (assistant.wordmark) {
    const wordmark = new Image();
    wordmark.src = `/landing-assets/assets/${assistant.wordmark}`;
  }
}

function rotateAssistant() {
  if (document.hidden || reducedMotion.matches) return;
  assistantCurrent.classList.add("is-swapping");
  assistantSwapTimer = setTimeout(() => {
    assistantIndex = (assistantIndex + 1) % assistants.length;
    const assistant = assistants[assistantIndex];
    assistantLogo.src = `/landing-assets/assets/${assistant.logo}`;
    if (assistant.wordmark) {
      assistantWordmark.src = `/landing-assets/assets/${assistant.wordmark}`;
    }
    assistantName.textContent = assistant.name;
    assistantSlot.dataset.assistant = assistant.brand;
    assistantCurrent.classList.remove("is-swapping");
  }, 180);
}

// The first swap lands within a second of load so visitors see the names change before they scroll.
const assistantFirstSwap = 900;
const assistantHold = 1300;

function resetAssistantRotation() {
  clearTimeout(assistantTimer);
  clearInterval(assistantTimer);
  clearTimeout(assistantSwapTimer);
  assistantCurrent.classList.remove("is-swapping");
  if (!reducedMotion.matches) {
    assistantTimer = setTimeout(() => {
      rotateAssistant();
      assistantTimer = setInterval(rotateAssistant, assistantHold);
    }, assistantFirstSwap);
  }
}

reducedMotion.addEventListener("change", resetAssistantRotation);
resetAssistantRotation();

const logoBanner = document.querySelector(".logo-banner");
const logoMarqueeToggle = logoBanner.querySelector(".logo-marquee-toggle");

function syncLogoMarqueeToggle() {
  logoMarqueeToggle.hidden = reducedMotion.matches;
  logoMarqueeToggle.setAttribute(
    "aria-label",
    logoBanner.classList.contains("is-paused")
      ? "Play logo animation"
      : "Pause logo animation",
  );
}

logoMarqueeToggle.addEventListener("click", () => {
  logoBanner.classList.toggle("is-paused");
  syncLogoMarqueeToggle();
});
reducedMotion.addEventListener("change", syncLogoMarqueeToggle);
syncLogoMarqueeToggle();

function mountLaunchFilm() {
  const film = document.querySelector("#candidate-evaluation-demo");
  const video = film.querySelector("video");
  const toggle = film.querySelector("button");
  const still = film.querySelector("picture img");
  const tallStill = film.querySelector("picture source");
  const description = film.querySelector("figcaption");
  const portrait = matchMedia("(max-width: 640px)");
  const stories = [
    [
      "engineer",
      "Maya Patel",
      "founding engineer",
      "An incident review shows that failed imports page a founder. Provena finds a platform lead who authored the redesign and led the migration.",
    ],
    [
      "executive",
      "Alex Chen",
      "account executive",
      "The CTO runs every pilot. Provena finds a solutions engineer who designed a pilot and closed the deal.",
    ],
    [
      "sdr",
      "Sam Rivera",
      "sales development rep",
      "New reps have an empty pipeline. Provena finds a growth associate who wrote the outbound playbook and opened a territory.",
    ],
  ];
  let story = 0;
  let visible = false;
  let wantsMotion = !reducedMotion.matches;
  let loadId = 0;
  let resumeAt = 0;
  function label() {
    toggle.setAttribute(
      "aria-label",
      wantsMotion ? "Pause recruiting animation" : "Play recruiting animation",
    );
  }
  function url(aspect, extension) {
    return "/brand/films/" + stories[story][0] + "-" + aspect + "." + extension;
  }
  function sync() {
    if (!visible || document.hidden || !wantsMotion) {
      video.pause();
      return;
    }
    if (!video.hasAttribute("src"))
      video.src = url(portrait.matches ? "tall" : "wide", "mp4");
    const id = loadId;
    video.play().catch((error) => {
      if (id !== loadId || error.name === "AbortError") return;
      wantsMotion = false;
      label();
    });
  }
  function resetFilm(start) {
    ++loadId;
    resumeAt = start;
    video.pause();
    video.removeAttribute("src");
    video.load();
    film.classList.remove("is-playing");
    still.src = url("wide", "webp");
    tallStill.srcset = url("tall", "webp");
    const [, name, role, context] = stories[story];
    description.textContent =
      "Illustrative " +
      role +
      " search. The same prompt appears in Claude, Grok Bot, and ChatGPT with Provena connected. " +
      context +
      " A verified detail moves from the source record into an email to " +
      name +
      ". The candidate replies. The founder approves the introduction in Slack with both sources attached. The card folds into a Wednesday calendar invite at 10:30.";
    label();
    sync();
  }
  video.addEventListener("loadedmetadata", () => {
    if (resumeAt > 0 && Number.isFinite(video.duration)) {
      video.currentTime = Math.min(resumeAt, video.duration - 0.1);
      resumeAt = 0;
    }
  });
  video.addEventListener("playing", () => film.classList.add("is-playing"));
  video.addEventListener("error", () => {
    if (!video.hasAttribute("src")) return;
    film.classList.remove("is-playing");
    wantsMotion = false;
    label();
  });
  toggle.addEventListener("click", () => {
    wantsMotion = !wantsMotion;
    if (video.error && wantsMotion) {
      resetFilm(0);
      return;
    }
    label();
    sync();
  });
  portrait.addEventListener("change", () => resetFilm(video.currentTime));
  reducedMotion.addEventListener("change", () => {
    wantsMotion = !reducedMotion.matches;
    resetFilm(0);
  });
  document.addEventListener("visibilitychange", sync);
  new IntersectionObserver(
    ([entry]) => {
      // Wait until most of the film is on screen so visitors see it from its opening shot.
      visible = entry.isIntersecting && entry.intersectionRatio >= 0.6;
      sync();
    },
    { threshold: [0, 0.6] },
  ).observe(film);
  document.querySelector(".prompt-send").addEventListener("click", (event) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    story = jobIndex;
    wantsMotion = !reducedMotion.matches;
    resetFilm(0);
  });
  toggle.hidden = false;
  resetFilm(0);
}
mountLaunchFilm();

const featureScroller = document.querySelector("#product-features");
const featureSwitcher = featureScroller.querySelector(".feature-switcher");
const featureButtons = [
  ...featureSwitcher.querySelectorAll(".feature-buttons button"),
];
const featureStatus = featureSwitcher.querySelector(".feature-status");
const featurePauseMark = document.createElement("span");
featurePauseMark.className = "feature-pause-mark";
featurePauseMark.setAttribute("aria-hidden", "true");
const featurePanels = featureButtons.map((button) =>
  document.getElementById(button.getAttribute("aria-controls")),
);
const featurePanelGroup = featureScroller.querySelector(".feature-panels");
const featureDuration = 14_000;
const defaultMilestones = [450, 1400, 2350, 3450, 4650];
const panelMilestones = {
  sourcing: [3300, 7300],
  evaluation: [900, 2200],
  "candidate-intelligence": [3300, 7300],
  pipeline: [2100, 4200, 6300, 8500, 10500],
};
const demoMilestones = featurePanels.map(
  (panel) => panelMilestones[panel.id] ?? defaultMilestones,
);
const featureDemos = featurePanels.map((panel) =>
  panel.querySelector(".feature-demo"),
);
let currentFeature = 0;
let featureElapsed = 0;
let featureFrame = null;
let lastFeatureFrame = null;
let featureArtVisible = false;
let featurePlaying = !reducedMotion.matches;

const artObserver = new IntersectionObserver(
  (entries) => {
    const activeArt =
      featurePanels[currentFeature].querySelector(".feature-art");
    const entry = entries.find((update) => update.target === activeArt);
    if (!entry) return;
    featureArtVisible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
    scheduleFeatureTimer();
  },
  { threshold: 0.25 },
);

function showDemoStep(step) {
  const demo = featureDemos[currentFeature];
  const value = String(step);
  if (demo.dataset.step === value) return;
  const choice = demo.querySelector(`input[type="radio"][value="${step}"]`);
  if (choice) choice.checked = true;
  demo.dataset.step = value;
  demo.style.setProperty("--demo-step", value);
}

function showFeature(index) {
  artObserver.disconnect();
  featureArtVisible = false;
  currentFeature = index;
  artObserver.observe(featurePanels[index].querySelector(".feature-art"));
  featureElapsed = 0;
  lastFeatureFrame = null;

  featurePanels.forEach((panel, panelIndex) => {
    const active = index === panelIndex;
    panel.classList.toggle("is-current", active);
    panel.inert = !active;
    const button = featureButtons[panelIndex];
    button.style.removeProperty("--feature-progress");
    if (active) {
      button.setAttribute("aria-current", "step");
    } else {
      button.removeAttribute("aria-current");
      button.removeAttribute("aria-description");
      button.removeAttribute("title");
    }
  });

  showDemoStep(
    reducedMotion.matches || !featurePlaying ? demoMilestones[index].length : 0,
  );
  renderFeaturePlayback();
}

function updateFeatureTimer(timestamp) {
  featureFrame = null;
  if (lastFeatureFrame !== null) featureElapsed += timestamp - lastFeatureFrame;
  lastFeatureFrame = timestamp;

  if (featureElapsed >= featureDuration)
    showFeature((currentFeature + 1) % featurePanels.length);

  featureButtons[currentFeature].style.setProperty(
    "--feature-progress",
    featureElapsed / featureDuration,
  );
  if (!reducedMotion.matches) {
    const milestones = demoMilestones[currentFeature];
    const nextMilestone = milestones.findIndex((time) => time > featureElapsed);
    showDemoStep(nextMilestone === -1 ? milestones.length : nextMilestone);
  }
  scheduleFeatureTimer();
}

function scheduleFeatureTimer() {
  const canPlay =
    featurePlaying &&
    featureArtVisible &&
    !document.hidden &&
    !featurePanelGroup.contains(document.activeElement);

  if (!canPlay) {
    if (featureFrame !== null) cancelAnimationFrame(featureFrame);
    featureFrame = null;
    lastFeatureFrame = null;
    return;
  }

  if (featureFrame === null)
    featureFrame = requestAnimationFrame(updateFeatureTimer);
}

function renderFeaturePlayback() {
  const activeButton = featureButtons[currentFeature];
  const action = featurePlaying
    ? "Pause automatic rotation"
    : "Resume automatic rotation";
  activeButton.setAttribute("aria-description", action);
  activeButton.title = action;
  if (featurePlaying) featurePauseMark.remove();
  else if (featurePauseMark.parentNode !== activeButton)
    activeButton.append(featurePauseMark);
  scheduleFeatureTimer();
}

function linkedFeatureIndex(hash) {
  const target = document.getElementById(hash.slice(1));
  return featurePanels.findIndex((panel) => target && panel.contains(target));
}

function openLinkedFeature() {
  const index = linkedFeatureIndex(document.location.hash);
  if (index === -1) return;
  showFeature(index);
  featureScroller.scrollIntoView({ block: "start", behavior: "instant" });
}

featureScroller.classList.add("is-enhanced");
featureSwitcher.hidden = false;
showFeature(Math.max(0, linkedFeatureIndex(document.location.hash)));
if (linkedFeatureIndex(document.location.hash) !== -1) {
  addEventListener("pageshow", () => requestAnimationFrame(openLinkedFeature), {
    once: true,
  });
}

featureButtons.forEach((button, index) => {
  button.addEventListener("click", () => {
    if (index !== currentFeature) {
      showFeature(index);
      return;
    }
    featurePlaying = !featurePlaying;
    featureStatus.textContent = featurePlaying
      ? "Feature rotation resumed."
      : "Feature rotation paused.";
    renderFeaturePlayback();
  });
});

document.addEventListener("visibilitychange", scheduleFeatureTimer);
featurePanelGroup.addEventListener("change", (event) => {
  const choice = event.target;
  if (!(choice instanceof HTMLInputElement) || choice.type !== "radio") return;
  const step = Number(choice.value);
  featureElapsed = step === 0 ? 0 : demoMilestones[currentFeature][step - 1];
  lastFeatureFrame = null;
  showDemoStep(step);
});
featurePanelGroup.addEventListener("focusin", scheduleFeatureTimer);
featurePanelGroup.addEventListener("focusout", () =>
  queueMicrotask(scheduleFeatureTimer),
);
reducedMotion.addEventListener("change", (event) => {
  if (event.matches) {
    featurePlaying = false;
    showDemoStep(demoMilestones[currentFeature].length);
  }
  renderFeaturePlayback();
});
addEventListener("hashchange", openLinkedFeature);

const workflowTrack = document.querySelector(".workflow-track");
const workflowStage = workflowTrack.querySelector(".workflow-stage");
const workflowSteps = [...workflowStage.querySelectorAll(".flow > li")];
const workflowNav = workflowStage.querySelector(".scene-nav");
const workflowButtons = [...workflowNav.querySelectorAll("button")];
const workflowScenes = workflowSteps.map((step) =>
  step.querySelector(".flow-scene"),
);
let workflowFrame = null;
let currentScene = -1;
const unit = (value) => Math.max(0, Math.min(1, value));

function drawWorkflow() {
  workflowFrame = null;
  if (reducedMotion.matches) return;
  const focusLine = innerHeight * 0.66;
  const rowTops = workflowSteps.map((step) => step.getBoundingClientRect().top);
  // The line meets the block beneath each animated overlay.
  const centers = workflowScenes.map(
    (scene, i) => rowTops[i] + scene.offsetTop + scene.offsetHeight * 0.62,
  );
  let active = 0;
  workflowSteps.forEach((step, i) => {
    let arrival = 1;
    if (i > 0) {
      const length = centers[i] - centers[i - 1];
      const fill = unit((focusLine - centers[i - 1]) / Math.max(1, length));
      arrival = unit((fill - 0.55) / 0.42);
      step.style.setProperty("--line-length", length + "px");
      step.style.setProperty(
        "--line-start",
        centers[i - 1] - rowTops[i] + "px",
      );
      step.style.setProperty("--line-fill", String(fill));
    }
    step.style.setProperty("--arrival", String(arrival));
    if (arrival > 0) active = i;
    const scene = workflowScenes[i];
    const sceneTop = centers[i] - scene.offsetHeight * 0.62;
    const inView = sceneTop < innerHeight && sceneTop + scene.offsetHeight > 0;
    if (inView && arrival > 0.67 && centers[i] < innerHeight * 0.8) {
      scene.classList.add("is-illustrated");
    }
    scene.style.setProperty("--playback", inView ? "running" : "paused");
  });
  if (active === currentScene) return;
  currentScene = active;
  workflowStage.dataset.scene = String(active + 1);
  workflowButtons.forEach((button, i) => {
    if (i === active) button.setAttribute("aria-current", "step");
    else button.removeAttribute("aria-current");
  });
}
function scheduleWorkflow() {
  if (!reducedMotion.matches && workflowFrame === null)
    workflowFrame = requestAnimationFrame(drawWorkflow);
}
function setWorkflowLayout() {
  workflowTrack.classList.toggle("travel-flow", !reducedMotion.matches);
  workflowNav.hidden = reducedMotion.matches;
  currentScene = -1;
  if (!reducedMotion.matches) drawWorkflow();
}
workflowButtons.forEach((button, i) =>
  button.addEventListener("click", () => {
    workflowScenes[i].scrollIntoView({ block: "center", behavior: "smooth" });
  }),
);
addEventListener("scroll", scheduleWorkflow, { passive: true });
addEventListener("resize", scheduleWorkflow);
addEventListener("load", scheduleWorkflow, { once: true });
document.fonts.ready.then(scheduleWorkflow);
reducedMotion.addEventListener("change", setWorkflowLayout);
setWorkflowLayout();

document.addEventListener("click", (event) => {
  if (
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  )
    return;
  const link = event.target.closest('a[href^="#"]');
  if (!link) return;
  const index = linkedFeatureIndex(link.hash);
  if (index === -1) return;

  event.preventDefault();
  if (document.location.hash !== link.hash)
    history.pushState(null, "", link.hash);
  showFeature(index);
  featureScroller.scrollIntoView({
    block: "start",
    behavior: reducedMotion.matches ? "instant" : "smooth",
  });
});

function mountTechnologyLoop(card, cues) {
  const duration = 6200;
  let animations = [];
  let visible = false;

  function syncPlayback() {
    if (reducedMotion.matches) {
      animations.forEach((animation) => animation.cancel());
      animations = [];
      return;
    }

    if (!visible || document.hidden) {
      animations.forEach((animation) => animation.pause());
      return;
    }

    if (!animations.length) {
      animations = cues.map(({ element, start, end, typing }) => {
        const hidden = typing
          ? { clipPath: "inset(0 100% 0 0)" }
          : { opacity: 0, transform: "translateY(5px)" };
        const shown = typing
          ? { clipPath: "inset(0)" }
          : { opacity: 1, transform: "translateY(0)" };
        return element.animate(
          [
            { ...hidden, offset: 0 },
            {
              ...hidden,
              offset: start / duration,
              easing: typing ? "steps(24)" : "ease-out",
            },
            { ...shown, offset: end / duration },
            { ...shown, offset: 1 },
          ],
          { duration, iterations: Infinity },
        );
      });
    } else {
      animations.forEach((animation) => animation.play());
    }
  }

  new IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
      syncPlayback();
    },
    { threshold: 0.25 },
  ).observe(card);
  document.addEventListener("visibilitychange", syncPlayback);
  reducedMotion.addEventListener("change", syncPlayback);
}

const harnessCard = document.querySelector(".tech-harness");
const harnessCues = [
  ...harnessCard.querySelectorAll(".tech-tool-list li"),
].flatMap((row, index) => {
  const start = 170 + index * 400;
  return [
    { element: row, start, end: start + 380 },
    { element: row.querySelector("i"), start: start + 225, end: start + 510 },
  ];
});
mountTechnologyLoop(harnessCard, harnessCues);

const learningCard = document.querySelector(".tech-learning");
mountTechnologyLoop(learningCard, [
  {
    element: learningCard.querySelector(".tech-feedback-reason"),
    start: 140,
    end: 1250,
    typing: true,
  },
  {
    element: learningCard.querySelector(".tech-memory"),
    start: 1450,
    end: 1850,
  },
  ...Array.from(
    learningCard.querySelectorAll(".tech-memory-changes > div"),
    (element, index) => ({
      element,
      start: 1900 + index * 650,
      end: 2300 + index * 650,
    }),
  ),
  {
    element: learningCard.querySelector(".tech-memory-status"),
    start: 3200,
    end: 3500,
  },
]);

function mountSignalCloud(canvas) {
  const context = canvas.getContext("2d");
  if (!context) return;

  const labels = [
    "Layoffs",
    "Funding information",
    "Employee hired",
    "Companies",
    "Leadership changes",
    "Open roles",
    "Team growth",
    "New investments",
    "Job changes",
  ];
  const shades = [
    "#c0e4e650",
    "#bee8e17a",
    "#c7f0e2ad",
    "#e0f8ebd4",
    "#f5fffa",
  ];
  const clusters = [
    { x: -0.67, y: -0.4, z: -0.1, spreadX: 0.38, spreadY: 0.22, spreadZ: 0.47 },
    { x: -0.24, y: -0.23, z: 0.28, spreadX: 0.5, spreadY: 0.27, spreadZ: 0.34 },
    { x: 0.11, y: 0.03, z: -0.32, spreadX: 0.5, spreadY: 0.32, spreadZ: 0.48 },
    { x: 0.5, y: 0.25, z: 0.18, spreadX: 0.35, spreadY: 0.25, spreadZ: 0.51 },
    { x: 0.6, y: 0.62, z: -0.2, spreadX: 0.22, spreadY: 0.2, spreadZ: 0.3 },
    { x: -0.46, y: 0.47, z: 0.51, spreadX: 0.25, spreadY: 0.25, spreadZ: 0.29 },
  ];
  const jitter = () => Math.random() + Math.random() + Math.random() - 1.5;
  const scatter = () => Math.random() * 2 - 1;
  const points = Array.from({ length: 1650 }, (_, index) => {
    const cluster = clusters[index % clusters.length];
    const isolated = Math.random() < 0.24;
    return {
      x: isolated ? scatter() : cluster.x + jitter() * cluster.spreadX,
      y: isolated ? scatter() * 0.92 : cluster.y + jitter() * cluster.spreadY,
      z: isolated ? scatter() : cluster.z + jitter() * cluster.spreadZ,
      size: isolated ? 0.3 + Math.random() * 0.52 : 0.42 + Math.random() * 0.76,
      screenX: 0,
      screenY: 0,
      depth: 0,
      shade: 0,
    };
  });
  const slots = [
    { side: -1, y: -0.52, offset: 0 },
    { side: 1, y: 0.02, offset: 500 },
    { side: -1, y: 0.53, offset: 960 },
  ];
  let width = 0;
  let height = 0;
  let elapsed = 1500;
  let lastTime = null;
  let frame = null;
  let visible = false;

  function drawTag(slot, index, sizeY) {
    const duration = 4050;
    const time = elapsed + slot.offset;
    const cycle = Math.floor(time / duration);
    const age = time % duration;
    if (slot.cycle !== cycle) {
      const candidates = points.filter(
        (point) =>
          point.depth > 0.17 &&
          point.screenX > 10 &&
          point.screenX < width - 10 &&
          (point.screenX - width / 2) * slot.side > width * 0.07 &&
          Math.abs(point.screenY - height / 2 - sizeY * slot.y) < sizeY * 0.16,
      );
      slot.point = candidates[Math.floor(Math.random() * candidates.length)];
      slot.cycle = cycle;
    }
    if (!slot.point) return;
    const { screenX: x, screenY: y } = slot.point;
    const label = labels[(cycle * slots.length + index) % labels.length];
    const labelWidth = context.measureText(label).width + 14;
    const tagX = Math.max(
      3,
      Math.min(
        width - labelWidth - 3,
        slot.side < 0 ? x - labelWidth - 10 : x + 10,
      ),
    );
    const tagY = Math.max(13, Math.min(height - 13, y - 9));
    context.globalAlpha = Math.min(1, age / 390, (duration - age) / 380);

    context.strokeStyle = "#b7e9cb9f";
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(slot.side < 0 ? tagX + labelWidth : tagX, tagY);
    context.stroke();

    context.beginPath();
    context.arc(x, y, 5.5, 0, 2 * Math.PI);
    context.stroke();
    context.fillStyle = "#eaffd2";
    context.beginPath();
    context.arc(x, y, 2.3, 0, 2 * Math.PI);
    context.fill();

    context.beginPath();
    context.roundRect(tagX, tagY - 10, labelWidth, 20, 3);
    context.fillStyle = "#102b29";
    context.fill();
    context.strokeStyle = "#78bc9ca0";
    context.stroke();
    context.fillStyle = "#e7f8dc";
    context.fillText(label, tagX + 7, tagY);
    context.globalAlpha = 1;
  }

  function draw() {
    if (!width || !height) return;
    const sizeX = Math.min(width * 0.47, height * 0.55);
    const sizeY = Math.min(height * 0.46, width * 0.43);
    const angle = 0.5 + elapsed / 6800;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    context.clearRect(0, 0, width, height);

    for (const point of points) {
      const horizontal = point.x * cos - point.z * sin;
      const depth = point.x * sin + point.z * cos;
      const perspective = 0.91 + depth * 0.13;
      point.depth = depth;
      point.shade = Math.max(
        0,
        Math.min(shades.length - 1, Math.floor((depth + 1) * 2.5)),
      );
      point.screenX =
        width / 2 + (horizontal + point.y * 0.18) * sizeX * perspective;
      point.screenY =
        height / 2 + (point.y - horizontal * 0.2) * sizeY * perspective;
    }

    for (let layer = 0; layer < shades.length; layer++) {
      context.fillStyle = shades[layer];
      context.beginPath();
      for (const point of points) {
        if (point.shade !== layer) continue;
        const radius = point.size * (0.83 + layer * 0.12);
        context.moveTo(point.screenX + radius, point.screenY);
        context.arc(point.screenX, point.screenY, radius, 0, 2 * Math.PI);
      }
      context.fill();
    }

    context.font =
      (width < 240 ? "9px " : "10px ") + getComputedStyle(canvas).fontFamily;
    context.textBaseline = "middle";
    slots.forEach((slot, index) => drawTag(slot, index, sizeY));
  }

  function tick(time) {
    frame = requestAnimationFrame(tick);
    lastTime ??= time;
    const delta = time - lastTime;
    if (delta < 30) return;
    elapsed += Math.min(delta, 100);
    lastTime = time;
    draw();
  }

  function syncPlayback() {
    if (visible && !document.hidden && !reducedMotion.matches) {
      frame ??= requestAnimationFrame(tick);
    } else {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = lastTime = null;
    }
  }

  new ResizeObserver(([entry]) => {
    ({ width, height } = entry.contentRect);
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw();
  }).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncPlayback();
  }).observe(canvas);
  document.addEventListener("visibilitychange", syncPlayback);
  reducedMotion.addEventListener("change", syncPlayback);
}

mountSignalCloud(document.querySelector(".tech-cloud"));

const sectionIndicator = document.querySelector(".section-indicator");
const sectionIndicatorLabel = sectionIndicator.querySelector(
  ".section-indicator-label",
);
const trackedSections = [
  ...document.querySelectorAll("#main > [data-section-name]"),
];
const sectionIndicatorCurrent = sectionIndicator.querySelector(
  ".section-indicator-current",
);
sectionIndicator.querySelector(".section-indicator-total").textContent = String(
  trackedSections.length,
).padStart(2, "0");
let sectionIndicatorFrame = null;

function updateSectionIndicator() {
  sectionIndicatorFrame = null;
  const readingPosition = Math.min(innerHeight * 0.35, 360);
  let currentSection = trackedSections[0];
  for (const section of trackedSections) {
    if (section.getBoundingClientRect().top > readingPosition) break;
    currentSection = section;
  }

  const label = currentSection.dataset.sectionName;
  const currentNumber = String(
    trackedSections.indexOf(currentSection) + 1,
  ).padStart(2, "0");
  if (sectionIndicatorCurrent.textContent !== currentNumber) {
    sectionIndicatorCurrent.textContent = currentNumber;
  }
  if (sectionIndicatorLabel.textContent !== label) {
    sectionIndicatorLabel.textContent = label;
    for (const animation of sectionIndicatorLabel.getAnimations()) {
      animation.cancel();
    }
    if (!reducedMotion.matches) {
      sectionIndicatorLabel.animate(
        [
          { opacity: 0, transform: "translateY(3px)" },
          { opacity: 1, transform: "translateY(0)" },
        ],
        { duration: 180, easing: "ease-out" },
      );
    }
  }
  sectionIndicator.hidden =
    currentSection === trackedSections[0] ||
    trackedSections.at(-1).getBoundingClientRect().top < innerHeight;
}

function scheduleSectionIndicator() {
  sectionIndicatorFrame ??= requestAnimationFrame(updateSectionIndicator);
}

addEventListener("scroll", scheduleSectionIndicator, { passive: true });
addEventListener("resize", scheduleSectionIndicator);
addEventListener("pageshow", scheduleSectionIndicator);
new ResizeObserver(scheduleSectionIndicator).observe(
  document.querySelector("#main"),
);
scheduleSectionIndicator();
