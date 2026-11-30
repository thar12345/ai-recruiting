const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");

function mountMarquee(viewport) {
  const track = viewport.firstElementChild;
  const duplicate = track.firstElementChild.cloneNode(true);
  const canScroll = viewport.classList.contains("capabilities");
  duplicate.setAttribute("aria-hidden", "true");
  track.append(duplicate);

  function syncMotion() {
    const playing = !motionPreference.matches;
    viewport.classList.toggle("is-moving", playing);
    if (canScroll) viewport.tabIndex = playing ? -1 : 0;
    duplicate.hidden = !playing;
  }

  motionPreference.addEventListener("change", syncMotion);
  syncMotion();
}

document
  .querySelectorAll(".capabilities, .signal-carousel")
  .forEach(mountMarquee);

function mountSignalCloud(canvas) {
  const context = canvas.getContext("2d");
  if (!context) return;

  const palette = getComputedStyle(canvas);
  const accent = palette.getPropertyValue("--panel-accent").trim();
  const light = palette.getPropertyValue("--panel-ink").trim();
  const surface = palette.getPropertyValue("--panel-surface").trim();
  const border = palette.getPropertyValue("--panel-border").trim();
  const font = palette.fontFamily;
  const shades = [
    { color: accent, opacity: 0.32 },
    { color: accent, opacity: 0.48 },
    { color: accent, opacity: 0.68 },
    { color: light, opacity: 0.82 },
    { color: light, opacity: 1 },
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
    };
  });
  const labels = [
    "Team growth",
    "Leadership change",
    "Hiring slowdown",
    "New funding",
    "Open roles",
    "Vesting cliff",
    "Tender offer",
    "New market",
    "Team restructure",
  ];
  const tags = [
    { x: 0.29, y: 0.34, delay: 0, cycle: -1, point: null },
    { x: 0.71, y: 0.55, delay: 1300, cycle: -1, point: null },
    { x: 0.35, y: 0.76, delay: 2600, cycle: -1, point: null },
  ];
  let width = 0;
  let height = 0;
  let elapsed = 1500;
  let lastTime = null;
  let frame = null;
  let visible = false;

  function selectPoint(tag) {
    let bestPoint = null;
    let bestScore = Infinity;
    for (const point of points) {
      if (tags.some((other) => other.point === point)) continue;
      const horizontal = point.screenX / width - tag.x;
      const vertical = point.screenY / height - tag.y;
      const score =
        horizontal ** 2 +
        vertical ** 2 -
        point.depth * 0.015 +
        Math.random() * 0.018;
      if (score < bestScore) {
        bestPoint = point;
        bestScore = score;
      }
    }
    return bestPoint;
  }

  function drawTag(tag, index) {
    const duration = 4800;
    const time = elapsed + tag.delay;
    const age = time % duration;
    const cycle = Math.floor(time / duration);
    if (cycle !== tag.cycle) {
      tag.point = selectPoint(tag);
      tag.cycle = cycle;
    }

    const opacity = Math.max(
      0,
      Math.min(1, (age - 100) / 420, (duration - age - 140) / 440),
    );
    if (!tag.point || !opacity) return;

    const { screenX: x, screenY: y } = tag.point;
    const label = labels[(cycle * tags.length + index) % labels.length];
    const labelHeight = 24;
    const labelWidth = context.measureText(label).width + 20;
    const preferredX = tag.x < 0.5 ? x - labelWidth - 10 : x + 10;
    const labelX = Math.max(2, Math.min(width - labelWidth - 2, preferredX));
    const labelY = Math.max(
      2,
      Math.min(height - labelHeight - 2, y - labelHeight - 8),
    );
    const connectorX = Math.max(
      labelX + 7,
      Math.min(labelX + labelWidth - 7, x),
    );

    context.globalAlpha = opacity;
    context.strokeStyle = accent;
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(connectorX, labelY + labelHeight);
    context.stroke();

    context.beginPath();
    context.arc(x, y, 3.5, 0, 2 * Math.PI);
    context.stroke();
    context.fillStyle = light;
    context.beginPath();
    context.arc(x, y, 1.5, 0, 2 * Math.PI);
    context.fill();

    context.beginPath();
    context.roundRect(labelX, labelY, labelWidth, labelHeight, 7);
    context.fillStyle = surface;
    context.fill();
    context.strokeStyle = border;
    context.stroke();
    context.fillStyle = light;
    context.fillText(label, labelX + 10, labelY + labelHeight / 2);
  }

  function draw() {
    if (!width || !height) return;
    const sizeX = Math.min(width * 0.47, height * 0.55);
    const sizeY = Math.min(height * 0.46, width * 0.43);
    const angle = 0.5 + elapsed / 6800;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const paths = shades.map(() => new Path2D());

    for (const point of points) {
      const horizontal = point.x * cos - point.z * sin;
      const depth = point.x * sin + point.z * cos;
      const perspective = 0.91 + depth * 0.13;
      const layer = Math.max(
        0,
        Math.min(shades.length - 1, Math.floor((depth + 1) * 2.5)),
      );
      const x = width / 2 + (horizontal + point.y * 0.18) * sizeX * perspective;
      const y = height / 2 + (point.y - horizontal * 0.2) * sizeY * perspective;
      point.screenX = x;
      point.screenY = y;
      point.depth = depth;
      const radius = point.size * (0.83 + layer * 0.12);
      paths[layer].moveTo(x + radius, y);
      paths[layer].arc(x, y, radius, 0, 2 * Math.PI);
    }

    context.clearRect(0, 0, width, height);
    shades.forEach(({ color, opacity }, layer) => {
      context.fillStyle = color;
      context.globalAlpha = opacity;
      context.fill(paths[layer]);
    });
    context.font = "500 12px " + font;
    context.textBaseline = "middle";
    tags.forEach(drawTag);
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
    if (visible && !document.hidden && !motionPreference.matches) {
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
  motionPreference.addEventListener("change", syncPlayback);
}

mountSignalCloud(document.querySelector(".method-signal-cloud"));

function mountRoleMemory(card) {
  const duration = 6200;
  const cues = [
    {
      element: card.querySelector(".method-feedback-reason"),
      start: 140,
      end: 1250,
      typing: true,
    },
    {
      element: card.querySelector(".method-memory"),
      start: 1450,
      end: 1850,
    },
    ...Array.from(
      card.querySelectorAll(".method-memory dl > div"),
      (element, index) => ({
        element,
        start: 1900 + index * 650,
        end: 2300 + index * 650,
      }),
    ),
    {
      element: card.querySelector(".method-memory-status"),
      start: 3200,
      end: 3500,
    },
  ];
  let animations = [];
  let visible = false;

  function syncPlayback() {
    if (motionPreference.matches) {
      animations.forEach((animation) => animation.cancel());
      animations = [];
      return;
    }
    if (!visible || document.hidden) {
      animations.forEach((animation) => animation.pause());
      return;
    }
    if (animations.length) {
      animations.forEach((animation) => animation.play());
      return;
    }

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
  }

  new IntersectionObserver(
    ([entry]) => {
      visible = entry.isIntersecting && entry.intersectionRatio >= 0.25;
      syncPlayback();
    },
    { threshold: 0.25 },
  ).observe(card);
  document.addEventListener("visibilitychange", syncPlayback);
  motionPreference.addEventListener("change", syncPlayback);
}

mountRoleMemory(document.querySelector(".method-feedback"));

function mountFactsChart(chartGroup) {
  const controls = chartGroup.querySelector(".facts-chart-controls");
  const rotation = controls.querySelector(".facts-chart-rotation");
  const views = Array.from(
    controls.querySelectorAll("button[aria-controls]"),
    (button) => ({
      button,
      figure: document.getElementById(button.getAttribute("aria-controls")),
    }),
  );
  let activeIndex = 0;
  let visible = false;
  let paused = false;
  let timer;

  function showView(index) {
    activeIndex = index;
    views.forEach(({ button, figure }, viewIndex) => {
      const active = viewIndex === index;
      button.setAttribute("aria-pressed", String(active));
      figure.classList.toggle("is-active", active);
      figure.setAttribute("aria-hidden", String(!active));
    });
  }

  function syncRotation() {
    clearTimeout(timer);
    if (paused || !visible || document.hidden || motionPreference.matches)
      return;
    timer = setTimeout(() => {
      showView((activeIndex + 1) % views.length);
      syncRotation();
    }, 7000);
  }

  function syncControls() {
    rotation.hidden = motionPreference.matches;
    const action = paused ? "Play" : "Pause";
    rotation.textContent = action;
    rotation.setAttribute("aria-label", `${action} chart rotation`);
    syncRotation();
  }

  views.forEach(({ button }, index) => {
    button.addEventListener("click", () => {
      paused = true;
      showView(index);
      syncControls();
    });
  });
  rotation.addEventListener("click", () => {
    paused = !paused;
    syncControls();
  });
  new IntersectionObserver(
    ([entry]) => {
      visible = entry.intersectionRatio >= 0.5;
      syncRotation();
    },
    { threshold: 0.5 },
  ).observe(chartGroup);
  document.addEventListener("visibilitychange", syncRotation);
  motionPreference.addEventListener("change", syncControls);

  showView(0);
  chartGroup.classList.add("is-interactive");
  syncControls();
  controls.hidden = false;
}

mountFactsChart(document.querySelector(".facts-charts"));

const searchDialog = document.querySelector(".search-dialog");
const searchForm = searchDialog.querySelector(".search-form");
const searchStatus = searchForm.querySelector(".search-request-status");
const requestButton = searchForm.querySelector(".request-button");
let submission;
let searchTrigger;

if (typeof searchDialog.showModal === "function") {
  document.querySelectorAll("[data-open-search]").forEach((trigger) => {
    trigger.addEventListener("click", () => {
      searchTrigger = trigger;
      searchDialog.showModal();
    });
    trigger.disabled = false;
  });
}

searchDialog
  .querySelector("[data-close-search]")
  .addEventListener("click", () => {
    searchDialog.close();
  });

searchDialog.addEventListener("close", () => {
  searchTrigger?.focus({ preventScroll: true });
});

searchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (requestButton.disabled) return;

  const request = Object.fromEntries(new FormData(searchForm));
  const snapshot = JSON.stringify(request);
  if (submission?.snapshot !== snapshot) {
    submission = { requestId: crypto.randomUUID(), snapshot };
  }

  requestButton.disabled = true;
  searchStatus.textContent = searchStatus.dataset.submitting;
  try {
    const response = await fetch("/api/search-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId: submission.requestId, request }),
      signal: AbortSignal.timeout(12000),
    });
    if (response.ok) {
      searchStatus.textContent = searchStatus.dataset.received;
      submission = undefined;
      if (
        JSON.stringify(Object.fromEntries(new FormData(searchForm))) ===
        snapshot
      )
        searchForm.reset();
    } else if (response.status === 429) {
      searchStatus.textContent = searchStatus.dataset.rateLimited;
    } else {
      searchStatus.textContent =
        response.status >= 500
          ? searchStatus.dataset.unavailable
          : searchStatus.dataset.invalid;
    }
  } catch {
    searchStatus.textContent = searchStatus.dataset.unavailable;
  } finally {
    requestButton.disabled = false;
  }
});

searchForm.addEventListener("input", () => {
  if (!requestButton.disabled) searchStatus.textContent = "";
});
searchForm.hidden = false;
