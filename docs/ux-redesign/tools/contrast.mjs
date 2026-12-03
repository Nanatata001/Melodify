// WCAG 2.x contrast check for the prototype's colour pairs.
// Run: node docs/ux-redesign/tools/contrast.mjs
const hex = (h) => h.replace("#", "").match(/../g).map((x) => parseInt(x, 16) / 255);
const lin = (c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const L = (h) => { const [r, g, b] = hex(h).map(lin); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a, b) => { const [x, y] = [L(a), L(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [label, foreground, background, minimum] — 4.5 for text, 3 for large text / UI parts
const pairs = [
  ["ink on bg", "#17172b", "#f6f6fb", 4.5],
  ["muted on bg", "#55576f", "#f6f6fb", 4.5],
  ["muted on surface", "#55576f", "#ffffff", 4.5],
  ["muted on surface-2", "#55576f", "#f0f0f8", 4.5],
  ["primary-ink on surface", "#4334d6", "#ffffff", 4.5],
  ["primary-ink on primary-soft", "#4334d6", "#eceafe", 4.5],
  ["white on primary (button)", "#ffffff", "#5b4cf0", 4.5],
  ["white on primary-hover", "#ffffff", "#4a3be0", 4.5],
  ["action.main sub text", "#f0eeff", "#5b4cf0", 4.5],
  ["line-input vs surface (input border)", "#8a8ba5", "#ffffff", 3],
  ["line-input vs bg (input border)", "#8a8ba5", "#f6f6fb", 3],
  ["hold mark (24px large text)", "#8a8ba5", "#ffffff", 3],
  ["mint-ink on mint-soft (playing / live badge)", "#08735b", "#ddf7ef", 4.5],
  ["mint-ink on surface", "#08735b", "#ffffff", 4.5],
  ["amber-ink on amber-soft (unsure)", "#835600", "#fff1d1", 4.5],
  ["rose-ink on rose-soft (out of scale)", "#b0244c", "#fde8ee", 4.5],
  ["rose-ink on surface (danger button)", "#b0244c", "#ffffff", 4.5],
  ["warn notice text", "#4a3200", "#fff1d1", 4.5],
  ["err notice text", "#5c0f26", "#fde8ee", 4.5],
  ["white on rose (record button)", "#ffffff", "#b0244c", 4.5],
  ["white on mint-ink (loop handle)", "#ffffff", "#08735b", 4.5],
  ["focus ring vs bg (UI)", "#3d6ff5", "#f6f6fb", 3],
  ["focus ring vs surface (UI)", "#3d6ff5", "#ffffff", 3],
  ["primary border vs surface (selected chip)", "#5b4cf0", "#ffffff", 3],
  ["line-strong: dividers and tab lines (documented exception, see ACCESSIBILITY-REVIEW.md)", "#c9c9dc", "#ffffff", 1.5],
  ["review bar text", "#f2f1ff", "#1c1b33", 4.5],
];
let fail = 0;
for (const [label, fg, bg, min] of pairs) {
  const r = ratio(fg, bg);
  const ok = r >= min;
  if (!ok) fail++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${r.toFixed(2).padStart(5)}:1  (min ${min})  ${label}`);
}
console.log(fail ? `\n${fail} pair(s) below minimum` : "\nall pairs meet their minimum");
process.exitCode = fail ? 1 : 0;
