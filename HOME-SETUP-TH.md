# ย้าย Melodify ไปพัฒนาต่อบน Windows

> ถ้า clone จาก GitHub ให้ใช้ [`docs/SETUP.md`](docs/SETUP.md) แทน ไฟล์นี้ใช้กับชุด ZIP เท่านั้น

ชุดนี้รวมซอร์สปัจจุบันและการแก้ที่ยังไม่ได้ commit ณ วันที่ 27 พฤศจิกายน 2026 แตก ZIP ในโฟลเดอร์ใหม่ เช่น `D:\Melodify-home` และสำรองงานเดิมก่อนแตกทับ

## เตรียมเครื่อง

ติดตั้ง Python 3.11, Node.js/npm และ ffmpeg ให้เรียกใช้ได้จาก terminal เครื่องต้องเชื่อมอินเทอร์เน็ตเพื่อดาวน์โหลด dependencies หากใช้ NVIDIA GPU ต้องติดตั้งไดรเวอร์ที่รองรับ เปิด terminal ใหม่หลังติดตั้งเพื่อให้ PATH อัปเดต

1. เปิด `setup-home-pc.bat` จากโฟลเดอร์ที่แตกไฟล์ ทำตามข้อความบนหน้าจอ สคริปต์ติดตั้ง worker และเว็บเดิม หากติดตั้งไม่สำเร็จให้ตรวจข้อความ error ก่อนทำต่อ
2. เปิด PowerShell ที่โฟลเดอร์โครงการ แล้วติดตั้งแอปใหม่:

   ```powershell
   cd app
   npm ci
   ```

3. เปิด `worker\.env` ที่สคริปต์สร้างจาก `.env.example` แล้วตั้งค่าให้เข้าสู่ระบบด้วยบัญชี Google จริง (ใช้แม้รันบนเครื่องตัวเอง บัญชีทดสอบ Dev Login ถูกปิดแล้ว):

   ```text
   MELODIFY_DEV_LOGIN_EMAIL=
   MELODIFY_DEMO_ONLY=false
   MELODIFY_ALLOWED_DOMAIN=*
   MELODIFY_GOOGLE_CLIENT_ID=<Client ID เดียวกับ EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID ใน app/.env.production>
   MELODIFY_CORS_ORIGINS=http://localhost:8081,http://127.0.0.1:8081
   ```

   `*` อนุญาตบัญชี Google ทุกโดเมน (รวม Gmail) ถ้าต้องจำกัดเฉพาะ Workspace ให้ใส่ชื่อโดเมนแทน

4. สร้าง `app\.env.local` (git ไม่เก็บไฟล์นี้):

   ```text
   EXPO_PUBLIC_MELODIFY_API_BASE=http://localhost:8000
   EXPO_PUBLIC_MELODIFY_GOOGLE_CLIENT_ID=<Client ID เดียวกับด้านบน>
   ```

   ใช้ `localhost` ไม่ใช่ `127.0.0.1` เพราะคุกกี้เซสชันของ worker เป็น `SameSite=Lax` หน้าเว็บที่ `http://localhost:8081` จึงต้องเรียก worker ด้วยชื่อโฮสต์เดียวกัน

5. ใน Google Cloud Console > APIs & Services > Credentials เปิด OAuth Client ID (Web application) แล้วเพิ่ม `http://localhost:8081` ใน **Authorized JavaScript origins** ถ้าไม่เพิ่ม ปุ่ม Google จะขึ้น `origin_mismatch`

## เปิดแอป Expo บนเว็บเครื่องเดียวกัน

เปิด PowerShell หน้าต่างแรกที่โฟลเดอร์โครงการ:

```powershell
.\worker\.venv\Scripts\python.exe -m melodify.server
```

เปิด PowerShell หน้าต่างที่สอง:

```powershell
cd app
npx expo start --web --port 8081
```

เปิด `http://localhost:8081` แล้วกดเข้าสู่ระบบ > **ดำเนินการต่อด้วย Google** ด้วยบัญชีจริง (แอปใช้เซิร์ฟเวอร์ `http://localhost:8000` จาก `app/.env.local` ให้อัตโนมัติ) ถ้ายังเข้าไม่ได้ หน้าเข้าสู่ระบบจะบอกว่าขาดค่าใด ก่อนทดลองถอดไฟล์เสียงที่มีสิทธิใช้งาน หากเปลี่ยนพอร์ตเว็บให้แก้ `MELODIFY_CORS_ORIGINS` ให้ตรง แล้วเปิด worker ใหม่

ถ้าพอร์ต 8000 มีโปรแกรมอื่นใช้อยู่ worker จะแจ้งว่า "พอร์ต 8000 ถูกโปรแกรมอื่นใช้อยู่" แล้วหยุด ให้ใส่ `MELODIFY_PORT=8010` ใน `worker/.env` เปิด worker ใหม่ และแก้ `EXPO_PUBLIC_MELODIFY_API_BASE=http://localhost:8010` ใน `app/.env.local` แล้วเปิด Expo ใหม่

`start-melodify.bat` เปิดแอป Expo (เว็บเดิมใน `web/` เลิกใช้แล้ว) ถ้าจะให้ worker เปิดหน้าเว็บที่ `http://localhost:8000` เองให้รัน `cd app; npm run export:web` ก่อน ห้ามรัน `npm run reset-project` เพราะเป็นคำสั่งรีเซ็ตโครงสร้างแอป

## สิ่งที่ไม่ได้รวมและข้อจำกัด

- ZIP ไม่มี Git history, `.data`, `worker/.env`, `node_modules`, `.venv`, ไฟล์ build, คลิปทดสอบส่วนตัว หรือข้อมูลใน browser storage ต้องย้ายข้อมูลที่จำเป็นแยกต่างหากและตรวจข้อมูลอ่อนไหวก่อน
- ข้อมูลแอปหรือเบราว์เซอร์บนเครื่องเดิมไม่ย้ายตาม ZIP โดยอัตโนมัติ ไฟล์เสียงชั่วคราวอาจต้องเลือกใหม่
- worker ฟังเฉพาะ `127.0.0.1` ตามค่าเริ่มต้น คู่มือนี้ใช้ทดสอบบนคอมเครื่องเดียว ยังไม่ได้ตั้งให้มือถือเชื่อมโดยตรง
- แอปใหม่ยังต้องทดสอบการถอดผ่านหน้าจอครบวงจร ระบบแชร์และการบันทึกกับเซิร์ฟเวอร์ยังไม่เสร็จ หลังติดตั้งให้ลองเชื่อมต่อ เลือกไฟล์ ยินยอม ถอด เปิดผล แก้โน้ต ปิดและเปิดใหม่ แล้วตรวจว่างานยังอยู่
