// Time is in seconds. All coordinates below are in the encoded frame, including the portrait edit.
const lengths = {
  opening: 3,
  context: 3,
  dispatch: 1.95,
  search: 2.05,
  evidenceAndEmail: 7.1,
  reply: 1.8,
  review: 2.9,
  calendar: 2.2,
};
// Every shot is authored at its original pace and played back this many times slower, so typing, holds and transitions stretch together and stay readable.
const pace = 1.7;
export const duration =
  Math.round(
    Object.values(lengths).reduce((sum, n) => sum + n, 0) * pace * 100,
  ) / 100;
// The still shows the opening prompt fully typed, so the film continues from it instead of revealing the ending before it plays.
export const posterTime = Math.round(1.1 * pace * 100) / 100;
export const roles = {
  engineer: {
    prompt: "Find me a founding engineer.",
    brief: "Own the pipeline when it breaks.",
    sourceTitle: "Engineering incident review",
    source: "Every failed import still pages a founder.",
    lanes: [
      "First infrastructure hires",
      "Platform leads",
      "Open-source builders",
    ],
    portrait: 5,
    name: "Maya Patel",
    title: "Platform lead at Alder",
    first: "Maya",
    proof: "Authored the redesign and led the live migration.",
    finding: "led Alder’s ingestion migration",
    message:
      "We’re at the point where every failed import still pages me. Open to talking?",
    reply: "That’s my kind of problem. Wednesday at 10:30?",
    records: ["Ingestion RFC", "Launch retrospective"],
    firstRecord: "Authored the ingestion redesign",
    credits: ["Author", "Migration lead"],
  },
  executive: {
    prompt: "Find me an account executive.",
    brief: "Own the technical sale.",
    sourceTitle: "Sales pipeline review",
    source: "Our CTO still runs every customer pilot.",
    lanes: [
      "First sales hires",
      "Sales engineers",
      "Technical account executives",
    ],
    portrait: 11,
    name: "Alex Chen",
    title: "Solutions engineer at Fieldwork",
    first: "Alex",
    proof: "Designed the technical pilot and closed the first deal.",
    finding: "closed Fieldwork’s first pilot",
    message:
      "I still run every pilot with our CTO. Want to own that sale here?",
    reply: "I’d like that. Wednesday at 10:30?",
    records: ["Pilot plan", "Customer interview"],
    firstRecord: "Designed the technical pilot",
    credits: ["Pilot lead", "Customer account lead"],
  },
  sdr: {
    prompt: "Find me an SDR.",
    brief: "Build outbound in the Northeast.",
    sourceTitle: "Northeast launch plan",
    source: "Our new reps are starting with an empty pipeline.",
    lanes: ["First outbound hires", "Growth operators", "New-market SDRs"],
    portrait: 1,
    name: "Sam Rivera",
    title: "Growth associate at Northline",
    first: "Sam",
    proof: "Wrote the outbound playbook and opened the first territory.",
    finding: "opened Northline’s first territory",
    message: "Our Northeast reps need a pipeline. Up for building it with us?",
    reply: "Building from zero? I’m in. Wednesday at 10:30?",
    records: ["Launch playbook", "Quarterly review"],
    firstRecord: "Wrote the outbound playbook",
    credits: ["Author", "Territory lead"],
  },
};
const sat = (v) => Math.min(1, Math.max(0, v));
const progress = (t, a, b) => sat((t - a) / (b - a));
const smooth = (v) => v * v * (3 - 2 * v);
const ease = (v) => 1 - Math.pow(1 - v, 3);
const mix = (a, b, v) => a + (b - a) * v;
export function createFilm(ctx, assets, story) {
  const W = ctx.canvas.width,
    H = ctx.canvas.height,
    mobile = W < H;
  const U = mobile ? W / 720 : W / 1280;
  const w = W / U,
    h = H / U;
  const style = getComputedStyle(ctx.canvas);
  const token = (key) => style.getPropertyValue("--" + key).trim();
  const sans = token("sans"),
    ink = token("ink"),
    paper = token("paper"),
    forest = token("accent"),
    gray = token("muted");
  const sheet = token("sheet"),
    hairline = token("line"),
    sage = token("sage-line"),
    dark = token("panel-ink");
  function txt(str, x, y, size, opt = {}) {
    ctx.fillStyle = opt.color || ink;
    ctx.font = (opt.weight || 400) + " " + size + "px " + (opt.font || sans);
    ctx.textAlign = opt.align || "left";
    ctx.textBaseline = "alphabetic";
    ctx.letterSpacing = (opt.track ?? -size * 0.027) + "px";
    if (str) ctx.fillText(str, x, y);
    return ctx.measureText(str).width;
  }
  function lines(str, x, y, max, size, leading, opt = {}) {
    txt("", x, y, size, opt);
    let part = "",
      row = 0;
    for (const word of str.split(" ")) {
      const next = part ? part + " " + word : word;
      if (part && ctx.measureText(next).width > max) {
        ctx.fillText(part, x, y + row * leading);
        part = word;
        row++;
      } else part = next;
    }
    ctx.fillText(part, x, y + row * leading);
    return y + row * leading;
  }
  function rect(x, y, ww, hh, color, r = 0) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, y, ww, hh, r);
    ctx.fill();
  }
  function line(x, y, x2, y2, color, width = 1) {
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  function photo(id, x, y, ww, hh, r = 0) {
    const img = assets.casting,
      sw = img.width / 4,
      sh = img.height / 3;
    let cw = sw - 3,
      ch = sh - 3;
    if (cw / ch > ww / hh) cw = (ch * ww) / hh;
    else ch = (cw * hh) / ww;
    const sx = (id % 4) * sw + (sw - cw) / 2,
      sy = Math.floor(id / 4) * sh + (sh - ch) * 0.42;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(x, y, ww, hh, r);
    ctx.clip();
    ctx.drawImage(img, sx, sy, cw, ch, x, y, ww, hh);
    ctx.restore();
  }
  function icon(img, x, y, s) {
    ctx.drawImage(img, x, y, s, s);
  }
  function upper(str, x, y, color = gray, size = 14) {
    txt(str, x, y, size, { color, track: size * 0.105, weight: 500 });
  }
  function cursor(x, y, k) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(k, k);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(18, 15);
    ctx.lineTo(10, 16);
    ctx.lineTo(14, 24);
    ctx.lineTo(10, 26);
    ctx.lineTo(6, 18);
    ctx.lineTo(1, 24);
    ctx.closePath();
    ctx.lineWidth = 1.7;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
    ctx.fillStyle = "#222621";
    ctx.fill();
    ctx.restore();
  }
  function clip(x, y, ww, hh, fn) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, ww, hh);
    ctx.clip();
    fn();
    ctx.restore();
  }
  function wipe(t, start, end, color) {
    const v = smooth(progress(t, start, end));
    if (v > 0) rect(0, h * (1 - v), w, h * v + 1, color);
  }
  function opening(t) {
    const app = t < 1.25 ? "Claude" : t < 2.05 ? "Grok Bot" : "ChatGPT";
    const isGrok = app === "Grok Bot";
    rect(
      0,
      0,
      w,
      h,
      app === "Claude" ? "#faf8f4" : isGrok ? "#080808" : "#fff",
    );
    const cw = mobile ? 685 : 1000,
      ch = (cw * 334) / 1442;
    const x = (w - cw) / 2,
      y = mobile ? 349 : 267;
    const textX = mobile ? 76 : 206,
      textY = y + ch * 0.402;
    const promptSize = mobile ? 27 : 32;
    const brandY = y - 56,
      cx = w / 2;
    if (app === "Claude") {
      const bw = mobile ? 195 : 215;
      ctx.drawImage(
        assets.wordmark,
        cx - bw / 2,
        brandY - 47,
        bw,
        (bw * 2000) / 9156,
      );
      ctx.drawImage(assets.composer, x, y, cw, ch);
      rect(x + cw * 0.059, y + ch * 0.23, cw * 0.83, ch * 0.29, "#fff");
      const chipX = x + cw * 0.18,
        chipY = y + ch * 0.72,
        chipH = mobile ? 42 : 43;
      const chipLabel = "Provena connected",
        chipFont = mobile ? 24 : 23;
      txt("", 0, 0, chipFont, { weight: 540 });
      const chipW = ctx.measureText(chipLabel).width + chipH + 23;
      rect(chipX - 7, chipY - chipH / 2, chipW, chipH, sage, chipH / 2);
      rect(
        chipX - 6,
        chipY - chipH / 2 + 1,
        chipW - 2,
        chipH - 2,
        "color-mix(in srgb, " + sage + " 23%, " + paper + ")",
        chipH / 2 - 1,
      );
      icon(assets.provena, chipX + 3, chipY - chipH * 0.3, chipH * 0.6);
      txt(chipLabel, chipX + chipH, chipY + chipFont * 0.34, chipFont, {
        color: forest,
        weight: 540,
      });
      const count = Math.round(
        mix(7, story.prompt.length, ease(progress(t, 0, 0.72))),
      );
      const size = promptSize;
      const tw = txt(story.prompt.slice(0, count), textX, textY, size, {
        font: "Arial",
        track: -0.6,
      });
      if (t < 1.45)
        rect(textX + tw + 3, textY - size * 0.8, 2, size * 0.91, gray);
    } else {
      const s = mobile ? 45 : 49,
        fs = mobile ? 42 : 47;
      const tw = txt(app, -2000, 0, fs, { weight: 560 });
      const bx = cx - (s + 12 + tw) / 2;
      ctx.save();
      if (isGrok) ctx.filter = "invert(1)";
      icon(isGrok ? assets.grok : assets.chatgpt, bx, brandY - s, s);
      ctx.restore();
      txt(app, bx + s + 12, brandY - 7, fs, {
        weight: 560,
        color: isGrok ? "#fafafa" : "#171717",
      });
      if (isGrok) grokComposer(textX, textY, promptSize);
      else chatGptComposer(textX, textY, promptSize, t);
    }
    wipe(t, 2.82, lengths.opening, paper);
  }
  function grokComposer(textX, baseline, promptSize) {
    const scale = mobile ? 1.26 : 1.72,
      x = textX - 40 * scale - 6,
      width = w - 2 * x;
    const center = baseline - (mobile ? 8 : 10),
      height = 46 * scale,
      top = center - height / 2;
    const cap = 40 * scale,
      img = assets.grokField;
    // Only the uniform middle stretches. The native attachment control and rounded ends keep their proportions.
    ctx.drawImage(img, 0, 0, 40, 46, x, top, cap, height);
    ctx.drawImage(
      img,
      40,
      0,
      4,
      46,
      x + cap - 0.5,
      top,
      width - cap * 2 + 1,
      height,
    );
    ctx.drawImage(img, 44, 0, 40, 46, x + width - cap, top, cap, height);
    const promptW = txt(story.prompt, textX, baseline, promptSize, {
      font: "Arial",
      color: "#f8f8f8",
      track: -0.6,
    });
    const mentionX = textX + promptW + 13,
      mentionSize = mobile ? 23 : 27;
    const mention = txt("@Provena", -2000, 0, mentionSize, {
      font: "system-ui",
      weight: 540,
      track: -0.45,
    });
    rect(
      mentionX - 3,
      center - mentionSize * 0.72,
      mention + 13,
      mentionSize * 1.44,
      "#354957",
      8,
    );
    txt("@Provena", mentionX + 3, baseline, mentionSize, {
      font: "system-ui",
      weight: 540,
      track: -0.45,
      color: "#c3e3ff",
    });
    // The reference field is empty. A drafted message exposes the send action.
    const sendX = x + width - 24 * scale,
      r = 12.3 * scale;
    rect(sendX - r, center - r, r * 2, r * 2, "#f7f7f7", r);
    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    line(
      sendX,
      center + 4.5 * scale,
      sendX,
      center - 4.5 * scale,
      "#171717",
      1.7 * scale,
    );
    line(
      sendX - 4 * scale,
      center - 0.4 * scale,
      sendX,
      center - 4.5 * scale,
      "#171717",
      1.7 * scale,
    );
    line(
      sendX,
      center - 4.5 * scale,
      sendX + 4 * scale,
      center - 0.4 * scale,
      "#171717",
      1.7 * scale,
    );
    ctx.restore();
  }
  function chatGptComposer(textX, baseline, promptSize, t) {
    const x = textX - (mobile ? 19 : 26),
      width = w - 2 * x;
    const top = baseline - (mobile ? 36 : 46),
      height = mobile ? 122 : 146,
      radius = mobile ? 27 : 33;
    ctx.save();
    ctx.shadowColor = "rgba(0,0,0,.07)";
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    rect(x, top, width, height, "#dfdfdf", radius);
    ctx.restore();
    rect(x + 1.3, top + 1.3, width - 2.6, height - 2.6, "#fff", radius - 1.3);
    const left = x + (mobile ? 19 : 26),
      toolY = top + height - (mobile ? 30 : 35);
    txt(story.prompt, left, baseline, promptSize, {
      font: "Arial",
      color: "#111",
      track: -0.6,
    });
    const plusX = left + (mobile ? 9 : 12),
      arm = mobile ? 8.5 : 10.5;
    ctx.save();
    ctx.lineCap = "round";
    line(plusX - arm, toolY, plusX + arm, toolY, "#282828", 2);
    line(plusX, toolY - arm, plusX, toolY + arm, "#282828", 2);
    ctx.restore();
    const toolX = plusX + (mobile ? 26 : 34),
      logo = mobile ? 23 : 25;
    icon(assets.provena, toolX, toolY - logo / 2, logo);
    txt(
      "Provena connected",
      toolX + logo + 7,
      toolY + (mobile ? 7 : 8),
      mobile ? 21 : 23,
      { font: "Arial", color: "#066bcc", weight: 500, track: -0.35 },
    );
    const actionHeight = mobile ? 46 : 54,
      actionWidth =
        (actionHeight * assets.chatActions.width) / assets.chatActions.height;
    const end = x + width - (mobile ? 8 : 11);
    ctx.drawImage(
      assets.chatActions,
      end - actionWidth,
      toolY - actionHeight / 2,
      actionWidth,
      actionHeight,
    );
    if (t > 2.36) {
      const k = ease(progress(t, 2.36, 2.79));
      cursor(
        end - actionHeight * 0.44 + 6 + (1 - k) * 59,
        toolY + 4 + (1 - k) * 44,
        1,
      );
    }
  }
  function context(t) {
    rect(0, 0, w, h, paper);
    const x = mobile ? 56 : 117,
      width = w - 2 * x,
      top = mobile ? 165 : 126;
    upper(story.sourceTitle.toUpperCase(), x, top, gray, mobile ? 19 : 20);
    const excerptBottom = lines(
      "“" + story.source + "”",
      x,
      top + (mobile ? 64 : 76),
      width,
      mobile ? 44 : 52,
      mobile ? 51 : 58,
      { weight: 450 },
    );
    const bridge = ease(progress(t, 0.5, 1.15)),
      result = ease(progress(t, 0.91, 1.39));
    const startY = excerptBottom + 26,
      endY = startY + (mobile ? 68 : 43);
    line(x + 3, startY, x + 3, mix(startY, endY, bridge), sage, 2);
    if (bridge > 0)
      rect(x, startY + (endY - startY) * bridge - 3, 6, 6, forest, 3);
    if (result > 0) {
      const headerY = endY + 49;
      ctx.save();
      ctx.globalAlpha = result;
      ctx.translate(0, (1 - result) * 14);
      icon(assets.provena, x, headerY - 22, 26);
      upper(
        "PROVENA ROLE BRIEF",
        x + 37,
        headerY - 2,
        forest,
        mobile ? 18 : 20,
      );
      lines(
        story.brief,
        x,
        headerY + (mobile ? 70 : 85),
        width,
        mobile ? 56 : 69,
        mobile ? 62 : 73,
        { weight: 475 },
      );
      ctx.restore();
    }
    wipe(t, 2.75, lengths.context, dark);
  }
  function dispatch(t) {
    const night = dark,
      cream = paper;
    rect(0, 0, w, h, night);
    const left = mobile ? 53 : 92,
      right = w - left,
      mid = h * (mobile ? 0.57 : 0.61);
    const amplitude = mobile ? 161 : 129;
    const palette = [token("slate"), token("clay"), token("moss")];
    const origin = left + 13,
      end = right - 11,
      span = end - origin;
    const route = (u, lane, strand) => {
      const envelope = Math.sin(Math.PI * u);
      // The lens opens three separate markets before their signals resolve on one identity.
      const split = Math.pow(Math.sin(Math.PI * smooth(u)), 1.35);
      const spread = envelope * (0.34 + 0.66 * split) * (mobile ? 24 : 30);
      return (
        mid +
        (lane - 1) * amplitude * split +
        (Math.sin(strand * 19.13 + lane * 2.1) * 0.69 +
          Math.sin(u * 9.2 + strand * 0.71 + lane) * 0.31) *
          spread
      );
    };
    const branches = ease(progress(t, 0, 0.72)),
      settle = smooth(progress(t, 0.97, 1.51));
    const labelX = origin + span * 0.49;
    upper("PROVENA", left, mobile ? 94 : 73, sage, mobile ? 15 : 16);
    txt("Parallel sourcing", left, mobile ? 160 : 132, mobile ? 54 : 64, {
      weight: 475,
      color: cream,
      track: -1.5,
    });
    ctx.save();
    for (let lane = 0; lane < 3; lane++) {
      const tint =
        "color-mix(in srgb, " + palette[lane] + " 62%, " + paper + ")";
      const extent = ease(progress(t, 0.03 + lane * 0.055, 0.97 + lane * 0.11));
      if (extent === 0) continue;
      for (let strand = 0; strand < 34; strand++) {
        ctx.beginPath();
        const steps = 56;
        for (let j = 0; j <= steps; j++) {
          const u = (extent * j) / steps,
            x = origin + u * span,
            y = route(u, lane, strand);
          if (j === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.lineWidth = strand % 5 === 0 ? 1.15 : 0.65;
        ctx.strokeStyle = tint;
        ctx.globalAlpha = strand % 5 === 0 ? 0.28 : 0.16;
        ctx.stroke();
        for (let pulse = 0; pulse < 3; pulse++) {
          const start = (strand * 0.618 + lane * 0.17 + pulse / 3) % 1;
          const u = (start + t * (0.22 + 0.035 * (strand % 6))) % 1;
          if (u > extent) continue;
          const y = route(u, lane, strand),
            ahead = Math.min(u + 0.013, 1);
          ctx.beginPath();
          ctx.moveTo(origin + span * u, y);
          ctx.lineTo(origin + span * ahead, route(ahead, lane, strand));
          ctx.globalAlpha =
            (0.25 + (0.61 * (strand % 4)) / 3) * Math.min(1, (1 - u) * 17);
          ctx.lineWidth = strand % 5 === 0 ? 2.2 : 1.35;
          ctx.stroke();
        }
      }
      const alpha = ease(progress(t, 0.38 + lane * 0.12, 1.02 + lane * 0.12));
      const ly = route(0.49, lane, 0) - (mobile ? 38 : 36);
      ctx.globalAlpha = alpha;
      txt(story.lanes[lane], labelX, ly + (1 - alpha) * 7, mobile ? 23 : 26, {
        weight: 530,
        align: "center",
        color: cream,
      });
      ctx.globalAlpha = 1;
    }
    ctx.restore();
    const sourceSize = mobile ? 49 : 55;
    rect(
      origin - sourceSize / 2,
      mid - sourceSize / 2,
      sourceSize,
      sourceSize,
      "#e6e8d8",
      sourceSize / 2,
    );
    icon(
      assets.provena,
      origin - sourceSize * 0.355,
      mid - sourceSize * 0.355,
      sourceSize * 0.71,
    );
    const incoming = branches * (0.22 + 0.78 * settle);
    if (incoming > 0) {
      const target = mobile ? 32 : 42,
        scale = (0.58 + 0.42 * settle) * target;
      rect(
        end - scale - 3,
        mid - scale - 3,
        scale * 2 + 6,
        scale * 2 + 6,
        "#afc3a8",
        scale + 3,
      );
      photo(
        story.portrait,
        end - scale,
        mid - scale,
        scale * 2,
        scale * 2,
        scale,
      );
    }
    const reveal = smooth(progress(t, 1.58, lengths.dispatch));
    if (reveal > 0) {
      const maxRadius = Math.hypot(end, Math.max(mid, h - mid));
      ctx.save();
      ctx.beginPath();
      ctx.arc(end, mid, maxRadius * reveal, 0, Math.PI * 2);
      ctx.clip();
      search(0);
      ctx.restore();
    }
  }
  function search(t) {
    const settle = ease(progress(t, 0, 0.45));
    const expand = smooth(progress(t, 0.54, 1.04));
    const gap = mobile ? 9 : 13,
      margin = mobile ? 12 : 25;
    const cell = (w - 2 * margin - 3 * gap) / 4;
    const cellHeight = mobile ? 195 : (h - 100) / 3;
    const pitch = cellHeight + 26;
    const targetX = margin + cell + gap,
      targetY = (h - cellHeight) / 2;
    const finalX = mobile ? 48 : 95,
      finalY = mobile ? 45 : 71;
    const finalW = mobile ? w - 96 : 408,
      finalH = mobile ? 325 : 478;
    rect(0, 0, w, h, dark);
    const order = Array.from({ length: 12 }, (_, i) => i);
    [order[5], order[story.portrait]] = [order[story.portrait], order[5]];
    for (let row = 0; row < 3; row++) {
      const rowY = targetY + (row - 1) * pitch;
      const slide =
        (1 - settle) * (row === 1 ? -1 : 1) * cell * (row === 1 ? 1.72 : 1.15);
      for (let col = 0; col < 4; col++) {
        if (row === 1 && col === 1) continue;
        const x = margin + col * (cell + gap) + slide;
        photo(order[row * 4 + col], x, rowY, cell, cellHeight);
      }
      upper(
        story.lanes[row].toUpperCase(),
        margin,
        rowY + cellHeight + 17,
        sage,
        mobile ? 12 : 14,
      );
    }
    if (expand > 0) {
      const plane = w * (1 - expand);
      rect(plane, 0, w - plane + 2, h, paper);
    }
    const px = mix(targetX - (1 - settle) * cell * 1.72, finalX, expand),
      py = mix(targetY, finalY, expand);
    const pw = mix(cell, finalW, expand),
      ph = mix(cellHeight, finalH, expand);
    photo(story.portrait, px, py, pw, ph);
    const lock = smooth(progress(t, 0.2, 0.59)) * (1 - expand);
    if (lock > 0) {
      ctx.save();
      ctx.globalAlpha = lock;
      const pad = mix(21, 5, lock),
        arm = 18;
      for (const [sx, sy] of [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
      ]) {
        const xx = px + (sx ? pw + pad : -pad),
          yy = py + (sy ? ph + pad : -pad);
        line(xx, yy, xx + (sx ? -arm : arm), yy, sage, 2.5);
        line(xx, yy, xx, yy + (sy ? -arm : arm), sage, 2.5);
      }
      ctx.restore();
    }
    if (expand > 0.72) {
      ctx.save();
      ctx.globalAlpha = ease(progress(expand, 0.72, 1));
      const tx = mobile ? 48 : 558,
        ty = mobile ? finalY + finalH + 96 : 247;
      ctx.translate(0, (1 - expand) * 46);
      upper(story.lanes[1].toUpperCase(), tx, ty - 22, gray, mobile ? 14 : 15);
      txt(story.name, tx, ty + 51, mobile ? 64 : 76, {
        weight: 475,
        track: -2.4,
      });
      txt(story.title, tx, ty + 89, mobile ? 23 : 25, { color: gray });
      ctx.restore();
    }
  }
  function evidenceAndEmail(t) {
    const flight = smooth(progress(t, 2.68, 3.42));
    const fromAlpha = 1 - smooth(progress(t, 2.68, 3.15));
    const toAlpha = smooth(progress(t, 2.95, 3.42));
    const size = mobile ? 31 : 40,
      type = { weight: 490, track: -size * 0.025 };
    txt("", 0, 0, size, type);
    const phrase = story.finding + ".",
      phraseW = ctx.measureText(phrase).width;
    const margin = mobile ? 46 : 89,
      inset = mobile ? 23 : 32,
      cardW = w - 2 * margin;
    const top = mobile ? 226 : 164,
      spacing = mobile ? 179 : 157,
      cardH = spacing - 13;
    const deskX = margin + inset,
      lead = story.first + " ",
      leadW = ctx.measureText(lead).width;
    const lineH = mobile ? 39 : 47;
    const reveal = ease(progress(t, 0.34, 0.88));
    const rowX = deskX + (1 - reveal) * 66,
      rowY = top + spacing + (1 - reveal) * 14;
    const citationY = rowY + (mobile ? 77 : 75);
    let sourceX = rowX + leadW,
      sourceY = citationY;
    if (leadW + phraseW > cardW - 2 * inset) {
      sourceX = rowX;
      sourceY += lineH;
    }
    const mailX = mobile ? 51 : 118,
      mailWidth = w - 2 * mailX;
    const mailY = mobile ? 315 : 251,
      prefix = story.first + ", saw you ";
    const prefixW = ctx.measureText(prefix).width;
    const wrapMail = prefixW + phraseW > mailWidth;
    const targetX = mailX + (wrapMail ? 0 : prefixW),
      targetY = mailY + (wrapMail ? lineH : 0);

    rect(0, 0, w, h, paper);
    if (fromAlpha > 0) {
      ctx.save();
      ctx.globalAlpha = fromAlpha;
      rect(0, 0, w, h, sheet);
      ctx.globalAlpha = fromAlpha * 0.14;
      ctx.drawImage(assets.paperTexture, 0, 0, w, h);
      ctx.globalAlpha = fromAlpha;
      const headY = mobile ? 104 : 64;
      photo(story.portrait, margin, headY - 30, 64, 64, 32);
      txt(story.name, margin + 82, headY + 2, mobile ? 35 : 38, {
        weight: 550,
      });
      txt(story.title, margin + 83, headY + 31, mobile ? 21 : 23, {
        color: gray,
      });
      for (let i = 0; i < 2; i++) {
        const show = i === 0 ? ease(progress(t, 0, 0.42)) : reveal;
        const left = margin + (1 - show) * (i === 0 ? -66 : 66);
        const y = top + i * spacing + (1 - show) * 14;
        ctx.globalAlpha = fromAlpha * show;
        rect(left + 1, y + 3, cardW, cardH, hairline, 4);
        rect(left, y, cardW, cardH, paper, 4);
        upper(
          story.records[i].toUpperCase(),
          left + inset,
          y + 31,
          gray,
          mobile ? 16 : 17,
        );
        if (i === 0) {
          txt(
            story.firstRecord,
            left + inset,
            y + (mobile ? 77 : 75),
            size,
            type,
          );
        } else {
          txt(lead, left + inset, citationY, size, type);
        }
        txt(
          story.credits[i] + "  ·  " + story.name,
          left + inset,
          y + cardH - 19,
          mobile ? 18 : 20,
          { color: gray },
        );
      }
      ctx.restore();
    }
    if (toAlpha > 0) {
      ctx.save();
      ctx.globalAlpha = toAlpha;
      icon(assets.gmail, mailX, mailY - 135, 34);
      txt("Jamie Lee", mailX + 50, mailY - 111, 26, { weight: 610 });
      txt("to " + story.first, mailX + 50, mailY - 80, 20, { color: gray });
      line(mailX, mailY - 57, w - mailX, mailY - 57, hairline);
      txt(prefix, mailX, mailY, size, type);
      lines(
        story.message,
        mailX,
        targetY + lineH * 1.7,
        mailWidth,
        mobile ? 33 : 39,
        mobile ? 44 : 51,
        { weight: 450 },
      );
      ctx.restore();
    }
    // One piece of type belongs to both records. Keep it on screen as the surrounding document changes.
    if (reveal > 0) {
      const x = mix(sourceX, targetX, flight);
      const y = mix(sourceY, targetY, flight) - Math.sin(Math.PI * flight) * 22;
      const mark =
        ease(progress(t, 1.03, 1.52)) * (1 - smooth(progress(t, 4.19, 4.83)));
      ctx.save();
      ctx.globalAlpha = reveal;
      rect(
        x - 3,
        y - size * 0.86,
        (phraseW + 7) * mark,
        size * 1.08,
        "color-mix(in srgb, " + sage + " 54%, " + paper + ")",
        2,
      );
      txt(phrase, x, y, size, type);
      ctx.restore();
    }
  }
  function reply(t) {
    rect(0, 0, w, h, forest);
    const x = mobile ? 53 : 132,
      y = h * 0.37,
      enter = ease(progress(t, 0, 0.23));
    ctx.save();
    ctx.translate(0, 16 * (1 - enter));
    photo(story.portrait, x, y - 55, 58, 58, 29);
    txt(story.name, x + 75, y - 19, 26, { color: paper, weight: 560 });
    upper("REPLIED", x + 75, y + 7, sage, 14);
    lines(
      "“" + story.reply + "”",
      x,
      y + 105,
      w - 2 * x,
      mobile ? 46 : 59,
      mobile ? 58 : 68,
      { color: paper, weight: 475 },
    );
    ctx.restore();
  }
  function review(t) {
    const left = mobile ? 44 : 128,
      y = mobile ? 82 : 61,
      shift = (1 - ease(progress(t, 0, 0.42))) * 28;
    const fold = smooth(progress(t, 2.18, lengths.review));
    const lifted = (mobile ? 62 : 85) * Math.sin(fold * Math.PI);
    const edge = h * (1 - fold) - lifted,
      rightEdge = edge - lifted;
    ctx.save();
    if (fold > 0) {
      calendar();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(w, 0);
      ctx.lineTo(w, rightEdge);
      ctx.lineTo(0, edge);
      ctx.closePath();
      ctx.clip();
    }
    rect(0, 0, w, h, "#fcfbf9");
    ctx.save();
    ctx.translate(0, shift);
    icon(assets.slack, left, y - 31, 30);
    txt("# hiring", left + 44, y - 7, 27, { weight: 640 });
    line(left, y + 20, w - left, y + 20, "#dedfda", 1);
    rect(left, y + 46, 55, 55, "#112b2b", 11);
    icon(assets.reverse, left + 2, y + 48, 51);
    const tx = left + 73;
    txt("Provena", tx, y + 70, 27, { weight: 680 });
    rect(tx + 110, y + 48, 44, 25, "#e9e9e6", 4);
    txt("APP", tx + 117, y + 67, 15, { weight: 650, color: "#555953" });
    txt("Interested in meeting", tx, y + 102, 20, { color: gray });
    const mY = y + (mobile ? 190 : 177),
      portrait = mobile ? 85 : 100;
    photo(story.portrait, w - left - portrait, mY - 54, portrait, portrait, 10);
    txt(story.name, tx, mY, mobile ? 44 : 55, { weight: 640, track: -1.7 });
    const titleY = lines(
      story.title,
      tx,
      mY + 40,
      w - tx - left - portrait - 22,
      mobile ? 21 : 23,
      26,
      { color: gray },
    );
    const proofY = titleY + (mobile ? 59 : 60);
    txt("Why meet", tx, proofY, 23, { weight: 650 });
    const last = lines(
      story.proof,
      tx,
      proofY + 36,
      w - tx - left - 7,
      mobile ? 23 : 26,
      32,
    );
    const attachY = last + 31;
    let attachX = tx,
      attachmentY = attachY;
    for (const source of story.records) {
      const fontSize = mobile ? 17 : 19;
      txt("", 0, 0, fontSize, { weight: 500 });
      const chipWidth = ctx.measureText(source).width + 42;
      if (attachX + chipWidth > w - left) {
        attachX = tx;
        attachmentY += 36;
      }
      rect(attachX, attachmentY - 21, chipWidth, 32, "#e9ece6", 5);
      const ix = attachX + 10,
        iy = attachmentY - 14;
      rect(ix, iy, 13, 16, gray, 2);
      rect(ix + 1.6, iy + 1.6, 9.8, 12.8, "#fcfbf9", 1);
      line(ix + 4, iy + 6, ix + 9, iy + 6, gray);
      line(ix + 4, iy + 9, ix + 9, iy + 9, gray);
      txt(source, attachX + 29, attachmentY + 2, fontSize, {
        color: ink,
        weight: 500,
      });
      attachX += chipWidth + 8;
    }
    const by = attachmentY + 27,
      btnW = mobile ? 170 : 187;
    const press = smooth(progress(t, 1.56, 1.81));
    rect(tx, by, btnW, 53, press > 0.75 ? "#154931" : "#247449", 7);
    txt(
      press > 0.75 ? "✓ Approved" : "Approve intro",
      tx + btnW / 2,
      by + 34,
      mobile ? 21 : 23,
      { color: "#fff", weight: 600, align: "center" },
    );
    rect(tx + btnW + 12, by, 100, 53, "#d4d7ce", 7);
    rect(tx + btnW + 13.5, by + 1.5, 97, 50, "#fcfbf9", 6);
    txt("Pass", tx + btnW + 62, by + 34, 22, { weight: 550, align: "center" });
    const m = ease(progress(t, 0.98, 1.58));
    if (m > 0 && t < 2.3)
      cursor(
        tx + btnW * 0.72 + (1 - m) * 100,
        by + 33 + (1 - m) * 60,
        1.24 - 0.21 * press,
      );
    ctx.restore();
    ctx.restore();
    if (lifted > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, edge + 0.5);
      ctx.lineTo(w, rightEdge + 0.5);
      ctx.lineTo(w, rightEdge - lifted * 0.82);
      ctx.lineTo(0, edge - lifted * 0.34);
      ctx.closePath();
      ctx.shadowColor = "rgba(0,0,0,.18)";
      ctx.shadowBlur = 18 * Math.sin(Math.PI * fold);
      ctx.shadowOffsetY = 4;
      const shade = ctx.createLinearGradient(
        0,
        rightEdge - lifted * 0.5,
        0,
        edge,
      );
      shade.addColorStop(0, hairline);
      shade.addColorStop(0.58, sheet);
      shade.addColorStop(1, "#e1e3d9");
      ctx.fillStyle = shade;
      ctx.fill();
      ctx.restore();
    }
  }
  function calendar() {
    rect(0, 0, w, h, forest);
    ctx.save();
    ctx.globalAlpha = 0.13;
    ctx.globalCompositeOperation = "luminosity";
    const texture = assets.paperTexture,
      scale = Math.max(w / texture.width, h / texture.height);
    ctx.drawImage(
      texture,
      (w - texture.width * scale) / 2,
      (h - texture.height * scale) * 0.54,
      texture.width * scale,
      texture.height * scale,
    );
    ctx.restore();
    const x = mobile ? 59 : 132,
      y = mobile ? h * 0.37 : h * 0.39;
    upper("WEDNESDAY", x, y - 71, sage, mobile ? 18 : 20);
    clip(0, y - 68, w, 221, () => {
      txt("10:30", x - 5, y + 95, mobile ? 145 : 171, {
        color: paper,
        weight: 475,
        track: -8,
      });
    });
    line(x, y + 137, w - x, y + 137, sage, 1.5);
    ctx.save();
    photo(story.portrait, x, y + 166, 65, 65, 33);
    txt("Introduction with " + story.first, x + 83, y + 192, mobile ? 27 : 34, {
      color: paper,
      weight: 540,
    });
    txt("30 min  ·  Calendar invite sent", x + 84, y + 224, mobile ? 20 : 23, {
      color: sage,
    });
    ctx.restore();
  }
  const shots = Object.entries({
    opening,
    context,
    dispatch,
    search,
    evidenceAndEmail,
    reply,
    review,
    calendar,
  });
  return function render(playback) {
    let time = playback / pace;
    ctx.setTransform(U, 0, 0, U, 0, 0);
    ctx.globalAlpha = 1;
    ctx.textBaseline = "alphabetic";
    ctx.imageSmoothingQuality = "high";
    for (const [name, draw] of shots) {
      if (time < lengths[name] || name === "calendar") {
        draw(time);
        return;
      }
      time -= lengths[name];
    }
  };
}
