/** Minimal line icons from the sprite in index.html (<symbol id="i-…">). Decorative: hidden from screen readers. */
const NS = "http://www.w3.org/2000/svg";

export type IconName =
  | "upload" | "mic" | "play" | "pen" | "download" | "sliders" | "undo" | "redo" | "keyboard" | "check" | "list"
  | "sun" | "moon" | "plus" | "trash" | "left" | "right" | "up" | "down" | "x" | "arrow" | "alert" | "file" | "install";

export function icon(name: IconName, cls = "i"): SVGSVGElement {
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS(NS, "use");
  use.setAttribute("href", `#i-${name}`);
  svg.appendChild(use);
  return svg;
}

/** Icon + text (text may be visually hidden on narrow screens via .label). */
export function withIcon(el: HTMLElement, name: IconName, text: string, hideTextOnPhone = false): HTMLElement {
  const t = document.createElement("span");
  if (hideTextOnPhone) t.className = "label";
  t.textContent = text;
  el.replaceChildren(icon(name), t);
  return el;
}
