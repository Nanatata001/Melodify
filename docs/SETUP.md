# ติดตั้งและรัน Melodify

Melodify มีหน้าเว็บ TypeScript และ worker API Python หน้าเว็บส่งเสียงเฉพาะช่วงที่เลือกไปยัง API ผ่านคิว API ตรวจ Google ID token, จำกัดประวัติด้วยอีเมลเจ้าของงาน และบังคับ consent ก่อนรับเสียง

## ติดตั้งครั้งแรก

ต้องมี Python 3.11, ffmpeg และ Node.js/npm

ฝั่ง worker:

```powershell
cd D:\Melodify\worker
py -3.11 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e ".[dev,gpu]"
```

ติดตั้ง basic-pitch โดยไม่ให้ pip ดึง TensorFlow บน Windows:

```powershell
.\.venv\Scripts\python.exe -m pip install --no-deps basic-pitch==0.4.0
```

แยกเสียงพิณจากวงด้วย Demucs เป็น optional dependency:

```powershell
.\.venv\Scripts\python.exe -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -e ".[sep]"
```

ตัวอย่างนี้ติดตั้ง PyTorch แบบ CPU หากเครื่องมี PyTorch CUDA ที่รองรับอยู่แล้ว ให้ใช้ build นั้นแทนเพื่อให้ `MELODIFY_DEVICE=auto` เลือก CUDA ได้ `MELODIFY_DEVICE` ใช้เลือกอุปกรณ์ของ Demucs เท่านั้น

ฝั่งเว็บ:

```powershell
cd D:\Melodify\web
npm install
```

## ตั้งค่า API และ Google OAuth

คัดลอก `worker/.env.example` เป็น `worker/.env`, ใส่ค่าจริง และอย่า commit ไฟล์นี้ ตั้ง Google OAuth 2.0 Client ID ชนิด Web application แล้วเพิ่ม Authorized JavaScript origins ให้มี origin ของ frontend ทุกตัวที่ใช้จริง (เช่น `http://localhost:5173` และ production domain)

ตั้ง Client ID ค่าเดียวกันทั้ง API และ frontend:

- `MELODIFY_GOOGLE_CLIENT_ID` ใน `worker/.env`
- `VITE_GOOGLE_CLIENT_ID` ตอน build หน้าเว็บ

ค่าจาก `.env.example` เช่น `your-web-client-id.apps.googleusercontent.com` และอีเมลตัวอย่างเป็น placeholder ต้องแทนด้วยค่าจริงก่อนรัน

| ตัวแปรฝั่ง worker | ค่าเริ่มต้น | ใช้ทำอะไร |
|---|---|---|
| `MELODIFY_PRIORITY_EMAILS` | อีเมลตัวอย่างใน `.env.example`; ถ้าไม่กำหนดจะว่าง | อีเมลที่ยืนยันตัวตนแล้วในรายการได้คิวก่อน; คั่นด้วย comma |
| `MELODIFY_DEMO_ONLY` | `false` | ตั้ง `true` เพื่อให้เฉพาะอีเมลใน `MELODIFY_PRIORITY_EMAILS` ส่งงานได้ |
| `MELODIFY_ALLOWED_DOMAIN` | `msu.ac.th` | จำกัดบัญชี Google ให้เป็น Workspace domain นี้ |
| `MELODIFY_GOOGLE_CLIENT_ID` | ว่างใน config; `.env.example` มี placeholder | audience สำหรับตรวจ Google ID token; ต้องตั้งจริง ไม่เช่นนั้น API ปฏิเสธการเรียก (ยกเว้น `/api/health`) |
| `MELODIFY_WORKERS` | `1` | จำนวนงานพร้อมกัน; เริ่มที่ 1 สำหรับ GPU หน่วยความจำ 4 GB |
| `MELODIFY_DEVICE` | `auto` | อุปกรณ์ Demucs: `auto`, `cuda` หรือ `cpu` |
| `MELODIFY_KEEP_AUDIO_DAYS` | `180` | จำนวนวันที่เก็บเสียงต้นฉบับ/อนุพันธ์เมื่อผู้ใช้เลือกอนุญาตเก็บ; sweeper ทำงานทุก 60 วินาทีขณะ API ทำงาน |
| `MELODIFY_CORS_ORIGINS` | ว่าง | origin หน้าเว็บที่อนุญาตเมื่อแยก host; คั่นด้วย comma ระบุ scheme/host/port ไม่มี path |
| `MELODIFY_ENABLE_SYNC_API` | `false` | เปิด endpoint เก่า `/api/transcribe` ที่ประมวลผลตรงและข้ามคิว; ควรปิดไว้สำหรับ pilot |
| `MELODIFY_PORT` | `8000` | พอร์ต API |
| `MELODIFY_OPEN` | ปิด | ตั้ง `1` เพื่อเปิด browser เมื่อ server พร้อม |

ตัวแปรสำหรับ build frontend:

| ตัวแปร | จำเป็น | ใช้ทำอะไร |
|---|---|---|
| `VITE_GOOGLE_CLIENT_ID` | ใช้จริง | Google Web Client ID เดียวกับฝั่ง API; เป็น public ID ไม่ใช่ client secret |
| `VITE_MELODIFY_API_BASE` | เมื่อ API คนละ origin | HTTPS origin ของ worker API เช่น `https://api.example.org`; ห้ามใส่ path หรือ secret |
| `VITE_MELODIFY_FEEDBACK_URL` | ไม่บังคับ | URL HTTPS ของแบบประเมิน; ปุ่มจะแสดงเมื่อ URL ถูกต้อง |

ผู้ใช้ต้องยินยอมส่งเสียงก่อนส่งงาน; checkbox แยกต่างหากเลือกว่าจะเก็บเสียงไว้ย้อนหลังหรือไม่. ถ้าไม่อนุญาตเก็บ เสียงถูกลบหลังถอด; ผลถอดและการแก้ยังอยู่จนกว่าผู้ใช้ลบงาน. ถ้าอนุญาตเก็บ เสียงจะถูกลบเมื่อครบ `MELODIFY_KEEP_AUDIO_DAYS`. ประวัติแยกตามบัญชีและหน้าประวัติมีปุ่มลบงาน. consent record มี version/time; ปัจจุบัน version อยู่ใน `web/src/main.ts` (`CONSENT_VERSION`) และต้องปรับเมื่อข้อความ/นโยบาย consent เปลี่ยน

## Google Sign-In ใน Expo Web

ตั้ง OAuth Web Client และ Authorized JavaScript origins ของ Expo Web ใน Google Cloud Console เพิ่ม `http://localhost:8092` สำหรับการทดสอบ และ origin จริงเมื่อขึ้นระบบ ใช้ Client ID เดียวกับ `MELODIFY_GOOGLE_CLIENT_ID` ของ Worker

```dotenv
# app/.env หรือ environment ตอน build
EXPO_PUBLIC_MELODIFY_API_BASE=http://localhost:8000
EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID=your-web-client-id.apps.googleusercontent.com

# worker/.env
MELODIFY_ALLOWED_DOMAIN=*
MELODIFY_GOOGLE_CLIENT_ID=your-web-client-id.apps.googleusercontent.com
MELODIFY_CORS_ORIGINS=http://localhost:8092
MELODIFY_DEV_LOGIN_EMAIL=
```

ตั้ง **Audience → External** ใน Google Auth Platform และตรวจสถานะการเผยแพร่ให้บัญชีกรรมการใช้งานได้ ค่า `*` อนุญาต Google Account ที่มีอีเมลยืนยันแล้วจากทุกโดเมน ถ้าต้องจำกัดเฉพาะ Workspace ให้ตั้งชื่อโดเมนแทน

เปิด Worker แล้วรัน `npm run web -- --port 8092` จาก `app/` เปิดหน้า **บัญชี** หากแอปเคยจำโหมดสาธิตไว้ ให้กด **ใช้เซิร์ฟเวอร์ Melodify** แล้วกดปุ่ม Google การเข้าครั้งแรกสร้างตัวระบุสมาชิกบน Worker ให้โดยอัตโนมัติ ถ้าเปิด **จำการเข้าสู่ระบบ 30 วันบนเครื่องนี้** เซสชันมีอายุ 30 วันนับจากล็อกอิน ค่าเริ่มต้นเป็นคุกกี้เซสชันของเบราว์เซอร์ที่ Worker จำกัดอายุไว้ 24 ชั่วโมง การออกจากระบบและการหมดอายุมีผลกับเซสชันเท่านั้น

สำหรับ staging/production ใช้ URL HTTPS จริงทั้งสองฝั่ง ให้อยู่ไซต์เดียวกัน เช่น `app.example.org` และ `api.example.org` เพื่อให้เบราว์เซอร์ส่งคุกกี้เซสชัน และตั้ง CORS กับ OAuth origin ให้ตรง URL หน้า Expo Web รัน `npx --no-install expo export --platform web` หลังตั้งค่า ตรวจด้วยบัญชี MSU และบัญชีภายนอกจริงว่าล็อกอิน ถอดเสียง และออกจากระบบได้ ค่าชื่อ `EXPO_PUBLIC_` อยู่ใน build จึงใส่ได้เฉพาะข้อมูลสาธารณะ

## เปิดเว็บ Vite ในเครื่อง

สร้าง `worker/.env` และแทน OAuth placeholder ด้วย Google Client ID จริงก่อนทดสอบ sign-in. สำหรับ dev ที่ใช้ Vite proxy, เพิ่ม `http://localhost:5173` ใน Authorized JavaScript origins; API และหน้าเว็บ dev ใช้ origin เดียวกันผ่าน proxy จึงไม่ต้องตั้ง CORS สำหรับ local:

หน้าต่างแรก เปิด worker API:

```powershell
cd D:\Melodify
worker\.venv\Scripts\python.exe -m melodify.server
```

หน้าต่างที่สอง เปิดหน้าเว็บ:

```powershell
cd D:\Melodify\web
$env:VITE_GOOGLE_CLIENT_ID = "your-web-client-id.apps.googleusercontent.com"
npm run dev
```

หรือ build static app แล้วให้ worker serve หน้าเว็บจาก `web/dist`:

```powershell
cd D:\Melodify\web
$env:VITE_GOOGLE_CLIENT_ID = "your-web-client-id.apps.googleusercontent.com"
npm run build
cd D:\Melodify
worker\.venv\Scripts\python.exe -m melodify.server
```

## Build สำหรับ API ที่แยก origin

ตั้ง origin ของ API, OAuth Client ID และแบบประเมิน (ถ้ามี) ก่อน build:

```powershell
cd D:\Melodify\web
$env:VITE_MELODIFY_API_BASE = "https://api.example.org"
$env:VITE_GOOGLE_CLIENT_ID = "your-web-client-id.apps.googleusercontent.com"
$env:VITE_MELODIFY_FEEDBACK_URL = "https://forms.gle/your-form"
npm run build
```

ตั้ง `MELODIFY_CORS_ORIGINS` ฝั่ง worker ให้ตรงกับ origin หน้าเว็บ, ตั้ง Authorized JavaScript origins ใน Google OAuth client และกำหนด `MELODIFY_DEMO_ONLY=true` พร้อมรายชื่อผู้ทดลองก่อนเปิด staging. Vite จะเพิ่ม API origin ลง CSP ใน `web/dist/_headers`; อย่าลบไฟล์นี้. คำแนะนำอัปโหลดอยู่ที่ [PILOT-HOSTING.md](PILOT-HOSTING.md)

## ข้อมูลและการลบ

`D:\Melodify\.data/` เก็บ uploads, cache, SQLite history, correction log และ job log; ไม่ขึ้น git. API ลบเสียงเมื่อหมด retention หรือเมื่องานถูกลบ และจำกัด history/audio ด้วย owner email. กำหนดสิทธิ์เข้าถึง disk/backup ตามนโยบายข้อมูลของโครงการด้วย

## รันชุดทดสอบ

```powershell
cd D:\Melodify\worker
.\.venv\Scripts\python.exe -m pytest -q
```

```powershell
cd D:\Melodify\web
npm test
```

## GPU และหมายเหตุ

`worker\scripts\check_gpu.py` แสดง execution provider ที่ ONNX Runtime ใช้ได้. Demucs ใช้ PyTorch; `MELODIFY_DEVICE=auto` เลือก CUDA เมื่อ PyTorch มองเห็นการ์ด NVIDIA ได้ ไม่เช่นนั้นใช้ CPU

- หน้าต่าง terminal ที่เปิดก่อนติดตั้ง ffmpeg อาจยังหา `ffmpeg` ไม่เจอ ให้เปิดหน้าต่างใหม่; `melodify.tools.find_ffmpeg` ช่วยค้นหา executable ให้
- ถ้า API ใช้พอร์ตอื่น ตั้ง `MELODIFY_PORT` ให้ตรงกับ reverse proxy/dev proxy ด้วย
