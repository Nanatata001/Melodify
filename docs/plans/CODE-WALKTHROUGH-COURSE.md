# คอร์สอ่านโค้ด Melodify: เข้าใจเหมือนคนเขียนเอง

> ร่าง 2026-11-30 · ใช้วางแผนการเรียนและคลิปสอน · ยังไม่ได้ทำคลิป
> สไตล์คลิป: `dark-keynote` จาก lemo-opuscar (ติดตั้งแล้ว ไลบรารีอยู่ที่ `C:\Users\COM_LIB_AI\lemo-opuscar`)

## เป้าหมาย

เรียนจบแล้วต้องทำ 4 อย่างนี้ได้โดยไม่เปิดเอกสาร

1. วาดเส้นทางข้อมูลได้ ตั้งแต่ไฟล์เสียงจนถึงโน้ตไทยบนจอ บอกได้ว่าผ่านไฟล์และฟังก์ชันไหนบ้าง
2. อธิบายอัลกอริทึมหลัก 4 ตัวด้วยคำพูดตัวเองได้ คือ `melody_line` (Viterbi เลือกทำนอง) · `assignStrings` (Viterbi เลือกสาย/ช่อง) · `time-map` (เวลาจริง ↔ จังหวะ) · `align_sequence` (ให้คะแนนความแม่น)
3. เปลี่ยนค่าคงที่ 1 ตัวแล้วทายผลก่อนรันเทสต์ได้
4. รีวิว PR ได้ รู้ว่าจุดไหนพังง่าย และจุดไหนต้องแก้พร้อมกันหลายที่

## ภาพรวมระบบ (ต้องจำให้ได้ก่อนเริ่ม)

ขนาดโค้ดจริง (ไม่นับ `test/` ซึ่งเป็นไฟล์อื่นที่ไม่เกี่ยวกับโปรเจกต์)

| ส่วน | ภาษา | บรรทัด | หน้าที่ |
|---|---|---|---|
| `worker/` | Python, FastAPI | 5.2k + เทสต์ 3.3k | ถอดโน้ตจริง: basic-pitch → ปรับแต่งด้วยความรู้เรื่องพิณ → `events[]` · คิวงาน · auth · เก็บ/ลบเสียง · แชร์ · วัดผล |
| `web/` | TypeScript ไม่มี framework | 9.3k (รวมเทสต์) | หน้าเว็บหลัก: แปลง `events` เป็นโน้ตไทยและแท็บ · เล่นเสียงพร้อมไฮไลต์ · แก้โน้ต · ส่งออก |
| `app/` | Expo / React Native | 7.2k | แอปมือถือและเว็บรุ่นใหม่: wizard → processing → หน้าโน้ต (ดู/ซ้อม/แก้) |

กฎสำคัญที่สุดของสถาปัตยกรรม: **Python ส่งแค่ pitch events (ms, MIDI) ส่วนการแปลงเป็นโน้ตไทย สาย/ช่อง และห้องเพลง ทำฝั่ง client** (`docs/PLAN.md` ข้อ 8)

```
ไฟล์เสียง ─▶ POST /api/queue/jobs ─▶ JobQueue ─▶ run_queued
                                              ├─ to_wav (ffmpeg, 22.05 kHz mono)
                                              ├─ mixcheck → separate (Demucs ถ้าเป็นวง)
                                              └─ pipeline.transcribe → events[] → cache/<key>.json
client poll /api/queue/jobs/{id} ◀────────────┘
   └─ mapSheet / convertResult → โน้ตไทย + สาย/ช่อง → render + เล่นเสียง + แก้ไข
```

สัญญาข้อมูล (data contract) มีอยู่ 3 ที่ และต้องตรงกันทุกที่: `worker/melodify/events.py` ↔ `web/src/events.ts` ↔ type `PitchContourEvent` ใน `app/src/lib/api.ts`

## วิธีเรียนแต่ละตอน (ทำซ้ำทุกตอน)

1. **ดูคลิป** 2–4 นาที ได้แผนที่และคำถามหลัก
2. **อ่านโค้ดตามลำดับในตาราง** เปิดไฟล์ข้างคลิป อ่านเฉพาะบรรทัดที่ระบุ
3. **ไล่ด้วยข้อมูลจริง 1 ชุด** ใส่ `print`/`console.log` ชั่วคราว หรือรันเทสต์ที่ระบุ ดูค่าจริงไหลผ่าน
4. **ทาย แล้วพิสูจน์** แบบฝึกท้ายตอน: เปลี่ยน 1 อย่าง ทายผล แล้วรันเทสต์
5. **อธิบายกลับ** เขียนสรุป 5 บรรทัดโดยไม่เปิดโค้ด ถ้าเขียนไม่ได้ ให้ดูตอนนั้นซ้ำ

ทั้งคอร์ส 16 ตอน คลิปรวมราว 45 นาที เวลาเรียนจริงพร้อมอ่านโค้ดราว 15–20 ชั่วโมง

---

## ภาค 0 · แผนที่

### EP00 ทั้งระบบใน 3 นาที
- **คำถาม:** เสียง 30 วินาทีกลายเป็นโน้ตบนจอได้อย่างไร
- **อ่าน:** `docs/PLAN.md` (หลักการ 9 ข้อ) · `worker/melodify/events.py` · `profiles/phin.json`
- **แบบฝึก:** วาดแผนภาพด้านบนเองจากความจำ แล้วเทียบ

## ภาค A · Worker (หัวใจของความแม่น)

### EP01 สัญญาข้อมูลและ profile เครื่องดนตรี
- **อ่าน:** `events.py` → `profiles/phin.json`, `guitar.json` → `profiles.py` → `truth.py` (`parse_note_name`)
- **ประเด็น:** เครื่องดนตรีเป็นค่าตั้ง ไม่ใช่โค้ดแยก · `range_midi`, `drone`, `scale`, `tunings`, `max_fret`
- **แบบฝึก:** `pytest worker/tests/test_truth.py -q` แล้วเขียนโน้ต 1 บรรทัดในรูปแบบ `.txt` ของเฉลยเอง

### EP02 Pipeline ช่วงแรก: โมเดล → จูนเสียง → โน้ตดิบ
- **อ่าน:** `pipeline.py` docstring → `transcribe` (`:508`) → `run_model` (`:147`) → `estimate_tuning_cents` (`:157`) → `notes_from_output` (`:182`)
- **ประเด็น:** output ของโมเดล `note`/`onset` (frames×88) และ `contour` (frames×264, 3 bin ต่อครึ่งเสียง) · เสียงเพี้ยนเกิน 15 cents จะ resample แล้วรันโมเดลซ้ำ จากนั้นหารเวลาด้วย `stretch`
- **กับดัก:** เวลา 3 ระบบมาเจอกันที่ `:529–586` คือ frame ของโมเดล (`frame_times`) · `stretch` · frame ของ spectral flux (hop 256) ผิดนิดเดียว onset จะคลาดทันที

### EP03 Pipeline ช่วงหลัง: `arrange()` 8 ขั้น
- **อ่าน:** `arrange` (`:559`) แล้วไล่ทีละขั้น `fold_range` → `drone_filter` → `melody_line` → `octave_fix` → `scale_snap` → `merge_vibrato` → `tag_legato` → `refine_onsets`
- **อัลกอริทึมหลัก:** `melody_line` (`:238`) จับโน้ตที่เริ่มห่างกันไม่เกิน 50 ms เป็นกลุ่ม แล้วใช้ Viterbi เลือก 1 โน้ตต่อกลุ่ม
  - emission = −(amp + 0.3 ถ้าอยู่ในบันไดเสียง + 0.15 ถ้าเป็นเสียงบนสุด)
  - transition = 0.04 ต่อครึ่งเสียงที่กระโดด
- **กับดัก:** `melody_line` แก้ `Note.end` ในตัวแปรเดิม (mutate) จึงต้อง copy `raw_notes` (`:611`) ก่อน `arrange` รอบแรก ถ้าสลับลำดับ ผลลายสำรองจะเพี้ยน
- **แบบฝึก:** `pytest worker/tests/test_onsets_legato.py test_pipeline.py -q` · ลองเปลี่ยน transition 0.04 → 0.4 แล้วทายว่าทำนองจะกระโดดน้อยลงหรือมากขึ้น

### EP04 Server: ชีวิตของ 1 request
- **อ่าน:** `server.py` `create_app` (`:484`) → middleware `require_google_auth` (`:565`) → `api_queue_submit` (`:835`) → `jobs.py` `_loop`/`_run` (`:204`, `:224`) → `run_queued` (`:669`) → `Store.add_job` (`:183`) → `result_for_lai` (`:54`)
- **ประเด็น:** `cache_key` = sha256 ของ (sha เสียง, ช่วงเวลา, เครื่อง, ลาย, การตั้งสาย, `PIPELINE_VERSION`, การแยกเสียง) · ผลถูกเก็บทั้งลายหลักและลายสำรองใต้ key เดียว
- **กับดัก:** timeout เป็นแบบ cooperative คือเช็กแค่ตอน `set_step` และหลัง runner จบ งาน Demucs ที่ช้าจึงไม่ถูกตัดกลางทาง

### EP05 ความปลอดภัยและข้อมูลผู้ใช้
- **อ่าน:** auth 3 ทาง (dev-login · cookie session `web_session.py` · Google ID token `:430`) → consent/retention (`sweep_expired_audio` `:337`) → HMAC (`:143`) → `shares.py`, `share_routes.py`
- **ประเด็น:** ไม่มี `GOOGLE_CLIENT_ID` = ปิดระบบ (fail closed) · token แชร์เก็บแค่ SHA-256 · guest ได้ JSON ผ่าน allowlist เท่านั้น
- **แบบฝึก:** `pytest worker/tests/test_auth_retention.py test_isolation_e2e.py -q` แล้วเลือก 1 เทสต์ อธิบายว่ากันการโจมตีแบบไหน

### EP06 วัดความแม่น: `scoring.py` และ `evalrun.py`
- **อ่าน:** `scoring.py` (timed mode ใช้ `mir_eval`, sequence mode ใช้ `align_sequence` `:127`) → gate (P, R, F1 ≥ 0.85 · ผิดอ็อกเทฟ ≤ 3%) → `evalrun.py`
- **กับดัก:** cost 1e6 / −1000 / 1 ใน `align_sequence` คือการเรียงความสำคัญ (แก้น้อยสุด → match มากสุด → จับคู่อ็อกเทฟ) และ backtrace ต้องคำนวณ cost แบบเดียวกันทุกครั้ง

## ภาค B · Web

### EP07 NoteMapper: MIDI → โน้ตไทย → สาย/ช่อง → ห้องเพลง
- **อ่าน:** `notemapper/pitch.ts` → `positions.ts` → `mapper.ts` (`mapSheet` `:190`, `assignStrings` `:106`, `layoutBars` `:242`) คู่กับ `mapper.test.ts`
- **อัลกอริทึมหลัก:** `assignStrings` ใช้ Viterbi เลือก (สาย, ช่อง) ที่เล่นง่ายที่สุด
  - emission = 0.08×ช่อง + 1.0 ถ้าไม่ใช่สายทำนอง
  - transition = 0.6 เมื่อเปลี่ยนสาย + 0.3×ระยะช่อง + 20 ถ้าโน้ต h/p ต้องข้ามสาย
- **กับดัก:** `layoutBars` ปัดเป็นเศษ 1/4 จังหวะแล้วค่อย floor โน้ตที่มาก่อนจังหวะนิดเดียวจึงตกไปช่องก่อนหน้า

### EP08 Render และ sync เสียงกับโน้ต
- **อ่าน:** `timing.ts` + `timing.test.ts` → `tabsheet.ts` → `main.ts` `tick()` (`:331–358`)
- **ประเด็น:** เวลา 3 ตัว คือ `ms` (ตำแหน่งเสียง) · `heardMs` (หัก latency แล้ว = สิ่งที่หูได้ยิน) · `headMs` (playhead กระโดดไป onset ล่าสุด)
- **กับดัก:** `editor.events` กับ `sheet.notes` ต้องเรียงลำดับเหมือนกันเป๊ะ ถ้าใครแก้ตัวเรียงลำดับฝั่งเดียว ไฮไลต์และการแก้จะไปตกโน้ตผิดตัวแบบเงียบๆ

### EP09 `main.ts`, editor, การบันทึก และ API
- **อ่าน:** `main.ts` ตามลำดับ state (`:46`) → playback → transcribe → `rerender` (`:813`) → save → projects → boot (`initRuntime` `:1671`) · `editor.ts` · `api.ts` · `offline-queue.ts`
- **ประเด็น:** ทุกการเปลี่ยนแปลงวาดใหม่ทั้งหน้า ไม่มี diff · autosave หน่วง 600 ms (งานในเครื่อง) / 4 s (งานบน server)

### EP10 (เสริม) `ondevice/`: pipeline พอร์ตเป็น TypeScript
- **ข้อเท็จจริง:** หน้าเว็บจริงไม่ได้เรียกใช้ (`main.ts` ไม่ import และ build ลบไฟล์โมเดลทิ้ง) ใช้แค่ตอนวัดผล `eval/run.py --system web` ผ่าน `scripts/transcribe-node.ts`
- **ดูเพื่อ:** เทียบกับ `pipeline.py` ทีละขั้น เพราะเป็นโค้ดที่ต้องแก้คู่กันเสมอ

## ภาค C · App (Expo)

### EP11 โครงแอป: เส้นทางผู้ใช้และ store
- **อ่าน:** `app.json` → `theme/tokens.ts` → `state/store.ts` (`useSyncExternalStore` เขียนเอง) → `mock.ts` → `_layout.tsx` → `(tabs)/index.tsx` → `new.tsx` → `processing.tsx`
- **กับดัก:** `music.ts` มี score context แบบ global ที่ถูกแก้ระหว่าง render (`useSectionContext`) และใน `convertResult` ชื่อโน้ต ช่อง และ flag ทุกตัวขึ้นกับ section ล่าสุดที่ตั้งค่านี้

### EP12 ส่งงานถอดโน้ตและแปลงผล
- **อ่าน:** `lib/api.ts` (snapshot token และ base `:106–122`) → `transcribe.ts` → `segment.ts` → `server-result.ts` → `strings.ts`
- **ประเด็น:** `strings.ts` เป็นโค้ดที่ copy มาจาก `web/src/notemapper/mapper.ts` ไม่ได้ import ร่วมกัน ถ้าแก้ฝั่งหนึ่งต้องแก้อีกฝั่งด้วย

### EP13 Player และ time-map (ส่วนที่ยากที่สุดของแอป)
- **อ่าน:** `time-map.ts` + `tests/time-map.test.ts` → `latency.ts` → `player.ts` (`:170–395`)
- **กฎ sync:** เวลาจริงหน่วย ms คือความจริง ส่วน beat มีไว้วาดเท่านั้น · t = (currentTime − clip.start) × 1000 − latency · โน้ตที่กำลังดังคือตัวที่ start ≤ t < end โดยตัวที่เริ่มทีหลังชนะ
- **กับดัก:** ref เรียก ref (`beginRef`, `frameRef`, `tickRef`) และ run token (`r.run`) ใช้ยกเลิก async ที่ค้างอยู่

### EP14 แก้โน้ตและวาดแผ่นโน้ต
- **อ่าน:** `edit.ts` → `note-edit.ts` (`shiftMs` `:84–93`) → `components/score/note-editor.tsx` → `sheet.tsx` (`:92–140`)
- **กับดัก:** `useEditHistory` เรียก `onCommit` ใน state updater ซึ่งอาจถูกเรียก 2 ครั้งใน StrictMode หน้า section จึงใช้ `queueMicrotask` เลี่ยงไว้

## ภาค D · รีวิวจริง

### EP15 สรุปจุดเสี่ยง และฝึกรีวิว
แผนที่โค้ดที่ต้องแก้คู่กัน (แก้ที่หนึ่ง ต้องเช็กอีกที่)

| เรื่อง | ไฟล์ที่ต้องตรงกัน |
|---|---|
| สัญญาข้อมูล | `events.py` · `web/src/events.ts` · `app/src/lib/api.ts` |
| Pipeline | `worker/melodify/pipeline.py` · `web/src/ondevice/pipeline.ts` |
| เลือกสาย/หาโน้ตโด | `web/src/notemapper/mapper.ts` · `app/src/lib/strings.ts`, `server-result.ts` |
| เกณฑ์ไม่มั่นใจ 0.35 / 0.5 | `web/src/sheetview.ts` · `app/src/lib/server-result.ts` |
| การตั้งสาย | `profiles/*.json` · `app/src/lib/music.ts` (`TUNINGS`, `INSTR`) |

**แบบฝึกรีวิว:** ข้อสงสัยที่ agent สำรวจเจอ ให้ยืนยันเองว่าจริงไหม ก่อนตัดสินใจแก้ (✔ = ตรวจกับโค้ดแล้ว แต่ยังไม่ได้รันเทสต์ยืนยันพฤติกรรม)

| # | จุด | อาการที่สงสัย |
|---|---|---|
| 1 ✔ | `worker/melodify/evalrun.py:266`, `:293` | ใช้ชื่อ `label` เป็นตัวแปร loop ทับชื่อระบบที่ตั้งไว้ที่ `:140` ทำให้คอลัมน์ `system` ใน `history.csv` และหัวรายงานผิด |
| 2 ✔ | `app/src/lib/music.ts:112` (`uid`) · จุดสร้าง id: `edit.ts:64`, `server-result.ts:93` | `uid` เริ่มที่ 1 ทุกครั้งที่เปิดแอป โน้ตที่โหลดมาจากการบันทึกเดิมยังถือ id เดิม ไม่มีโค้ดตั้ง `uid` ให้สูงกว่า id ที่มีอยู่ จึงชนกันได้ |
| 3 ✔ | `pipeline.py:133` (ตั้งระดับ) · `server.py:1049` (ข้อความ "พร้อมใช้งาน") | `pipeline._model` ตั้ง root logger เป็น ERROR ระหว่าง warm-up logger `melodify` ไม่มีระดับของตัวเอง จึงรับระดับจาก root warning ที่ `:1049` อาจถูกกรองทิ้ง |
| 4 ✔ | `server.py:852` | เช็กความยาวทำงานเฉพาะเมื่อ `end` ไม่เป็น `None` ช่วงทั้งไฟล์จึงผ่านการเช็กนี้ได้ |
| 5 ✔ | `editor.ts:205–214` + `main.ts:937` | `markSaved` ล้าง `ops` ทำให้ `undo` ดึง op ไม่ได้ `dirty` จึงเป็น false และ `scheduleSave` ไม่ทำงาน ผลหลัง undo จึงไม่ถูกบันทึก |
| 6 ✔ | `timing.ts:15` (ใช้ที่ `main.ts:345`) | หัก latency เต็มค่าโดยไม่คูณ `playbackRate` ความคลาดเคลื่อนคือ latency × (1 − rate) เช่น latency 100 ms ที่ 0.5× คลาดราว 50 ms |
| 7 ✔ | `app/src/app/(tabs)/account.tsx:25–29` | "ลบทั้งหมด" ตั้ง state ว่างอย่างเดียว ไม่เรียก `setToken(null)`, `revokeGoogleSession` หรือ `forgetAudio` |
| 8 ✔ | `transcribe.ts:144–167` | อ่านลาย/การตั้งสาย/การแยกเสียงจาก `draft` ตอนรัน แทนค่าที่เก็บใน section ถ้า draft เปลี่ยนแล้วลองใหม่ จะส่งค่าผิด |
| 9 ✔ | `sheet.tsx:29`, `:131` | `STRINGS = 3` และ `Math.min(n.s, STRINGS)` ทำให้โน้ตกีตาร์สาย 4–6 ตกบรรทัดที่ 3 |
| 10 รอตรวจ | `web_session.py:33–45` (ยืนยันแล้ว) · `server.py:591` (ยังไม่ได้ตรวจ) | cookie session ใช้ email เป็น owner เฉพาะโดเมน `msu.ac.th` ฝั่ง Bearer ยังไม่ได้ตรวจว่าใช้เกณฑ์เดียวกันหรือไม่ ถ้าไม่ตรงกัน ผู้ใช้คนเดียวอาจมี owner 2 ตัว |

---

## แผนผลิตคลิป

### หน้าตา: `dark-keynote` ปรับให้เป็นสไตล์ของเรา
- พื้นเกือบดำ กริดเส้นบาง 1 px · สีเน้น **1 สี** (เสนอ `#8B7CFF` electric violet) ใช้กับสิ่งที่สำคัญที่สุดในเฟรมเท่านั้น · สีแดงโผล่เฉพาะตอนพูดถึงบั๊ก
- โค้ดแสดงเป็นหน้าต่างมืด ฟอนต์ JetBrains Mono ไฮไลต์ทีละบรรทัดตามที่พูด ไม่มีภาพประกอบเกินจำเป็น
- ภาษาไทยต้องเพิ่มฟอนต์ OFL ที่มีตัวไทย (เสนอ IBM Plex Sans Thai) เพราะ Inter ไม่มีตัวไทย
- บันทึกเป็นสไตล์ส่วนตัว `melodify-dev-dark` ใน `~/lemo-my-styles/` เพื่อให้ทุกตอนหน้าตาเหมือนกัน

### โครงทุกตอน (2–4 นาที)
1. **คำถาม** 1 บรรทัด (5 วิ)
2. **แผนที่** ตอนนี้อยู่ตรงไหนของระบบ (10 วิ)
3. **ไล่โค้ด** หน้าต่างโค้ด + ลูกศรข้อมูล ทีละฟังก์ชัน (เนื้อหาหลัก)
4. **กับดัก** 1–2 ข้อ (สีแดง)
5. **สรุป 3 บรรทัด** + แบบฝึก (10 วิ)

### เสียงบรรยาย (ต้องเลือก)
TTS ในไลบรารี (Kokoro) ไม่มีเสียงภาษาไทย ทางเลือกคือ
- **ก.** ไม่มีเสียงพูด ใช้ข้อความไทยบนจอ + เพลงเบาๆ (ทำได้ทันที เสนอเป็นค่าเริ่มต้น)
- **ข.** อัดเสียงตัวเองตามสคริปต์ที่เตรียมให้ แล้วตัดภาพให้ตรงเสียง
- **ค.** ใช้ TTS ไทยจากบริการออนไลน์ ต้องส่งข้อความสคริปต์ออกไปภายนอก

### ลำดับการผลิต
1. ทำ **EP00 เป็นตัวนำร่อง** เพื่อยืนยันหน้าตา ฟอนต์ไทย และจังหวะ
2. ปรับสไตล์ตามที่ติ แล้วบันทึกเป็น `melodify-dev-dark`
3. ผลิตภาค A (EP01–06) ก่อน เพราะเป็นแกนของความแม่น ตามด้วย B, C, D
4. ไฟล์คลิปเก็บใน `D:\Melodify\docs\course\<ep>/` (ไม่ commit วิดีโอ)
