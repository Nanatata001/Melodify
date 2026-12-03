/* Melodify UX redesign prototype.
 * Everything here is simulated: no audio leaves the browser, nothing is transcribed,
 * and features marked "ยังไม่เปิดใช้" only open an explanation dialog.
 * Feature status comes from FEATURES below; keep it in sync with DESIGN-DIRECTION.md §8. */
"use strict";

// ------------------------------------------------------------ helpers
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const ic = (n, cls = "") => `<svg class="i ${cls}" aria-hidden="true" focusable="false"><use href="#i-${n}"/></svg>`;
const MASCOT_INNER = document.getElementById("mascot").innerHTML;
const mascot = (cls = "", mood = "") => `<svg class="mascot ${cls}" viewBox="0 0 96 96" ${mood ? `data-mood="${mood}"` : ""} aria-hidden="true" focusable="false">${MASCOT_INNER}</svg>`;
const fmt = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// ------------------------------------------------------------ feature status (source of truth for badges)
const ST_LABEL = { live: "มีในแอปแล้ว", partial: "มีบางส่วน", planned: "ยังไม่เปิดใช้", proposed: "ข้อเสนอใหม่" };
const FEATURES = {
  file:        ["live", "เลือกไฟล์เสียง/วิดีโอ", "web/index.html #file; ถอดรหัสในเบราว์เซอร์แล้วส่งเฉพาะช่วงที่เลือก (segmentwav.ts)"],
  record:      ["live", "อัดเสียงจากไมค์", "app.ts (MediaRecorder) ปุ่มซ่อนเมื่อเบราว์เซอร์ไม่รองรับ"],
  ytPaste:     ["partial", "วางลิงก์ YouTube + ตรวจรูปแบบ", "youtube-link.ts มีแล้ว แต่ยังไม่มีหน้าจอ"],
  youtube:     ["planned", "ถอดโน้ตจากลิงก์ YouTube", "youtube-link.ts ตรวจรูปแบบลิงก์ได้อย่างเดียว ไม่ได้ต่อกับหน้าจอ และไม่มีการดึงเสียง ต้องผ่านการตรวจสิทธิ์ก่อน"],
  segment:     ["live", "เลือกช่วงยาวเท่าไรก็ได้ ทั้งเพลงหรือบางช่วง", "waveform.ts MAX_SEGMENT_S = 600 ตรงกับ MELODIFY_MAX_SEGMENT_S; ตอนนี้ใช้การลากบน canvas ยังไม่มีปุ่ม/คีย์บอร์ด"],
  settings:    ["live", "เครื่องดนตรี ลาย การตั้งสาย แยกเสียงพิณ", "index.html #instChips #laiChips #moreSettings"],
  consent:     ["live", "ยินยอมส่งเสียง + เลือกเก็บเสียง", "index.html .consent-box; server.py บังคับ consent_version/consent_at"],
  signin:      ["partial", "เข้าสู่ระบบ Google (@msu.ac.th)", "auth.ts + server.py ตรวจ token แล้ว รอ OAuth client ID และการ deploy จริง"],
  queue:       ["live", "คิว ลำดับ ขั้นตอน และเวลาโดยประมาณ", "api.ts QueueStatus, jobs.py STEP_TH (ทดสอบในเครื่อง ยังไม่ทดสอบบนโฮสต์จริง)"],
  offlineQ:    ["planned", "เก็บงานไว้ส่งเมื่อกลับมาออนไลน์", "ตัดสินใจแล้ว (option D) แต่ยังไม่มีโค้ด"],
  score:       ["live", "โน้ตไทย + แท็บ 3 สาย แบ่งห้อง", "sheetview.ts, tabsheet.ts, notemapper"],
  flags:       ["live", "จุดที่ควรตรวจ: โน้ตที่ AI ไม่มั่นใจ / นอกบันไดเสียง", "review ในหน้าผลถอด; ปุ่มลัด N"],
  tagReview:   ["proposed", "h/p ที่ AI ไม่มั่นใจแสดงเป็นจุดที่ควรตรวจ แยกจากที่ยืนยันแล้ว", "ตาม UX-REQUIREMENTS §6 ยังไม่ตรวจว่า pipeline ส่งค่าความมั่นใจของเทคนิคมาหรือไม่"],
  rangeDrag:   ["proposed", "ลากบนแผ่นโน้ตเพื่อเลือกช่วงวน", "ใหม่ ตาม UX-REQUIREMENTS §4"],
  nextRange:   ["proposed", "ปุ่มช่วงถัดไป (เลื่อนช่วงวนไปข้างหน้าเท่าความยาวเดิม)", "ใหม่ ตาม UX-REQUIREMENTS §4"],
  dragTime:    ["proposed", "ลากโน้ตเพื่อเลื่อนเวลา", "แอปตอนนี้เลื่อนด้วยปุ่ม [ ] ทีละ 20 ms"],
  projSearch:  ["proposed", "ค้นหาโปรเจกต์ของฉัน + ภาพปก", "จากบอร์ด FigJam ทำเมื่อไม่เพิ่มความซับซ้อน"],
  ytEmbed:     ["planned", "ตัวเล่น YouTube แบบฝังเป็นเสียงอ้างอิง", "UX-REQUIREMENTS §7 ยังไม่มีโค้ด"],
  highlight:   ["live", "ไฮไลต์โน้ตตามเสียงและเลื่อนตาม", "main.ts markPlaying/followScore"],
  speed:       ["live", "เล่นช้า 0.5–1.25× คีย์เดิม", "main.ts audio.preservesPitch; ผลขึ้นกับเบราว์เซอร์ ยังไม่ทดสอบบน iOS จริง"],
  loop:        ["live", "วนช่วง เริ่ม/จบ + ลากบนแถบเวลา", "main.ts loopStart/loopEnd + timeline.onLoopChange"],
  barLoop:     ["proposed", "แตะเลขห้องเพื่อวนห้องนั้น", "ใหม่ อ้างอิงแนวทาง Soundslice"],
  loopCount:   ["proposed", "นับรอบที่วน", "ใหม่"],
  practiceSave:["partial", "จำความเร็วและช่วงวนต่อท่อน", "practice-state.ts + คอลัมน์ใน projects.py มีแล้ว แต่ยังไม่ได้ต่อกับหน้าจอ"],
  edit:        ["live", "แก้เสียง อ็อกเทฟ สาย/ช่อง ลบ เพิ่มต่อจากนี้ เลื่อนเวลา ย้อน/ทำซ้ำ", "editor.ts + inspector.ts"],
  tags:        ["live", "hammer-on (h) / pull-off (p)", "editor.ts setTag/toggleTag; ปุ่มลัด H P (แอปมี ~ สั่นสายด้วย เจ้าของให้ซ่อน)"],
  markOk:      ["proposed", "ปุ่ม \"ถูกแล้ว\" ยืนยันจุดที่ควรตรวจโดยไม่ต้องแก้", "ใหม่"],
  compose:     ["partial", "เขียนโน้ตเองจากหน้าว่าง", "manual-score.ts + editor.insertAtBeat มีแล้ว ยังไม่มีหน้าจอ"],
  addSlot:     ["proposed", "แตะ + ในจังหวะว่างเพื่อเพิ่มโน้ต", "ใหม่"],
  export:      ["live", "ส่งออก PDF / Word / ข้อความ", "export.ts"],
  correction:  ["live", "ส่งการแก้ให้ทีม (JSON)", "correction-export.ts"],
  history:     ["live", "งานของฉัน (บนเซิร์ฟเวอร์ + ในเครื่อง)", "main.ts history dialog, localstore.ts"],
  projects:    ["partial", "โปรเจกต์หลายท่อน ตั้งชื่อ จัดลำดับ", "projects.py (owner-scoped SQLite) + tests แต่ยังไม่มี API และหน้าจอ"],
  expired:     ["partial", "บอกเมื่อเสียงหมดอายุ", "server.py คืนข้อความ 404/410 แล้ว ยังไม่มีสถานะต่อท่อน"],
  origAudio:   ["live", "ฟังเสียงต้นฉบับ ความเร็วปกติ 1× หรือช้าลงคีย์เดิม", "main.ts เล่น <audio> ของช่วงที่เลือก ปรับ playbackRate + preservesPitch"],
  synthAudio:  ["proposed","ฟังเสียงสังเคราะห์จากโน้ตเมื่อไม่มีเสียงต้นฉบับ", "ใหม่"],
  wholeSong:   ["planned", "ถอดทั้งเพลงในครั้งเดียว", "อยู่ในแผน รองรับในอนาคต"],
  share:       ["planned", "แชร์แบบส่วนตัว / มีลิงก์", "ต้องมี token สุ่มที่เพิกถอนได้และ guest แบบอ่านอย่างเดียว ยังไม่มีโค้ด"],
  guest:       ["planned", "ผู้เปิดลิงก์ดู ฟัง ฝึกได้โดยไม่ต้องเข้าสู่ระบบ", "ยังไม่มีโค้ด"],
  copyLogin:   ["planned", "คัดลอกไปแก้ต้องเข้าสู่ระบบ", "ยังไม่มีโค้ด"],
  revoke:      ["planned", "ยกเลิกลิงก์", "ยังไม่มีโค้ด"],
  shareAudio:  ["planned", "เสียงในลิงก์ตามแหล่งเสียง (ไม่มีตัวเลือกแยก) + ข้อความเตือนสิทธิ์ครั้งเดียว", "ยังไม่มีโค้ด ต้องตรวจสิทธิ์เผยแพร่และวันหมดอายุของเสียง"],
  public:      ["planned", "คลังสาธารณะ ค้นหา ช่องผู้ใช้ กดใจ", "ระยะถัดไป ต้องมีการดูแลเนื้อหา"],
  install:     ["live", "ติดตั้งเป็นแอป (PWA)", "manifest + service worker; ยังไม่ทดสอบ Android/iOS จริง"],
  mascot:      ["proposed", "มาสคอต \"น้องดีด\" และภาษาภาพใหม่", "ใหม่"],
  guide:       ["proposed", "คำแนะนำมือใหม่ (ปิดได้)", "ใหม่ แอปตอนนี้มีหน้าต่าง \"วิธีใช้\" ครั้งแรก"],
};
const st = (key) => {
  const [s, name, note] = FEATURES[key];
  return `<span class="st" data-s="${s}" title="${esc(name)}: ${esc(note)}">${ST_LABEL[s]}</span>`;
};
const isLive = (key) => FEATURES[key][0] === "live";

// ------------------------------------------------------------ music model (ลายใหญ่: ด = C4)
const SOLF = ["ด", "ด#", "ร", "ร#", "ม", "ฟ", "ฟ#", "ซ", "ซ#", "ล", "ล#", "ท"];
const SCALE = new Set([9, 0, 2, 4, 7]); // ล ด ร ม ซ
const OPEN = { 1: 64, 2: 57, 3: 52 }; // E4 A3 E3 (phin.json ลายใหญ่)
const MAX_FRET = 12;
const BPM = 72;
// Owner decision (docs/UX-REQUIREMENTS.md §6): show only hammer-on and pull-off.
const TAG_TH = { h: "ตีขึ้น", p: "ดึงลง" };
const pc = (m) => ((m - 60) % 12 + 12) % 12;
const oct = (m) => Math.floor((m - 60) / 12);
const sylOf = (m) => SOLF[pc(m)];
const fretOf = (m, s) => m - OPEN[s];
const validString = (m, s) => fretOf(m, s) >= 0 && fretOf(m, s) <= MAX_FRET;
const defString = (m) => (m >= 64 ? 1 : m >= 57 ? 2 : 3);
const outOfScale = (n) => !SCALE.has(pc(n.midi));
const needsCheck = (n) => n.unsure || n.tagUnsure || outOfScale(n);
const noteName = (n) => `${sylOf(n.midi)}${oct(n.midi) < 0 ? " ต่ำ" : oct(n.midi) > 0 ? " สูง" : ""}`;

const BARS = [
  "ล, ด/ร(h) ม -",
  "ซ ม/ร ด ล,",
  "ด ร/ม(h) ซ ล",
  "ซ/ม ร? ด -",
  "ม ซ/ล(h?) ด' ล",
  "ซ ม/ซ ล(p) -",
  "ด'/ล ซ ฟ ม",
  "ร/ด ล,? ด -",
];
let uid = 1;
function parseBars(bars) {
  const out = [];
  bars.forEach((bar, b) => {
    bar.split(" ").forEach((tok, k) => {
      const beat = b * 4 + k;
      if (tok === "-") { if (out.length) out[out.length - 1].dur += 1; return; }
      const parts = tok.split("/");
      parts.forEach((p, j) => {
        // syllable, octave mark, optional (h)/(p) with "?" when the AI is unsure of the tag, "?" when unsure of the note
        const m = p.match(/^([\u0E00-\u0E7F]+#?)([,']?)(?:\((h|p)(\?)?\))?([?!])?$/u);
        if (!m) return;
        const midi = 60 + SOLF.indexOf(m[1]) + (m[2] === "," ? -12 : m[2] === "'" ? 12 : 0);
        out.push({ id: uid++, midi, beat: beat + j / parts.length, dur: 1 / parts.length, tag: m[3] || null, tagUnsure: !!m[4], unsure: m[5] === "?", s: defString(midi) });
      });
    });
  });
  return out;
}

// ------------------------------------------------------------ state
const PROJECT = {
  name: "ลำซิ่ง (เพลงตัวอย่าง)",
  songLen: 134,
  sections: [
    { id: "s1", name: "อินโทร", a: 0, b: 24, state: "edit", stored: true },
    { id: "s2", name: "ท่อนฮุก", a: 24, b: 52, state: "ok", stored: true },
    { id: "s3", name: "โซโล่", a: 52, b: 80, state: "exp", stored: false },
    { id: "s4", name: "ท่อนจบ", a: 80, b: 106, state: "none", stored: false },
  ],
};
const S = {
  route: "home",
  signed: true,
  fromProject: false,
  // source
  src: "file", audio: null, sel: [24, 52], instrument: "phin", lai: "yai", tuning: "yai", sectionName: "ท่อนที่ 1",
  consent: false, store: false, recording: false, ytMsg: null,
  // score
  secIdx: 1, mode: "result", notes: [], bars: 8, selId: null, undo: [], redo: [], composing: false, guest: false,
  speed: 1, loop: { on: false, a: 4, b: 12 }, playBeat: 0, playing: false, loopCount: 0, hinted: false,
  // what the play button plays: the original recording (default) or tones generated from the notes
  listen: "orig", origNotes: [], userClip: null,
  // share
  share: { vis: "private", rightsOk: false, revoked: false },
  yt: null, ytUrl: "",
  guestCase: "audio",
  procTimer: 0,
};

function loadSection(idx) {
  S.secIdx = idx;
  const rot = (idx * 2) % BARS.length;
  S.notes = parseBars([...BARS.slice(rot), ...BARS.slice(0, rot)]);
  S.origNotes = S.notes.map((n) => ({ ...n })); // the "recording" stays as transcribed even after edits
  S.bars = 8; S.selId = null; S.undo = []; S.redo = []; S.composing = false;
  S.playBeat = 0; S.loopCount = 0;
  const saved = readPractice();
  S.speed = saved?.speed ?? 1;
  S.loop = saved?.loop ?? { on: false, a: 4, b: 12 };
}
const practiceKey = () => `melodify-proto:practice:${PROJECT.sections[S.secIdx].id}`;
function readPractice() { try { return JSON.parse(localStorage.getItem(practiceKey()) || "null"); } catch { return null; } }
function savePractice() { try { localStorage.setItem(practiceKey(), JSON.stringify({ speed: S.speed, loop: S.loop })); } catch { /* private mode */ } }

// ------------------------------------------------------------ UI utilities
function announce(msg) { const l = $("#live"); l.textContent = ""; setTimeout(() => (l.textContent = msg), 30); }
let toastT = 0;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 3200);
}
function dialog(title, body, actions = [{ label: "ปิด", cls: "primary" }]) {
  const d = $("#dlg"); const opener = document.activeElement;
  $("#dlgTitle").textContent = title;
  $("#dlgBody").innerHTML = body;
  const row = $("#dlgActions"); row.innerHTML = "";
  actions.forEach((a) => {
    const b = document.createElement("button");
    b.className = `btn ${a.cls || ""}`; b.type = "button"; b.textContent = a.label;
    b.onclick = () => { const keep = a.onClick?.(); if (keep !== false) d.close(); };
    row.append(b);
  });
  d.onclose = () => { if (!d.open && opener && document.contains(opener)) opener.focus(); };
  d.showModal();
}
function planned(key) {
  const [s, name, note] = FEATURES[key];
  dialog(s === "planned" ? "ยังไม่เปิดใช้" : "ยังใช้ในแอปจริงไม่ได้",
    `<p><b>${esc(name)}</b> ${s === "planned" ? "อยู่ในแผนแต่ยังไม่มีในแอป" : s === "partial" ? "มีโค้ดบางส่วนแต่ยังไม่ได้ต่อกับหน้าจอ" : "เป็นข้อเสนอในงานออกแบบนี้"}</p>
     <p class="muted small" style="margin-top:8px">ต้นแบบนี้แสดงหน้าตาและลำดับการใช้งานเท่านั้น · ${esc(note)}</p>`);
}

// ------------------------------------------------------------ shell
const NAV = [
  ["home", "หน้าหลัก", "home"],
  ["source", "ถอดใหม่", "plus"],
  ["project", "โปรเจกต์", "folder"],
  ["explore", "สำรวจ", "compass"],
];
function renderShell() {
  const group = { result: "project", practice: "project", edit: "project", compose: "home", share: "project", processing: "source", guest: "", errors: "", status: "" }[S.route] ?? S.route;
  const html = NAV.map(([r, label, icon]) => r === "explore"
    ? `<button class="navitem" type="button" data-act="planned" data-arg="public"><span class="pill">${ic(icon)}</span><span>${label}</span></button>`
    : `<a class="navitem" href="#${r}" ${group === r ? 'aria-current="page"' : ""}><span class="pill">${ic(icon)}</span><span>${label}</span></a>`).join("");
  $("#rail").innerHTML = html; $("#tabbar").innerHTML = html;
  $("#accountSlot").innerHTML = S.signed && S.route !== "guest"
    ? `<button class="account" type="button" data-act="account"><span class="avatar" aria-hidden="true">ก</span><span class="small">กานต์<span class="sr-only"> บัญชี @msu.ac.th</span></span></button>`
    : `<button class="btn soft" type="button" data-act="signin">${ic("user", "sm")}เข้าสู่ระบบ</button>`;
  const immersive = ["source", "result", "practice", "edit", "compose", "processing", "guest"].includes(S.route);
  $("#app").toggleAttribute("data-immersive", immersive);
}

// ------------------------------------------------------------ screens
function screenHome() {
  const sec = PROJECT.sections[1];
  const saved = (() => { try { return JSON.parse(localStorage.getItem(`melodify-proto:practice:${sec.id}`) || "null"); } catch { return null; } })();
  return `
  <section class="hero" aria-labelledby="h1">
    ${mascot("hero-m")}
    <div>
      <h1 id="h1">สวัสดี กานต์ มาดีดพิณกัน</h1>
      <p>ถอดลายจากเสียง ฝึกช้าทีละท่อน แล้วแก้โน้ตให้ตรงกับที่เราเล่น</p>
    </div>
    <svg class="strings-deco" viewBox="0 0 200 40" aria-hidden="true" preserveAspectRatio="none"><path d="M0 8 Q100 2 200 8M0 20 Q100 14 200 20M0 32 Q100 26 200 32" stroke="#c9c3ff" stroke-width="1.5" fill="none"/></svg>
  </section>
  <div class="coach">${mascot()}<p><b>เริ่มครั้งแรก?</b> ใช้คลิปพิณเดี่ยวที่ไม่มีเสียงพูดทับ ถอดทั้งเพลงหรือเลือกเฉพาะช่วงก็ได้ ช่วงสั้นถอดเสร็จเร็วกว่า</p></div>
  <div class="home-grid">
    <div class="stack">
      <h2 class="h2">เริ่มอะไรดี</h2>
      <div class="actions">
        <a class="action main" href="#source"><span class="ico">${ic("music", "lg")}</span><span class="txt"><b>ถอดลายใหม่</b><span class="muted small">จากไฟล์ หรืออัดเสียงตอนเล่น</span></span>${ic("right")}</a>
        <a class="action" href="#compose"><span class="ico">${ic("pen")}</span><span class="txt"><b>เขียนโน้ตเอง</b><span class="muted small">เริ่มจากหน้าว่าง ${st("compose")}</span></span></a>
        <button class="action" type="button" data-act="history"><span class="ico">${ic("file")}</span><span class="txt"><b>งานที่เคยถอด</b><span class="muted small">เปิดผลเดิม ${st("history")}</span></span></button>
      </div>
      <section class="card resume" aria-labelledby="resumeH">
        <div class="row between"><h2 class="h3" id="resumeH">ฝึกต่อจากครั้งก่อน</h2>${st("practiceSave")}</div>
        <div><b>${esc(PROJECT.name)}</b> · ท่อน 2 “${esc(sec.name)}”</div>
        <div class="meta"><span>${ic("gauge", "sm")} ${saved?.speed ?? 0.75}×</span><span>${ic("repeat", "sm")} วนห้อง ${saved ? `${Math.floor(saved.loop.a / 4) + 1}–${Math.ceil(saved.loop.b / 4)}` : "2–3"}</span><span>${ic("music", "sm")} ลายใหญ่</span></div>
        <div class="row"><a class="btn primary" href="#practice" data-act="resume">${ic("play", "sm")}ฝึกต่อ</a><a class="btn ghost" href="#project">ดูทุกท่อน</a></div>
      </section>
    </div>
    <div class="stack">
      <div class="row between"><h2 class="h2">โปรเจกต์ของฉัน</h2>${st("projects")}</div>
      <div class="field"><label for="projSearch" class="sr-only">ค้นหาโปรเจกต์ของฉัน</label>
        <input id="projSearch" class="input" type="search" placeholder="ค้นหาโปรเจกต์ของฉัน" aria-describedby="projCount" /><span class="hint" id="projCount" role="status">3 โปรเจกต์ ${st("projSearch")}</span></div>
      <div class="projects" id="projList">
        ${projectCard(PROJECT.name, PROJECT.sections, "แก้ล่าสุด เมื่อวาน")}
        ${projectCard("ลายสุดสะแนน", [{ state: "ok" }, { state: "ok" }], "3 วันก่อน")}
        ${projectCard("ลายเต้ยโขง", [{ state: "ok" }], "สัปดาห์ก่อน")}
      </div>
      <section class="card locked" aria-labelledby="exH">
        <div class="row between"><h2 class="h3" id="exH">${ic("compass", "sm")} สำรวจลายจากชุมชน</h2>${st("public")}</div>
        <p class="muted small">คลังลายสาธารณะ ค้นหา และติดตามครูพิณ เปิดในระยะถัดไปหลังมีระบบดูแลเนื้อหา</p>
      </section>
    </div>
  </div>`;
}
function projectCard(name, secs, when) {
  // Cover: generated colour tile until users can add a picture (FigJam idea, optional).
  const hue = [...name].reduce((h, c) => (h + c.codePointAt(0)) % 360, 0);
  return `<a class="pcard" href="#project" data-name="${esc(name)}">
    <span class="cover" aria-hidden="true" style="--h:${hue}">${esc([...name][0])}</span>
    <b>${esc(name)}</b>
    <span class="bars" aria-hidden="true">${secs.map((s) => `<span class="${s.state === "exp" ? "exp" : s.state === "none" ? "" : "done"}"></span>`).join("")}</span>
    <span class="muted small">${secs.length} ท่อน · ${when}</span></a>`;
}

function screenSource() {
  const fromLink = S.src === "youtube";
  const hasAudio = fromLink ? !!S.yt : !!S.audio;
  const len = S.audio && !fromLink ? S.sel[1] - S.sel[0] : 30;
  const missing = [];
  if (!hasAudio) missing.push(fromLink ? "วางลิงก์" : "เลือกเสียง");
  if (!S.consent) missing.push("ยินยอมส่งเสียง");
  if (!S.signed) missing.push("เข้าสู่ระบบ");
  const step = !hasAudio ? 1 : !S.consent ? 3 : 3;
  const stepCls = (n) => (n < step || (n === 2 && hasAudio) ? "done" : "");
  return `
  <div class="row between">
    <span class="row"><a class="btn icon ghost" href="#${S.fromProject ? "project" : "home"}" aria-label="${S.fromProject ? "กลับไปที่โปรเจกต์" : "กลับหน้าหลัก"}">${ic("left")}</a>
    <h1 id="h1" class="h2" tabindex="-1">เลือกเสียงที่จะถอด</h1></span>
    <ol class="stepper" aria-label="ขั้นตอน">
      <li class="${hasAudio ? "done" : ""}" ${!hasAudio ? 'aria-current="step"' : ""}><span class="n">1</span>เลือกเสียง</li>
      <li class="${stepCls(2)}"><span class="n">2</span>เลือกช่วง</li>
      <li ${hasAudio ? 'aria-current="step"' : ""}><span class="n">3</span>ยินยอมแล้วถอด</li>
    </ol>
  </div>
  ${S.fromProject ? `<div class="notice">${ic("folder")}<span>จะเพิ่มเป็นท่อนใหม่ใน <b>${esc(PROJECT.name)}</b> ${st("projects")}</span></div>` : ""}
  <div class="source-grid">
    <div class="stack">
      <section class="card stack" aria-labelledby="srcH">
        <h2 class="h3" id="srcH">ที่มาของเสียง</h2>
        <div class="srcgrid" role="tablist" aria-label="ที่มาของเสียง">
          ${srcTab("file", "upload", "ไฟล์")}${srcTab("record", "mic", "อัดเสียง")}${srcTab("youtube", "link", "ลิงก์ YouTube")}
        </div>
        <div role="tabpanel" id="srcPanel" aria-labelledby="tab-${S.src}">${srcPanel()}</div>
      </section>
      ${S.audio && !fromLink ? waveCard() : ""}
    </div>
    <div class="side stack">
      <section class="card stack" aria-labelledby="setH">
        <h2 class="h3" id="setH">ตั้งค่า ${st("settings")}</h2>
        <fieldset class="stack"><legend class="label">เครื่องดนตรี</legend>
          <div class="chips">${Object.entries(INSTR).map(([k, v]) => radioChip("inst", k, v.name, S.instrument)).join("")}</div></fieldset>
        <fieldset class="stack"><legend class="label">ลาย</legend>
          <div class="chips">${Object.entries(inst().lai).map(([k, [label]]) => radioChip("lai", k, label, S.lai)).join("")}</div></fieldset>
        <div class="field"><label for="secName">ชื่อท่อน ${st("projects")}</label><input id="secName" class="input" value="${esc(S.sectionName)}" maxlength="120" /></div>
        <details class="more" ${S.moreOpen ? "open" : ""}><summary>ตั้งค่าเพิ่มเติม (ผู้เล่นมีประสบการณ์)</summary>
          <div class="stack" style="margin-top:8px">
            <div class="field"><label for="tuning">การตั้งสาย</label><select id="tuning" class="input">${Object.entries(inst().tunings).map(([k, label]) => `<option value="${k}" ${S.tuning === k ? "selected" : ""}>${label}</option>`).join("")}</select></div>
            <div class="field"><label for="sep">แยกเสียง${S.instrument === "guitar" ? "กีตาร์" : "พิณ"}</label><select id="sep" class="input" aria-describedby="sepHint"><option>ตรวจให้อัตโนมัติ (แนะนำ)</option><option>ปิด: เล่นเดี่ยว</option><option>เปิด: มีกลอง/แคน/เสียงร้องปน</option></select>
            <span class="hint" id="sepHint">ถ้ามีดนตรีอื่นปน ระบบแยกเสียงพิณก่อน ใช้เวลานานขึ้นและอาจแม่นน้อยลง</span></div>
          </div></details>
      </section>
      <section class="card consent" aria-labelledby="conH">
        <div class="row between"><h2 class="h3" id="conH">การใช้เสียงของคุณ</h2>${st("consent")}</div>
        <label class="check"><input type="checkbox" id="cConsent" ${S.consent ? "checked" : ""} aria-describedby="cConsentReq" />
          <span>ส่งเสียง<b>เฉพาะช่วงที่เลือก</b>ไปถอดโน้ตที่เซิร์ฟเวอร์ของโครงการ <span class="req" id="cConsentReq">จำเป็น</span><br><span class="hint">ผลถอดและการแก้เก็บในประวัติของคุณจนกว่าจะลบ</span></span></label>
        <label class="check"><input type="checkbox" id="cStore" ${S.store ? "checked" : ""} />
          <span>เก็บไฟล์เสียงไว้ฟังย้อนหลัง <span class="hint">(ไม่บังคับ)</span><br><span class="hint">เก็บ 180 วันแล้วลบเอง ถ้าไม่เลือก เสียงจะถูกลบหลังถอด แต่โน้ตยังอยู่</span></span></label>
        <details class="more"><summary>ใครเห็นเสียงนี้ และลบอย่างไร</summary>
          <p class="small muted">เฉพาะบัญชีของคุณ และผู้ดูแลระบบของโครงการเมื่อต้องแก้ปัญหา ลบงานได้ที่ “งานที่เคยถอด” หรือลบบัญชีทั้งหมดได้ในหน้าบัญชี</p>
          <p class="small annot">ร่างข้อความ ผู้รับผิดชอบข้อมูลส่วนบุคคลต้องตรวจก่อนใช้ และต้องเปลี่ยน CONSENT_VERSION ถ้าความหมายเปลี่ยน</p></details>
      </section>
      <div class="cta-bar">
        <button class="btn primary big block" type="button" data-act="go" ${missing.length ? 'aria-disabled="true"' : ""} aria-describedby="goWhy">ถอดโน้ต ${ic("right")}</button>
        <p class="hint" id="goWhy" style="text-align:center">${missing.length ? `ยังขาด: ${missing.join(" · ")}` : fromLink ? "ถอดจากลิงก์" : goHint(len)}</p>
      </div>
    </div>
  </div>`;
}
function srcTab(key, icon, label) {
  return `<button class="src" role="tab" id="tab-${key}" type="button" aria-selected="${S.src === key}" aria-controls="srcPanel" tabindex="${S.src === key ? 0 : -1}" data-act="src" data-arg="${key}">${ic(icon)}<span>${label}</span>${st(key === "youtube" ? "ytPaste" : key)}</button>`;
}
// Mirrors profiles/phin.json and profiles/guitar.json: each lai picks a default tuning.
// Tunings are written low string → high string.
const INSTR = {
  phin: {
    name: "พิณ 3 สาย", defLai: "yai",
    lai: { yai: ["ลายใหญ่", "yai"], noi: ["ลายเล็ก", "noi"] },
    tunings: { yai: "ลายใหญ่ (E A E)", noi: "ลายเล็ก (D G D)" },
  },
  guitar: {
    name: "กีตาร์ 6 สาย", defLai: "auto",
    lai: { auto: ["หาคีย์ให้", "standard"], yai: ["ลายใหญ่ (Am)", "phin"], noi: ["ลายเล็ก (Gm)", "phin"] },
    tunings: { standard: "ปกติ (E A D G B E)", phin: "ตั้งสายแบบพิณ (E A E A C E)" },
  },
};
const inst = () => INSTR[S.instrument];
function radioChip(name, val, label, cur) {
  return `<label class="chip"><input type="radio" name="${name}" value="${val}" ${cur === val ? "checked" : ""} />${label}</label>`;
}
function srcPanel() {
  if (S.src === "file") return `
    <div class="drop" id="drop">
      ${ic("upload", "lg")}
      <p><b>ลากไฟล์มาวาง</b> หรือ</p>
      <label class="btn primary">เลือกไฟล์เสียงหรือวิดีโอ<input type="file" id="fileIn" accept="audio/*,video/*" class="sr-only" /></label>
      <p class="hint">MP3, M4A, WAV, MP4 · ไฟล์อยู่ในเครื่องนี้ ต้นแบบไม่อัปโหลด</p>
      <button class="btn ghost" type="button" data-act="demoFile">ใช้ไฟล์ตัวอย่าง (2:14)</button>
    </div>`;
  if (S.src === "record") return `
    <div class="rec">
      <button class="recbtn" type="button" data-act="rec" aria-pressed="${S.recording}">${ic(S.recording ? "pause" : "mic", "lg")}<span class="sr-only">${S.recording ? "หยุดอัด" : "เริ่มอัดเสียง"}</span></button>
      <div class="levels" aria-hidden="true">${"<i></i>".repeat(24)}</div>
      <p class="num" id="recClock" aria-live="off">${S.recording ? "0:00" : "พร้อมอัด"}</p>
      <p class="hint" style="text-align:center">วางมือถือห่างพิณ 30–50 ซม. ในห้องเงียบ · อัดได้ยาว แล้วเลือกช่วงทีหลัง<br>ต้นแบบนี้<b>จำลอง</b>การอัด ไม่ขอสิทธิ์ไมค์</p>
    </div>`;
  // Owner wants paste-and-go; if a link can't be transcribed, a polite popup offers file/recording.
  // Today no link can be transcribed, so the prototype always ends in that popup (FEATURES.youtube).
  return `
    <div class="stack">
      <div class="field"><label for="ytIn">วางลิงก์วิดีโอ YouTube</label>
        <div class="linkbox"><input id="ytIn" class="input" inputmode="url" placeholder="https://youtu.be/…" value="${esc(S.ytUrl || "")}" aria-describedby="ytMsg" /><button class="btn" type="button" data-act="yt">ใช้ลิงก์นี้</button></div>
        <p id="ytMsg" class="hint" role="status">${S.ytMsg ? esc(S.ytMsg) : "ใช้ได้ทั้งลิงก์ watch, youtu.be, shorts และ live"}</p></div>
      ${S.yt ? `<div class="notice planned">${ic("play")}<span><b>ตัวเล่นวิดีโอสำหรับฟังเทียบและเลือกช่วง</b> ${st("ytEmbed")}<br><span class="small">ต้นแบบไม่โหลดวิดีโอจริง</span></span></div>` : ""}
      <p class="hint annot">การถอดจากลิงก์ ${st("youtube")} — ต้องตรวจเงื่อนไขของ YouTube และสิทธิ์ของเจ้าของเสียงก่อน ระบบจึงไม่สัญญาว่าทุกลิงก์ถอดได้</p>
    </div>`;
}
function waveCard() {
  const d = S.audio.dur; const [a, b] = S.sel;
  return `
  <section class="card wave-wrap" aria-labelledby="wH">
    <div class="row between"><h2 class="h3" id="wH">เลือกช่วงที่จะถอด</h2>${st("segment")}</div>
    <p class="small"><b>${esc(S.audio.name)}</b> · ยาว ${fmt(d)}</p>
    <p class="small muted">ลากขอบกรอบสีม่วงเพื่อเลือกช่วงยาวเท่าไรก็ได้ หรือกด “ทั้งเพลง”</p>
    <div class="wave" id="wave">
      <canvas id="waveCv" aria-hidden="true"></canvas>
      <div class="wsel" id="wsel" role="slider" tabindex="0" aria-label="ย้ายช่วงที่เลือก" aria-valuemin="0" aria-valuemax="${Math.round(d - (b - a))}" aria-valuenow="${Math.round(a)}" aria-valuetext="${fmt(a)} ถึง ${fmt(b)}" style="left:${(a / d) * 100}%;width:${((b - a) / d) * 100}%"></div>
      <div class="whandle" tabindex="0" role="slider" aria-label="จุดเริ่ม" aria-valuemin="0" aria-valuemax="${Math.round(d)}" aria-valuenow="${Math.round(a)}" aria-valuetext="เริ่ม ${fmt(a)}" data-h="a" style="left:${(a / d) * 100}%"></div>
      <div class="whandle" tabindex="0" role="slider" aria-label="จุดจบ" aria-valuemin="0" aria-valuemax="${Math.round(d)}" aria-valuenow="${Math.round(b)}" aria-valuetext="จบ ${fmt(b)}" data-h="b" style="left:${(b / d) * 100}%"></div>
    </div>
    <div class="row between">
      <span class="num small" id="selLabel">${fmt(a)}–${fmt(b)} · ${(b - a).toFixed(0)} วินาที</span>
      <span class="row">
        <button class="btn ghost" type="button" data-act="selNudge" data-arg="-5" aria-label="เลื่อนช่วงย้อน 5 วินาที">${ic("left", "sm")}5 วิ</button>
        <button class="btn ghost" type="button" data-act="selNudge" data-arg="5" aria-label="เลื่อนช่วงไปข้างหน้า 5 วินาที">5 วิ${ic("right", "sm")}</button>
        <button class="btn ghost" type="button" data-act="selAll" ${a === 0 && b === d ? "disabled" : ""}>ทั้งเพลง</button>
        <button class="btn soft" type="button" data-act="listenSel">${ic("headphones", "sm")}ฟังช่วงนี้</button>
      </span>
    </div>
    <p class="hint annot">ข้อเสนอ: แอปตอนนี้เลือกช่วงด้วยการลากบนรูปคลื่นเท่านั้น ต้นแบบเพิ่มที่จับขนาด 44px ปุ่มเลื่อนทีละ 5 วิ และคีย์ลูกศร เพื่อใช้นิ้วและคีย์บอร์ดได้</p>
  </section>`;
}

const PROC_STEPS = [["queued", "รอคิว"], ["decode", "อ่านเสียง"], ["check", "ตรวจเสียงก่อนถอด"], ["separate", "แยกเสียงพิณออกจากวง"], ["transcribe", "ถอดโน้ต"]];
function screenProcessing() {
  return `
  <section class="card proc" aria-labelledby="h1">
    ${mascot("", "thinking")}
    <h1 id="h1" class="h2" tabindex="-1">น้องดีดกำลังฟังลายของคุณ</h1>
    <p class="muted" id="procMsg">อยู่ในคิวลำดับที่ 2 · ประมาณ 1 นาที</p>
    <div class="progress" role="progressbar" aria-label="ความคืบหน้า" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i id="procBar"></i></div>
    <ol class="steps" id="procSteps">${PROC_STEPS.map(([k, t]) => `<li data-k="${k}"><span class="dot" aria-hidden="true"></span><span>${t}</span></li>`).join("")}</ol>
    <p class="hint">${st("queue")} ให้หน้านี้เปิดไว้จนเสร็จ · ต้องต่ออินเทอร์เน็ตตลอด ${st("offlineQ")}</p>
    <div id="procDone"></div>
  </section>`;
}
function runProcessing() {
  clearInterval(S.procTimer);
  let i = 0, pos = 2;
  const steps = $$("#procSteps li");
  const tick = () => {
    if (!$("#procSteps")) return clearInterval(S.procTimer);
    if (i === 0 && pos > 1) { pos--; $("#procMsg").textContent = `อยู่ในคิวลำดับที่ ${pos} · ประมาณ 40 วินาที`; steps[0].dataset.st = "now"; return; }
    steps.forEach((li, j) => (li.dataset.st = j < i ? "done" : j === i ? "now" : ""));
    const cur = PROC_STEPS[i];
    if (cur) {
      // Sample song has a band, so separation runs. A solo clip would mark this step "skip" (CSS ready).
      const msg = cur[0] === "separate" ? "ได้ยินเสียงวงปน กำลังแยกเสียงพิณ ใช้เวลานานขึ้นเล็กน้อย" : cur[1];
      $("#procMsg").textContent = msg;
      announce(msg);
    }
    $("#procBar").style.width = `${Math.min(100, (i / PROC_STEPS.length) * 100)}%`;
    $(".progress").setAttribute("aria-valuenow", String(Math.round((i / PROC_STEPS.length) * 100)));
    i++;
    if (i > PROC_STEPS.length) {
      clearInterval(S.procTimer);
      // a file the user picked becomes this section's original audio, starting at the selected range
      if (S.src === "file" && S.audio?.url) S.userClip = { url: S.audio.url, start: S.sel[0], sec: S.secIdx };
      steps.forEach((li) => (li.dataset.st = "done"));
      $(".proc .mascot").dataset.mood = "happy";
      const msg = `ถอดเสร็จแล้ว ได้ ${S.notes.length} โน้ต มี ${S.notes.filter(needsCheck).length} จุดที่ควรตรวจ`;
      $("#procMsg").textContent = msg;
      $("#procDone").innerHTML = `<a class="btn primary big" href="#result" id="seeResult">ดูโน้ต ${ic("right")}</a>`;
      $("#seeResult").focus();
      announce(msg);
    }
  };
  S.procTimer = setInterval(tick, 1100);
}

// --- score workspace (result / practice / edit / compose / guest)
function screenScore() {
  const sec = PROJECT.sections[S.secIdx];
  const guest = S.route === "guest";
  const mode = S.mode;
  const flagged = S.notes.filter(needsCheck);
  const sel = S.notes.find((n) => n.id === S.selId);
  const title = S.composing ? "โน้ตใหม่ (เขียนเอง)" : sec.name;
  const modes = guest ? [["result", "ดูโน้ต", "eye"], ["practice", "ฝึก", "repeat"]] : [["result", "ดูโน้ต", "eye"], ["practice", "ฝึก", "repeat"], ["edit", "แก้", "pen"]];
  return `
  ${guest ? guestBar() : ""}
  <div class="wshead">
    <div class="secnav">
      ${guest ? "" : `<a class="btn icon ghost" href="#${S.composing ? "home" : "project"}" aria-label="${S.composing ? "กลับหน้าหลัก" : "กลับไปที่โปรเจกต์"}">${ic("left")}</a>`}
      <div class="secname">
        <span class="small muted">${S.composing ? `เขียนเอง ${st("compose")}` : `${esc(PROJECT.name)} · ท่อน ${S.secIdx + 1}/${PROJECT.sections.length}`}</span>
        <h1 id="h1" tabindex="-1" class="h2"><span>${esc(title)}</span></h1>
      </div>
      ${S.composing ? "" : `
        <button class="btn icon ghost" type="button" data-act="secStep" data-arg="-1" aria-label="ท่อนก่อนหน้า" ${S.secIdx === 0 ? "disabled" : ""}>${ic("left")}</button>
        <button class="btn icon ghost" type="button" data-act="secStep" data-arg="1" aria-label="ท่อนถัดไป" ${S.secIdx === PROJECT.sections.length - 1 ? "disabled" : ""}>${ic("right")}</button>`}
    </div>
    <div class="row between">
      <div class="seg" role="group" aria-label="โหมด">${modes.map(([m, l, i]) => `<button type="button" aria-pressed="${mode === m}" data-act="mode" data-arg="${m}">${ic(i, "sm")}${l}</button>`).join("")}</div>
      ${guest ? "" : `<span class="row">
        <button class="btn ghost" type="button" data-act="export">${ic("download", "sm")}<span>ส่งออก</span></button>
        <a class="btn soft" href="#share">${ic("share", "sm")}<span>แชร์</span></a></span>`}
    </div>
    <div class="pillinfo"><span>พิณ 3 สาย</span><span>ลายใหญ่ · ด = C</span><span class="num">♩ ${BPM}</span><span class="num">${S.notes.length} โน้ต</span></div>
    ${modeStrip(mode, flagged, guest)}
  </div>
  <div class="ws ${mode === "edit" ? "with-panel" : ""} mode-${mode} ${sel && mode === "edit" ? "has-sel" : ""}" id="ws">
    <div class="stack">
      <div class="sheet" id="sheet" role="group" aria-label="แผ่นโน้ต ${S.bars} ห้อง ใช้ลูกศรซ้ายขวาเลื่อนระหว่างโน้ต">${sheetHTML()}</div>
      ${mode === "edit" && S.composing ? `<button class="btn soft" type="button" data-act="addBar">${ic("plus", "sm")}เพิ่มห้อง</button>` : ""}
      <div class="legend" aria-label="คำอธิบายสัญลักษณ์"><span><i class="sw" style="background:var(--amber-soft);outline:1px solid var(--amber-ink)"></i>? ควรตรวจ</span><span><i class="sw" style="background:var(--rose-soft);outline:1px solid var(--rose-ink)"></i>! นอกบันไดเสียง</span><span><i class="sw" style="background:var(--mint-soft)"></i>กำลังเล่น</span><span><b>h</b> ตีขึ้น · <b>p</b> ดึงลง · <b>h?</b> เส้นประ = AI เดา ควรตรวจ</span><span>จุดบน/ล่าง = อ็อกเทฟสูง/ต่ำ · ตัวเลข = ช่องบนสาย 1–3</span></div>
    </div>
    ${mode === "edit" ? editPanel(sel) : ""}
  </div>
  ${transportHTML(mode)}`;
}
function guestBar() {
  const c = S.guestCase;
  return `
  <div class="notice planned">${ic("lock")}<span><b>มุมมองผู้เปิดลิงก์ — ยังไม่เปิดใช้</b> ${st("guest")}<br><span class="small">ตัวอย่างสถานะ (สำหรับผู้ตรวจ):</span>
    <span class="seg" style="margin-top:6px">${[["audio", "มีเสียงต้นฉบับ"], ["noaudio", "ไม่มีเสียง"], ["revoked", "ลิงก์ถูกยกเลิก"]].map(([k, l]) => `<button type="button" aria-pressed="${c === k}" data-act="guestCase" data-arg="${k}">${l}</button>`).join("")}</span></span></div>
  ${c === "revoked" ? "" : `<div class="guestbar">${mascot("mascot-sm")}<div style="flex:1;min-width:180px"><b>${esc(PROJECT.name)}</b><div class="small muted">แชร์โดย ครูสมใจ · ดู ฟัง และฝึกได้โดยไม่ต้องเข้าสู่ระบบ</div></div>
    <button class="btn primary" type="button" data-act="copyToMine">${ic("copy", "sm")}คัดลอกไปแก้</button></div>
  ${c === "noaudio" ? `<div class="notice">${ic("info")}<span>เสียงต้นฉบับของท่อนนี้เปิดไม่ได้ (เจ้าของไม่ได้เก็บเสียงไว้ หรือหมดอายุแล้ว) ดูโน้ตได้ตามปกติ ปุ่มเล่นใช้<b>เสียงสังเคราะห์จากโน้ต</b>แทน ${st("synthAudio")}</span></div>` : ""}`}`;
}
function modeStrip(mode, flagged, guest) {
  if (mode === "result") return `
    <div class="reviewsum card soft">
      ${flagged.length ? `${ic("flag")}<span style="flex:1;min-width:200px"><b>มี ${flagged.length} จุดที่ควรตรวจ</b><br><span class="small muted">AI ไม่มั่นใจโน้ตหรือเทคนิค หรือโน้ตอยู่นอกบันไดเสียงลายใหญ่ ${st("flags")} ${st("tagReview")}</span></span>
      ${guest ? "" : `<button class="btn primary" type="button" data-act="startReview">เริ่มตรวจ</button>`}` : `${ic("check")}<span><b>ไม่มีโน้ตที่ต้องตรวจ</b></span>`}
    </div>
    <div class="coach">${mascot()}<p>กด ▶ แล้วดูโน้ตสีเขียววิ่งตามเสียง แตะโน้ตตัวไหนก็ได้เพื่อฟังตัวนั้น ${st("highlight")}</p></div>`;
  if (mode === "practice") return `
    <div class="coach">${mascot()}<p>เริ่มที่ <b>0.75×</b> <b>ลากนิ้วบนแผ่นโน้ต</b>เพื่อเลือกช่วงสั้น ๆ ที่จำไหว (หรือแตะ ${ic("repeat", "sm")} ข้างเลขห้อง) เล่นจนคล่องแล้วกด “ช่วงถัดไป”</p></div>`;
  return `
    <div class="row">
      <button class="btn ghost" type="button" data-act="undo" ${S.undo.length ? "" : "disabled"}>${ic("undo", "sm")}ย้อน</button>
      <button class="btn ghost" type="button" data-act="redo" ${S.redo.length ? "" : "disabled"}>${ic("redo", "sm")}ทำซ้ำ</button>
      <button class="btn ghost" type="button" data-act="nextFlag" ${flagged.length ? "" : "disabled"}>${ic("flag", "sm")}ตัวถัดไปที่ควรตรวจ (${flagged.length})</button>
      <button class="btn ghost" type="button" data-act="addFree">${ic("plus", "sm")}เพิ่มโน้ต</button>
      <button class="btn ghost" type="button" data-act="keys">${ic("keyboard", "sm")}ปุ่มลัด</button>
      ${st("edit")} ${st("addSlot")}
    </div>
    <div class="coach">${mascot()}<p>แตะโน้ตที่ผิดเพื่อแก้ ลากโน้ตที่เลือกไปซ้าย/ขวาเพื่อเลื่อนเวลา ${st("dragTime")} แตะ <b>+</b> ในจังหวะว่างเพื่อเพิ่มโน้ต การแก้บันทึกอัตโนมัติ</p></div>`;
}

function sheetHTML() {
  const notes = S.notes;
  const end = Math.max(S.bars, Math.ceil(Math.max(0, ...notes.map((n) => n.beat + n.dur)) / 4));
  S.bars = end;
  const tabTarget = S.selId ?? notes[0]?.id;
  let html = "";
  for (let b = 0; b < end; b++) {
    const inLoop = S.loop.on && b * 4 >= S.loop.a && (b + 1) * 4 <= S.loop.b;
    let beats = "";
    for (let k = 0; k < 4; k++) {
      const beat = b * 4 + k;
      const here = notes.filter((n) => n.beat >= beat && n.beat < beat + 1);
      let cell = "";
      if (here.length) {
        cell = here.map((n) => noteBtn(n, b, k, n.id === tabTarget)).join("");
        if (here[0].beat > beat) cell = holdOrAdd(beat, b, k) + cell;
      } else cell = holdOrAdd(beat, b, k);
      beats += `<div class="beat" data-beat="${beat}">${cell}</div>`;
    }
    html += `<div class="bar ${inLoop ? "inloop" : ""}" data-bar="${b}">
      <div class="barhead"><span class="barno">${b + 1}</span><button class="barloop" type="button" data-act="barLoop" data-arg="${b}" aria-label="วนห้อง ${b + 1}" aria-pressed="${inLoop}">${ic("repeat", "sm")}</button></div>
      <div class="beats">${beats}</div></div>`;
  }
  return html;
}
function holdOrAdd(beat, b, k) {
  const covered = S.notes.some((n) => n.beat < beat && n.beat + n.dur > beat);
  return `<div class="hold" aria-hidden="true"><span class="syl">${covered ? "–" : "·"}</span></div>
    <button class="addslot" type="button" tabindex="-1" data-act="addAt" data-arg="${beat}" aria-label="เพิ่มโน้ตที่ห้อง ${b + 1} จังหวะ ${k + 1}"><span class="plus">${ic("plus", "sm")}</span></button>`;
}
function noteBtn(n, b, k, tabbable) {
  const o = oct(n.midi); const f = fretOf(n.midi, n.s);
  const out = outOfScale(n);
  const half = n.beat % 1 ? " ครึ่งหลัง" : "";
  const label = `ห้อง ${b + 1} จังหวะ ${k + 1}${half}: ${noteName(n)}, สาย ${n.s} ช่อง ${f}${n.tag ? `, ${TAG_TH[n.tag]}${n.tagUnsure ? " (AI เดา ควรตรวจ)" : ""}` : ""}${n.unsure ? ", ควรตรวจ AI ไม่มั่นใจ" : ""}${out ? ", นอกบันไดเสียง" : ""}`;
  return `<button class="note" type="button" data-id="${n.id}" tabindex="${tabbable ? 0 : -1}" aria-pressed="${S.selId === n.id}" aria-label="${label}">
    ${n.tag ? `<span class="tagmark ${n.tagUnsure ? "guess" : ""}" aria-hidden="true">${esc(n.tag)}${n.tagUnsure ? "?" : ""}</span>` : ""}
    ${n.unsure ? `<span class="flag unsure" aria-hidden="true">?</span>` : out ? `<span class="flag scale" aria-hidden="true">!</span>` : ""}
    <span class="syl" aria-hidden="true">${sylOf(n.midi)}${o > 0 ? '<i class="od up"></i>' : o < 0 ? '<i class="od down"></i>' : ""}</span>
    <span class="fret" aria-hidden="true" style="grid-row:${n.s + 1}">${f}</span></button>`;
}

function editPanel(n) {
  if (!n) return `
    <aside class="panel card" aria-label="แผงแก้โน้ต">
      <p class="h3">ยังไม่ได้เลือกโน้ต</p>
      <p class="small muted">แตะโน้ตบนแผ่นเพื่อแก้ หรือกด <span class="kbd">N</span> ไปตัวที่ควรตรวจ</p>
    </aside>`;
  const out = outOfScale(n);
  return `
  <aside class="panel card as-sheet" aria-labelledby="panelH" id="panel">
    <div class="grip" aria-hidden="true"></div>
    <div class="row between"><h2 class="h3" id="panelH">แก้โน้ต</h2><button class="btn icon ghost" type="button" data-act="deselect" aria-label="ปิดแผงแก้โน้ต">${ic("x")}</button></div>
    ${n.unsure ? `<div class="notice warn">${ic("alert")}<span class="small" style="flex:1">จุดที่ควรตรวจ: AI ไม่มั่นใจโน้ตนี้ ฟังเทียบแล้วแก้ หรือยืนยันว่าถูก</span><button class="btn" type="button" data-act="markOk">ถูกแล้ว ${st("markOk")}</button></div>` : ""}
    ${n.tagUnsure ? `<div class="notice warn">${ic("alert")}<span class="small" style="flex:1">AI เดาว่าตรงนี้เป็น<b>${TAG_TH[n.tag]}</b> (${n.tag}) ฟังแล้วยืนยันหรือเอาออก ${st("tagReview")}</span><span class="row"><button class="btn" type="button" data-act="confirmTag">ยืนยัน</button><button class="btn ghost" type="button" data-act="tag" data-arg="${n.tag}">เอาออก</button></span></div>` : ""}
    ${out ? `<div class="notice err">${ic("alert")}<span class="small">โน้ตนี้อยู่นอกบันไดเสียงลายใหญ่ (ล ด ร ม ซ) อาจถอดผิด</span></div>` : ""}
    <div class="grp"><span class="label">เสียง</span>
      <div class="pitchbox"><span class="bigsyl" aria-live="polite" aria-label="โน้ตปัจจุบัน ${noteName(n)}">${sylOf(n.midi)}</span>
        <div class="stack" style="gap:6px;flex:1">
          <div class="row"><button class="btn" type="button" data-act="pitch" data-arg="-1" aria-label="ต่ำลงครึ่งเสียง">${ic("down", "sm")}½</button><button class="btn" type="button" data-act="pitch" data-arg="1" aria-label="สูงขึ้นครึ่งเสียง">${ic("up", "sm")}½</button></div>
          <div class="row"><button class="btn" type="button" data-act="pitch" data-arg="-12">อ็อกเทฟต่ำ</button><button class="btn" type="button" data-act="pitch" data-arg="12">อ็อกเทฟสูง</button></div>
        </div></div>
      <div class="chips sylchips" role="group" aria-label="เลือกโน้ต">${[0, 2, 4, 5, 7, 9, 11].map((p) => `<button class="chip" type="button" data-act="setPc" data-arg="${p}" aria-pressed="${pc(n.midi) === p}">${SOLF[p]}</button>`).join("")}</div>
    </div>
    <div class="grp"><span class="label">สาย / ช่อง</span>
      <div class="chips strings" role="group" aria-label="สาย">${[1, 2, 3].map((s) => { const ok = validString(n.midi, s); return `<button class="chip" type="button" data-act="setString" data-arg="${s}" aria-pressed="${n.s === s}" ${ok ? "" : 'aria-disabled="true"'} title="${ok ? "" : "เล่นโน้ตนี้บนสายนี้ไม่ได้"}">สาย ${s}<span class="num small">${ok ? `· ${fretOf(n.midi, s)}` : "· –"}</span></button>`; }).join("")}</div></div>
    <div class="grp"><span class="label">เทคนิค ${st("tags")}</span>
      <div class="chips" role="group" aria-label="เทคนิค">${["h", "p"].map((t) => `<button class="chip" type="button" data-act="tag" data-arg="${t}" aria-pressed="${n.tag === t}"><b class="num">${t}</b> ${TAG_TH[t]}</button>`).join("")}</div></div>
    <div class="tools">
      <button class="btn" type="button" data-act="hear">${ic("headphones", "sm")}ฟัง</button>
      <button class="btn" type="button" data-act="nudge" data-arg="-0.5" aria-label="เลื่อนโน้ตไปก่อนครึ่งจังหวะ">${ic("left", "sm")}ก่อน</button>
      <button class="btn" type="button" data-act="nudge" data-arg="0.5" aria-label="เลื่อนโน้ตไปหลังครึ่งจังหวะ">หลัง${ic("right", "sm")}</button>
      <button class="btn" type="button" data-act="insertAfter">${ic("plus", "sm")}เพิ่มต่อ</button>
      <button class="btn danger" type="button" data-act="remove">${ic("trash", "sm")}ลบ</button>
      <button class="btn" type="button" data-act="nextFlag">${ic("flag", "sm")}ถัดไป</button>
    </div>
  </aside>`;
}

function transportHTML(mode) {
  const total = S.bars * 4;
  const spb = 60 / BPM;
  const L = S.loop;
  const practice = mode === "practice";
  return `
  <section class="transport" aria-label="เล่นเสียง">
    <div class="trow">
      <button class="play" type="button" data-act="play" aria-label="${S.playing ? "หยุด" : "เล่น"}">${ic(S.playing ? "pause" : "play")}</button>
      <span class="clock num" id="clock">${fmt((S.playBeat * spb))} / ${fmt(total * spb)}</span>
      <div class="tl" id="tl">
        <div class="track"></div>
        <div class="ticks" style="grid-template-columns:repeat(${S.bars},1fr)" aria-hidden="true">${"<i></i>".repeat(S.bars)}</div>
        <div class="loopr ${L.on ? "" : "off"}" style="left:${(L.a / total) * 100}%;width:${((L.b - L.a) / total) * 100}%"></div>
        ${practice || L.on ? `
        <button class="lh" type="button" role="slider" data-h="a" aria-label="จุดเริ่มวน" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${L.a}" aria-valuetext="ห้อง ${Math.floor(L.a / 4) + 1} จังหวะ ${(L.a % 4) + 1}" style="left:${(L.a / total) * 100}%">A</button>
        <button class="lh" type="button" role="slider" data-h="b" aria-label="จุดจบวน" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${L.b}" aria-valuetext="ถึงห้อง ${Math.ceil(L.b / 4)}" style="left:${(L.b / total) * 100}%">B</button>` : ""}
        <div class="ph" id="ph" style="left:${(S.playBeat / total) * 100}%"></div>
      </div>
    </div>
    <div class="speedrow">${listenUI()}</div>
    ${practice ? `
    <div class="speedrow" role="group" aria-label="ความเร็ว">
      ${[0.5, 0.6, 0.75, 0.85, 1, 1.25].map((v) => `<button class="chip" type="button" data-act="speed" data-arg="${v}" aria-pressed="${S.speed === v}">${v === 1 ? "1× ปกติ" : `${v}×`}</button>`).join("")}
      <span class="keepkey">${ic("check", "sm")}คีย์เดิม ${st("speed")}</span>
    </div>
    <div class="speedrow">
      <button class="chip" type="button" data-act="loopToggle" aria-pressed="${L.on}">${ic("repeat", "sm")}วน ห้อง ${Math.floor(L.a / 4) + 1}–${Math.ceil(L.b / 4)}</button>
      <button class="btn icon ghost" type="button" data-act="nextRange" data-arg="-1" aria-label="ช่วงก่อนหน้า">${ic("left")}</button>
      <button class="btn soft" type="button" data-act="nextRange" data-arg="1">ช่วงถัดไป ${ic("right", "sm")}</button>
      ${st("loop")} ${st("barLoop")} ${st("rangeDrag")} ${st("nextRange")}
      <span class="loopcount" id="loopCount" ${L.on ? "" : "hidden"}>รอบที่ ${S.loopCount + 1}</span> ${L.on ? st("loopCount") : ""}
      <span class="spacer"></span>
      <span class="small muted">จำค่าของท่อนนี้แล้ว ${st("practiceSave")}</span>
      ${S.composing || S.secIdx === PROJECT.sections.length - 1 ? "" : `<button class="btn primary" type="button" data-act="secStep" data-arg="1">ท่อนถัดไป ${ic("right", "sm")}</button>`}
    </div>` : `
    <div class="speedrow"><button class="chip" type="button" data-act="mode" data-arg="practice">${ic("gauge", "sm")}${S.speed === 1 ? "ความเร็วปกติ" : `${S.speed}×`} · ${L.on ? "วนอยู่" : "ไม่วน"}</button></div>`}
  </section>`;
}

function listenUI() {
  if (!hasOrig()) return `<span class="small muted">${ic("music", "sm")} ${S.composing ? "เล่นเสียงจากโน้ตที่เขียน" : "ไม่มีเสียงต้นฉบับ เล่นเสียงจากโน้ตแทน"} ${st("synthAudio")}</span>`;
  const note = S.listen !== "orig" ? "เสียงสังเคราะห์จากโน้ต ใช้ตรวจว่าโน้ตที่แก้ถูกไหม"
    : userOrig() ? "เสียงจากไฟล์ของคุณ" : "ต้นแบบ: เสียงต้นฉบับจำลอง เลือกไฟล์ของคุณเองเพื่อฟังเสียงจริง";
  return `<span class="seg" role="group" aria-label="เสียงที่เล่น">
      <button type="button" data-act="listen" data-arg="orig" aria-pressed="${S.listen === "orig"}">${ic("headphones", "sm")}ต้นฉบับ</button>
      <button type="button" data-act="listen" data-arg="notes" aria-pressed="${S.listen === "notes"}">${ic("music", "sm")}เสียงโน้ต</button>
    </span> ${st(S.listen === "orig" ? "origAudio" : "synthAudio")}
    <span class="small muted">${note}</span>`;
}

function screenProject() {
  const secs = PROJECT.sections;
  const used = secs.reduce((t, s) => t + (s.b - s.a), 0);
  return `
  <div class="row">
    <a class="btn icon ghost" href="#home" aria-label="กลับหน้าหลัก">${ic("left")}</a>
    <div style="flex:1;min-width:0"><span class="small muted">โปรเจกต์ ${st("projects")}</span><h1 id="h1" class="h2" tabindex="-1">${esc(PROJECT.name)}</h1></div>
    <button class="btn ghost" type="button" data-act="renameProject">${ic("pen", "sm")}<span>เปลี่ยนชื่อ</span></button>
    <a class="btn soft" href="#share">${ic("share", "sm")}<span>แชร์</span></a>
  </div>
  <p class="muted small">${secs.length} ท่อน · ถอดแล้ว ${fmt(used)} จากเพลงยาว ${fmt(PROJECT.songLen)} · เพลงต้นฉบับ: ไฟล์ของคุณ</p>
  <div class="songstrip" role="img" aria-label="ตำแหน่งท่อนในเพลง: ${secs.map((s) => `${s.name} ${fmt(s.a)} ถึง ${fmt(s.b)}`).join(", ")}">
    ${secs.map((s) => `<span class="blk ${s.state === "exp" ? "exp" : s.state === "none" ? "empty" : ""}" style="left:${(s.a / PROJECT.songLen) * 100}%;width:${((s.b - s.a) / PROJECT.songLen) * 100}%">${esc(s.name)}</span>`).join("")}
  </div>
  <div class="coach">${mascot()}<p>แบ่งเพลงเป็นท่อนยาวเท่าไรก็ได้ ตั้งชื่อให้จำง่าย แล้วฝึกทีละท่อน ความเร็วและช่วงวนจะจำแยกแต่ละท่อน</p></div>
  <ol class="seclist" aria-label="ท่อนทั้งหมด">
    ${secs.map((s, i) => `
    <li class="sec">
      <span class="no" aria-hidden="true">${i + 1}</span>
      <div style="min-width:0">
        <div class="nm">${esc(s.name)}</div>
        <div class="sub"><span class="num">${fmt(s.a)}–${fmt(s.b)} (${s.b - s.a} วิ)</span>${stateChip(s.state)}${s.state !== "none" ? `<span>${ic("gauge", "sm")} ${i === 1 ? "0.75×" : "1×"}</span>` : ""}</div>
      </div>
      <div class="acts">
        ${s.state === "none" ? `<a class="btn soft" href="#source" data-act="fromProject">ถอด</a>` : `<button class="btn soft" type="button" data-act="openSec" data-arg="${i}">เปิด</button>`}
        <button class="btn icon ghost" type="button" data-act="secMenu" data-arg="${i}" aria-label="ตัวเลือกของ ${esc(s.name)}">${ic("more")}</button>
      </div>
      ${s.state === "exp" ? `<div class="notice warn note-exp">${ic("alert")}<span class="small">เสียงของท่อนนี้ถูกลบแล้ว (ไม่ได้เลือกเก็บเสียง) โน้ตและการแก้ยังอยู่ครบ ฟังได้ด้วยเสียงสังเคราะห์จากโน้ต ${st("expired")} ${st("synthAudio")}</span></div>` : ""}
    </li>`).join("")}
  </ol>
  <div class="row">
    <a class="btn primary" href="#source" data-act="fromProject">${ic("plus", "sm")}เพิ่มท่อน</a>
    <button class="btn" type="button" aria-disabled="true" data-act="planned" data-arg="wholeSong">ถอดทั้งเพลง ${st("wholeSong")}</button>
  </div>`;
}
const stateChip = (s) => ({ ok: '<span class="state ok">ถอดแล้ว</span>', edit: '<span class="state edit">แก้แล้ว</span>', exp: '<span class="state exp">ไม่มีเสียง</span>', none: '<span class="state none">ยังไม่ถอด</span>' })[s];

function screenShare() {
  const sh = S.share;
  return `
  <div class="row">
    <a class="btn icon ghost" href="#project" aria-label="กลับไปที่โปรเจกต์">${ic("left")}</a>
    <div style="flex:1"><span class="small muted">แชร์</span><h1 id="h1" class="h2" tabindex="-1">${esc(PROJECT.name)}</h1></div>
  </div>
  <div class="notice planned">${ic("lock")}<span><b>การแชร์ยังไม่เปิดใช้</b> ${st("share")}<br><span class="small">หน้านี้แสดงแบบที่เสนอ ลิงก์ด้านล่างเป็นตัวอย่างและเปิดไม่ได้ ระบบจริงต้องมีลิงก์สุ่มที่ยกเลิกได้ และสิทธิ์อ่านอย่างเดียวที่ตรวจบนเซิร์ฟเวอร์ก่อน</span></span></div>
  <div class="source-grid">
    <section class="card stack" aria-labelledby="visH">
      <h2 class="h3" id="visH">ใครเห็นโปรเจกต์นี้</h2>
      <div class="vis" role="radiogroup" aria-labelledby="visH">
        <label><input type="radio" name="vis" value="private" ${sh.vis === "private" ? "checked" : ""} /><b>${ic("lock", "sm")}ส่วนตัว</b><span class="small muted">เห็นเฉพาะคุณ (ค่าเริ่มต้น)</span></label>
        <label><input type="radio" name="vis" value="link" ${sh.vis === "link" ? "checked" : ""} /><b>${ic("link", "sm")}ทุกคนที่มีลิงก์</b><span class="small muted">ดู ฟัง และฝึกได้โดยไม่ต้องเข้าสู่ระบบ ไม่ขึ้นในหน้าค้นหา</span></label>
        <label><input type="radio" name="vis" value="public" disabled /><b>${ic("compass", "sm")}สาธารณะในคลังชุมชน ${st("public")}</b><span class="small muted">ระยะถัดไป</span></label>
      </div>
      ${sh.vis === "link" ? (sh.revoked ? `
        <div class="notice">${ic("info")}<span>ยกเลิกลิงก์แล้ว คนที่เปิดลิงก์เดิมจะเห็นข้อความว่าลิงก์ใช้ไม่ได้ ${st("revoke")}</span></div>
        <button class="btn" type="button" data-act="newLink">สร้างลิงก์ใหม่</button>` : `
        <div class="field"><label for="shareUrl">ลิงก์ (ตัวอย่าง ใช้ไม่ได้จริง)</label>
          <div class="linkbox"><input id="shareUrl" class="input" readonly value="melodify.example/s/ตัวอย่างเท่านั้น" /><button class="btn primary" type="button" data-act="planned" data-arg="share">${ic("copy", "sm")}คัดลอก</button></div></div>
        <a class="btn ghost" href="#guest">${ic("eye", "sm")}ดูแบบที่ผู้รับเห็น</a>`) : ""}
    </section>
    <div class="stack side">
      ${sh.vis === "link" && !sh.revoked ? `
      <section class="card stack" aria-labelledby="canH">
        <h2 class="h3" id="canH">ผู้เปิดลิงก์ทำอะไรได้</h2>
        <ul class="can">
          <li><span class="y">${ic("check", "sm")}</span>ดูโน้ตและแท็บทุกท่อน</li>
          <li><span class="y">${ic("check", "sm")}</span>ฟัง เล่นช้า และวนช่วง</li>
          <li><span class="y">${ic("check", "sm")}</span>คัดลอกไปแก้ในบัญชีตัวเอง (ต้องเข้าสู่ระบบ) ${st("copyLogin")}</li>
          <li><span class="n">${ic("x", "sm")}</span>แก้ต้นฉบับของคุณ</li>
          <li><span class="n">${ic("x", "sm")}</span>เห็นโปรเจกต์อื่นหรือข้อมูลบัญชีของคุณ</li>
        </ul>
      </section>
      <section class="card stack" aria-labelledby="audH">
        <div class="row between"><h2 class="h3" id="audH">เสียงที่ผู้รับได้ยิน</h2>${st("shareAudio")}</div>
        <p class="small">ผู้รับได้ยินเสียงเดียวกับคุณ ไม่ต้องตั้งค่าเพิ่ม ระบบจัดการตามแหล่งเสียงเอง</p>
        <ul class="can small">
          ${PROJECT.sections.map((s, i) => `<li>${s.stored ? `<span class="y">${ic("check", "sm")}</span>ท่อน ${i + 1} ${esc(s.name)}: มีเสียงต้นฉบับ` : `<span class="n">${ic("x", "sm")}</span>ท่อน ${i + 1} ${esc(s.name)}: ไม่มีเสียง ผู้รับจะเห็นข้อความแจ้ง`}</li>`).join("")}
        </ul>
      </section>
      <section class="card stack" aria-labelledby="revH"><h2 class="h3" id="revH">ยกเลิกลิงก์</h2><p class="small muted">ใช้เมื่อส่งผิดคน หรือไม่อยากให้ใครเปิดแล้ว สำเนาที่คนอื่นคัดลอกไปก่อนหน้าจะไม่ถูกลบ</p><button class="btn danger" type="button" data-act="revoke">${ic("x", "sm")}ยกเลิกลิงก์นี้</button></section>` : `
      <section class="card soft"><p class="small muted">โปรเจกต์ส่วนตัวไม่มีลิงก์ ไม่มีใครเห็นนอกจากคุณ</p></section>`}
    </div>
  </div>`;
}

const ERRORS = [
  ["scissors", "w", "เพลงยาวเกิน 10 นาที", "ถอดได้ครั้งละไม่เกิน 10 นาที เลือกช่วงที่ต้องการก่อน ส่วนที่เหลือเพิ่มเป็นท่อนถัดไปได้", ["เลือกช่วง", "ใช้ 10 นาทีแรก"], "MELODIFY_MAX_SEGMENT_S (ค่าเริ่มต้น 600) กันคิวบนเครื่องประมวลผลยาวเกินไป", "live"],
  ["file", "", "อ่านไฟล์นี้ไม่ได้", "เบราว์เซอร์นี้เปิดรูปแบบเสียงของไฟล์ไม่ได้ ลองบันทึกเป็น MP3 หรือ WAV หรืออัดเสียงใหม่", ["เลือกไฟล์อื่น", "อัดเสียงแทน"], "decodeAudioData ล้มเหลว (พบบ่อยกับ m4a บนบางเบราว์เซอร์)", "live"],
  ["file", "", "ไฟล์ใหญ่เกินไป", "ไฟล์ต้องไม่เกิน 300 MB ตัดคลิปให้สั้นลง หรือส่งเฉพาะช่วงที่เลือก (ระบบทำให้อัตโนมัติเมื่ออ่านไฟล์ได้)", ["เลือกไฟล์อื่น"], "HTTP 413", "live"],
  ["lock", "w", "ต้องยินยอมก่อนส่งเสียง", "เราต้องได้รับอนุญาตก่อนส่งเสียงช่วงที่เลือกไปถอด ติ๊กช่อง “ส่งเสียงเฉพาะช่วงที่เลือก” แล้วลองอีกครั้ง", ["ไปที่ช่องยินยอม"], "HTTP 403 consent", "live"],
  ["user", "w", "เข้าสู่ระบบด้วยบัญชีมหาวิทยาลัย", "ช่วงทดลองใช้ได้เฉพาะบัญชี @msu.ac.th ถ้าใช้บัญชีอื่นอยู่ ให้ออกจากระบบแล้วเลือกบัญชีมหาวิทยาลัย", ["เปลี่ยนบัญชี"], "token ไม่ผ่านโดเมน / ไม่อยู่ในรายชื่อผู้ทดลอง (HTTP 403)", "partial"],
  ["wifi-off", "n", "ไม่ได้ต่ออินเทอร์เน็ต", "ดูโน้ตและแก้งานในเครื่องได้ แต่การถอดต้องต่ออินเทอร์เน็ต ต่อแล้วกดถอดอีกครั้ง ช่วงที่เลือกยังอยู่", ["ลองอีกครั้ง"], "navigator.onLine = false / fetch ล้มเหลว · การเก็บงานไว้ส่งทีหลังยังไม่มี", "live"],
  ["alert", "", "เซิร์ฟเวอร์ไม่ตอบ", "ระบบถอดอาจปิดอยู่หรือมีคนใช้เยอะ งานของคุณยังไม่ถูกส่ง ลองใหม่ในอีกสักครู่", ["ลองอีกครั้ง"], "HTTP 5xx / timeout", "live"],
  ["music", "w", "มีเสียงอื่นปนเยอะ", "ได้ยินแคน กลอง หรือเสียงร้องปน ระบบจะแยกเสียงพิณก่อน ใช้เวลานานขึ้นและอาจแม่นน้อยลง ถ้ามีคลิปพิณเดี่ยวจะได้ผลดีกว่า", ["ถอดต่อ", "เลือกคลิปอื่น"], "mixcheck.py ตรวจได้แล้ว (เกณฑ์ยังชั่วคราว) ข้อความนี้เป็นข้อเสนอ", "partial"],
  ["mic", "", "ใช้ไมค์ไม่ได้", "แอปยังไม่ได้รับอนุญาตใช้ไมค์ เปิดสิทธิ์ไมค์ในการตั้งค่าเบราว์เซอร์ หรือเลือกไฟล์แทน", ["วิธีเปิดสิทธิ์", "เลือกไฟล์แทน"], "getUserMedia NotAllowedError", "live"],
  ["headphones", "n", "เสียงของงานนี้หมดอายุแล้ว", "โน้ตและการแก้ยังอยู่ครบ แต่ฟังเสียงต้นฉบับไม่ได้ เพราะไม่ได้เลือกเก็บเสียง หรือเก็บครบ 180 วันแล้ว", ["ฟังเสียงสังเคราะห์"], "HTTP 404/410 audio · ปุ่มเสียงสังเคราะห์เป็นข้อเสนอ", "partial"],
  ["link", "n", "ลิงก์นี้ยังถอดโน้ตไม่ได้", "ไม่ใช่ความผิดของคุณ Melodify ยังนำเสียงจาก YouTube ไปถอดไม่ได้ เพราะต้องได้รับอนุญาตก่อน ถ้ามีไฟล์เพลงนี้ หรืออัดเสียงตอนเปิดเพลงเล่นตามได้ ก็ถอดได้ทันที", ["เลือกไฟล์แทน", "อัดเสียงแทน"], "แสดงเป็น popup หลังกดถอดโน้ต · youtube-link.ts ตรวจรูปแบบได้อย่างเดียว", "planned"],
  ["link", "w", "ลิงก์นี้ไม่ใช่วิดีโอ YouTube", "ลองเปิดวิดีโอใน YouTube แล้วกด “แชร์” → “คัดลอกลิงก์” จากนั้นวางใหม่", ["วางลิงก์ใหม่"], "checkYouTube() ตามกติกาของ youtube-link.ts", "planned"],
  ["lock", "n", "ลิงก์นี้ถูกยกเลิกแล้ว", "เจ้าของยกเลิกลิงก์ หรือพิมพ์ลิงก์ไม่ครบ ขอลิงก์ใหม่จากผู้แชร์", ["กลับหน้าหลัก"], "share token revoked/unknown", "planned"],
];
function screenErrors() {
  return `
  <h1 id="h1" class="h2" tabindex="-1">ข้อความแจ้งปัญหา</h1>
  <p class="muted">หลักการ: บอกว่าเกิดอะไรขึ้น ไม่โทษผู้ใช้ บอกสิ่งที่ทำต่อได้ และยืนยันว่างานที่ทำไว้ไม่หาย รายละเอียดทางเทคนิคพับเก็บไว้สำหรับทีม</p>
  <div class="errs">${ERRORS.map(([icon, tone, t, body, acts, tech, s]) => `
    <article class="card err">
      <div class="t"><span class="ico ${tone}">${ic(icon)}</span><div><h2 class="h3">${t}</h2><span class="st" data-s="${s}">${ST_LABEL[s]}</span></div></div>
      <p class="small">${body}</p>
      <div class="row">${acts.map((a, i) => `<button class="btn ${i ? "ghost" : "soft"}" type="button" data-act="toastOnly" data-arg="ต้นแบบ: ปุ่ม “${a}”">${a}</button>`).join("")}</div>
      <details><summary>รายละเอียดสำหรับทีม</summary><p>${esc(tech)}</p></details>
    </article>`).join("")}</div>`;
}

function screenStatus() {
  const groups = { live: [], partial: [], planned: [], proposed: [] };
  Object.entries(FEATURES).forEach(([k, v]) => groups[v[0]].push(v));
  return `
  <h1 id="h1" class="h2" tabindex="-1">สถานะฟีเจอร์ในต้นแบบ</h1>
  <p class="muted">ตรวจจากโค้ดใน D:\\Melodify วันที่ 26 พ.ย. 2569 “มีในแอปแล้ว” หมายถึงมีโค้ดและหน้าจอในเครื่อง ยังไม่ได้ทดสอบบนมือถือจริงหรือโฮสต์จริง</p>
  ${Object.entries(groups).map(([s, rows]) => `
  <section class="card stack" aria-labelledby="g-${s}">
    <h2 class="h3" id="g-${s}"><span class="st" data-s="${s}" style="display:inline-flex">${ST_LABEL[s]}</span> ${rows.length} รายการ</h2>
    <table class="status-table"><thead><tr><th scope="col">ฟีเจอร์</th><th scope="col">หลักฐาน / หมายเหตุ</th></tr></thead>
    <tbody>${rows.map(([, n, note]) => `<tr><td>${esc(n)}</td><td class="muted">${esc(note)}</td></tr>`).join("")}</tbody></table>
  </section>`).join("")}`;
}

// ------------------------------------------------------------ router
const ROUTES = {
  home: screenHome, source: screenSource, processing: screenProcessing,
  result: screenScore, practice: screenScore, edit: screenScore, compose: screenScore, guest: screenScore,
  project: screenProject, share: screenShare, errors: screenErrors, status: screenStatus,
};
function go(route, { focus = true } = {}) {
  stop();
  clearInterval(S.procTimer);
  if (!ROUTES[route]) route = "home";
  const prev = S.route;
  S.route = route;
  if (route === "source" && prev !== "project") S.fromProject = false;
  S.recording = false; clearInterval(recTimer);
  if (route === "compose") {
    if (prev !== "compose") { S.notes = []; S.bars = 4; S.selId = null; S.undo = []; S.redo = []; S.loop = { on: false, a: 0, b: 4 }; S.speed = 1; }
    S.composing = true; S.mode = "edit";
  } else if (["result", "practice", "edit"].includes(route)) {
    if (S.composing || !S.notes.length) loadSection(S.secIdx);
    S.composing = false; S.mode = route;
  } else if (route === "guest") {
    if (S.composing || !S.notes.length) loadSection(0);
    S.composing = false; if (S.mode === "edit") S.mode = "result";
  }
  render();
  if (route === "processing") runProcessing();
  if (focus) { const h = $("#h1"); if (h) { h.setAttribute("tabindex", "-1"); h.focus({ preventScroll: true }); } scrollTo({ top: 0 }); }
  $("#rbScreen").value = route;
}
// Update the address bar without triggering hashchange (mode switches inside the workspace).
function syncHash() { history.replaceState(null, "", `#${S.route}`); $("#rbScreen").value = S.route; }
function render() {
  renderShell();
  const main = $("#main");
  if (S.route === "guest" && S.guestCase === "revoked") {
    main.innerHTML = `<div class="screen">${guestBar()}<section class="card proc">${mascot("", "oops")}<h1 id="h1" class="h2" tabindex="-1">ลิงก์นี้ใช้ไม่ได้แล้ว</h1><p class="muted">เจ้าของอาจยกเลิกลิงก์ หรือพิมพ์ลิงก์ไม่ครบ ขอลิงก์ใหม่จากคนที่ส่งมา</p><a class="btn primary" href="#home">ไปหน้าหลัก Melodify</a></section></div>`;
    return;
  }
  main.innerHTML = `<div class="screen">${ROUTES[S.route]()}</div>`;
  afterRender();
}
function rerenderScore(keepFocusSel = true) {
  // Re-render, then put focus back on the same control (or the selected note).
  const y = scrollY; const ae = document.activeElement;
  const act = ae?.dataset?.act; const arg = ae?.dataset?.arg;
  P.cur = -1;
  render();
  scrollTo({ top: y });
  const same = act && ($(`[data-act="${act}"]${arg !== undefined ? `[data-arg="${arg}"]` : ""}`) || $(`[data-act="${act}"]`));
  if (keepFocusSel && S.selId != null && !act) $(`.note[data-id="${S.selId}"]`)?.focus({ preventScroll: true });
  else if (same && !same.disabled) same.focus({ preventScroll: true });
  else if (S.selId != null) $(`.note[data-id="${S.selId}"]`)?.focus({ preventScroll: true });
}

function afterRender() {
  if ($("#waveCv")) drawWave();
  if ($("#wave")) bindWave();
  if ($("#tl")) bindTimeline();
  if ($("#sheet")) bindSheetDrag();
  const drop = $("#drop");
  if (drop) {
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = () => drop.classList.remove("over");
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove("over"); const f = e.dataTransfer.files[0]; if (f) readLocalFile(f); };
  }
}

// ------------------------------------------------------------ source interactions
async function readLocalFile(f) {
  // Reads duration locally only. Nothing is uploaded.
  let dur = null;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const buf = await ctx.decodeAudioData(await f.arrayBuffer());
    dur = buf.duration; ctx.close();
  } catch {
    dialog("อ่านไฟล์นี้ไม่ได้", `<p>เบราว์เซอร์นี้เปิดรูปแบบเสียงของ “${esc(f.name)}” ไม่ได้ ลองบันทึกเป็น MP3 หรือ WAV หรืออัดเสียงใหม่</p>`, [{ label: "อัดเสียงแทน", cls: "ghost", onClick: () => { S.src = "record"; render(); } }, { label: "เลือกไฟล์อื่น", cls: "primary" }]);
    return;
  }
  setAudio(f.name, dur, URL.createObjectURL(f));
}
function setAudio(name, dur, url = null) {
  if (S.audio?.url && S.audio.url !== S.userClip?.url) URL.revokeObjectURL(S.audio.url);
  S.audio = { name, dur, url };
  S.sel = [0, Math.min(dur, MAX_SEL)]; // whole clip by default; the user narrows it only if they want
  render();
  announce(`เลือก ${name} ยาว ${fmt(dur)} แล้ว ถอดทั้งเพลงหรือเลือกเฉพาะช่วงก็ได้`);
  $("#wsel")?.focus();
}
function drawWave() {
  const cv = $("#waveCv"); const r = cv.getBoundingClientRect(); const dpr = devicePixelRatio || 1;
  cv.width = r.width * dpr; cv.height = r.height * dpr;
  const g = cv.getContext("2d"); g.scale(dpr, dpr);
  const n = Math.floor(r.width / 4); let seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * S.audio.dur;
    const inSel = t >= S.sel[0] && t <= S.sel[1];
    const env = 0.35 + 0.5 * Math.abs(Math.sin(i / 9)) * (0.6 + rnd() * 0.4);
    const h = Math.max(3, env * r.height * 0.8);
    g.fillStyle = inSel ? "#5b4cf0" : "#b9b4e6";
    if (g.roundRect) { g.beginPath(); g.roundRect(i * 4, (r.height - h) / 2, 2.5, h, 1.5); g.fill(); }
    else g.fillRect(i * 4, (r.height - h) / 2, 2.5, h);
  }
}
// No fixed 30 s window: any length up to a safety cap (proposal, see ERRORS). Longer clips take longer.
const MAX_SEL = 600;
function goHint(sec) {
  const est = Math.max(40, sec * 1.5); // rough: ~1.5 s of processing per second of audio on the home PC
  const t = est < 90 ? "ประมาณ 1 นาที" : `ประมาณ ${Math.round(est / 60)} นาที`;
  return `ส่งเฉพาะ ${fmt(sec)} ที่เลือก · ใช้เวลา${t}${sec > 60 ? " · ช่วงสั้นเสร็จเร็วกว่า" : ""}`;
}
function setSel(a, b, which) {
  const d = S.audio.dur;
  a = Math.max(0, Math.min(a, d)); b = Math.max(0, Math.min(b, d));
  if (b - a > MAX_SEL) { if (which === "a") a = b - MAX_SEL; else b = a + MAX_SEL; }
  if (b - a < 2) { if (which === "a") a = b - 2; else b = a + 2; }
  S.sel = [Math.max(0, a), Math.min(d, b)];
  const [x, y] = S.sel; const w = $("#wsel");
  w.style.left = `${(x / d) * 100}%`; w.style.width = `${((y - x) / d) * 100}%`;
  w.setAttribute("aria-valuenow", Math.round(x)); w.setAttribute("aria-valuetext", `${fmt(x)} ถึง ${fmt(y)}`);
  $$(".whandle").forEach((h) => { const v = h.dataset.h === "a" ? x : y; h.style.left = `${(v / d) * 100}%`; h.setAttribute("aria-valuenow", Math.round(v)); h.setAttribute("aria-valuetext", `${h.dataset.h === "a" ? "เริ่ม" : "จบ"} ${fmt(v)}`); });
  $("#selLabel").textContent = `${fmt(x)}–${fmt(y)} · ${(y - x).toFixed(0)} วินาที`;
  drawWave();
  const why = $("#goWhy"); if (why && !$('[data-act="go"]').hasAttribute("aria-disabled")) why.textContent = goHint(y - x);
  const all = $('[data-act="selAll"]'); if (all) all.disabled = x === 0 && y === d;
}
function bindWave() {
  const wave = $("#wave"); const w = $("#wsel");
  let drag = null;
  wave.onpointerdown = (e) => {
    const r = wave.getBoundingClientRect(); const d = S.audio.dur;
    const t = ((e.clientX - r.left) / r.width) * d;
    const h = e.target.closest(".whandle")?.dataset.h;
    drag = h ? { h } : e.target.closest(".wsel") ? { h: "move", off: t - S.sel[0] } : { h: "move", off: (S.sel[1] - S.sel[0]) / 2 };
    wave.setPointerCapture(e.pointerId);
    move(e);
  };
  const move = (e) => {
    if (!drag) return;
    const r = wave.getBoundingClientRect(); const d = S.audio.dur;
    const t = ((e.clientX - r.left) / r.width) * d; const len = S.sel[1] - S.sel[0];
    if (drag.h === "a") setSel(t, S.sel[1], "a");
    else if (drag.h === "b") setSel(S.sel[0], t, "b");
    else { const a = Math.max(0, Math.min(d - len, t - drag.off)); setSel(a, a + len); }
  };
  wave.onpointermove = move;
  wave.onpointerup = wave.onpointercancel = () => (drag = null);
  const key = (e, which) => {
    const step = e.shiftKey ? 5 : 1; const [a, b] = S.sel; const len = b - a; let used = true;
    if (e.key === "ArrowLeft" || e.key === "ArrowDown") which === "a" ? setSel(a - step, b, "a") : which === "b" ? setSel(a, b - step, "b") : setSel(a - step, a - step + len);
    else if (e.key === "ArrowRight" || e.key === "ArrowUp") which === "a" ? setSel(a + step, b, "a") : which === "b" ? setSel(a, b + step, "b") : setSel(Math.min(S.audio.dur - len, a + step), Math.min(S.audio.dur - len, a + step) + len);
    else if (e.key === "Home" && !which) setSel(0, len);
    else if (e.key === "End" && !which) setSel(S.audio.dur - len, S.audio.dur);
    else used = false;
    if (used) { e.preventDefault(); e.stopPropagation(); }
  };
  w.onkeydown = (e) => key(e, null);
  $$(".whandle").forEach((h) => (h.onkeydown = (e) => key(e, h.dataset.h)));
}
// Same rules as web/src/youtube-link.ts, reworded in Thai.
function checkYouTube(input) {
  const s = input.trim();
  if (!s) return "วางลิงก์ YouTube ก่อน";
  let u; try { u = new URL(s); } catch { return "ลิงก์นี้ไม่ใช่รูปแบบ URL ลองคัดลอกจากปุ่ม “แชร์” ใน YouTube"; }
  if (!/^https?:$/.test(u.protocol)) return "ใช้ลิงก์ที่ขึ้นต้นด้วย https://";
  const host = u.hostname.toLowerCase();
  if (!["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be", "www.youtu.be"].includes(host)) return "ลิงก์นี้ไม่ได้มาจาก YouTube";
  let id = null;
  if (host.endsWith("youtu.be")) id = u.pathname.match(/^\/([^/]+)\/?$/)?.[1];
  else if (/^\/watch\/?$/.test(u.pathname)) id = u.searchParams.get("v");
  else id = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/]+)\/?$/)?.[1];
  if (!id || !/^[A-Za-z0-9_-]{11}$/.test(id)) return "ลิงก์นี้ไม่ได้ชี้ไปที่วิดีโอเดียว ลองเปิดวิดีโอแล้วคัดลอกลิงก์ใหม่";
  return null;
}
let recTimer = 0;

// ------------------------------------------------------------ editing
function snapshot() { S.undo.push(JSON.stringify(S.notes)); if (S.undo.length > 100) S.undo.shift(); S.redo = []; }
function selNote() { return S.notes.find((n) => n.id === S.selId); }
function edit(fn, msg) {
  const n = selNote(); if (!n) return;
  snapshot(); fn(n); n.unsure = false;
  S.notes.sort((x, y) => x.beat - y.beat);
  rerenderScore();
  if (msg) announce(typeof msg === "function" ? msg(n) : msg);
}
function setMidi(n, m) {
  m = Math.max(52, Math.min(76, m));
  n.midi = m;
  if (!validString(m, n.s)) n.s = defString(m);
}
function occupied(beat, exceptId) { return S.notes.some((n) => n.id !== exceptId && Math.abs(n.beat - beat) < 1e-6); }
function selectNote(id, { hear = true } = {}) {
  S.selId = id;
  if (S.mode === "edit") rerenderScore(); else updateSelectionOnly();
  const n = selNote(); if (n && hear) pluckNow(n.midi);
  if (n) announce(`${noteName(n)} สาย ${n.s} ช่อง ${fretOf(n.midi, n.s)}`);
}
function updateSelectionOnly() {
  $$(".note").forEach((b) => { const on = Number(b.dataset.id) === S.selId; b.setAttribute("aria-pressed", on); b.tabIndex = on ? 0 : -1; });
  $(`.note[data-id="${S.selId}"]`)?.focus({ preventScroll: true });
}
function nextFlag() {
  const flagged = S.notes.filter(needsCheck);
  if (!flagged.length) return toast("ไม่มีจุดที่ต้องตรวจแล้ว");
  const cur = selNote();
  const nx = flagged.find((n) => !cur || n.beat > cur.beat) ?? flagged[0];
  if (S.mode !== "edit") { S.mode = "edit"; S.route = S.composing ? "compose" : "edit"; syncHash(); }
  S.selId = nx.id; rerenderScore(); pluckNow(nx.midi);
  announce(`โน้ตที่ควรตรวจ: ${noteName(nx)}`);
}

// ------------------------------------------------------------ playback (synthesized tones stand in for the original audio)
const P = { ctx: null, master: null, t0: 0, from: 0, end: 0, raf: 0, cur: -1 };
function audioCtx() {
  if (!P.ctx) { try { const C = window.AudioContext || window.webkitAudioContext; P.ctx = new C(); } catch { P.ctx = null; } }
  return P.ctx;
}
const clockNow = () => (P.ctx ? P.ctx.currentTime : performance.now() / 1000);
function pluck(midi, t, len, out) {
  const ctx = P.ctx; if (!ctx) return;
  const f = 440 * 2 ** ((midi - 69) / 12);
  const g = ctx.createGain(); g.connect(out);
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.28, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0008, t + Math.min(1.6, len + 0.4));
  [["triangle", 1, 1], ["sine", 2, 0.35]].forEach(([type, mul, amp]) => {
    const o = ctx.createOscillator(); const og = ctx.createGain(); og.gain.value = amp;
    o.type = type; o.frequency.value = f * mul; o.connect(og).connect(g); o.start(t); o.stop(t + 1.7);
  });
}
function pluckNow(midi) { const ctx = audioCtx(); if (!ctx) return; ctx.resume?.(); pluck(midi, ctx.currentTime + 0.01, 0.5, ctx.destination); }
const spb = () => 60 / (BPM * S.speed);

// Original audio plays through <audio>, as in the real app, so speed changes keep the key
// (playbackRate + preservesPitch). Source: the user's own file when this section came from it;
// otherwise a stand-in recording rendered from the transcribed notes, with a drone like a real phin.
const origEl = new Audio(); origEl.preload = "auto";
const DEMO_LEAD = 0.05;
const hasOrig = () => !S.composing && !(S.route === "guest" && S.guestCase === "noaudio");
const useOrig = () => S.listen === "orig" && hasOrig();
const userOrig = () => (S.userClip && S.userClip.sec === S.secIdx ? S.userClip : null);
async function origSource() {
  const u = userOrig(); if (u) return { url: u.url, start: u.start };
  if (P.demo?.sec !== S.secIdx) {
    const sec = S.secIdx, url = await renderDemoOriginal(S.origNotes, S.bars * 4);
    if (P.demo?.url) URL.revokeObjectURL(P.demo.url);
    P.demo = { sec, url };
  }
  return { url: P.demo.url, start: DEMO_LEAD };
}
async function renderDemoOriginal(notes, beats) {
  const sr = 22050, b = 60 / BPM;
  const C = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const ctx = new C(1, Math.ceil((beats * b + 1.5) * sr), sr);
  const bus = ctx.createGain(); bus.gain.value = 0.8; bus.connect(ctx.destination);
  [[52, 0.03], [59, 0.02]].forEach(([m, amp]) => { // open-string drone held through the clip
    const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = 440 * 2 ** ((m - 69) / 12);
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 900;
    const g = ctx.createGain(); g.gain.value = amp; o.connect(lp).connect(g).connect(bus); o.start(0);
  });
  let seed = 11; const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  notes.forEach((n) => {
    const t = DEMO_LEAD + n.beat * b + (rnd() - 0.5) * 0.03, f = 440 * 2 ** ((n.midi - 69) / 12);
    const g = ctx.createGain(); g.connect(bus);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(n.tag ? 0.16 : 0.3, t + 0.004); // h/p notes are not plucked, so softer
    g.gain.exponentialRampToValueAtTime(0.001, t + Math.min(1.8, n.dur * b + 0.6));
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(5200, t); lp.frequency.exponentialRampToValueAtTime(1200, t + 0.4); lp.connect(g);
    [["sawtooth", 1, 0.5], ["triangle", 2, 0.25]].forEach(([type, mul, amp]) => {
      const o = ctx.createOscillator(); const og = ctx.createGain(); og.gain.value = amp;
      o.type = type; o.frequency.value = f * mul; o.connect(og).connect(lp); o.start(t); o.stop(t + 2);
    });
  });
  return URL.createObjectURL(wavBlob(await ctx.startRendering()));
}
function wavBlob(buf) {
  const d = buf.getChannelData(0), n = d.length, v = new DataView(new ArrayBuffer(44 + n * 2));
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, "data"); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 0x7fff, true);
  return new Blob([v.buffer], { type: "audio/wav" });
}

async function begin(fromBeat) {
  const run = (P.run = (P.run ?? 0) + 1); // a newer begin() wins over one still awaiting
  P.master?.disconnect(); P.master = null; origEl.pause(); P.orig = null;
  P.from = fromBeat; P.end = S.loop.on ? S.loop.b : S.bars * 4;
  if (useOrig()) {
    P.pending = true;
    const src = await origSource();
    if (run !== P.run || !S.playing) return;
    if (origEl.src !== src.url) origEl.src = src.url;
    origEl.preservesPitch = origEl.mozPreservesPitch = origEl.webkitPreservesPitch = true;
    origEl.defaultPlaybackRate = origEl.playbackRate = S.speed;
    origEl.currentTime = src.start + fromBeat * (60 / BPM);
    try { await origEl.play(); } catch { if (run === P.run) { P.pending = false; stop(true); toast("เล่นเสียงต้นฉบับไม่ได้ ลองกดเล่นอีกครั้ง"); } return; }
    if (run !== P.run) return;
    P.orig = src; P.pending = false;
    return;
  }
  P.pending = false;
  const ctx = audioCtx(); ctx?.resume?.();
  if (ctx) { P.master = ctx.createGain(); P.master.connect(ctx.destination); }
  P.t0 = clockNow() + 0.06;
  if (ctx) S.notes.filter((n) => n.beat >= fromBeat - 1e-6 && n.beat < P.end).forEach((n) => pluck(n.midi, P.t0 + (n.beat - fromBeat) * spb(), n.dur * spb(), P.master));
}
function play() {
  if (S.playing) return stop(true);
  S.playing = true;
  let from = S.playBeat;
  if (S.loop.on && (from < S.loop.a || from >= S.loop.b)) from = S.loop.a;
  if (from >= S.bars * 4) from = 0;
  begin(from);
  setPlayBtn();
  cancelAnimationFrame(P.raf); P.raf = requestAnimationFrame(frame);
}
function stop(keepPos) {
  if (!S.playing) return;
  S.playing = false; P.master?.disconnect(); P.master = null;
  P.run = (P.run ?? 0) + 1; origEl.pause(); P.orig = null; P.pending = false;
  cancelAnimationFrame(P.raf);
  $$(".note.playing").forEach((b) => b.classList.remove("playing")); P.cur = -1;
  if (!keepPos) S.playBeat = 0;
  setPlayBtn();
}
function setPlayBtn() {
  const b = $('[data-act="play"]'); if (!b) return;
  b.setAttribute("aria-label", S.playing ? "หยุด" : "เล่น");
  b.innerHTML = ic(S.playing ? "pause" : "play");
}
function frame() {
  if (!S.playing) return;
  if (P.pending) { P.raf = requestAnimationFrame(frame); return; }
  let beat = P.orig
    ? (origEl.ended ? P.end : (origEl.currentTime - P.orig.start) * (BPM / 60))
    : P.from + (clockNow() - P.t0) / spb();
  if (beat >= P.end) {
    if (S.loop.on) { S.loopCount++; const lc = $("#loopCount"); if (lc) lc.textContent = `รอบที่ ${S.loopCount + 1}`; begin(S.loop.a); beat = S.loop.a; }
    else { S.playBeat = 0; stop(true); updateHead(0); return; }
  }
  S.playBeat = Math.max(P.from, beat);
  updateHead(S.playBeat);
  P.raf = requestAnimationFrame(frame);
}
function updateHead(beat) {
  const total = S.bars * 4;
  // While playing, the line jumps to the onset of the note being heard rather than gliding.
  const head = S.playing ? S.notes.reduce((b, x) => (x.beat <= beat + 1e-6 && x.beat > b ? x.beat : b), 0) : beat;
  const ph = $("#ph"); if (ph) ph.style.left = `${(head / total) * 100}%`;
  const c = $("#clock"); if (c) c.textContent = `${fmt(beat * (60 / BPM))} / ${fmt(total * (60 / BPM))}`;
  const n = S.notes.find((x) => beat >= x.beat && beat < x.beat + x.dur);
  const id = S.playing && n ? n.id : -1;
  if (id === P.cur) return;
  $$(".note.playing").forEach((b) => b.classList.remove("playing"));
  P.cur = id;
  if (id < 0) return;
  const el = $(`.note[data-id="${id}"]`); if (!el) return;
  el.classList.add("playing");
  const r = el.getBoundingClientRect(); const bottomLimit = innerHeight - ($(".transport")?.offsetHeight ?? 0) - 20;
  if (r.top < 120 || r.bottom > bottomLimit) el.closest(".bar").scrollIntoView({ block: "center", behavior: reduceMotion() ? "auto" : "smooth" });
}
function restartIfPlaying() {
  if (!S.playing) return;
  let from = S.playBeat;
  if (S.loop.on && (from < S.loop.a || from >= S.loop.b)) from = S.loop.a;
  begin(from);
}
function seek(beat) {
  S.playBeat = Math.max(0, Math.min(S.bars * 4 - 0.01, beat));
  if (S.playing) begin(S.loop.on ? Math.max(S.loop.a, Math.min(S.playBeat, S.loop.b - 0.5)) : S.playBeat);
  updateHead(S.playBeat);
}
function bindTimeline() {
  const tl = $("#tl"); const total = () => S.bars * 4;
  let drag = null;
  const beatAt = (e) => { const r = tl.getBoundingClientRect(); return Math.round(((e.clientX - r.left) / r.width) * total() * 2) / 2; };
  tl.onpointerdown = (e) => {
    const h = e.target.closest(".lh")?.dataset.h;
    if (h) { drag = h; tl.setPointerCapture(e.pointerId); } else seek(beatAt(e));
  };
  tl.onpointermove = (e) => { if (drag) setLoopEdge(drag, beatAt(e), false); };
  tl.onpointerup = tl.onpointercancel = () => { if (drag) { drag = null; savePractice(); rerenderScore(false); restartIfPlaying(); } };
  $$(".lh", tl).forEach((h) => (h.onkeydown = (e) => {
    const k = h.dataset.h; const v = S.loop[k];
    const delta = { ArrowLeft: -0.5, ArrowDown: -0.5, ArrowRight: 0.5, ArrowUp: 0.5, PageDown: -4, PageUp: 4 }[e.key];
    if (delta === undefined && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    const nv = e.key === "Home" ? 0 : e.key === "End" ? total() : v + delta;
    setLoopEdge(k, nv, true);
  }));
}
// Drag on the score: practice = select a loop range; edit = drag the selected note to a new time.
// Taps still go to the click handler; pointer capture starts only after an 8px move.
let suppressClick = false;
function bindSheetDrag() {
  const sheet = $("#sheet"); let d = null;
  const beatAt = (x, y) => {
    const el = document.elementFromPoint(x, y)?.closest(".beat"); if (!el || !sheet.contains(el)) return null;
    const r = el.getBoundingClientRect();
    return Number(el.dataset.beat) + (x - r.left > r.width / 2 ? 0.5 : 0);
  };
  sheet.onpointerdown = (e) => {
    if (e.button > 0) return;
    const note = e.target.closest(".note");
    if (S.mode === "practice") { const b = beatAt(e.clientX, e.clientY); if (b != null) d = { kind: "range", start: b, x: e.clientX, y: e.clientY, id: e.pointerId }; }
    else if (S.mode === "edit" && note && Number(note.dataset.id) === S.selId) d = { kind: "move", x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  sheet.onpointermove = (e) => {
    if (!d) return;
    if (!d.moved) {
      if (Math.abs(e.clientX - d.x) < 8) { if (Math.abs(e.clientY - d.y) > 12) d = null; return; } // vertical = scroll
      d.moved = true; sheet.setPointerCapture(d.id);
    }
    const b = beatAt(e.clientX, e.clientY); if (b == null) return;
    if (d.kind === "range") {
      d.a = Math.min(d.start, b); d.b = Math.max(d.start, b) + 0.5;
      $$(".note", sheet).forEach((el) => { const n = S.notes.find((x) => x.id === Number(el.dataset.id)); el.classList.toggle("inrange", n.beat >= d.a && n.beat < d.b); });
      const lr = $(".loopr"); const total = S.bars * 4;
      if (lr) { lr.classList.remove("off"); lr.style.left = `${(d.a / total) * 100}%`; lr.style.width = `${((d.b - d.a) / total) * 100}%`; }
    } else {
      d.to = b;
      $$(".beat", sheet).forEach((el) => el.classList.toggle("droptarget", Number(el.dataset.beat) === Math.floor(b)));
    }
  };
  sheet.onpointerup = sheet.onpointercancel = () => {
    const dd = d; d = null;
    if (!dd?.moved) return;
    suppressClick = true; setTimeout(() => (suppressClick = false));
    if (dd.kind === "range" && dd.b - dd.a >= 0.5) {
      S.loop = { on: true, a: dd.a, b: dd.b }; S.loopCount = 0; S.playBeat = dd.a;
      savePractice(); rerenderScore(false); restartIfPlaying();
      announce(`วนห้อง ${Math.floor(dd.a / 4) + 1} ถึง ${Math.ceil(dd.b / 4)}`);
    } else if (dd.kind === "move") {
      const n = selNote();
      if (dd.to != null && dd.to !== n.beat && dd.to < S.bars * 4 && !occupied(dd.to, n.id)) edit((x) => (x.beat = dd.to), "เลื่อนเวลาแล้ว");
      else { rerenderScore(); if (dd.to != null && dd.to !== n.beat) toast("วางตรงนั้นไม่ได้ มีโน้ตอยู่แล้ว"); }
    } else rerenderScore(false);
  };
}
function setLoopEdge(k, v, rerender) {
  const total = S.bars * 4;
  v = Math.max(0, Math.min(total, v));
  if (k === "a") S.loop.a = Math.min(v, S.loop.b - 1); else S.loop.b = Math.max(v, S.loop.a + 1);
  S.loop.on = true;
  if (rerender) { savePractice(); rerenderScore(false); restartIfPlaying(); $(`.lh[data-h="${k}"]`)?.focus(); announce($(`.lh[data-h="${k}"]`)?.getAttribute("aria-valuetext") ?? ""); }
  else {
    const L = S.loop; const lr = $(".loopr"); lr.classList.remove("off");
    lr.style.left = `${(L.a / total) * 100}%`; lr.style.width = `${((L.b - L.a) / total) * 100}%`;
    $(`.lh[data-h="${k}"]`).style.left = `${(S.loop[k] / total) * 100}%`;
  }
}

// ------------------------------------------------------------ actions
const ACT = {
  planned: (el) => planned(el.dataset.arg),
  toastOnly: (el) => toast(el.dataset.arg),
  history: () => dialog("งานที่เคยถอด", `<p class="small">หน้าจอนี้มีในแอปแล้ว (หน้าต่าง “งานของฉัน”) ${st("history")} ต้นแบบนี้ไม่ได้ออกแบบใหม่ ข้อเสนอคือรวมงานเดิมเข้าเป็นโปรเจกต์ เมื่อ API โปรเจกต์พร้อม</p>`),
  account: () => dialog("บัญชี", `<p>กานต์ · บัญชี @msu.ac.th ${st("signin")}</p><p class="small muted" style="margin-top:8px">ออกจากระบบไม่ได้ลบข้อมูล ลบงานทั้งหมดและบัญชีได้จากเมนูนี้ (มีในแอปแล้ว: DELETE /api/account)</p>`, [{ label: "ออกจากระบบ (จำลอง)", cls: "ghost", onClick: () => { S.signed = false; $("#rbSigned").checked = false; render(); } }, { label: "ปิด", cls: "primary" }]),
  signin: () => { S.signed = true; $("#rbSigned").checked = true; render(); toast("จำลอง: เข้าสู่ระบบด้วย Google แล้ว"); },
  src: (el) => { S.src = el.dataset.arg; render(); $(`#tab-${S.src}`)?.focus(); },
  demoFile: () => setAudio("ลำซิ่ง-ตัวอย่าง.m4a", 134),
  rec: () => {
    S.recording = !S.recording;
    if (S.recording) {
      render(); $('[data-act="rec"]').focus();
      let t = 0; clearInterval(recTimer);
      recTimer = setInterval(() => {
        t += 0.1; const c = $("#recClock"); if (!c) return clearInterval(recTimer);
        c.textContent = fmt(t); $$(".levels i").forEach((i) => (i.style.height = `${6 + Math.random() * 30}px`));
      }, 100);
      announce("เริ่มอัดเสียง (จำลอง)");
    } else { clearInterval(recTimer); setAudio("บันทึกเสียง 26 พ.ย.", 41); }
  },
  yt: () => {
    S.ytUrl = $("#ytIn").value;
    const err = checkYouTube(S.ytUrl);
    S.yt = err ? null : { url: S.ytUrl.trim() };
    S.ytMsg = err ?? "ได้ลิงก์แล้ว ตั้งชื่อท่อน ยินยอม แล้วกดถอดโน้ต";
    render(); $("#ytIn")?.focus();
    announce(S.ytMsg);
  },
  selAll: () => { setSel(0, S.audio.dur, "b"); announce(`เลือกทั้งเพลง ${fmt(S.sel[1])}`); },
  selNudge: (el) => { const d = Number(el.dataset.arg); const len = S.sel[1] - S.sel[0]; const a = Math.max(0, Math.min(S.audio.dur - len, S.sel[0] + d)); setSel(a, a + len); announce($("#selLabel").textContent); },
  listenSel: () => toast("ต้นแบบไม่มีเสียงจริง แอปจริงเล่นเฉพาะช่วงที่เลือก"),
  fromProject: () => { S.fromProject = true; S.sectionName = `ท่อนที่ ${PROJECT.sections.length + 1}`; },
  go: (el) => {
    if (el.getAttribute("aria-disabled") === "true") {
      const has = S.src === "youtube" ? !!S.yt : !!S.audio;
      const target = !has ? (S.src === "youtube" ? $("#ytIn") : $(`#tab-${S.src}`)) : !S.consent ? $("#cConsent") : null;
      if (!S.signed && has && S.consent) { ACT.signin(); return; }
      target?.focus(); announce($("#goWhy").textContent); return;
    }
    if (S.src === "youtube") {
      dialog("ลิงก์นี้ยังถอดโน้ตไม่ได้", `
        <div class="row" style="margin:0 0 8px;justify-content:flex-start">${mascot("mascot-sm", "oops")}<p class="small muted">ไม่ใช่ความผิดของคุณ</p></div>
        <p>Melodify ยังนำเสียงจาก YouTube ไปถอดโน้ตไม่ได้ เพราะต้องได้รับอนุญาตตามเงื่อนไขของ YouTube และเจ้าของเพลงก่อน</p>
        <p style="margin-top:8px">ถ้ามีไฟล์เพลงนี้อยู่แล้ว หรืออัดเสียงตอนเปิดเพลงเล่นตามได้ ก็ถอดได้ทันที</p>
        <p class="small muted" style="margin-top:8px">${st("youtube")} ข้อความนี้แสดงกับทุกลิงก์จนกว่าจะเปิดใช้</p>`,
        [{ label: "อัดเสียงแทน", cls: "ghost", onClick: () => { S.src = "record"; setTimeout(() => { render(); $("#tab-record")?.focus(); }); } },
         { label: "เลือกไฟล์แทน", cls: "primary", onClick: () => { S.src = "file"; setTimeout(() => { render(); $("#tab-file")?.focus(); }); } }]);
      return;
    }
    go("processing");
  },
  resume: () => { if (S.secIdx !== 1 || S.composing) { loadSection(1); S.composing = false; } },
  mode: (el) => { const m = el.dataset.arg; S.mode = m; if (S.route !== "guest") { S.route = S.composing && m === "edit" ? "compose" : m; syncHash(); } stop(true); rerenderScore(false); $(`[data-act="mode"][data-arg="${m}"]`)?.focus(); },
  secStep: (el) => { const i = S.secIdx + Number(el.dataset.arg); if (i < 0 || i >= PROJECT.sections.length) return; stop(); loadSection(i); render(); $("#h1").focus(); announce(`ท่อน ${i + 1} ${PROJECT.sections[i].name}`); },
  startReview: () => nextFlag(),
  nextFlag: () => nextFlag(),
  export: () => dialog("ส่งออกแผ่นโน้ต", `<p class="small">${st("export")} PDF (สว่าง/มืด) · Word (.docx) · ข้อความ (.txt) และ “ส่งการแก้ให้ทีม (JSON)” ${st("correction")}</p><p class="small muted" style="margin-top:8px">ต้นแบบไม่สร้างไฟล์จริง ใช้ลำดับเดิมของแอป</p>`),
  play: () => play(),
  listen: (el) => { S.listen = el.dataset.arg; rerenderScore(false); restartIfPlaying(); $(`[data-act="listen"][data-arg="${S.listen}"]`)?.focus(); announce(S.listen === "orig" ? `เล่นเสียงต้นฉบับ ความเร็ว ${S.speed} เท่า` : "เล่นเสียงจากโน้ต"); },
  speed: (el) => { S.speed = Number(el.dataset.arg); savePractice(); rerenderScore(false); restartIfPlaying(); announce(`ความเร็ว ${S.speed} เท่า คีย์เดิม`); },
  loopToggle: () => { S.loop.on = !S.loop.on; S.loopCount = 0; savePractice(); rerenderScore(false); restartIfPlaying(); announce(S.loop.on ? "เปิดวนช่วง" : "ปิดวนช่วง"); },
  barLoop: (el) => {
    const b = Number(el.dataset.arg); const a = b * 4; const e = a + 4; const L = S.loop;
    if (L.on && L.a === a && L.b === e) L.on = false;
    else if (L.on && (a === L.b || e === L.a)) { L.a = Math.min(L.a, a); L.b = Math.max(L.b, e); }
    else { L.on = true; L.a = a; L.b = e; }
    S.loopCount = 0; savePractice(); rerenderScore(false); restartIfPlaying();
    announce(L.on ? `วนห้อง ${L.a / 4 + 1} ถึง ${L.b / 4}` : "ปิดวนช่วง");
  },
  addAt: (el) => {
    const beat = Number(el.dataset.arg); snapshot();
    S.notes.forEach((x) => { if (x.beat < beat && x.beat + x.dur > beat) x.dur = beat - x.beat; }); // cut a held note
    const n ={ id: uid++, midi: 60, beat, dur: 1, tag: null, unsure: false, s: 2 };
    S.notes.push(n); S.notes.sort((x, y) => x.beat - y.beat); S.selId = n.id; rerenderScore(); pluckNow(60);
    announce("เพิ่มโน้ต ด แล้ว เลือกเสียงในแผงแก้โน้ต");
  },
  nextRange: (el) => {
    // Move the loop forward/back by its own length, so the player works through a section in order.
    const dir = Number(el.dataset.arg); const L = S.loop; const total = S.bars * 4;
    if (!L.on) { L.on = true; L.a = 0; L.b = Math.min(4, total); }
    else {
      const len = L.b - L.a; const a = L.a + dir * len;
      if (a < 0) return toast("นี่คือช่วงแรกของท่อนแล้ว");
      if (a >= total) return toast(S.secIdx < PROJECT.sections.length - 1 ? "จบท่อนแล้ว กด “ท่อนถัดไป” เพื่อฝึกต่อ" : "จบท่อนสุดท้ายแล้ว");
      L.a = a; L.b = Math.min(total, a + len);
    }
    S.loopCount = 0; S.playBeat = L.a; savePractice(); rerenderScore(false); restartIfPlaying();
    announce(`วนห้อง ${Math.floor(L.a / 4) + 1} ถึง ${Math.ceil(L.b / 4)}`);
  },
  addFree: () => {
    // Keyboard-reachable way to add a note: after the selected note, else at the first empty beat.
    if (selNote()) return ACT.insertAfter();
    let beat = 0;
    while (S.notes.some((n) => n.beat <= beat && n.beat + n.dur > beat)) beat += 1;
    if (beat >= S.bars * 4) S.bars++;
    ACT.addAt({ dataset: { arg: String(beat) } });
  },
  addBar: () => { S.bars++; rerenderScore(false); },
  deselect: () => { const id = S.selId; S.selId = null; rerenderScore(false); $(`.note[data-id="${id}"]`)?.focus(); },
  pitch: (el) => edit((n) => setMidi(n, n.midi + Number(el.dataset.arg)), (n) => `เปลี่ยนเป็น ${noteName(n)}`),
  setPc: (el) => edit((n) => setMidi(n, 60 + oct(n.midi) * 12 + Number(el.dataset.arg)), (n) => `เปลี่ยนเป็น ${noteName(n)}`),
  setString: (el) => { const s = Number(el.dataset.arg); const n = selNote(); if (!validString(n.midi, s)) return toast("เล่นโน้ตนี้บนสายนี้ไม่ได้"); edit((x) => (x.s = s), `ย้ายไปสาย ${s}`); },
  tag: (el) => edit((n) => { n.tag = n.tag === el.dataset.arg ? null : el.dataset.arg; n.tagUnsure = false; }, (n) => (n.tag ? `ใส่ ${TAG_TH[n.tag]}` : "เอาเทคนิคออก")),
  confirmTag: () => edit((n) => { n.tagUnsure = false; }, (n) => `ยืนยัน ${TAG_TH[n.tag]} แล้ว`),
  markOk: () => edit(() => {}, "ยืนยันว่าโน้ตนี้ถูกแล้ว"),
  hear: () => { const n = selNote(); if (n) pluckNow(n.midi); },
  nudge: (el) => {
    const n = selNote(); const d = Number(el.dataset.arg); const nb = n.beat + d;
    if (nb < 0 || nb >= S.bars * 4 || occupied(nb, n.id)) return toast("เลื่อนไม่ได้ ชนโน้ตข้างเคียงหรือสุดแผ่น");
    edit((x) => (x.beat = nb), "เลื่อนเวลาแล้ว");
  },
  insertAfter: () => {
    const n = selNote(); snapshot();
    let at = n.beat + n.dur;
    if (occupied(at)) { n.dur /= 2; at = n.beat + n.dur; }
    const nn = { id: uid++, midi: n.midi, beat: at, dur: Math.min(1, n.dur), tag: null, unsure: false, s: n.s };
    S.notes.push(nn); S.notes.sort((x, y) => x.beat - y.beat); S.selId = nn.id; rerenderScore(); announce("เพิ่มโน้ตต่อจากตัวเดิมแล้ว");
  },
  remove: () => {
    const n = selNote(); snapshot();
    const i = S.notes.indexOf(n); S.notes.splice(i, 1);
    S.selId = S.notes[Math.min(i, S.notes.length - 1)]?.id ?? null; rerenderScore(); announce("ลบโน้ตแล้ว กดย้อนเพื่อเอาคืน");
  },
  undo: () => { if (!S.undo.length) return; S.redo.push(JSON.stringify(S.notes)); S.notes = JSON.parse(S.undo.pop()); if (!selNote()) S.selId = null; rerenderScore(); announce("ย้อนแล้ว"); },
  redo: () => { if (!S.redo.length) return; S.undo.push(JSON.stringify(S.notes)); S.notes = JSON.parse(S.redo.pop()); if (!selNote()) S.selId = null; rerenderScore(); announce("ทำซ้ำแล้ว"); },
  keys: () => dialog("ปุ่มลัดแก้โน้ต", `<table class="status-table"><tbody>
    <tr><td><span class="kbd">←</span> <span class="kbd">→</span></td><td>โน้ตก่อน/ถัดไป</td></tr>
    <tr><td><span class="kbd">↑</span> <span class="kbd">↓</span></td><td>สูง/ต่ำครึ่งเสียง (+Shift = อ็อกเทฟ)</td></tr>
    <tr><td><span class="kbd">N</span></td><td>ตัวถัดไปที่ควรตรวจ</td></tr>
    <tr><td><span class="kbd">1</span>–<span class="kbd">3</span></td><td>ย้ายสาย</td></tr>
    <tr><td><span class="kbd">H</span> <span class="kbd">P</span></td><td>ตีขึ้น · ดึงลง (กดซ้ำเพื่อเอาออก)</td></tr>
    <tr><td><span class="kbd">[</span> <span class="kbd">]</span></td><td>เลื่อนเวลา</td></tr>
    <tr><td><span class="kbd">Delete</span></td><td>ลบ</td></tr>
    <tr><td><span class="kbd">Enter</span> · <span class="kbd">Space</span></td><td>ฟังโน้ต · เล่น/หยุด</td></tr>
    <tr><td><span class="kbd">Ctrl</span>+<span class="kbd">Z</span> / <span class="kbd">Y</span></td><td>ย้อน / ทำซ้ำ</td></tr></tbody></table>
    <p class="small muted" style="margin-top:8px">ชุดเดียวกับแอปตอนนี้ (สาย 1–6 รองรับกีตาร์)</p>`),
  openSec: (el) => { loadSection(Number(el.dataset.arg)); go("result"); },
  secMenu: (el) => {
    const i = Number(el.dataset.arg); const s = PROJECT.sections[i];
    dialog(`ท่อน ${i + 1}: ${s.name}`, `<p class="small muted">${st("projects")} store รองรับเปลี่ยนชื่อ จัดลำดับ ลบ แล้ว แต่ยังไม่มีหน้าจอ</p>`, [
      { label: "เปลี่ยนชื่อ", cls: "ghost", onClick: () => { setTimeout(() => renameSection(i)); } },
      { label: "ย้ายขึ้น", cls: "ghost", onClick: () => moveSec(i, -1) },
      { label: "ย้ายลง", cls: "ghost", onClick: () => moveSec(i, 1) },
      { label: "ลบท่อน", cls: "danger", onClick: () => { setTimeout(() => confirmDelete(i)); } },
    ]);
  },
  renameProject: () => promptName("ชื่อโปรเจกต์", PROJECT.name, (v) => { PROJECT.name = v; render(); }),
  revoke: () => dialog("ยกเลิกลิงก์นี้?", `<p>คนที่มีลิงก์จะเปิดไม่ได้ทันที สำเนาที่คนอื่นคัดลอกไปแล้วจะยังอยู่ในบัญชีของเขา</p>`, [{ label: "ไม่ยกเลิก", cls: "ghost" }, { label: "ยกเลิกลิงก์", cls: "primary", onClick: () => { S.share.revoked = true; render(); toast("จำลอง: ยกเลิกลิงก์แล้ว"); } }]),
  newLink: () => { S.share.revoked = false; render(); },
  copyToMine: () => dialog("เข้าสู่ระบบเพื่อคัดลอก", `<p>ดูและฝึกได้โดยไม่ต้องเข้าสู่ระบบ แต่การคัดลอกไปแก้ต้องมีบัญชี สำเนาจะเป็นของคุณ แก้ได้โดยไม่กระทบต้นฉบับของผู้แชร์</p><p class="small muted" style="margin-top:8px">${st("copyLogin")} ยังไม่เปิดใช้</p>`, [{ label: "ไว้ทีหลัง", cls: "ghost" }, { label: "เข้าสู่ระบบด้วย Google", cls: "primary", onClick: () => planned("copyLogin") }]),
  guestCase: (el) => { S.guestCase = el.dataset.arg; render(); $(`[data-act="guestCase"][data-arg="${S.guestCase}"]`)?.focus(); },
};
function promptName(label, value, done) {
  dialog(label, `<div class="field"><label for="nameIn">ชื่อ</label><input id="nameIn" class="input" maxlength="120" value="${esc(value)}" /><span class="hint" id="nameErr" role="alert"></span></div>`, [
    { label: "ยกเลิก", cls: "ghost" },
    { label: "บันทึก", cls: "primary", onClick: () => { const v = $("#nameIn").value.trim(); if (!v) { $("#nameErr").textContent = "ใส่ชื่ออย่างน้อย 1 ตัวอักษร"; return false; } done(v); } },
  ]);
  setTimeout(() => $("#nameIn")?.select());
}
function renameSection(i) { promptName(`เปลี่ยนชื่อท่อน ${i + 1}`, PROJECT.sections[i].name, (v) => { PROJECT.sections[i].name = v; render(); announce(`เปลี่ยนชื่อเป็น ${v}`); }); }
function moveSec(i, d) {
  const j = i + d; const a = PROJECT.sections; if (j < 0 || j >= a.length) return toast("ย้ายต่อไม่ได้แล้ว");
  [a[i], a[j]] = [a[j], a[i]]; render(); announce(`ย้าย ${a[j].name} ไปลำดับ ${j + 1}`);
  setTimeout(() => $(`[data-act="secMenu"][data-arg="${j}"]`)?.focus(), 50);
}
function confirmDelete(i) {
  const s = PROJECT.sections[i];
  dialog(`ลบ “${s.name}”?`, `<p>โน้ตและการแก้ของท่อนนี้จะหายไป ท่อนอื่นไม่เปลี่ยน งานถอดเดิมในประวัติยังอยู่</p>`, [{ label: "ไม่ลบ", cls: "ghost" }, { label: "ลบท่อน", cls: "primary", onClick: () => { PROJECT.sections.splice(i, 1); if (S.secIdx >= PROJECT.sections.length) S.secIdx = 0; render(); toast(`ลบ ${s.name} แล้ว (จำลอง)`); } }]);
}

// ------------------------------------------------------------ events
document.addEventListener("click", (e) => {
  if (suppressClick && e.target.closest("#sheet")) { suppressClick = false; return; }
  const el = e.target.closest("[data-act]");
  const note = e.target.closest(".note");
  if (el && ACT[el.dataset.act]) {
    if (el.tagName !== "A") e.preventDefault();
    ACT[el.dataset.act](el, e);
    return;
  }
  if (note) {
    const id = Number(note.dataset.id);
    const n = S.notes.find((x) => x.id === id);
    if (S.mode === "edit") return selectNote(id);
    selectNote(id);
    seek(n.beat);
    if (!S.hinted && S.route !== "guest") { S.hinted = true; toast("อยากแก้โน้ตนี้? สลับไปโหมด “แก้”"); }
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id !== "projSearch") return;
  const q = e.target.value.trim().toLowerCase(); let shown = 0;
  $$("#projList .pcard").forEach((c) => { const ok = !q || c.dataset.name.toLowerCase().includes(q); c.hidden = !ok; shown += ok; });
  $("#projCount").firstChild.textContent = shown ? `${shown} โปรเจกต์ ` : "ไม่พบโปรเจกต์ที่ตรงกัน ";
});
document.addEventListener("toggle", (e) => { if (e.target.matches?.("details.more")) S.moreOpen = e.target.open; }, true);
document.addEventListener("change", (e) => {
  const t = e.target;
  if (t.id === "fileIn" && t.files[0]) readLocalFile(t.files[0]);
  else if (t.name === "inst") { S.instrument = t.value; S.lai = inst().defLai; S.tuning = inst().lai[S.lai][1]; render(); $(`input[name=inst][value=${t.value}]`).focus(); announce(`${inst().name} · ${inst().lai[S.lai][0]} · ${inst().tunings[S.tuning]}`); }
  else if (t.name === "lai") { S.lai = t.value; S.tuning = inst().lai[S.lai][1]; render(); $(`input[name=lai][value=${t.value}]`).focus(); }
  else if (t.id === "tuning") S.tuning = t.value;
  else if (t.id === "cConsent") { S.consent = t.checked; render(); $("#cConsent").focus(); }
  else if (t.id === "cStore") S.store = t.checked;
  else if (t.name === "vis") {
    const apply = (v) => { S.share.vis = v; render(); $(`input[name=vis][value=${v}]`)?.focus(); };
    if (t.value === "link" && !S.share.rightsOk) {
      // One plain-language reminder instead of extra sharing options (UX-REQUIREMENTS §8).
      $(`input[name=vis][value=${S.share.vis}]`).checked = true;
      dialog("สร้างลิงก์แชร์?", `<p>ทุกคนที่มีลิงก์จะดู ฟัง และฝึกได้เหมือนคุณ โดยไม่ต้องเข้าสู่ระบบ</p>
        <p style="margin-top:8px">ลิงก์นี้รวมเสียงที่คุณเก็บไว้ ใช้กับเสียงที่คุณอัดเอง หรือได้รับอนุญาตให้เผยแพร่เท่านั้น ยกเลิกลิงก์ได้ทุกเมื่อ</p>`,
        [{ label: "ไม่ใช่ตอนนี้", cls: "ghost" }, { label: "เข้าใจแล้ว สร้างลิงก์", cls: "primary", onClick: () => { S.share.rightsOk = true; S.share.revoked = false; setTimeout(() => apply("link")); } }]);
    } else apply(t.value);
  }
  else if (t.id === "secName") S.sectionName = t.value;
});
document.addEventListener("keydown", (e) => {
  // roving focus across source tabs
  if (e.target.matches?.('[role=tab]') && (e.key === "ArrowRight" || e.key === "ArrowLeft")) {
    const tabs = $$('[role=tab]', e.target.parentElement); const i = tabs.indexOf(e.target);
    const nx = tabs[(i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length];
    nx.focus(); nx.click(); e.preventDefault(); return;
  }
  if (!$("#sheet") || $("#dlg").open) return;
  if (e.target.matches("input, select, textarea")) return;
  const inEdit = S.mode === "edit";
  const k = e.key;
  // Leave native keys alone on ordinary controls and sliders (they have their own handlers).
  if (e.target.matches("a, [role=slider], button:not(.note)") && ["Enter", " ", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"].includes(k)) return;
  if (k === " " && !e.target.matches("button")) { e.preventDefault(); play(); return; }
  if (e.target.closest("#sheet") || (inEdit && selNote())) {
    const n = selNote(); const notes = S.notes;
    const cur = e.target.closest(".note") ? notes.find((x) => x.id === Number(e.target.closest(".note").dataset.id)) : n;
    const idx = cur ? notes.indexOf(cur) : -1;
    if (k === "ArrowRight" || k === "ArrowLeft") {
      const nx = notes[Math.max(0, Math.min(notes.length - 1, idx + (k === "ArrowRight" ? 1 : -1)))];
      if (nx) { e.preventDefault(); if (inEdit) selectNote(nx.id, { hear: false }); else { $$(".note").forEach((b) => (b.tabIndex = -1)); const b = $(`.note[data-id="${nx.id}"]`); b.tabIndex = 0; b.focus(); } }
      return;
    }
    if (!inEdit) return;
    if ((k === "n" || k === "N")) { e.preventDefault(); return nextFlag(); }
    if (!n) return;
    const fake = (act, arg) => ACT[act]({ dataset: { arg: String(arg) } });
    const map = {
      ArrowUp: () => fake("pitch", e.shiftKey ? 12 : 1), ArrowDown: () => fake("pitch", e.shiftKey ? -12 : -1),
      h: () => fake("tag", "h"), H: () => fake("tag", "h"), p: () => fake("tag", "p"), P: () => fake("tag", "p"),
      1: () => fake("setString", 1), 2: () => fake("setString", 2), 3: () => fake("setString", 3),
      "[": () => fake("nudge", -0.5), "]": () => fake("nudge", 0.5),
      Delete: () => ACT.remove(), Backspace: () => ACT.remove(), Enter: () => ACT.hear(), Escape: () => ACT.deselect(), "?": () => ACT.keys(),
    };
    if ((e.ctrlKey || e.metaKey) && (k === "z" || k === "Z")) { e.preventDefault(); return e.shiftKey ? ACT.redo() : ACT.undo(); }
    if ((e.ctrlKey || e.metaKey) && (k === "y" || k === "Y")) { e.preventDefault(); return ACT.redo(); }
    if (map[k] && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); map[k](); }
  }
});
addEventListener("hashchange", () => go(location.hash.slice(1) || "home"));
addEventListener("resize", () => { if ($("#waveCv")) drawWave(); });

// review bar
$("#rbScreen").onchange = (e) => { location.hash = e.target.value; };
$("#rbStatus").onchange = (e) => document.body.classList.toggle("show-status", e.target.checked);
$("#rbGuide").onchange = (e) => document.body.classList.toggle("guide-on", e.target.checked);
$("#rbFrame").onchange = (e) => { $("#stage").classList.toggle("framed", e.target.checked); if ($("#waveCv")) drawWave(); };
$("#rbSigned").onchange = (e) => { S.signed = e.target.checked; render(); };

loadSection(1);
go(location.hash.slice(1) || "home", { focus: false });
