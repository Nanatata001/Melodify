# เมื่อเว็บมีปัญหาหรือข้อมูลรั่ว

ใช้กับเว็บจริง (Cloudflare Worker + D1 `melodify-data`, Render `melodify-api`) ห้ามจดรหัสหรือข้อมูลผู้ใช้ลงไฟล์นี้หรือใน issue

## ได้อีเมลว่า Monitor ล้ม
เปิด run ใน GitHub Actions ดูคำหลัง `Still not right:`

| คำ | ดูที่ไหน |
| --- | --- |
| `page`, `security-headers` | Cloudflare → Workers → `melodify` → Deployments ถ้าเพิ่ง deploy ให้กด Rollback |
| `api-or-saved-data` | Render → `melodify-api` → Logs และดูว่า `MELODIFY_STATE_SECRET` สองฝั่งตรงกัน |
| `community`, `direct-api-closed` | `MELODIFY_EDGE_SECRET` ใน Cloudflare กับ Render ต้องเป็นค่าเดียวกัน |
| `sign-in-required` | ร้ายแรง: API ตอบโดยไม่ต้องล็อกอิน ย้อน deploy ทันที แล้วทำตามหัวข้อข้อมูลรั่ว |

GitHub หยุดงานตั้งเวลาเองเมื่อ repo ไม่มีความเคลื่อนไหว 60 วัน เปิดกลับที่หน้า Actions

## กู้ข้อมูลที่หายหรือเสีย
D1 แผนฟรีย้อนเวลาได้ 7 วัน คำสั่งรันใน `app/` ด้วยบัญชี Cloudflare ของเจ้าของ

1. สำรองสภาพปัจจุบันก่อน เก็บไฟล์นอก repo เพราะมีข้อมูลผู้ใช้: `npx wrangler@4 d1 export melodify-data --remote --output <ที่เก็บนอก repo>.sql`
2. ย้อนเวลา: `npx wrangler@4 d1 time-travel restore melodify-data --timestamp=<เวลา RFC3339>` จด bookmark ที่คำสั่งแสดงไว้ ใช้ย้อนกลับได้
3. Render → Manual Deploy → Restart service เพื่อให้ API ทิ้งข้อมูลเก่าในเครื่องแล้วดึงชุดที่กู้มา
4. `/api/health` ต้องได้ `saved_data: ready` แล้วเปิดโปรเจกต์กับลิงก์แชร์ดู

ซ้อมในเครื่อง 2026-12-27: export แล้ว import ลงฐานข้อมูลเปล่าได้แถวและตารางครบ ส่วนการย้อนเวลาบนฐานข้อมูลจริงยังไม่เคยลอง

## ข้อมูลรั่ว หรือสงสัยว่ารั่ว
จดเวลาที่รู้เรื่องทันที กำหนด 72 ชั่วโมงนับจากตอนนั้น

1. **หยุดการรั่ว:** ย้อน deploy หรือกด Suspend ที่ Render
2. **เก็บหลักฐาน:** บันทึก log ของ Render และ Cloudflare ก่อนหมดอายุ และ export D1 ตามข้อ 1 ด้านบน
3. **เปลี่ยนรหัสที่อาจหลุด:** `MELODIFY_HMAC_SECRET` (ทุกคนต้องล็อกอินใหม่), `MELODIFY_STATE_SECRET`, `MELODIFY_EDGE_SECRET` สองตัวหลังตั้งใน Cloudflare ก่อน แล้ว Render
4. **ประเมิน:** ข้อมูลอะไร ของใคร กี่คน ผลเสียที่อาจเกิด
5. **แจ้ง สคส.** ภายใน 72 ชั่วโมง เว้นแต่ไม่มีความเสี่ยงต่อสิทธิของบุคคล (PDPA มาตรา 37(4)) ช่องทางล่าสุดดูที่ pdpc.or.th
6. **ถ้าความเสี่ยงสูง แจ้งผู้ใช้โดยไม่ชักช้า** บอกว่าเกิดอะไร ข้อมูลไหน เราทำอะไรแล้ว และผู้ใช้ควรทำอะไร
7. จดเหตุการณ์และการแก้ไว้นอก repo แม้ตัดสินว่าไม่ต้องแจ้ง เปิดเผยช่องโหว่หลังแก้ขึ้นเว็บจริงแล้วเท่านั้น
