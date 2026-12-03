// Open/close every accordion item, and remember ticked checklist boxes in this browser only.
(function () {
  const items = () => Array.from(document.querySelectorAll("details"));
  document.querySelectorAll("[data-toggle-all]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const open = btn.dataset.toggleAll === "open";
      items().forEach((d) => { d.open = open; });
    });
  });

  const KEY = "melodify-ui-review:" + document.title;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) { saved = {}; }
  document.querySelectorAll(".checks input[type=checkbox]").forEach((box) => {
    if (saved[box.id]) box.checked = true;
    box.addEventListener("change", () => {
      saved[box.id] = box.checked;
      try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch (e) { /* storage blocked: ticks last for this visit only */ }
    });
  });
})();
