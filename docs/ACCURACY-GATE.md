# เกณฑ์ความแม่นยำก่อนปล่อยใช้งานจริง (Accuracy Release Gate)

อัปเดตล่าสุด: 2026-11-26

เอกสารนี้อธิบายเกณฑ์วัดความแม่นยำในการถอดโน้ต โครงสร้างไฟล์ manifest ของชุดข้อมูลอิสระ (held-out) กติกาป้องกันข้อมูลรั่วข้ามชุด และคำสั่งสำหรับตรวจความพร้อมก่อนตัดสินผล

> [!IMPORTANT]
> **สถานะเชิงประจักษ์ปัจจุบัน (Empirical Status)**
> - คะแนน **84.3% F1** ในปัจจุบันเป็นผลจากชุด **dev set เท่านั้น** ยัง**ไม่ใช่**ผลที่ผ่านเกณฑ์บนชุด held-out test set
> - เป้าหมาย **85% F1** บนชุดทดสอบอิสระ (independent held-out test set) **ยังเปิดค้างอยู่ (open)** และยังไม่อาจสรุปว่าผ่านเกณฑ์ได้จนกว่าชุด `test` จะมีคลิปครบตามเป้าหมายและผ่านการวัดผลจริง

---

## 1. หมวดหมู่ทดสอบและจำนวนขั้นต่ำที่เสนอ (`TEST_TARGETS`)

ใน `worker/melodify/heldout.py` กำหนดหมวดหมู่สำหรับชุด `test` ไว้ 5 หมวด รวมอย่างน้อย **16 คลิป** (ค่า `TEST_TARGETS` เป็นข้อเสนอเบื้องต้นที่ควรยืนยันกับทีม/ผู้ใช้ก่อนยึดเป็นเกณฑ์ตายตัว):

| รหัสหมวด (`category`) | คำอธิบาย (`CATEGORY_LABELS`) | จำนวนขั้นต่ำในชุด `test` |
|---|---|---:|
| `solo` | พิณเดี่ยว | 4 |
| `band_mix` | พิณ + วงผสม | 3 |
| `fast_lam_sing` | ลำซิ่ง เร็ว | 3 |
| `slow` | ช้า | 3 |
| `noisy_phone` | อัดด้วยมือถือ มีเสียงรบกวน | 3 |
| **รวมทั้งหมด** | | **16** |

หมายเหตุ: ควรตรวจสอบให้ครอบคลุมทั้งคลิปพิณและกีตาร์ตามสัดส่วนที่กำหนดใน `eval/README.md` (`phin-test` ≥ 4 คลิป, `guitar-test` ≥ 2 คลิป) โดยคลิปกีตาร์ให้นับเป็น `guitar` เท่านั้นแม้ใช้เอฟเฟกต์คล้ายพิณ

---

## 2. โครงสร้างไฟล์ Manifest (`heldout.json` / `.csv`)

รองรับทั้งไฟล์ JSON (เป็น array ของ object หรือ `{"clips": [...]}`) และไฟล์ CSV ที่มีแถวหัวตาราง โดยทุกแถวต้องมีฟิลด์ครบทั้ง 5 ฟิลด์ (ตรงกับ `REQUIRED` ใน `worker/melodify/heldout.py`):

| ฟิลด์ | ค่าที่รองรับ | คำอธิบาย |
|---|---|---|
| `clip` | สตริงไม่ซ้ำ | รหัสคลิป / ชื่อไฟล์เฉลยใน `eval/truth/` โดยไม่ใส่นามสกุล (เช่น `phin-yai-01`) |
| `instrument` | `phin` \| `guitar` | ประเภทเครื่องดนตรีของคลิป |
| `source` | สตริง (URL หรือ ID) | แหล่งบันทึกเสียงต้นฉบับที่ตัดคลิปออกมา ใช้ตรวจการรั่วของข้อมูลข้าม `dev` และ `test` |
| `split` | `dev` \| `test` | ชุดข้อมูลที่จัดสรรไว้ (บังคับต้องระบุทุกแถว) |
| `category` | `solo` \| `band_mix` \| `fast_lam_sing` \| `slow` \| `noisy_phone` | หมวดหมู่ลักษณะเสียงของคลิป |

ตัวอย่างโครงสร้างดูได้ที่ [heldout.example.json](file:///d:/Melodify/eval/heldout.example.json)

---

## 3. กติกาป้องกันข้อมูลรั่วข้ามชุด (Anti-Leak Rule)

เพื่อให้คะแนนบนชุด `test` สะท้อนความสามารถจริงกับเสียงที่ไม่เคยเห็นมาก่อน ต้องปฏิบัติตามกติกาต่อไปนี้อย่างเคร่งครัด:

1. **ห้ามใช้ `source` เดียวกันทั้งใน `dev` และ `test`**: หากตัดหลายคลิปจากวิดีโอเดียวกัน หรือจากเซสชันบันทึกเสียงเดียวกัน ทุกคลิปจาก `source` นั้นต้องอยู่ฝั่ง `dev` หรือฝั่ง `test` เพียงฝั่งเดียวเท่านั้น (`heldout.py` จะปฏิเสธด้วย exit code `1` ทันทีถ้าพบ `source` ซ้ำข้าม split)
2. **กำหนด `split` ตอนเพิ่มคลิป**: ตัดสินใจว่าคลิปใดเป็น `dev` หรือ `test` ตั้งแต่ก่อนวัดคะแนน ห้ามย้ายคลิปจาก `dev` ไป `test` หรือย้ายคลิป `test` กลับมา `dev` เพื่อจูน
3. **ห้ามจูนพารามิเตอร์จากผล `test`**: การปรับ threshold หรือแก้ pipeline ต้องทำโดยดูผลบน `dev` เท่านั้น ใช้ `--split test` เฉพาะตอนตรวจเกณฑ์ release gate
4. **ห้ามแก้เฉลยใน `test` เพื่อเพิ่มคะแนน**: แก้ได้เฉพาะกรณีเฉลยผิดจริงและต้องบันทึกเหตุผลใน `eval/CHANGELOG.md`

---

## 4. คำสั่งตรวจสอบ Manifest และรันประเมินผล

รันคำสั่งจากโฟลเดอร์ `worker/` (ใน Windows PowerShell):

### 4.1 ตรวจสอบ Manifest ด้วย `melodify.heldout`

```powershell
# ตรวจไฟล์จริงแบบเข้มงวด (หากจำนวน test ในหมวดใดยังไม่ถึงเป้า จะ exit 2)
.\.venv\Scripts\python.exe -m melodify.heldout ..\eval\heldout.json --strict

# ทดลองตรวจกับไฟล์ตัวอย่าง (ควรผ่านครบ 16 คลิป test และ exit 0)
.\.venv\Scripts\python.exe -m melodify.heldout ..\eval\heldout.example.json --strict
```

ความหมายของ exit code จาก `melodify.heldout`:
- `0`: โครงสร้างถูกต้อง ไม่มี source รั่วข้าม split และจำนวนคลิป `test` ครบตามเป้าหมาย
- `1`: เกิด error (อ่านไฟล์ไม่ได้, ขาดฟิลด์จำเป็น, ค่า `split`/`instrument`/`category` ไม่ถูกต้อง, `clip` ซ้ำ หรือพบ `source` เดียวกันในทั้ง `dev` และ `test`)
- `2`: ไม่มี error แต่ยังมีหมวดหมู่ในชุด `test` ที่จำนวนคลิปต่ำกว่า `TEST_TARGETS` (เฉพาะเมื่อใส่ `--strict`)

### 4.2 รันประเมินผลความแม่นยำด้วย `eval/run.py`

```powershell
# วัดผลชุด dev (ค่าเริ่มต้น ใช้ระหว่างการพัฒนาและจูน)
.\.venv\Scripts\python.exe ..\eval\run.py --system melodify

# วัดผลชุด held-out test (ใช้เฉพาะตอนตรวจผ่านเกณฑ์ release gate)
.\.venv\Scripts\python.exe ..\eval\run.py --system melodify --split test

# เทียบกับ baseline หรือฝั่งเว็บ TypeScript
.\.venv\Scripts\python.exe ..\eval\run.py --system baseline --split test
.\.venv\Scripts\python.exe ..\eval\run.py --system web --split test
```
