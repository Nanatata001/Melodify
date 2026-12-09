/** Header account/settings dropdown (#btnHeaderMenu -> #headerMenu). */
export function initHeaderMenu(): void {
  const btn = document.getElementById("btnHeaderMenu") as HTMLButtonElement | null;
  const menu = document.getElementById("headerMenu");
  if (!btn || !menu) return;

  const items = (): HTMLElement[] =>
    Array.from(menu.querySelectorAll<HTMLElement>("#authTopBtn, #langMenuBtn, #settingsTopBtn, #btnPanicStopTop"));

  const isOpen = (): boolean => !menu.classList.contains("hidden");
  const setOpen = (open: boolean, refocus = false): void => {
    menu.classList.toggle("hidden", !open);
    btn.setAttribute("aria-expanded", String(open));
    if (!open) {
      document.getElementById("langDropdown")?.classList.add("hidden");
      if (refocus) btn.focus();
    }
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    setOpen(!isOpen());
  });

  btn.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      items()[0]?.focus();
    }
  });

  menu.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    e.preventDefault();
    const next = e.key === "ArrowDown" ? (i + 1) % list.length : (i - 1 + list.length) % list.length;
    list[next]?.focus();
  });

  menu.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    // Language button only expands its inline list; everything else closes the menu.
    if (t.closest("#langMenuBtn")) return;
    setOpen(false);
  });

  document.addEventListener("click", (e) => {
    if (isOpen() && !(e.target as HTMLElement).closest("#headerMenuWrap")) setOpen(false);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && isOpen()) setOpen(false, true);
  });
}
