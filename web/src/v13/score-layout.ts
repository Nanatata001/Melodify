/** Score view layout behaviour: More popover, single transport, tabbed collapsible input tools. */
import { t } from "./i18n";

const LS_COLLAPSED = "melodify.scoreInputTools.collapsed";
const LS_SEEN = "melodify.scoreInputTools.seen";
const LS_TAB = "melodify.scoreInputTools.tab";

function initMoreMenu(): void {
  const btn = document.getElementById("btnScoreMore");
  const menu = document.getElementById("scoreMoreMenu");
  if (!btn || !menu) return;
  const setOpen = (open: boolean) => {
    menu.hidden = !open;
    btn.setAttribute("aria-expanded", String(open));
  };
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(Boolean(menu.hidden));
  });
  document.addEventListener("click", (e) => {
    if (menu.hidden) return;
    const target = e.target as Node;
    if (menu.contains(target) || btn.contains(target)) return;
    setOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) {
      setOpen(false);
      btn.focus();
    }
  });
  // Close after a secondary action button is used.
  menu.querySelectorAll<HTMLButtonElement>(".stb-menu-actions .btn, .stb-menu-danger .btn").forEach((b) =>
    b.addEventListener("click", () => setOpen(false)),
  );
}

function initSingleTransport(): void {
  const view = document.getElementById("view-score");
  const bar = document.getElementById("scoreAudioBar");
  if (!view || !bar) return;
  const sync = () => view.classList.toggle("audio-on", !bar.classList.contains("hidden"));
  sync();
  new MutationObserver(sync).observe(bar, { attributes: true, attributeFilter: ["class", "hidden"] });
}

function noteCount(): number {
  return document.querySelectorAll("#scoreStampsRow .stamp-chip").length;
}

function initInputTools(): void {
  const root = document.getElementById("scoreInputTools");
  const toggle = document.getElementById("btnInputToolsToggle");
  if (!root || !toggle) return;
  const label = toggle.querySelector(".sit-toggle-label");

  const setCollapsed = (collapsed: boolean, persist: boolean) => {
    root.dataset.collapsed = String(collapsed);
    toggle.setAttribute("aria-expanded", String(!collapsed));
    if (label) label.textContent = collapsed ? t("noteToolsShow", "แสดง") : t("noteToolsHide", "ซ่อน");
    if (persist) {
      try { localStorage.setItem(LS_COLLAPSED, collapsed ? "1" : "0"); } catch { /* ignore */ }
    }
  };
  const setTab = (name: string, persist: boolean) => {
    root.querySelectorAll<HTMLElement>(".sit-tab").forEach((tab) => {
      const on = tab.dataset.sitTab === name;
      tab.classList.toggle("active", on);
      tab.setAttribute("aria-selected", String(on));
    });
    root.querySelectorAll<HTMLElement>(".sit-pane").forEach((pane) => {
      pane.hidden = pane.dataset.sitPane !== name;
    });
    if (persist) {
      try { localStorage.setItem(LS_TAB, name); } catch { /* ignore */ }
    }
  };

  let stored: string | null = null;
  let storedTab: string | null = null;
  try { stored = localStorage.getItem(LS_COLLAPSED); storedTab = localStorage.getItem(LS_TAB); } catch { /* ignore */ }

  toggle.addEventListener("click", () => setCollapsed(root.dataset.collapsed !== "true", true));
  window.addEventListener("melody:langchange", () => setCollapsed(root.dataset.collapsed === "true", false));
  root.querySelectorAll<HTMLElement>(".sit-tab").forEach((tab) =>
    tab.addEventListener("click", () => {
      setTab(tab.dataset.sitTab ?? "fret", true);
      if (root.dataset.collapsed === "true") setCollapsed(false, true);
    }),
  );
  setTab(storedTab === "piano" || storedTab === "pads" ? storedTab : "fret", false);

  if (stored === "1" || stored === "0") {
    setCollapsed(stored === "1", false);
    return;
  }
  // No saved choice: expanded for an empty project; collapsed when the project has notes,
  // except on the very first visit (the starter demo project already has notes, and a new
  // user should see the input tools). Decided at the first stamp-row render only.
  let seen = false;
  try { seen = localStorage.getItem(LS_SEEN) === "1"; localStorage.setItem(LS_SEEN, "1"); } catch { /* ignore */ }
  const auto = () => setCollapsed(seen && noteCount() > 0, false);
  auto();
  const row = document.getElementById("scoreStampsRow");
  if (!row) return;
  let userTouched = false;
  toggle.addEventListener("click", () => { userTouched = true; });
  const obs = new MutationObserver(() => {
    if (!userTouched) auto();
    obs.disconnect();
  });
  obs.observe(row, { childList: true });
}

export function initScoreLayout(): void {
  initMoreMenu();
  initSingleTransport();
  initInputTools();
}
