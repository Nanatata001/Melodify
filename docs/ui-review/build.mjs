// Builds the three standalone review pages by inlining the shared stylesheet and script.
// Usage: node docs/ui-review/build.mjs
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = (name) => readFileSync(join(root, "src", name), "utf8");

const PAGES = [
  { out: "plan.html", title: "แผนทดสอบ UI แบบ A กับ B", body: "plan.body.html" },
  { out: "objections.html", title: "ข้ออ้างและคำตอบเรื่อง UI", body: "objections.body.html" },
  { out: "checklists.html", title: "เช็กลิสต์ UI Melodify", body: "checklists.body.html" },
];

const FONTS =
  "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@500&family=Noto+Sans+Thai+Looped:wght@400;600;700&display=swap";

const css = src("style.css");
const js = src("page.js");

// artifact/: bare page content (the Artifact host adds doctype, charset and viewport).
// root: full standalone documents to send as files and open straight from disk.
mkdirSync(join(root, "artifact"), { recursive: true });

for (const page of PAGES) {
  const headParts = [
    `<title>${page.title}</title>`,
    `<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>`,
    `<link rel="stylesheet" href="${FONTS}">`,
    `<style>\n${css}</style>`,
  ];
  const bodyParts = [src(page.body), `<script>\n${js}</script>`];

  const artifactHtml = [
    headParts[0],
    `<meta name="claude:viewport-fit-sides" content="cover">`,
    ...headParts.slice(1),
    ...bodyParts,
  ].join("\n");
  writeFileSync(join(root, "artifact", page.out), artifactHtml, "utf8");

  const standaloneHtml = [
    `<!doctype html>`,
    `<html lang="th">`,
    `<head>`,
    `<meta charset="utf-8">`,
    `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`,
    ...headParts,
    `</head>`,
    `<body>`,
    ...bodyParts,
    `</body>`,
    `</html>`,
  ].join("\n");
  writeFileSync(join(root, page.out), standaloneHtml, "utf8");
  console.log(`built ${page.out}`);
}
