"""Single-file HTML eval report: per-clip alignment you can click to listen."""

from __future__ import annotations

import html
import json
import os
from pathlib import Path

from .scoring import ClipScore, Counts

KIND_TH = {"ok": "ถูก", "wrong": "ผิดเสียง", "octave": "ผิดอ็อกเทฟ", "missing": "หาย", "extra": "เกิน"}

CSS = """
:root{--bg:#fff;--fg:#1d1d1f;--mut:#6e6e73;--line:#e5e5ea;--ok:#e8f5e9;--wrong:#ffebee;--octave:#fff3e0;--missing:#f3e5f5;--extra:#e3f2fd;--pass:#1b7f3b;--fail:#c62828}
@media (prefers-color-scheme:dark){:root{--bg:#161618;--fg:#f2f2f7;--mut:#a1a1a6;--line:#2c2c2e;--ok:#1e3323;--wrong:#3d1f22;--octave:#3d2e1a;--missing:#33213a;--extra:#1a2c3d;--pass:#5fd17f;--fail:#ff6b6b}}
body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,"Noto Sans Thai",sans-serif;max-width:1100px;margin:auto}
h1{font-size:22px}h2{font-size:18px;margin-top:32px;border-top:1px solid var(--line);padding-top:16px}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{border-bottom:1px solid var(--line);padding:4px 8px;text-align:left}
.sum td,.sum th{text-align:right}.sum td:first-child,.sum th:first-child{text-align:left}
.pass{color:var(--pass);font-weight:600}.fail{color:var(--fail);font-weight:600}
.mut{color:var(--mut)}
tr.ok{background:var(--ok)}tr.wrong{background:var(--wrong)}tr.octave{background:var(--octave)}tr.missing{background:var(--missing)}tr.extra{background:var(--extra)}
tr[data-t]{cursor:pointer}tr[data-t]:hover{outline:2px solid var(--mut)}
.note{font-size:18px}
.legend span{display:inline-block;padding:0 8px;margin-right:4px;border-radius:4px}
audio{width:100%;margin:8px 0}
details{margin:8px 0}
.wrap{overflow-x:auto}
"""

JS = """
document.querySelectorAll('tr[data-t]').forEach(tr=>tr.addEventListener('click',()=>{
  const a=document.getElementById(tr.dataset.audio); if(!a) return;
  a.currentTime=Math.max(0,parseFloat(tr.dataset.t)-0.15); a.play();
  clearTimeout(a._stop); a._stop=setTimeout(()=>a.pause(),900);
}));
"""


def _pct(x: float | None) -> str:
    return "–" if x is None else f"{x * 100:.1f}%"


def _t(x: float | None) -> str:
    return "" if x is None else f"{x:.2f}"


def _hp_sure_cell(c: Counts) -> str:
    if c.hp_sure_precision is None and c.hp_sure_recall is None and c.hp_sure_fp_rate is None:
        return "–"
    cell = f"{_pct(c.hp_sure_precision)} / {_pct(c.hp_sure_recall)} / {_pct(c.hp_sure_fp_rate)}"
    return cell + _extra_suffix(c.hp_sure_fp_extra)


def _chain_cell(c: Counts) -> str:
    if c.chain_exact_f1 is None and c.chain_len3_4_recall is None:
        return "–"
    if c.chain_len3_4_recall is None:
        return _pct(c.chain_exact_f1)
    return f"{_pct(c.chain_exact_f1)} (3–4: {_pct(c.chain_len3_4_recall)})"


def _extra_suffix(n: int) -> str:
    """Spurious tags on extra (unmatched) predicted notes; kept out of the FP rates."""
    return f" +{n} เกิน" if n else ""


def _tremolo_cell(c: Counts) -> str:
    if c.tremolo_f1 is None and c.tremolo_false_collapse_rate is None:
        return "–"
    if c.tremolo_false_collapse_rate is None:
        return _pct(c.tremolo_f1)
    return f"{_pct(c.tremolo_f1)} (FC {_pct(c.tremolo_false_collapse_rate)}{_extra_suffix(c.tremolo_fp_extra)})"


def _density_cell(c: Counts) -> str:
    if c.max_beat_slots <= 0:
        return "–"
    return f"{c.max_weighted_slots_per_bar:.1f} ({c.max_beat_slots})"


def _fmt_tag(tag: str | None, tremolo: bool) -> str:
    parts = [p for p in (tag, "tr" if tremolo else None) if p]
    return "+".join(parts)


def summary_row(label: str, c: Counts, n_clips: int) -> str:
    verdict = '<span class="pass">ผ่าน</span>' if c.passes_gate() else '<span class="fail">ไม่ผ่าน</span>'
    return (
        f"<tr><td>{html.escape(label)}</td><td>{n_clips}</td><td>{c.n_truth}</td><td>{c.n_pred}</td>"
        f"<td>{_pct(c.precision)}</td><td>{_pct(c.recall)}</td><td><b>{_pct(c.f1)}</b></td>"
        f"<td>{_pct(c.ner)}</td><td>{_pct(c.octave_rate)}</td><td>{c.drone_extra}</td>"
        f"<td>{_pct(c.tag_accuracy)}</td><td>{_hp_sure_cell(c)}</td><td>{_chain_cell(c)}</td>"
        f"<td>{_tremolo_cell(c)}</td><td>{_density_cell(c)}</td><td>{verdict}</td></tr>"
    )


SUMMARY_HEAD = (
    "<tr><th>ชุด</th><th>คลิป</th><th>โน้ตเฉลย</th><th>โน้ตที่ถอด</th><th>Precision</th>"
    "<th>Recall</th><th>F1</th><th>NER</th><th>ผิดอ็อกเทฟ</th><th>โดรนหลุด</th><th>แท็กถูก</th>"
    "<th>H/P ชัวร์ (P/R/FPR)</th><th>โซ่ H/P</th><th>กรอปิ๊ก</th><th>ความหนาแน่นห้อง</th><th>เกณฑ์</th></tr>"
)


def write_report(
    out: Path,
    system: str,
    groups: dict[str, tuple[Counts, int]],
    scores: list[tuple[ClipScore, str, Path | None, dict]],
    warnings: list[str],
    meta: dict,
) -> None:
    """groups: label -> (counts, n_clips). scores: (score, split, audio_path, timings)."""
    parts = [
        "<!doctype html><html lang='th'><head><meta charset='utf-8'>",
        "<meta name='viewport' content='width=device-width,initial-scale=1'>",
        f"<title>Melodify eval: {html.escape(system)}</title><style>{CSS}</style></head><body>",
        f"<h1>ผลวัดความแม่น · ระบบ <code>{html.escape(system)}</code></h1>",
        f"<p class='mut'>{html.escape(json.dumps(meta, ensure_ascii=False))}</p>",
        "<p class='mut'>เกณฑ์ผ่าน: Precision, Recall, F1 ≥ 85% และผิดอ็อกเทฟ ≤ 3% "
        "· NER = (ผิดเสียง + ผิดอ็อกเทฟ + หาย + เกิน) ÷ โน้ตเฉลย</p>",
    ]
    for w in warnings:
        parts.append(f"<p class='fail'>⚠ {html.escape(w)}</p>")
    parts.append(f"<div class='wrap'><table class='sum'>{SUMMARY_HEAD}")
    parts += [summary_row(label, c, n) for label, (c, n) in groups.items()]
    parts.append("</table></div>")
    parts.append(
        "<p class='legend'>"
        + "".join(f"<span class='{k}' style='background:var(--{k})'>{v}</span>" for k, v in KIND_TH.items())
        + " · คลิกแถวเพื่อฟังช่วงนั้น</p>"
    )

    for idx, (s, split, audio, timings) in enumerate(scores):
        c = s.counts
        aid = f"a{idx}"
        parts.append(f"<h2>{html.escape(s.clip_id)} <span class='mut'>({s.instrument} · {split} · {s.mode})</span></h2>")
        if audio is not None:
            rel = Path(os.path.relpath(audio, out.parent)).as_posix()
            parts.append(f"<audio id='{aid}' controls preload='metadata' src='{html.escape(rel)}'></audio>")
        key = {True: "ถูก", False: "ผิด", None: "–"}[s.key_ok]
        parts.append(
            f"<div class='wrap'><table class='sum'>{SUMMARY_HEAD}{summary_row(s.clip_id, c, 1)}</table></div>"
            f"<p class='mut'>ด = MIDI {s.shift} · คีย์ที่ระบบตรวจ: {key} · เวลา: "
            + ", ".join(f"{k} {v:.0f} ms" for k, v in timings.items())
            + "</p>"
        )
        parts.append(f"<details {'open' if idx < 3 else ''}><summary>เทียบทีละโน้ต ({len(s.rows)} แถว)</summary><div class='wrap'><table>")
        parts.append("<tr><th>ผล</th><th>เฉลย</th><th>เวลาเฉลย</th><th>ถอดได้</th><th>เวลาที่ถอด</th><th>แท็ก เฉลย/ถอด</th></tr>")
        for r in s.rows:
            t = r.pred_s if r.pred_s is not None else r.truth_s
            data = f" data-t='{t:.3f}' data-audio='{aid}'" if t is not None and audio is not None else ""
            t_tag = _fmt_tag(r.tag_truth, r.tremolo_truth)
            p_tag = _fmt_tag(r.tag_pred, r.tremolo_pred)
            tags = f"{t_tag} / {p_tag}" if (t_tag or p_tag) else ""
            parts.append(
                f"<tr class='{r.kind}'{data}><td>{KIND_TH[r.kind]}</td><td class='note'>{html.escape(r.truth)}</td>"
                f"<td>{_t(r.truth_s)}</td><td class='note'>{html.escape(r.pred)}</td><td>{_t(r.pred_s)}</td><td>{html.escape(tags)}</td></tr>"
            )
        parts.append("</table></div></details>")

    parts.append(f"<script>{JS}</script></body></html>")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(parts), encoding="utf-8")
