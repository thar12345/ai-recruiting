import { readFileSync, writeFileSync } from "node:fs";
const canvas = JSON.parse(
  readFileSync(new URL("./out/canvas.json", import.meta.url)),
);
const boards = canvas.artboards;
const html =
  `<!doctype html><meta charset=utf8><style>body{margin:0;background:#8a8a8a;font-family:system-ui;display:flex;flex-wrap:wrap;gap:24px;padding:24px}figure{margin:0}figcaption{color:#fff;font:12px system-ui;margin-bottom:4px}iframe{border:0;background:#fff;display:block}</style>` +
  boards
    .map(
      (a) =>
        `<figure><figcaption>${a.title}</figcaption><iframe src="out/${encodeURIComponent(a.file)}" width="${a.w}" height="${a.h}" style="transform:scale(${a.w > 800 ? 0.62 : 0.9});transform-origin:top left;width:${a.w}px;height:${a.h}px;margin-right:${a.w > 800 ? -a.w * 0.38 : -a.w * 0.1}px;margin-bottom:${a.w > 800 ? -a.h * 0.38 : -a.h * 0.1}px"></iframe></figure>`,
    )
    .join("\n");
writeFileSync(new URL("./preview.html", import.meta.url), html);
console.log("preview:", boards.length);
