# แผนปรับปรุงการถอดโน้ต v2: hammer-on/pull-off, เสียงรบกวน, คู่ออคเตฟ, กีตาร์สองตัว

ปรับปรุงเมื่อ 2026-12-02 หลังค้นคว้าโปรเจกต์ open source และงานวิจัยครบ 4 ด้าน
Pilot เริ่ม 2026-12-15 · F1 บน dev ตอนนี้ 0.843 (เกณฑ์ผ่าน 0.85)
การ์ดจอในเครื่องที่ตรวจจริงคือ **NVIDIA T400 4 GB** (torch 2.11 + CUDA)
เอกสารที่เกี่ยวข้อง: [SYNC-HP-PLAN.md](SYNC-HP-PLAN.md) ว่าด้วยการแสดงผล H/P/~ และเวลาไฮไลต์

---

## 1. สิ่งที่โลก open source ทำไว้แล้ว และผลต่อแผนเรา

**โมเดลถอดโน้ต**
- ยังไม่มีตัวไหนมาแทน basic-pitch สำหรับพิณได้ทันใน 13 วัน
  - FretNet และ TabCNN มีแต่โค้ดเทรน
  - TART และงานของ Riley ไม่ปล่อย weights
  - YourMT3+ เป็น GPL และหนัก
- **ผลต่อแผน:** ใช้ basic-pitch ต่อ แล้วยืมเทคนิคเฉพาะส่วนมาใส่

**กีตาร์เดี่ยว**
- Guitab: โค้ดเป็น MIT แต่ weights เป็น CC BY-NC-SA
- string+fret F1 ได้ 0.84 บน GuitarSet แต่ตกเหลือ 0.64–0.69 กับเสียงอัดจากมือถือ
- **ผลต่อแผน:** ใช้เทียบ A/B กับคลิปกีตาร์ช่วง pilot ได้ ถ้าใช้แบบไม่แสวงหากำไร

**เทคนิค h/p**
- ไม่มี dataset สาธารณะไหนติด label h/p เลย ทั้ง IDMT, Guitar-TECHS และ GuitarSet
- TART รวม h/p กับ legato เป็น class เดียว ใช้ MLP กับ feature ต่อ onset ได้ accuracy 76%
- งานกู่เจิงใช้วิธีรวม onset detector เข้ากับตัวจำแนกเทคนิค
- **ผลต่อแผน:**
  - ใช้กฎหลายสัญญาณ และเพิ่ม HFC ช่วง 2–8 kHz
  - เพิ่มตัวจำแนกเล็กด้วย scikit-learn ฝึกจากข้อมูลสังเคราะห์ Karplus-Strong

**เสียงรบกวน**
- ยังไม่มีงานที่พิสูจน์ว่าการลด noise ก่อนถอดโน้ตช่วยได้ งานที่มีชี้ไปทาง augmentation ตอนเทรนแทน
- denoiser ที่ทำมาสำหรับเสียงพูดทำลาย transient ของเครื่องดีด
- **ผลต่อแผน:**
  - ไม่ใช้ denoiser
  - ใช้ high-pass และ loudness normalize
  - ใช้ Silero VAD ลดน้ำหนัก onset ในช่วงที่ครูพูด โดยไม่แก้ตัวเสียง

**การแยกเสียง**
- โมเดล `becruily mel-band-roformer-guitar` (~45 MB) โหลดผ่าน `audio-separator` ได้
- license ยังไม่ชัด และโมเดลไม่เคยเห็นเสียงพิณ
- **ผลต่อแผน:** เทียบ A/B หลัง flag เฉพาะคลิปที่มีหลายเสียงปนกัน ส่วน htdemucs_6s ยังเป็นค่าเริ่มต้น

**กีตาร์สองตัว**
- ยังไม่มีโมเดลแบบเปิดที่แยก lead/rhythm ได้ (Moises มีแต่เป็นแบบเสียเงิน)
- ไฟล์ mono ใช้ trick แยกตามตำแหน่งซ้ายขวา (panning) ไม่ได้
- **ผลต่อแผน:** แยกแนวเสียงหลังถอดโน้ตด้วย Viterbi 2 แนว และมี penalty เมื่อแนวเสียงข้ามกัน

**การวางนิ้วบนแท็บ**
- tuttut/tutts (MIT) ใช้ Viterbi โดย state คือกลุ่ม onset ผ่าน DFS ซึ่งเหมือนที่เราเพิ่งทำ
- งานของ Hori ให้ค่าย้ายมือขึ้นกับระยะเวลาระหว่างโน้ต
- A*-Guitar ลงโทษตำแหน่งที่สูงกว่าเฟรต 7 และจำกัดระยะนิ้วในคอร์ด
- Fretting-Transformer ทำ accuracy ได้ 82% เทียบกับ TuxGuitar 79%
- **ผลต่อแผน:** ยืนยันว่าแนวทางเดิมถูก แล้วเพิ่มกฎต่อไปนี้
  - span ไม่เกิน 4 เฟรตแบบ hard
  - ค่าย้ายมือปรับตามระยะเฟรตที่แคบลงเมื่อขึ้นคอสูง
  - ลงโทษตำแหน่งที่สูงกว่าเฟรต 7
  - legato ต้องอยู่สายเดียวกัน

**คู่ออคเตฟ**
- ไม่มีวิธีสำเร็จรูป
- เทคนิคที่ใช้ได้: เทียบ salience ที่ f0 กับ 2·f0 ร่วมกับดูว่า onset เกิดพร้อมกันไหม และใช้ PESTO/FCPE ตรวจทาน
- **ผลต่อแผน:** เพิ่มเงื่อนไข harmonic check

**ดนตรีไทย**
- ไม่พบงาน MIR ที่ทำเรื่องพิณเลย
- **ผลต่อแผน:** ข้อมูลที่เราสร้างเองคือจุดแข็ง ควรเก็บให้เป็นระบบ

**จุดที่แผน v1 พลาด:** แอป Expo ที่ใช้ใน pilot มี mapper ของตัวเองแยกอยู่ที่ `app/src/lib/strings.ts` ถ้าไม่ port การแก้ไปที่ไฟล์นี้ นักเรียนจะไม่ได้ผลจากการแก้เลย

## 2. คะแนนแผน

| เกณฑ์ (น้ำหนัก) | v1 | v2 | สิ่งที่ v2 เพิ่ม |
|---|---|---|---|
| วัดผลจริงก่อนแก้ (20) | 15 | 19 | ชุด test h/p จากการอัดจริง, label สังเคราะห์, ใช้ทิศ pitch เป็น label h/p |
| h/p (20) | 11 | 18 | HFC, ตัวจำแนก, glide/slide จาก contour |
| เสียงรบกวน/แยกเสียง (15) | 10 | 14 | VAD, loudness, roformer แบบ A/B, ใช้ข้อมูลการ์ด T400 จริง |
| คู่ออคเตฟ (15) | 10 | 14 | harmonic check, f0 cross-check |
| วางนิ้ว/กีตาร์สองตัว (15) | 9 | 13 | span limit, ค่าย้ายมือตามเฟรต, แยก 2 แนวก่อน pilot (หลัง flag) |
| ถึงมือผู้ใช้จริง/parity (15) | 8 | 14 | port ไป app/, fixture กลาง, web ห่างจาก Python ≤0.01 |
| **รวม** | **63** | **92** | |

**ทำไมยังไม่ถึง 100:** มีสองเรื่องที่โค้ดคุมไม่ได้
1. คุณภาพ label ของ h/p และคู่ออคเตฟ ซึ่งต้องให้คนติด
2. roformer และ Guitab ไม่เคยเห็นเสียงพิณ ต้องรอดูผลวัดจริง

ถ้าได้คลิปจริงครบตามรายการ M2 ด้านล่าง คะแนนจะขึ้นได้ถึงราว 96

## 3. สถานะ wave 1 (2 ธ.ค.)

- ✅ **A** truth รองรับเสียงคู่แล้ว ใช้ syntax `ม+ม'` (เขียน `+` นำหน้าแยกได้ด้วย)
  - เพิ่ม header `hp_annotated: yes`
  - เพิ่ม `hp_precision`, `hp_recall`, `hp_f1`
  - ฟิลด์ `part` และ `voice_role` ใน `events.py`
  - pytest ผ่าน
- ✅ **D** mapper ใช้กลุ่ม onset เป็น state ตามแนวทาง tuttut
  - แท็บวาดโน้ตที่ดีดพร้อมกันซ้อนอยู่คอลัมน์เดียว
  - เพิ่ม `part`/`voice_role` ใน `events.ts`
  - vitest ผ่าน 140 ตัว
- ✅ **E** Demucs ลด segment เมื่อหน่วยความจำ GPU เต็ม (OOM) แล้วถอยไปใช้ CPU
  - บันทึก `separation_device`
  - เปิด `note_gate` เมื่อเป็นเสียงผสม
  - เพิ่ม `sepbench --device`
  - pytest ผ่าน 202 ตัว
- ✅ **B** pipeline เพิ่ม flag `legato_envelope`, `protect_trills`, `highpass_hz`, `note_gate`, `octave_pairs` และเพิ่มโมดูล `legato.py`, synth legato, stage fixtures · pytest ผ่าน 247 ตัว

**ผล eval phin dev (2 ธ.ค.)**

| ชุดค่า | F1 | P | R | ข้อสรุป |
|---|---|---|---|---|
| ค่าเริ่มต้นใหม่ (`legato_envelope`+`protect_trills` เปิด) | 84.3 | 82.9 | 85.8 | เท่ากับ logic เดิมทุกค่า ไม่ถอยหลัง |
| `highpass_hz=70` | 83.9 | 82.5 | 85.3 | คลิปที่เสียงสะอาดได้ผลแย่ลง 0.4 จึง**ปิดไว้** ค่อยลองใหม่กับคลิปห้องเรียน |
| `octave_pairs=true` | 79.7 | 74.1 | 86.3 | precision ของ teykhong-02 ตกเหลือ 62% เพราะ truth ยังไม่ได้ติด label คู่ และน่าจะเก็บฮาร์มอนิกมาด้วย จึง**ปิดไว้** และให้ทำ W2-4 harmonic check ก่อน |

ตอนนี้วัด h/p ยังไม่ได้ เพราะยังไม่มีคลิปไหนตั้ง `hp_annotated: yes`

## 4. Wave 2 (3–10 ธ.ค.) แบ่ง agent ตามไฟล์

**W2-1 ตัวจำแนก h/p** · `worker/melodify/legato.py` + `synth.py`
- เพิ่ม HFC เป็นสัญญาณที่ 4 ของกฎ: อัตราส่วนพลังงานช่วง 2–8 kHz ใน 30 ms หลัง onset เทียบกับ 30 ms ก่อน onset
- สร้างข้อมูลสังเคราะห์ราว 2,000 คู่ แบ่งเป็น legato กับดีดใหม่
  - สุ่มระยะ 1–5 เสียงครึ่ง, decay และเสียงโดรน
  - เติม noise, EQ และ reverb
- feature ต่อ onset 15–25 ตัว ได้แก่ Δpitch, flux, RMS slope, HFC ratio, IOI, decay slope และ onset head
- ใช้ `GradientBoostingClassifier` ขนาดไม่เกิน 100 KB อยู่หลัง flag `legato_model`
- ทิศทาง h หรือ p ตัดสินจากเครื่องหมายของ Δpitch
- **ห้ามใช้ข้อมูลสังเคราะห์ใน release gate**

**W2-2 เสียงรบกวน** · pre-process ใน `pipeline.py` + `worker/melodify/speech.py` (ไฟล์ใหม่)
- flag `normalize_audio`: normalize ความดังก่อนส่งเข้า basic-pitch
- flag `speech_mask`: ใช้ Silero VAD (MIT, ONNX บน CPU)
  - โน้ตที่อยู่ในช่วงที่มีคนพูด: ลด confidence ลง 0.6 เท่า
  - ถ้าสั้นกว่า 120 ms: ตัดทิ้ง
- ไม่ใช้ denoiser และไม่ใช้ HPSS

**W2-3 roformer แบบ A/B** · `separate.py`
- เพิ่ม backend `audio-separator` (`separator=roformer_guitar`) เป็น dependency แบบ optional
- **ต้องตรวจ license บน model card ก่อน** ถ้าเป็นแบบ NC ให้ใช้วัดผลอย่างเดียว
- วัด sepbench บน T400 และวัด eval เฉพาะคลิปผสม

**W2-4 คู่ออคเตฟรอบสอง** · `pipeline.py` (ทำหลัง B เสร็จ)
- harmonic check: เก็บโน้ตคู่ล่างเฉพาะเมื่อผ่านทั้งสองข้อ
  - salience(f0_low) ≥ 0.5 × salience(f0_high)
  - onset ห่างกันไม่เกิน 30 ms
- ถ้าไม่ผ่าน ให้ตกไปที่ octave_fix ตามเดิม
- flag `f0_crosscheck`: ใช้ PESTO ช่วยตัดสินตอนที่ Viterbi ลังเลระหว่างสองออคเตฟ ทำเฉพาะเมื่อ license ใช้ได้

**W2-5 TS + fixture กลาง** · `web/src/ondevice/pipeline.ts` + `stages.test.ts` (ทำหลัง B และ W2-1)
- mirror ทุก flag ที่ไม่ใช่ ML
- export ตัวจำแนก h/p เป็น JSON ของต้นไม้ แล้วให้ TS ทำ inference เองได้

**W2-6 port ไปแอป Expo** · `app/src/lib/strings.ts`, `server-result.ts`, แท็บในแอป
- port กลุ่ม onset, การวาดโน้ตซ้อนในคอลัมน์เดียว และ `voice_role`
- ใช้ fixture เดียวกับ web

**W2-7 cost ของ mapper** · `mapper.ts` + `app/src/lib/strings.ts`
- span ไม่เกิน 4 เฟรตแบบ hard ไม่นับสายเปิด
- ค่าย้ายมือ 0.3 ต่อเฟรต × 1/(1+fret/12)
- เกินเฟรต 7 บวก 0.3 ต่อเฟรต
- h/p ต้องอยู่สายเดียวกันแบบ hard
- ทำกับพิณก่อน ส่วนกีตาร์ต้องผ่าน regression test

**W2-8 กีตาร์สองตัว (หลัง flag ก่อน pilot)** · `web/src/notemapper/voices.ts`
- Viterbi แยกแนว H/L ด้วย cost = 0.1×|pitch − last[voice]| + 5×crossing + 1×gap
- โน้ตที่ดีดพร้อมกันตั้งแต่ 2 ตัว: ตัวบนไป H ตัวล่างไป L
- เขียนผลลง `part` ซึ่ง mapper รองรับอยู่แล้ว
- UI: สวิตช์ "แนวสูง/แนวต่ำ"

**W2-9 Guitab แบบ A/B** (ถ้ามีเวลาเหลือ)
- `eval/compare_guitab.py` เทียบ string/fret ที่ Guitab ให้กับ mapper ของเรา
- ไม่ ship weights เพราะเป็น license NC

### M2 งานที่คนต้องทำ (ตัวกำหนดคะแนนจริง)
1. ใส่ `(h)`/`(p)` ใน truth ของ clip dev ทั้ง 3 อัน และตั้ง header `hp_annotated: yes`
2. อัดคลิปจริงราว 10 นาที ให้มี h/p ปนกับการดีดซ้ำ ทั้งพิณและกีตาร์ แล้วเก็บไว้เป็นชุด test
3. คลิปลายที่มีคู่ออคเตฟ 1–2 อัน เขียนด้วย syntax `+` เช่น `ม+ม'`
4. คลิปห้องเรียนจริง 5–10 อัน (มีพัดลม หรือครูพูด)
5. คลิปกีตาร์สองตัว 1–2 อัน ถ้าหาได้

## 5. ลำดับงาน
- **ทำพร้อมกันได้ทันที:** W2-2, W2-3, W2-6+W2-7 (ไฟล์ `app/` และ `mapper.ts`), W2-8
- **ต้องรอ B ก่อน:** W2-1 → W2-4 → W2-5
- **11 ธ.ค.:** freeze, eval A/B ทุก flag, รัน release gate
- **12–14 ธ.ค.:** แก้บั๊กอย่างเดียว flag ไหนไม่ผ่านเกณฑ์ให้ปิดไว้

## 6. เกณฑ์เปิด flag เป็นค่าเริ่มต้น
- **ทุก flag:** F1 บน dev ≥ 0.843 และ `octave_rate` กับ `drone_extra` ไม่แย่ลง
- **h/p:** `hp_f1` บนคลิปจริงต้องดีกว่ากฎเดิม
- **คู่ออคเตฟ:** precision ≥ 0.8
- **speech_mask:** F1 ของคลิปเดี่ยวเปลี่ยนไม่เกิน ±0.005
- **roformer:** ต้องชนะ htdemucs บนคลิปผสม และ license ต้องอนุญาต
- **parity:** web ต่างจาก Python ไม่เกิน 0.01 และแอปต้องได้ผลตรงกับ web บน fixture เดียวกัน

## 7. Verification
```
cd worker; .venv\Scripts\python.exe -m pytest -q
cd web; npx vitest run src; npx tsc --noEmit
cd app; npm test
worker\.venv\Scripts\python.exe eval\run.py --system melodify --separation none [--set <flag>=...]
worker\.venv\Scripts\python.exe eval\run.py --system web --separation none
worker\.venv\Scripts\python.exe -m melodify.sepbench --device cuda
```

## 8. แหล่งอ้างอิงหลัก
- tuttut/tutts (MIT) github.com/natecdr/tuttut
- Fretting-Transformer arxiv.org/abs/2506.14223
- TART arxiv.org/abs/2510.02597
- Guitab huggingface.co/danmor/guitab
- FretNet github.com/cwitkowitz/guitar-transcription-continuous (MIT)
- GAPS arxiv.org/abs/2408.08653
- IDMT-SMT-Guitar zenodo.org/records/7544110
- Guitar-TECHS zenodo.org/records/14963133
- becruily guitar roformer huggingface.co/becruily/mel-band-roformer-guitar
- audio-separator pypi.org/project/audio-separator
- de Valk lute voice separation openaccess.city.ac.uk/id/eprint/2937
- noise augmentation สำหรับ AMT arXiv 2410.14122 และ 2402.01424

## 9. ผลตรวจต่อจาก session ที่หยุด (2 ธ.ค.)

รัน `eval/run.py --system melodify --instrument phin --separation none --no-history` บนเฉลยสามคลิปที่มีอยู่ ทั้งสามยังไม่ได้ระบุใน `split.json` จึงถูกระบบถือเป็น dev พร้อมคำเตือน และแต่ละไฟล์ยังระบุว่าเป็นร่างที่ต้องฟังยืนยัน ผลนี้ไม่ใช่ release gate และยังไม่มีเฉลยที่ติดป้าย h/p หรือเสียงคู่ออคเตฟครบ:

| การทดลอง | F1 | P | R | การตัดสินใจ |
|---|---:|---:|---:|---|
| Python ค่าเริ่มต้น | 84.3% | 82.9% | 85.8% | baseline |
| Web ค่าเริ่มต้น | 84.3% | 82.9% | 85.8% | เท่ากันบนคลิปชุดนี้ ไม่ยืนยัน parity ทุก flag |
| `normalize_audio=true` | 78.8% | 76.9% | 80.7% | ปิดไว้ |
| `speech_mask=true` | 84.3% | 82.9% | 85.8% | ปิดไว้ รอคลิปห้องเรียนจริง |
| `legato_hfc=true` | 84.3% | 82.9% | 85.8% | ปิดไว้ ยังวัดความแม่น h/p ไม่ได้ |
| `octave_pairs=true` พร้อม harmonic check | 80.0% | 74.5% | 86.3% | ปิดไว้ รอเฉลยเสียงคู่และทดสอบเพิ่ม |

การทดสอบ speech mask บนคลิปเดี่ยวไม่ได้พิสูจน์ว่าแยกเสียงพูดทับเครื่องดนตรีได้ดี และ F1 ของเสียงคู่ที่ลดลงยังแยกผลบวกลวงจากเฉลยที่ไม่ครบไม่ได้ ชุด test ที่มีแหล่งเสียงแยกจาก dev และ manifest สำหรับ release gate ยังไม่ครบตาม `eval/README.md` ห้ามใช้ข้อมูลสังเคราะห์แทนชุดนั้น

**Roformer A/B บน T400:** ผสม stem เสียงรบกวนเข้ากับคลิปพิณ dev 3 คลิป แล้วเทียบ F1 (ไม่ใช่คลิปห้องเรียนจริง):

| เสียงปน | ไม่แยก | Demucs | Roformer |
|---|---:|---:|---:|
| กลอง | 70.2% | 80.5% | 79.9% |
| ร้อง | 57.1% | 77.0% | 80.2% |
| วงดนตรีและร้อง | 57.2% | 76.3% | 81.1% |

Roformer ใช้เวลาแยก 72.8–74.3 วินาทีต่อชุดเสียงรวมประมาณ 101 วินาที และใช้ VRAM สูงสุด 1,162 MiB; Demucs ใช้ 17.1–19.3 วินาที รายละเอียดอยู่ใน `eval/reports/sepbench-20261202-172230.csv` โมเดล weights ยังไม่ระบุ license จึงให้ใช้เฉพาะการทดลอง และยังไม่เปิดเป็นค่าเริ่มต้น

**สถานะงาน:** HFC และ classifier เชื่อมหลัง flag ที่ปิดไว้แล้ว ตัว classifier ต้องระบุไฟล์ JSON เอง ไม่มีโมเดลส่งมาพร้อมแอป ทดลองฝึกข้อมูลสังเคราะห์ 2,000 ตัวอย่าง seed 20261202 เก็บไว้เฉพาะ `eval/.cache/legato-experimental.json` ขนาด 17,025 bytes และทดสอบตัวอย่างสังเคราะห์อีก 400 ตัวจาก seed อื่นได้ F1 99.26% ตัวเลขนี้วัด generator เดียวกันเท่านั้น ไม่ใช่หลักฐานความแม่นบนเครื่องจริง เปิด classifier แล้วคะแนนโน้ต dev ยัง 84.3% แต่ยังวัด h/p ไม่ได้

เว็บ mirror envelope, trill, octave-pair, HFC และ inference ของ classifier แล้ว fixture กลางที่ Python สร้างตรวจค่า feature, probability และ HFC ตรงกันในกรณีที่ทดสอบ เปิด HFC ได้ F1 84.3% ทั้งสองฝั่ง และ octave-pair ได้ 80.0% ทั้งสองฝั่งบนชุด dev นี้ ยังไม่ได้ประเมิน classifier เว็บทั้งคลิปหรือประสิทธิภาพบนมือถือ และเว็บรับ JSON ผ่าน API เท่านั้น ยังไม่มี UI โหลดโมเดล งานที่ยังเหลือคือ mirror flag ประมวลผลเสียงอื่นใน TS, ทดลอง f0 cross-check เมื่อสิทธิ์และโมเดลพร้อม, วัดกับคลิปที่ติดป้ายจริงตาม M2 และทดสอบ release gate ก่อนเปิดใช้ ค่าเริ่มต้นของฟีเจอร์ทดลองยังปิดอยู่
