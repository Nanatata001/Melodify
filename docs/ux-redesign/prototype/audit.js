/* Lightweight accessibility self-check for the prototype. Open index.html?audit
 * It visits every screen and reports: controls without an accessible name, form fields
 * without a label, duplicate ids, missing h1, and visible touch targets under 44×44 px
 * (24×24 minimum per WCAG 2.2 AA 2.5.8; 44 is the project target). It is not a replacement
 * for axe or a screen-reader pass — see ACCESSIBILITY-REVIEW.md. */
(async () => {
  const routes = ["home", "source", "processing", "result", "practice", "edit", "compose", "project", "share", "guest", "errors", "status"];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const name = (el) => {
    const by = el.getAttribute("aria-labelledby");
    if (by) return by.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ").trim();
    if (el.getAttribute("aria-label")) return el.getAttribute("aria-label").trim();
    if (el.id) { const l = document.querySelector(`label[for="${el.id}"]`); if (l) return l.textContent.trim(); }
    const wrap = el.closest("label"); if (wrap) return wrap.textContent.trim();
    if (el.title) return el.title.trim();
    return (el.textContent || "").trim();
  };
  const visible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
  const report = [];
  const stash = [document.getElementById("rbScreen").value];
  // exercise states that only appear after interaction
  const prep = {
    source: () => document.querySelector('[data-act="demoFile"]')?.click(),
    edit: () => document.querySelector(".note")?.click(),
  };
  for (const r of routes) {
    location.hash = r; await wait(250);
    if (prep[r]) { prep[r](); await wait(200); }
    const issues = [];
    const main = document.getElementById("app");
    if (!main.querySelector("h1")) issues.push("ไม่มี h1");
    main.querySelectorAll("button, a[href], [role=slider], [role=tab]").forEach((el) => {
      if (!visible(el)) return;
      if (!name(el)) issues.push(`ไม่มีชื่อ: <${el.tagName.toLowerCase()} class="${el.className}">`);
      const b = el.getBoundingClientRect();
      const inline = el.closest("p, td, li") && el.tagName === "A";
      if (!inline && (b.width < 24 || b.height < 24)) issues.push(`เป้าแตะเล็กกว่า 24px: ${name(el).slice(0, 30)} (${Math.round(b.width)}×${Math.round(b.height)})`);
      else if (!inline && (b.width < 44 || b.height < 44) && !el.matches(".note, .barloop, .lh, .whandle, .seg button, .speedrow .chip")) issues.push(`เป้าแตะเล็กกว่า 44px (ผ่าน AA แต่ต่ำกว่าเป้า): ${name(el).slice(0, 30)} (${Math.round(b.width)}×${Math.round(b.height)})`);
    });
    main.querySelectorAll("input:not([type=hidden]), select, textarea").forEach((el) => { if (!name(el)) issues.push(`ฟิลด์ไม่มี label: #${el.id || el.name}`); });
    const ids = [...document.querySelectorAll("[id]")].map((e) => e.id);
    const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
    if (dup.length) issues.push(`id ซ้ำ: ${[...new Set(dup)].join(", ")}`);
    main.querySelectorAll("svg:not([aria-hidden=true])").forEach((s) => { if (!s.closest("[aria-hidden=true]") && !s.getAttribute("role")) issues.push("svg ไม่มี aria-hidden หรือ role"); });
    report.push([r, issues]);
  }
  location.hash = stash[0];
  const total = report.reduce((t, [, i]) => t + i.length, 0);
  const box = document.createElement("section");
  box.id = "auditReport"; box.className = "card";
  box.innerHTML = `<h2 class="h3">ผลตรวจอัตโนมัติ: ${total} ข้อ</h2><p id="auditSummary" data-total="${total}">AUDIT-TOTAL=${total}</p>` +
    report.map(([r, i]) => `<details ${i.length ? "open" : ""}><summary>${r}: ${i.length}</summary><ul>${i.map((x) => `<li>${x.replace(/</g, "&lt;")}</li>`).join("")}</ul></details>`).join("");
  document.body.append(box);
  console.log("AUDIT", JSON.stringify(report));
})();
