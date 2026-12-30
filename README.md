# Melodify

แอปแกะเสียงพิณหรือกีตาร์เป็นโน้ตไทย แล้วฝึกต่อด้วยการฟังช้าลงและวนช่วงที่ต้องการ ใช้ได้บนเว็บและ Android

เว็บจริง: https://melodify.nanatata646.workers.dev

## เริ่มพัฒนา

ทำตาม [`docs/SETUP.md`](docs/SETUP.md) ตั้งแต่ติดตั้ง ตั้งค่าบัญชี Google จนถึงรันเทสต์ บน Windows มี `setup-home-pc.bat` ติดตั้งให้ และ [`start-melodify.bat`](start-melodify.bat) เปิดทุกอย่างจากเมนูเดียว

| โฟลเดอร์ | คืออะไร |
|---|---|
| [`app/`](app/README.md) | แอปหลัก Expo / React Native ใช้ทั้ง Android และหน้าเว็บ |
| `worker/` | Python API ถอดเสียงและตรวจบัญชี |
| `web/` | ตัวถอดเสียงบนเครื่องที่ `eval/` เรียกใช้ (หน้าเว็บเดิมเลิกใช้แล้ว) |
| [`eval/`](eval/README.md) | วัดความแม่นของการถอดเสียง |
| `docs/` | แผนงาน การตัดสินใจ และคู่มือ |

อ่านก่อนแก้โค้ด:

- [`AGENTS.md`](AGENTS.md): แผนที่โค้ดและกฎของโปรเจกต์ ใช้ทั้งคนและ AI
- [`docs/DECISIONS.md`](docs/DECISIONS.md): เหตุผลของการตัดสินใจที่ผ่านมา
- [`docs/PLAN-40-TH.md`](docs/PLAN-40-TH.md) และ [`docs/PLAN-DRUMS-TH.md`](docs/PLAN-DRUMS-TH.md): งานที่ยังเหลือ

## ส่งงาน

1. แตก branch จาก `main` ถ้ายังไม่มีสิทธิ์ push ให้ fork
2. รันเทสต์ตาม [`docs/SETUP.md`](docs/SETUP.md#รันเทสต์)
3. เปิด PR เข้า `main` ต้องผ่าน `app`, `web` และ `worker` ก่อน merge

ห้าม push เข้า `main` ตรง ทุกครั้งที่ merge ระบบจะออก GitHub Release ใหม่และเพิ่มเลข patch เอง ส่วน APK Android สร้างผ่าน EAS ตาม [`app/eas.json`](app/eas.json)

## ข้อมูลลับ

เก็บ OAuth secrets, API credentials, ไฟล์เสียง และข้อมูล runtime ไว้นอก Git ใช้ [`worker/.env.example`](worker/.env.example) เป็นแม่แบบ ถ้าพบช่องโหว่ ให้แจ้งตาม [`SECURITY.md`](SECURITY.md) อย่าเปิด issue สาธารณะ
