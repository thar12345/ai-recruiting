const motionPreference = matchMedia("(prefers-reduced-motion: reduce)");

const portalFragment = `#version 300 es
  precision highp float;
  uniform sampler2D sky, brush;
  uniform vec2 viewport, imageSize, radius;
  uniform float time, opening, passage;
  out vec4 pixel;

  float grain(vec2 p) {
    vec3 q = fract(p.xyx * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z) - 0.5;
  }

  float shootingStar(vec2 uv) {
    const float interval = 4.5;
    float cycle = floor(time / interval);
    float delay = 1.4 + 0.75 * (grain(vec2(cycle)) + 0.5);
    float age = mod(time, interval) - delay;
    if (age <= 0. || age >= 1.) return 0.;

    float lane = grain(vec2(cycle, 7.)) + 0.5;
    float side = mod(cycle, 2.) < 1. ? -1. : 1.;
    vec2 origin = vec2(0.5 - side * (0.19 + 0.16 * lane), 0.8 + 0.12 * lane);
    vec2 direction = normalize(vec2(side, -0.31 - 0.21 * lane));
    float scale = min(viewport.x, viewport.y);
    vec2 fromHead = (uv - origin) * viewport / scale - direction * age * 0.53;
    float behind = -dot(fromHead, direction);
    float across = abs(dot(fromHead, vec2(-direction.y, direction.x)));
    float width = max(0.00095, 0.75 / scale);
    float taper = 1. - smoothstep(0., 0.13, behind);
    float trail = smoothstep(-width, width, behind) * taper *
                  exp(-across / (width * (0.4 + 0.6 * taper)));
    float head = exp(-dot(fromHead, fromHead) / (3. * width * width));
    float fade = smoothstep(0., 0.14, age) * (1. - smoothstep(0.62, 1., age));
    return min(1., head + 0.8 * trail) * fade;
  }

  void main() {
    vec2 uv = gl_FragCoord.xy / viewport;
    vec2 cover = min(vec2(1.), (viewport / imageSize) / (viewport.yx / imageSize.yx));
    vec2 drift = 0.004 * vec2(sin(time * 0.17), sin(time * 0.23));
    vec2 photo = 0.5 + ((uv - 0.5) * 0.985 + drift) * cover;
    vec2 aperture = mix(radius, vec2(0.99), passage * passage);
    vec2 p = (uv - vec2(0.498, 0.516)) / aperture;
    p.x -= 0.11 * p.y;
    float angle = atan(p.y, p.x);
    float contour = 1.0
      + 0.033 * sin(3. * angle - 0.75 + time * 0.17)
      + 0.019 * cos(4. * angle + 0.35 - time * 0.21)
      + 0.012 * sin(7. * angle + time * 0.11);
    float radiusAtPixel = pow(pow(abs(p.x), 2.45) + pow(abs(p.y), 2.45), 1. / 2.45);
    float distanceToRim = radiusAtPixel - contour * opening * (1. + 0.014 * sin(time * 0.9));
    float clear = 1. - smoothstep(-0.09, 0.12, distanceToRim);
    float wiped = texture(brush, uv).a;
    float haze = 1. - max(clear, wiped);
    float rim = exp(-50. * distanceToRim * distanceToRim) * opening * (1. - wiped);
    vec2 warped = photo - rim * (uv - 0.5) * cover * 0.045;
    float frost = grain(floor(gl_FragCoord.xy));
    vec2 scatter = vec2(frost, grain(gl_FragCoord.yx + 13.));
    vec3 light = textureLod(sky, warped + scatter * 0.00035, 0.25).rgb;
    light += light * (1. - light) * 0.18;
    vec3 fog = mix(textureLod(sky, photo + scatter * 0.009, 5.6).rgb,
                   textureLod(sky, photo, 7.2).rgb, 0.54);
    fog = mix(fog, light, 0.26);
    fog = mix(fog, vec3(0.035, 0.067, 0.105), 0.38);
    fog += mix(vec3(0.012, 0.018, 0.032), vec3(0.035, 0.043, 0.055), uv.y);
    vec3 color = mix(light, fog, haze);
    color += rim * (1. - color) * vec3(0.135, 0.155, 0.17);
    color += frost * mix(0.014, 0.028, haze);
    float meteor = shootingStar(uv) * (1. - smoothstep(0., 0.55, passage));
    color = mix(color, vec3(0.84, 0.9, 0.97), meteor);
    pixel = vec4(mix(color, vec3(1.), clear * smoothstep(0.25, 0.85, passage)), 1.);
  }`;

function mountHeroPortal(canvas) {
  if (!canvas) return;
  let gl;
  let image;
  let program;
  let uniforms;
  let visible = false;
  let passage = 0;
  let frame = 0;
  let lastFrame = 0;
  let elapsed = 0;
  let lastStroke;
  let brushAge = Infinity;
  const mask = document.createElement("canvas");
  const paint = mask.getContext("2d");
  if (!paint) return;

  function setup() {
    if (gl.isContextLost()) return;
    const vertex = `#version 300 es
      void main() {
        vec2 xy = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
        gl_Position = vec4(xy * 2. - 1., 0., 1.);
      }`;
    const nextProgram = gl.createProgram();
    if (!nextProgram) return;
    for (const [kind, source] of [
      [gl.VERTEX_SHADER, vertex],
      [gl.FRAGMENT_SHADER, portalFragment],
    ]) {
      const shader = gl.createShader(kind);
      if (!shader) {
        gl.deleteProgram(nextProgram);
        return;
      }
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(nextProgram, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(nextProgram);
    if (!gl.getProgramParameter(nextProgram, gl.LINK_STATUS)) {
      gl.deleteProgram(nextProgram);
      return;
    }
    program = nextProgram;
    gl.useProgram(program);
    uniforms = Object.fromEntries(
      ["viewport", "radius", "opening", "time", "passage"].map((name) => [
        name,
        gl.getUniformLocation(program, name),
      ]),
    );
    gl.uniform2f(
      gl.getUniformLocation(program, "imageSize"),
      image.width,
      image.height,
    );
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      gl.LINEAR_MIPMAP_LINEAR,
    );
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(program, "brush"), 1);
    resize();
    syncPlayback();
  }

  function resize() {
    if (!program || !canvas.clientWidth || !canvas.clientHeight) return;
    const { clientWidth: width, clientHeight: height } = canvas;
    const ratio = Math.min(
      devicePixelRatio,
      1.5,
      Math.sqrt(1_500_000 / (width * height)),
    );
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(uniforms.viewport, canvas.width, canvas.height);
    const radiusX = width <= 760 ? 0.65 : Math.max(0.222, 324 / width);
    gl.uniform2f(uniforms.radius, radiusX, 0.278);
    mask.width = Math.max(
      1,
      Math.round((200 * width) / Math.max(width, height)),
    );
    mask.height = Math.max(
      1,
      Math.round((200 * height) / Math.max(width, height)),
    );
    brushAge = Infinity;
    lastStroke = undefined;
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mask);
    if (canPlay()) renderScene();
    else canvas.classList.remove("is-ready");
  }

  function draw(now) {
    frame = requestAnimationFrame(draw);
    const delta = lastFrame ? now - lastFrame : 0;
    if (lastFrame && delta < 1000 / 30 - 1) return;
    lastFrame = now;
    const seconds = delta / 1000;
    elapsed += seconds;
    if (brushAge < 4.5) {
      brushAge += seconds;
      paint.globalCompositeOperation = "destination-out";
      paint.fillStyle = `rgba(0,0,0,${1 - Math.exp(-seconds * 1.4)})`;
      paint.fillRect(0, 0, mask.width, mask.height);
      paint.globalCompositeOperation = "source-over";
      if (brushAge >= 4.5) paint.clearRect(0, 0, mask.width, mask.height);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, mask);
    }
    renderScene();
  }

  function renderScene() {
    gl.uniform1f(uniforms.time, elapsed);
    gl.uniform1f(uniforms.passage, passage);
    gl.uniform1f(uniforms.opening, 1 - 0.22 * Math.exp(-elapsed * 3.5));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    canvas.classList.add("is-ready");
  }

  function canPlay() {
    return (
      visible && passage < 1 && !document.hidden && !motionPreference.matches
    );
  }

  function syncPlayback() {
    const active = canPlay();
    if (active && !image) {
      gl = canvas.getContext("webgl2", {
        alpha: false,
        antialias: false,
        depth: false,
        powerPreference: "low-power",
      });
      if (!gl) return;
      image = new Image();
      image.onload = setup;
      image.src = "/landing-assets/assets/portal-night-sky.webp";
    }
    if (active && program) {
      if (!frame) frame = requestAnimationFrame(draw);
    } else {
      cancelAnimationFrame(frame);
      frame = lastFrame = 0;
      lastStroke = undefined;
      if (motionPreference.matches) canvas.classList.remove("is-ready");
    }
  }

  function stroke(event) {
    if (!frame || !event.isPrimary || event.pointerType === "touch") return;
    const rect = canvas.getBoundingClientRect();
    const x = ((event.clientX - rect.left) / rect.width) * mask.width;
    const y = ((event.clientY - rect.top) / rect.height) * mask.height;
    if (x < 0 || y < 0 || x > mask.width || y > mask.height) {
      lastStroke = undefined;
      return;
    }
    const radius = Math.min(mask.width, mask.height) * 0.11;
    const start =
      lastStroke && event.timeStamp - lastStroke.at < 150
        ? lastStroke
        : { x, y };
    const distance = Math.hypot(x - start.x, y - start.y);
    const steps = Math.max(1, Math.ceil(distance / (radius * 0.45)));
    for (let i = 1; i <= steps; i++) {
      const cx = start.x + ((x - start.x) * i) / steps;
      const cy = start.y + ((y - start.y) * i) / steps;
      const brush = paint.createRadialGradient(cx, cy, 0, cx, cy, radius);
      brush.addColorStop(0, "white");
      brush.addColorStop(1, "transparent");
      paint.fillStyle = brush;
      paint.fillRect(cx - radius, cy - radius, radius * 2, radius * 2);
    }
    brushAge = 0;
    lastStroke = { x, y, at: event.timeStamp };
  }

  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    program = null;
    canvas.classList.remove("is-ready");
    syncPlayback();
  });
  canvas.addEventListener("webglcontextrestored", () => {
    if (image?.complete && image.naturalWidth) setup();
  });
  new ResizeObserver(resize).observe(canvas);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncPlayback();
  }).observe(canvas);
  document.addEventListener("pointermove", stroke, { passive: true });
  document.addEventListener("visibilitychange", syncPlayback);
  motionPreference.addEventListener("change", syncPlayback);
  return (progress) => {
    const wasFullyOpen = passage >= 1;
    const isFullyOpen = progress >= 1;
    passage = progress;
    if (wasFullyOpen !== isFullyOpen) syncPlayback();
  };
}

function mountHeroReveal(story) {
  const hero = story.querySelector(".hero");
  const more = hero.querySelector(".hero-more");
  const destination = story.querySelector(".hero-destination");
  const introduction = story.querySelector("#intel");
  const header = document.querySelector(".site-header");
  const updatePortal = mountHeroPortal(hero.querySelector(".hero-portal"));
  const duration = 800;
  let progress = 0;
  let target = 0;
  let frame = 0;
  let releaseAt = 0;
  let nextFocus = null;
  let touch = null;

  function smoothstep(start, end) {
    const t = Math.max(0, Math.min(1, (progress - start) / (end - start)));
    return t * t * (3 - 2 * t);
  }

  function render() {
    const showIntro = progress >= 0.5;
    hero.style.setProperty("--hero-copy-opacity", 1 - smoothstep(0, 0.5));
    hero.style.setProperty("--hero-art-opacity", 1 - smoothstep(0.7, 1));
    hero.style.setProperty("--portal-scale", 1 + 3 * progress ** 2);
    story.style.setProperty("--intro-opacity", smoothstep(0.4, 0.9));
    header.classList.toggle("is-on-content", progress >= 0.7);
    hero.classList.toggle("is-hero-copy-hidden", showIntro);
    updatePortal?.(progress);

    const incoming = showIntro ? destination : hero;
    const outgoing = showIntro ? hero : destination;
    const focusable = showIntro ? introduction : more;
    incoming.inert = false;
    if (nextFocus === focusable || outgoing.contains(document.activeElement)) {
      if (!document.querySelector("dialog[open]")) {
        focusable.focus({ preventScroll: true });
      }
      nextFocus = null;
    }
    outgoing.inert = true;
  }

  function settle(open) {
    cancelAnimationFrame(frame);
    frame = 0;
    releaseAt = 0;
    target = progress = open;
    render();
  }

  function transition(open, focus = false) {
    if (focus) nextFocus = open ? introduction : more;
    if (open === target) {
      if (focus) render();
      return;
    }
    cancelAnimationFrame(frame);
    target = open;
    const from = progress;
    const start = performance.now();
    // Let the gesture's momentum finish before it can scroll the new panel.
    releaseAt = start + duration + 300;
    function advance(now) {
      // Input can arrive after the browser timestamps the first animation frame.
      const distance = Math.max(0, now - start) / duration;
      progress = open
        ? Math.min(1, from + distance)
        : Math.max(0, from - distance);
      render();
      if (!open && progress === 0) scrollTo({ top: 0, behavior: "instant" });
      frame = progress === open ? 0 : requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
  }

  function gesture(event, direction, focus = false) {
    if (
      !direction ||
      !event.cancelable ||
      event.defaultPrevented ||
      motionPreference.matches ||
      scrollY > 1 ||
      visualViewport?.scale > 1 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey ||
      event.target.closest?.(
        "input, select, textarea, [contenteditable]:not([contenteditable=false])",
      ) ||
      document.querySelector("dialog[open]")
    )
      return;
    const open = direction > 0 ? 1 : 0;
    if (open === target && performance.now() >= releaseAt) return;
    event.preventDefault();
    if (target !== open) {
      nextFocus = null;
      transition(open, focus);
    }
  }

  document.addEventListener(
    "wheel",
    (event) => {
      if (Math.abs(event.deltaY) > Math.abs(event.deltaX))
        gesture(event, event.deltaY);
    },
    { passive: false },
  );
  document.addEventListener(
    "touchstart",
    (event) => {
      touch =
        event.touches.length === 1 &&
        !event.target.closest?.(".intelligence-globe")
          ? event.touches[0]
          : null;
    },
    { passive: true },
  );
  document.addEventListener(
    "touchmove",
    (event) => {
      if (!touch || event.touches.length !== 1) return;
      const point = event.touches[0];
      const dy = touch.clientY - point.clientY;
      const dx = touch.clientX - point.clientX;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 8) return;
      if (Math.abs(dx) > Math.abs(dy)) {
        touch = null;
        return;
      }
      gesture(event, dy);
      touch = point;
    },
    { passive: false },
  );
  document.addEventListener("keydown", (event) => {
    if (event.target.closest?.("a, button") && event.target !== more) return;
    if (["ArrowDown", "PageDown", "End", " "].includes(event.key))
      gesture(event, 1, true);
    if (["ArrowUp", "PageUp", "Home"].includes(event.key))
      gesture(event, -1, true);
  });

  function followAnchor(hash, focus) {
    if (motionPreference.matches) return;
    scrollTo({ top: 0, behavior: "instant" });
    nextFocus = null;
    transition(hash === "#intel" ? 1 : 0, focus);
  }
  document.addEventListener("click", (event) => {
    const anchor = event.target.closest?.('a[href="#intel"], a[href="#top"]');
    if (
      !anchor ||
      motionPreference.matches ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    event.preventDefault();
    if (location.hash !== anchor.hash) history.pushState(null, "", anchor.hash);
    followAnchor(anchor.hash, anchor === more);
  });
  addEventListener("hashchange", (event) => {
    if (location.hash === "#intel" || location.hash === "#top") {
      followAnchor(location.hash, location.hash === "#intel");
    } else if (
      !location.hash &&
      new URL(event.oldURL).hash === "#intel" &&
      scrollY <= 1 &&
      !motionPreference.matches
    ) {
      transition(0);
    }
  });

  function syncScroll() {
    if (motionPreference.matches) {
      header.classList.toggle(
        "is-on-content",
        hero.getBoundingClientRect().bottom <= header.offsetHeight,
      );
    } else if (scrollY > 1 && progress < 1) {
      settle(1);
    }
  }

  function syncMotion(change) {
    const reduce = motionPreference.matches;
    const scrolled = scrollY > 1;
    const introIsCurrent =
      introduction.getBoundingClientRect().bottom > header.offsetHeight;
    const storyBottom = story.getBoundingClientRect().bottom;
    story.classList.toggle("has-hero-reveal", !reduce);
    nextFocus = null;
    if (reduce) {
      cancelAnimationFrame(frame);
      frame = releaseAt = 0;
      hero.inert = destination.inert = false;
      hero.classList.remove("is-hero-copy-hidden");
      if (target === 1 && introIsCurrent)
        introduction.scrollIntoView({ behavior: "instant" });
      syncScroll();
    } else {
      settle(
        Number(
          scrolled ||
            (!change && location.hash === "#intel") ||
            destination.contains(document.activeElement),
        ),
      );
      if (change && scrolled && introIsCurrent)
        scrollTo({ top: 0, behavior: "instant" });
    }
    // Keep the content below the stage in place when the stacked layout changes height.
    if (change && scrolled && !introIsCurrent)
      scrollBy({
        top: story.getBoundingClientRect().bottom - storyBottom,
        behavior: "instant",
      });
  }
  document.addEventListener("scroll", syncScroll, { passive: true });
  addEventListener("pageshow", (event) => {
    if (
      !event.persisted &&
      location.hash === "#intel" &&
      !motionPreference.matches &&
      performance.getEntriesByType("navigation")[0]?.type === "navigate"
    ) {
      followAnchor("#intel", true);
    }
    syncScroll();
  });
  motionPreference.addEventListener("change", syncMotion);
  header.classList.add("is-sticky");
  syncMotion();
}

mountHeroReveal(document.querySelector(".hero-story"));

function mountRequestCopy(button, status) {
  const code = button.closest(".intelligence-request").querySelector("code");
  let feedbackTimer;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      button.dataset.feedback = "Copied";
      status.textContent = "Request JSON copied.";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      button.dataset.feedback = "Copy manually";
      status.textContent =
        "Request JSON selected. Use your device’s copy command.";
    }
    clearTimeout(feedbackTimer);
    feedbackTimer = setTimeout(() => {
      delete button.dataset.feedback;
    }, 2200);
  });
  button.hidden = false;
}

const requestCopyStatus = document.querySelector(".intelligence-copy-status");
document.querySelectorAll(".intelligence-request-copy").forEach((button) => {
  mountRequestCopy(button, requestCopyStatus);
});

function mountIntelligenceGlobe(globe) {
  const canvas = globe.querySelector("canvas");
  const context = canvas.getContext("2d");
  if (!context) return;

  const deck = document.getElementById(globe.getAttribute("aria-controls"));
  const cards = [...deck.querySelectorAll(".intelligence-card")];
  const controls = deck.querySelector(".intelligence-card-controls");
  const playback = controls.querySelector(".intelligence-card-playback");
  const progressBar = deck.querySelector(".intelligence-card-progress");
  const progressFill = progressBar.querySelector(
    ".intelligence-card-progress-fill",
  );
  const navigation = deck.querySelector(".intelligence-card-dots");
  const dots = cards.map((card, index) => {
    const category = card
      .querySelector(".intelligence-card-category")
      .textContent.trim();
    const button = document.createElement("button");
    button.type = "button";
    button.className = "intelligence-card-dot";
    button.setAttribute("aria-label", category);
    if (index === 0) button.setAttribute("aria-current", "true");
    const label = document.createElement("span");
    label.className = "intelligence-dot-label";
    label.setAttribute("aria-hidden", "true");
    label.textContent = category;
    button.append(label);
    button.addEventListener("click", () => selectCard(index));
    navigation.append(button);
    return button;
  });
  const styles = getComputedStyle(globe);
  const color = (token) => styles.getPropertyValue(token).trim();
  const draw = createGlobeRenderer(context, cards.length, {
    ink: color("--ink"),
    accent: color("--accent"),
    surface: color("--surface"),
    ring: color("--panel-accent"),
  });
  const destination = globe.closest(".hero-destination");
  const cardAngle = (2 * Math.PI) / cards.length;
  const cardDurationSeconds = 6;
  let size = 0;
  // Enter at the first card's leading edge so it gets the full interval.
  let yaw = -cardAngle / 2;
  let activeCard = 0;
  let frame = null;
  let previousTime = null;
  let visible = false;
  let paused = motionPreference.matches;
  let pointer = null;
  let dragged = false;
  let selection = null;

  function paint() {
    if (!size) return;
    // Each interval starts halfway between two globe markers.
    const position = yaw / cardAngle + cards.length + 0.5;
    const interval = Math.floor(position + 1e-10);
    const nextCard = interval % cards.length;
    const fraction = Math.max(0, position - interval);
    draw(size, yaw, nextCard);
    if (activeCard !== nextCard) {
      cards[activeCard].inert = true;
      cards[nextCard].inert = false;
      dots[activeCard].removeAttribute("aria-current");
      dots[nextCard].setAttribute("aria-current", "true");
      activeCard = nextCard;
    }
    progressFill.setAttribute("stroke-dashoffset", String(1 - fraction));
    const elapsed = Math.floor(fraction * cardDurationSeconds);
    if (progressBar.getAttribute("aria-valuenow") !== String(elapsed)) {
      const remaining = cardDurationSeconds - elapsed;
      progressBar.setAttribute("aria-valuenow", String(elapsed));
      progressBar.setAttribute(
        "aria-valuetext",
        remaining === 1
          ? "1 second remaining"
          : `${remaining} seconds remaining`,
      );
    }
  }

  function turnBy(angle) {
    yaw = (yaw + angle) % (2 * Math.PI);
    paint();
  }

  function selectCard(index) {
    const target = (index - 0.5) * cardAngle;
    const angle = target - yaw;
    const distance = Math.atan2(Math.sin(angle), Math.cos(angle));
    previousTime = null;
    if (motionPreference.matches || Math.abs(distance) < 0.0001) {
      selection = null;
      yaw = target;
      paint();
    } else {
      selection = {
        start: yaw,
        target,
        distance,
        elapsed: 0,
        duration: 320 + (360 * Math.abs(distance)) / Math.PI,
      };
    }
    syncPlayback();
  }

  function animate(time) {
    const delta = Math.max(0, time - (previousTime ?? time));
    previousTime = time;
    if (selection) {
      selection.elapsed += delta;
      const progress = Math.min(1, selection.elapsed / selection.duration);
      const eased = progress * progress * (3 - 2 * progress);
      yaw = (selection.start + selection.distance * eased) % (2 * Math.PI);
      if (progress === 1) {
        yaw = selection.target;
        selection = null;
        paint();
        frame = null;
        syncPlayback();
        return;
      }
      paint();
    } else {
      turnBy((cardAngle * delta) / (cardDurationSeconds * 1000));
    }
    frame = requestAnimationFrame(animate);
  }

  function syncPlayback() {
    globe.setAttribute("aria-pressed", String(paused));
    playback.dataset.paused = String(paused);
    playback.setAttribute(
      "aria-label",
      paused ? "Play card rotation" : "Pause card rotation",
    );
    deck.setAttribute("aria-live", paused ? "polite" : "off");
    if (
      visible &&
      !destination.inert &&
      !document.hidden &&
      (!paused || selection) &&
      !cards[activeCard].matches(":focus-within") &&
      !pointer
    ) {
      frame ??= requestAnimationFrame(animate);
    } else {
      cancelAnimationFrame(frame);
      frame = previousTime = null;
    }
  }

  function togglePlayback() {
    selection = null;
    paused = !paused;
    syncPlayback();
  }
  playback.addEventListener("click", togglePlayback);
  deck.addEventListener("focusin", syncPlayback);
  deck.addEventListener("focusout", () => queueMicrotask(syncPlayback));

  globe.addEventListener("pointerdown", (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    selection = null;
    pointer = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      distance: 0,
    };
    dragged = false;
    globe.setPointerCapture(event.pointerId);
    syncPlayback();
  });
  globe.addEventListener("pointermove", (event) => {
    if (pointer?.id !== event.pointerId || !size) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;
    pointer.distance += Math.hypot(dx, dy);
    if (pointer.distance > 3) dragged = true;
    if (dx) turnBy((dx * Math.PI) / size);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  });
  globe.addEventListener("lostpointercapture", (event) => {
    if (pointer?.id !== event.pointerId) return;
    pointer = null;
    syncPlayback();
  });
  globe.addEventListener("click", (event) => {
    if (dragged && event.detail > 0) return;
    togglePlayback();
  });
  globe.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    selection = null;
    turnBy(event.key === "ArrowRight" ? cardAngle : -cardAngle);
    syncPlayback();
  });
  new ResizeObserver(([entry]) => {
    size = entry.contentRect.width;
    const pixels = Math.round(size * Math.min(devicePixelRatio || 1, 2));
    if (!size || !pixels) return;
    canvas.width = canvas.height = pixels;
    context.setTransform(pixels / size, 0, 0, pixels / size, 0, 0);
    paint();
  }).observe(globe);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncPlayback();
  }).observe(globe.closest(".intelligence-display"));
  new MutationObserver(syncPlayback).observe(destination, {
    attributes: true,
    attributeFilter: ["inert"],
  });
  document.addEventListener("visibilitychange", syncPlayback);
  motionPreference.addEventListener("change", () => {
    paused = motionPreference.matches;
    if (paused && selection) {
      yaw = selection.target;
      selection = null;
      paint();
    }
    syncPlayback();
  });
  cards.forEach((card, index) => {
    card.inert = index !== activeCard;
  });
  deck.removeAttribute("tabindex");
  progressBar.setAttribute("aria-valuemax", String(cardDurationSeconds));
  progressBar.setAttribute(
    "aria-valuetext",
    `${cardDurationSeconds} seconds remaining`,
  );
  controls.hidden = false;
  navigation.hidden = false;
  globe.hidden = false;
  syncPlayback();
}

mountIntelligenceGlobe(document.querySelector(".intelligence-globe"));

function createJsonStream(code) {
  const source = code.textContent.trim();
  // Tokenize the complete response so even a partially typed string has its final colour.
  const parts = source.split(
    /("(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|\b(?:true|false|null)\b)/g,
  );
  const placeholder = document.createTextNode("Awaiting response...");
  const fragment = document.createDocumentFragment();
  fragment.append(placeholder);
  let offset = 0;
  const tokens = parts.map((value, index) => {
    const node = document.createTextNode("");
    if (index % 2 === 0) {
      fragment.append(node);
    } else {
      const span = document.createElement("span");
      let type = "literal";
      if (value.startsWith('"')) {
        type = parts[index + 1].trimStart().startsWith(":") ? "key" : "string";
      } else if (/^[-\d]/.test(value)) {
        type = "number";
      }
      span.className = `agent-json-${type}`;
      span.append(node);
      fragment.append(span);
    }
    const start = offset;
    offset += value.length;
    return { value, start, node };
  });
  code.replaceChildren(fragment);

  let previousCount = -1;
  return (fraction) => {
    const count =
      fraction < 0 ? -1 : Math.ceil(Math.min(1, fraction) * source.length);
    if (count === previousCount) return;
    previousCount = count;
    placeholder.data = count < 0 ? "Awaiting response..." : "";
    for (const { value, start, node } of tokens) {
      const shown = value.slice(0, Math.max(0, count - start));
      if (shown !== node.data) node.data = shown;
    }
  };
}

function mountAgentDemo(section) {
  const playback = section.querySelector(".agent-demo-playback");
  const selectors = [...section.querySelectorAll(".agent-demo-selector")];
  const examples = selectors.map((selector) => {
    const article = document.getElementById(selector.hash.slice(1));
    const query = article.querySelector(".agent-demo-query");
    const response = article.querySelector(".agent-demo-response");
    for (const element of [query, response]) {
      const readable = document.createElement("span");
      readable.className = "agent-demo-readable";
      readable.textContent = element.textContent;
      element.after(readable);
      element.setAttribute("aria-hidden", "true");
    }
    return {
      article,
      selector,
      query,
      output: response.parentElement,
      prompt: query.textContent.trim().replace(/\s+/g, " "),
      stream: createJsonStream(response),
      status: article.querySelector(".agent-demo-status"),
      progress: selector.querySelector(".agent-demo-progress > span"),
    };
  });
  const typingEnd = 2400;
  const invocationEnd = typingEnd + 600;
  const streamingEnd = invocationEnd + 2000;
  const duration = streamingEnd + 4500;
  let index = 0;
  let elapsed = 0;
  let paused = motionPreference.matches;
  let visible = false;
  let frame = null;
  let lastTime = null;

  function select(nextIndex) {
    index = nextIndex;
    examples.forEach(({ article, selector, progress }, i) => {
      article.hidden = i !== index;
      if (i === index) selector.setAttribute("aria-current", "true");
      else selector.removeAttribute("aria-current");
      progress.style.transform = "scaleX(0)";
    });
    examples[index].output.scrollTop = 0;
  }

  function setText(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function render() {
    const { article, query, stream, prompt, status, progress } =
      examples[index];
    const time = motionPreference.matches ? streamingEnd : elapsed;
    let phase = "hold";
    if (time < typingEnd) phase = "typing";
    else if (time < invocationEnd) phase = "invoking";
    else if (time < streamingEnd) phase = "streaming";

    if (article.dataset.phase !== phase) {
      article.dataset.phase = phase;
      const call = `${article.dataset.method} ${article.dataset.endpoint}`;
      const message = {
        typing: "Connecting to Provena...",
        invoking: `Calling ${call}...`,
        streaming: `Called Provena · ${call}`,
        hold: `Called Provena · ${call}`,
      };
      setText(status, message[phase]);
    }
    setText(
      query,
      prompt.slice(0, Math.ceil((time / typingEnd) * prompt.length)),
    );
    stream((time - invocationEnd) / (streamingEnd - invocationEnd));
    progress.style.transform = `scaleX(${elapsed / duration})`;
  }

  function tick(time) {
    elapsed += Math.max(0, time - (lastTime ?? time));
    lastTime = time;
    if (elapsed >= duration) {
      select((index + Math.floor(elapsed / duration)) % examples.length);
      elapsed %= duration;
    }
    render();
    frame = requestAnimationFrame(tick);
  }

  function syncPlayback() {
    playback.textContent = paused ? "Play" : "Pause";
    if (
      visible &&
      !paused &&
      !document.hidden &&
      document.activeElement !== examples[index].output
    ) {
      if (frame === null) {
        lastTime = performance.now();
        frame = requestAnimationFrame(tick);
      }
    } else {
      cancelAnimationFrame(frame);
      frame = lastTime = null;
    }
  }

  selectors.forEach((selector, nextIndex) => {
    selector.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      select(nextIndex);
      elapsed = paused && !motionPreference.matches ? streamingEnd : 0;
      lastTime = performance.now();
      render();
      if (event.detail === 0) examples[nextIndex].output.focus();
    });
  });
  examples.forEach(({ output }) => {
    output.addEventListener("focus", () => {
      elapsed = Math.max(elapsed, streamingEnd);
      render();
      syncPlayback();
    });
    output.addEventListener("blur", () => queueMicrotask(syncPlayback));
  });
  playback.addEventListener("click", () => {
    paused = !paused;
    syncPlayback();
  });
  motionPreference.addEventListener("change", () => {
    if (motionPreference.matches) paused = true;
    render();
    syncPlayback();
  });
  document.addEventListener("visibilitychange", syncPlayback);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    syncPlayback();
  }).observe(section.querySelector(".agent-demo-console"));

  section.classList.add("is-enhanced");
  playback.hidden = false;
  select(
    Math.max(
      0,
      selectors.findIndex((selector) => selector.hash === location.hash),
    ),
  );
  render();
  syncPlayback();
}

mountAgentDemo(document.getElementById("agent-demo"));

function mountPredictionEngine(card) {
  if (!card || motionPreference.matches) return;

  const prompt = card.querySelector(".engine-prompt");
  const text = prompt.textContent.trim();
  const typed = document.createElement("span");
  const duration = 2600;
  let startedAt;
  let frame = 0;

  typed.className = "engine-prompt-typing";
  typed.setAttribute("aria-hidden", "true");

  function finish() {
    cancelAnimationFrame(frame);
    observer.disconnect();
    typed.remove();
    card.classList.remove("is-sequencing", "is-flowing");
    prompt.classList.remove("is-typing");
    prompt.removeEventListener("animationend", observePrompt);
    motionPreference.removeEventListener("change", finish);
  }

  function type(now) {
    startedAt ??= now;
    const count = Math.floor(((now - startedAt) / duration) * text.length);
    if (count >= text.length) {
      finish();
      return;
    }
    const next = text.slice(0, count);
    if (typed.textContent !== next) typed.textContent = next;
    frame = requestAnimationFrame(type);
  }

  function observePrompt() {
    observer.observe(prompt);
  }

  const observer = new IntersectionObserver(
    ([entry]) => {
      const isDiagram = entry.target === card;
      if (entry.intersectionRatio < (isDiagram ? 0.25 : 0.5)) return;
      observer.disconnect();
      if (isDiagram) {
        card.classList.add("is-flowing");
      } else {
        frame = requestAnimationFrame(type);
      }
    },
    { threshold: [0.25, 0.5] },
  );
  card.classList.add("is-sequencing");
  prompt.append(typed);
  prompt.classList.add("is-typing");
  prompt.addEventListener("animationend", observePrompt, { once: true });
  motionPreference.addEventListener("change", finish, { once: true });
  observer.observe(card);
}

mountPredictionEngine(document.querySelector(".engine-visual"));

function createGlobeRenderer(context, markerCount, palette) {
  const count = 300;
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  const points = Array.from({ length: count }, (_, i) => {
    const latitude =
      Math.acos(1 - (2 * (i + 0.5)) / count) + 0.07 * Math.sin(i * 1.73);
    const longitude = i * goldenAngle + 0.09 * Math.sin(i * 2.37);
    return {
      x: Math.sin(latitude) * Math.cos(longitude),
      y: Math.cos(latitude),
      z: Math.sin(latitude) * Math.sin(longitude),
      weight: 1 + 0.2 * Math.cos(i * 2.71),
      neighbors: new Set(),
      screenX: 0,
      screenY: 0,
      depth: 0,
    };
  });

  function distance(a, b) {
    return (a.x - b.x) ** 2 + (a.y - b.y) ** 2 + (a.z - b.z) ** 2;
  }

  const markerStep = (2 * Math.PI) / markerCount;
  const markers = Array.from({ length: markerCount }, (_, index) => {
    const angle = index * markerStep;
    const target = { x: -Math.sin(angle), y: 0, z: Math.cos(angle) };
    const nearest = points.reduce((best, point) =>
      distance(point, target) < distance(best, target) ? point : best,
    );
    Object.assign(nearest, target);
    nearest.weight *= 1.4;
    return nearest;
  });

  const edges = [];
  for (const point of points) {
    const nearest = points
      .filter((other) => other !== point)
      .sort((a, b) => distance(point, a) - distance(point, b))
      .slice(0, 4);
    for (const other of nearest) {
      if (point.neighbors.has(other)) continue;
      point.neighbors.add(other);
      other.neighbors.add(point);
      edges.push([point, other]);
    }
  }

  function depthBand(depth) {
    return Math.max(0, Math.min(4, Math.floor((depth + 1) * 2.5)));
  }

  return function draw(size, yaw, active) {
    const sinYaw = Math.sin(yaw);
    const cosYaw = Math.cos(yaw);
    const scale = Math.max(0.75, Math.min(1.3, size / 380));
    const bands = Array.from({ length: 5 }, () => ({
      lines: new Path2D(),
      dots: new Path2D(),
    }));
    for (const point of points) {
      const x = point.x * cosYaw + point.z * sinYaw;
      point.depth = point.z * cosYaw - point.x * sinYaw;
      const radius = (size * 0.46) / (1 - 0.12 * point.depth);
      point.screenX = size / 2 + x * radius;
      point.screenY = size / 2 + point.y * radius;
      const band = depthBand(point.depth);
      const dotRadius = scale * point.weight * (1.2 + 0.22 * band);
      const dots = bands[band].dots;
      dots.moveTo(point.screenX + dotRadius, point.screenY);
      dots.arc(point.screenX, point.screenY, dotRadius, 0, 2 * Math.PI);
    }
    for (const [a, b] of edges) {
      const lines = bands[depthBand((a.depth + b.depth) / 2)].lines;
      lines.moveTo(a.screenX, a.screenY);
      lines.lineTo(b.screenX, b.screenY);
    }

    context.clearRect(0, 0, size, size);
    context.save();
    bands.forEach(({ lines, dots }, band) => {
      context.lineWidth = scale * (0.48 + 0.04 * band);
      context.strokeStyle = palette.accent;
      context.globalAlpha = 0.02 + 0.014 * band;
      context.stroke(lines);
      context.fillStyle = palette.ink;
      context.globalAlpha = 0.1 + 0.075 * band;
      context.fill(dots);
    });

    const selected = markers[active];
    const { screenX, screenY } = selected;
    context.beginPath();
    for (const neighbor of selected.neighbors) {
      context.moveTo(screenX, screenY);
      context.lineTo(neighbor.screenX, neighbor.screenY);
    }
    context.globalAlpha = 0.13;
    context.strokeStyle = palette.accent;
    context.lineWidth = 0.8 * scale;
    context.stroke();

    function disc(radius, color, opacity) {
      context.beginPath();
      context.arc(screenX, screenY, radius * scale, 0, 2 * Math.PI);
      context.fillStyle = color;
      context.globalAlpha = opacity;
      context.fill();
    }
    disc(13, palette.ring, 0.45);
    disc(8, palette.ring, 1);
    disc(5.7, palette.surface, 1);
    disc(4.4, palette.ink, 1);
    context.restore();
  };
}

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
      if (!requestButton.disabled) searchStatus.textContent = "";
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

function waitlistDetails() {
  const data = new FormData(searchForm);
  const name = data.get("name").trim();
  const email = data.get("email").trim();
  const website = data.get("website").trim();
  return website ? { name, email, website } : { name, email };
}

searchForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (requestButton.disabled) return;

  const request = waitlistDetails();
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
      if (JSON.stringify(waitlistDetails()) === snapshot) searchForm.reset();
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
