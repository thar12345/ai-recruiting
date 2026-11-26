import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  duration,
  posterTime,
  roles,
} from "../../../landing-page/film/sequence.mjs";
const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(dir, "../../..");
const sources = {
  casting: "film/casting.webp",
  grok: "assets/grok-bot-logo.svg",
  chatgpt: "assets/chatgpt-logo.svg",
  paperTexture: "assets/sand.webp",
  wordmark: "assets/claude-wordmark.svg",
  composer: "assets/claude-chat-composer.webp",
  chatActions: "film/chatgpt-composer-actions.png",
  grokField: "film/grok-composer-edges.png",
  provena: "assets/provena-mark.svg",
  slack: "assets/slack-icon.webp",
  gmail: "assets/gmail-mark.webp",
};
const files = new Map(
  [...Object.values(sources), "styles.css", "assets/heading.woff2"].map((f) => [
    "/" + f,
    path.join(root, "landing-page", f),
  ]),
);
files.set(
  "/landing-page/film/sequence.mjs",
  path.join(root, "landing-page/film/sequence.mjs"),
);
const output = path.join(root, "apps/web/public/brand/films");
const fps = 30;
async function renderFilm(browser, role, aspect) {
  const [width, height] = aspect === "wide" ? [1280, 640] : [720, 820];
  const page = await browser.newPage({ viewport: { width, height } });
  await page.route("http://film.test/**", async (route) => {
    const key = new URL(route.request().url()).pathname;
    if (key === "/")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/styles.css"><canvas></canvas>',
      });
    const file = files.get(key);
    if (!file) return route.abort();
    const type = {
      ".css": "text/css",
      ".mjs": "application/javascript",
      ".svg": "image/svg+xml",
      ".webp": "image/webp",
      ".png": "image/png",
      ".woff2": "font/woff2",
    }[path.extname(file)];
    return route.fulfill({ body: await readFile(file), contentType: type });
  });
  await page.goto("http://film.test/");
  const draw = await page.evaluateHandle(
    async ({ width, height, role, sources }) => {
      const { createFilm, roles } =
        await import("../../../landing-page/film/sequence.mjs");
      const canvas = document.querySelector("canvas");
      canvas.width = width;
      canvas.height = height;
      const assets = {};
      await Promise.all(
        Object.entries(sources).map(async ([key, url]) => {
          const img = new Image();
          img.src = "/" + url;
          await img.decode();
          assets[key] = img;
        }),
      );
      await Promise.all(
        ["500 40px Schibsted", "650 40px Schibsted"].map((font) =>
          document.fonts.load(font),
        ),
      );
      const white = document.createElement("canvas");
      white.width = 128;
      white.height = 128;
      const c = white.getContext("2d");
      c.drawImage(assets.provena, 0, 0, 128, 128);
      c.globalCompositeOperation = "source-in";
      c.fillStyle = "#fff";
      c.fillRect(0, 0, 128, 128);
      assets.reverse = white;
      const render = createFilm(
        canvas.getContext("2d", { alpha: false }),
        assets,
        roles[role],
      );
      return (time, format, quality) => {
        render(time);
        return canvas.toDataURL(format, quality).split(",")[1];
      };
    },
    {
      width,
      height,
      role,
      sources,
    },
  );
  const frame = async (t, type, quality) =>
    Buffer.from(
      await draw.evaluate((fn, args) => fn(...args), [t, type, quality]),
      "base64",
    );
  await mkdir(output, { recursive: true });
  await writeFile(
    path.join(output, role + "-" + aspect + ".webp"),
    await frame(posterTime, "image/webp", 0.88),
  );
  const video = spawn(
    "ffmpeg",
    [
      "-v",
      "error",
      "-y",
      "-f",
      "image2pipe",
      "-framerate",
      String(fps),
      "-vcodec",
      "mjpeg",
      "-i",
      "pipe:0",
      "-an",
      "-c:v",
      "libx264",
      "-threads",
      "2",
      "-preset",
      "medium",
      "-crf",
      "22",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      path.join(output, role + "-" + aspect + ".mp4"),
    ],
    { stdio: ["pipe", "ignore", "inherit"] },
  );
  const finished = once(video, "close");
  for (let i = 0; i < duration * fps; i++) {
    if (!video.stdin.write(await frame(i / fps, "image/jpeg", 0.94)))
      await once(video.stdin, "drain");
  }
  video.stdin.end();
  const [code] = await finished;
  if (code !== 0) throw Error("Film encoder exited " + code);
  console.log(role, aspect, width, height, duration + "s", fps + "fps");
  await page.close();
}
const browser = await chromium.launch({ channel: "chrome" });
try {
  for (const role of Object.keys(roles)) {
    for (const aspect of ["wide", "tall"])
      await renderFilm(browser, role, aspect);
  }
} finally {
  await browser.close();
}
