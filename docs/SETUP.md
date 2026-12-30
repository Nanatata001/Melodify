# ติดตั้งและรัน Melodify ในเครื่อง

Melodify มี 2 ส่วนที่ต้องเปิดพร้อมกัน

| โฟลเดอร์ | คืออะไร | ที่อยู่ตอนรันในเครื่อง |
|---|---|---|
| `app/` | แอป Expo / React Native ใช้ทั้ง Android และหน้าเว็บ | `http://localhost:8081` |
| `worker/` | Python API ถอดเสียงและตรวจบัญชี Google | `http://localhost:8000` |

`web/` เหลือแค่ตัวถอดเสียงบนเครื่องที่ `eval` เรียกใช้ ไม่มีหน้าเว็บให้เปิดแล้ว

## สิ่งที่ต้องมี

- Python 3.11 (รุ่นอื่นใช้ไม่ได้)
- Node.js 22 (รุ่นเดียวกับที่ CI ใช้)
- ffmpeg ที่เรียกได้จาก terminal
- ถ้าจะ build Android: Android Studio พร้อม SDK ดู [`app/README.md`](../app/README.md)

## ติดตั้งบน Windows แบบเร็ว

1. clone repo แล้วดับเบิลคลิก `setup-home-pc.bat` สคริปต์ติดตั้ง worker กับแอป และสร้าง `worker\.env` กับ `app\.env.local` ให้ รวมถึงโหลด PyTorch กับ Demucs ซึ่งไฟล์ใหญ่
2. ตั้งค่าบัญชี Google ตามหัวข้อ [ตั้งค่า](#ตั้งค่า)
3. ดับเบิลคลิก `start-melodify.bat` แล้วเลือก 6 เพื่อเปิด API กับแอปพร้อมกัน หรือเลือก 8 ถ้าจะแก้โค้ด worker แล้วให้ API เริ่มใหม่เอง

## ติดตั้งเอง

### worker

Windows (PowerShell):

```powershell
cd worker
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev,gpu]"
.\.venv\Scripts\python.exe -m pip install --no-deps basic-pitch==0.4.0
```

macOS / Linux (คำสั่งติดตั้งชุดเดียวกับที่ CI ใช้บน Ubuntu ยังไม่ได้ลองบน macOS):

```bash
cd worker
python3.11 -m venv .venv
.venv/bin/python -m pip install -e '.[dev]' onnxruntime
.venv/bin/python -m pip install --no-deps basic-pitch==0.4.0
```

ต้องติดตั้ง `basic-pitch` ด้วย `--no-deps` เสมอ ไม่อย่างนั้น pip จะดึง TensorFlow มาบน Windows

ถ้าต้องแยกเสียงพิณออกจากวงด้วย Demucs ให้ติดตั้งเพิ่ม (ไม่จำเป็นสำหรับงานทั่วไป) ตัวอย่างบน Windows แบบใช้ CPU:

```powershell
.\.venv\Scripts\python.exe -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -e ".[sep]"
```

ถ้ามี PyTorch รุ่น CUDA อยู่แล้วให้ใช้ตัวนั้น `MELODIFY_DEVICE=auto` จะเลือกการ์ดจอให้เอง

### app

```bash
cd app
npm ci
```

## ตั้งค่า

ไฟล์ทั้งสองนี้ git ไม่เก็บ ห้าม commit

`worker/.env` คัดลอกจาก `worker/.env.example` แล้วแก้ค่าเหล่านี้:

```dotenv
MELODIFY_ALLOWED_DOMAIN=*
MELODIFY_GOOGLE_CLIENT_ID=<Google Web Client ID>
MELODIFY_CORS_ORIGINS=http://localhost:8081
```

`app/.env.local` สร้างใหม่:

```dotenv
EXPO_PUBLIC_MELODIFY_API_BASE=http://localhost:8000
EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID=<ค่าเดียวกับด้านบน>
```

- **ต้องมี `app/.env.local`** ไม่อย่างนั้นแอปจะไม่ได้ต่อกับ API ในเครื่อง
- **Client ID:** สร้าง OAuth Client ชนิด Web application ใน Google Cloud Console ของตัวเอง แล้วเพิ่ม `http://localhost:8081` ใน **Authorized JavaScript origins** ถ้าไม่เพิ่ม ปุ่ม Google จะขึ้น `origin_mismatch` หรือถามเจ้าของโปรเจกต์ว่าใช้ Client ID เดิมจาก `localhost` ได้ไหม
- **`MELODIFY_ALLOWED_DOMAIN`:** `*` รับบัญชี Google ทุกโดเมน ถ้าคงค่า `msu.ac.th` ไว้ Gmail ทั่วไปจะเข้าไม่ได้
- **ใช้ `localhost` ทุกที่** อย่าสลับกับ `127.0.0.1` เพราะคุกกี้เข้าสู่ระบบจะไม่ถูกส่ง
- ค่าที่ขึ้นต้นด้วย `EXPO_PUBLIC_` ติดไปใน build ใส่ได้เฉพาะข้อมูลสาธารณะ
- `MELODIFY_EDGE_SECRET` และ `MELODIFY_STATE_SECRET` ใช้กับเซิร์ฟเวอร์จริงเท่านั้น ห้ามตั้งในเครื่องพัฒนา

ตัวแปรอื่นมีคำอธิบายใน [`worker/.env.example`](../worker/.env.example)

## เปิดใช้งาน

หน้าต่างแรก เปิด API จากโฟลเดอร์หลักของโปรเจกต์:

```powershell
.\worker\.venv\Scripts\python.exe -m melodify.server
```

บน macOS / Linux ใช้ `worker/.venv/bin/python -m melodify.server`

หน้าต่างที่สอง เปิดแอป:

```bash
cd app
npm run web
```

เปิด `http://localhost:8081` ส่วน `http://localhost:8000/api/health` ต้องตอบ `"ok":true`

ถ้าพอร์ต 8000 ถูกใช้อยู่ ให้ตั้ง `MELODIFY_PORT=8010` ใน `worker/.env` และแก้ `EXPO_PUBLIC_MELODIFY_API_BASE` ให้ตรงกัน แล้วเปิดใหม่ทั้งคู่

## รันเทสต์

รันชุดเดียวกับที่ GitHub ตรวจก่อนเปิด PR

```bash
cd app
npm run lint
npx tsc --noEmit
npm test
npm run export:web
npx playwright install chromium   # ครั้งแรกครั้งเดียว
npm run test:e2e
```

```bash
cd web
npm ci
npm test
npm run typecheck
```

```powershell
cd worker
.\.venv\Scripts\python.exe -m pytest -q
```

การวัดความแม่นใช้ `eval/` ดู [`eval/README.md`](../eval/README.md) คลิปเสียงไม่อยู่ใน git ต้องขอจากเจ้าของโปรเจกต์

## ข้อมูลในเครื่อง

`.data/` เก็บไฟล์เสียง ฐานข้อมูล และ log ของ API ไม่ขึ้น git ถ้าต้องการเริ่มใหม่ ให้ปิด API แล้วลบโฟลเดอร์นี้ ข้อมูลทดสอบในเครื่องจะหายทั้งหมด

## ระบบจริง

- หน้าเว็บอยู่บน Cloudflare Workers ตั้งค่าใน `app/wrangler.jsonc`
- API อยู่บน Render และเก็บข้อมูลบัญชีกับโปรเจกต์ใน Cloudflare D1
- ค่าลับของระบบจริงตั้งในหน้าเว็บของแต่ละบริการ นักพัฒนาทั่วไปไม่ต้องใช้

## ปัญหาที่เจอบ่อย

- **หา `ffmpeg` ไม่เจอหลังติดตั้ง:** เปิด terminal ใหม่
- **ดูว่าใช้การ์ดจอได้ไหม:** รัน `worker/scripts/check_gpu.py` ด้วย Python ใน `.venv`
- **ห้ามรัน `npm run reset-project`** เพราะเป็นคำสั่งรีเซ็ตโครงสร้างแอป
