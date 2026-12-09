# Melodify

แอป Android สำหรับแกะเสียงพิณหรือกีตาร์เป็นโน้ตไทย แล้วฝึกต่อด้วยการฟังช้าลงและวนช่วงที่ต้องการ

## เริ่มพัฒนา

- แอป React Native / Expo อยู่ใน [`app/`](app/README.md)
- ดับเบิลคลิก [`start-melodify.bat`](start-melodify.bat) เพื่อเลือกเปิด Android, Expo Web preview หรือ Playwright
- Python API และระบบประมวลผลเสียงอยู่ใน `worker/`; ดูวิธีตั้งค่าที่ [`docs/SETUP.md`](docs/SETUP.md)

## Git และ release

ใช้ `main` เป็น branch สำหรับงานที่พร้อมรวม ตรวจงานผ่าน GitHub Actions ก่อน merge เมื่อมี push เข้า `main` และ workflow Checks ผ่านทุก job ระบบจะเพิ่มเลข patch ของ GitHub Release และติด tag บน commit ที่ผ่านการตรวจ เลขเริ่มต้นอิง `expo.version` ส่วนเวอร์ชันใน APK ตั้งค่าตอน build Android

เชื่อม `app/` กับ Cloudflare Pages เพื่อ deploy Expo Web preview อัตโนมัติได้ ส่วน APK Android สร้างผ่าน EAS ตาม [`app/eas.json`](app/eas.json)

## ข้อมูลลับ

เก็บ OAuth secrets, API credentials, ไฟล์เสียง และข้อมูล runtime ไว้นอก Git ใช้ `.env.example` เป็นแม่แบบ และตั้งค่าจริงใน environment ของแต่ละระบบ
