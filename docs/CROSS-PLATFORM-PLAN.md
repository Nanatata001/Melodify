# Melodify Android app and pilot plan

สถานะ: เปลี่ยนเป้าหมายเป็น Expo React Native บน Android เท่านั้น (2026-12-02) ไม่ทำ iOS ในรอบนี้ และไม่ใช้เว็บ/PWA เป็นผลิตภัณฑ์หลัก การมี Expo web สำหรับ tooling หรือ Playwright ไม่ถือว่าแทนการทดสอบแอป Android native

## เป้าหมายผลิตภัณฑ์

- ผู้เล่นเลือกไฟล์หรืออัดเสียง จัดเพลงเป็นท่อนที่ตั้งชื่อเองได้ และเลือกช่วงถอดได้ถึงเพดานที่เซิร์ฟเวอร์ตั้งไว้
- ฟังช้าลงโดยรักษาคีย์ เลือกช่วงสั้นจากโน้ตเพื่อวนซ้ำ ดูโน้ตไฮไลต์ตามเสียง แล้วไปฝึกท่อนถัดไป
- แก้ เพิ่ม ลบ เลื่อนเวลา หรือเขียนโน้ตเองได้ และตรวจสิ่งที่ AI ไม่มั่นใจ
- เก็บชื่อท่อน โน้ตที่แก้ ความเร็วและช่วงวนในโปรเจกต์ พร้อมแสดงชัดเมื่อเสียงต้นฉบับไม่ได้ถูกเก็บหรือหมดอายุ
- Private, แชร์ลิงก์แบบ unlisted, และเผยแพร่ public เป็นคนละระดับ ผู้ชม public ดูโน้ต/แท็บและฝึกต่อได้โดยไม่เห็นไฟล์เสียงหรือข้อมูลบัญชี
- ผู้ใช้ทั่วไปที่ล็อกอินและยืนยันสิทธิ์เผยแพร่ได้ กดใจและส่งข้อเสนอแก้โน้ตแบบอ้างตำแหน่งได้ เจ้าของเป็นผู้ตัดสินใจรับหรือปฏิเสธ
- แรงก์เป็นสัญญาณการมีส่วนร่วมในชุมชน ไม่ใช่ตรารับรองความถูกต้องหรือสถานะครู
- ช่อง YouTube ตรวจรูปแบบลิงก์และแนะนำไฟล์/อัดเสียงแทนเท่านั้น ไม่ดาวน์โหลดหรือแยกเสียงจากคลิป

## ขอบเขตแพลตฟอร์มและเครื่องมือ

- แอปผู้ใช้: Expo/React Native, Android เท่านั้นในรอบนี้
- API และ pipeline เสียง: Python/FastAPI ที่มีอยู่
- การทดสอบ UI ซ้ำได้: Playwright ที่ viewport มือถือสำหรับหน้า Expo web ที่เกี่ยวข้อง
- การตรวจ native: Android APK บนอุปกรณ์จริง และ emulator ถ้ามี
- Playwright ไม่ตรวจ native permission, audio focus, Google Sign-In native SDK หรือ performance ของ Android จริง จึงต้องทำ device pass แยก

## สถานะการทำงาน

### มีโค้ดในเครื่องแล้ว แต่ยังไม่ผ่าน release gate

1. โปรเจกต์/ท่อน, แก้โน้ต, หน้าฝึก, ลดความเร็ว, ไฮไลต์, loop และการเลือกช่วงฝึกจากโน้ต
2. Private/unlisted sharing และ public note-only community library
3. ค้นหา public, like, note-specific suggestion, owner review, revision snapshot และ contribution rank
4. หน้าตรวจรูปแบบ YouTube พร้อมทางเลือกไฟล์/อัดเสียง โดยไม่ดึงเสียงจากลิงก์
5. Backend checks สำหรับ consent, ownership, retention, queue และ authentication ที่มีอยู่ในโครงการ

### งานก่อน pilot Android

1. ตั้งค่า OAuth Android/Web client, API audience, origin และนโยบายโดเมนบัญชีให้ตรงกัน
2. สร้าง Android installable build พร้อมคำสั่ง build/install ที่ทำซ้ำได้ ไม่เก็บ signing secret ใน repo
3. รันทดสอบ lint/typecheck/unit test และเพิ่ม regression coverage ให้ community endpoints และหน้าชุมชนใหม่
4. ใช้ Playwright ตรวจหน้าจอ Expo web ใน viewport โทรศัพท์สำหรับ navigation, practice controls และ public community states
5. ติดตั้ง build บน Android จริง ตรวจ login, file/mic permissions, upload/transcription, editing, playback, practice loop, deep links, restart และ network errors
6. ทดลองสองบัญชีใน staging: A publish, B anonymous view / signed-in like / suggest, A accept/reject/unpublish, ตรวจสิทธิ์และข้อมูล public
7. ตรวจ TalkBack, font scaling, contrast, touch target, keyboard overlap, back gesture และ layout มือถือหลายขนาด
8. ตรวจ durable storage/backup/restore สำหรับ community database และทดสอบ retention/deletion ของ job/audio/backups/logs
9. ทำ held-out accuracy evaluation ให้ครบก่อนกล่าวอ้างผ่านเกณฑ์ 85%
10. กำหนด rate limit, วิธีแจ้งปัญหา/รายงาน และขั้นตอนรับมือเนื้อหาไม่เหมาะสมก่อนเปิด public กว้าง ๆ

## หลักการตรวจรับ

- บันทึกโปรเจกต์สองท่อน ปิด/เปิดแอปแล้วได้โน้ต ความเร็วและช่วงวนเดิม; แยกเสียงหมดอายุให้ชัด
- จาก Android จริง เลือกเสียง/อัดเสียง ถอด แก้ และกลับมาฝึกได้; permission denial และ network failure มีทางแก้ที่เข้าใจได้
- ฝึกด้วยการแตะโน้ตเริ่ม/จบ ลดความเร็วโดยไม่เปลี่ยนคีย์ วนช่วง ดู playhead และเลื่อนไปช่วงหรือท่อนถัดไปได้
- ผู้ใช้ A เผยแพร่โน้ตที่มีสิทธิ์; B เปิดดูโดยไม่ล็อกอิน กดใจ/ส่งข้อเสนอเมื่อล็อกอินได้; ข้อเสนอไม่แก้ public ก่อน A รับ
- การยอมรับข้อเสนอสร้าง revision และเพิ่ม rank ของผู้เสนอ; rank ไม่สื่อว่าเพลงได้รับการรับรอง
- ถอน public/unlisted แล้วเปิดต่อไม่ได้ตามสิทธิ์ที่กำหนด; บัญชี B ไม่อ่าน/แก้ข้อมูล private ของ A ได้
- Public payload ไม่มีอีเมล เสียงต้นฉบับ หรือ path ภายในเซิร์ฟเวอร์
- Playwright viewport checks ผ่าน และบันทึก Android device checks แยกกัน; ผลของอย่างหนึ่งใช้แทนอีกอย่างไม่ได้
- คะแนน 84.3% เป็น dev F1; ยังไม่สรุปว่าเป้าหมาย 85% ผ่านจนกว่าชุด held-out อิสระจะครบ

## นอกขอบเขตตอนนี้

- iOS, App Store/TestFlight, และ web/PWA release
- ถอดเสียงจาก YouTube โดยตรงหรือดึงเสียงจาก URL ที่ไม่มีสิทธิ์ใช้
- คอมเมนต์อิสระ, ระบบรับรองครู/ผู้เชี่ยวชาญ, และ moderation เต็มรูปแบบ
- ถอดทั้งเพลงแบบไม่มีเพดานหรือแบ่งท่อนอัตโนมัติ

## เอกสารอ้างอิง

- ข้อกำหนด UX: [UX-REQUIREMENTS.md](UX-REQUIREMENTS.md)
- release gates และ evidence checklist: [RELEASE-REQUIREMENTS.md](RELEASE-REQUIREMENTS.md)
- คู่มือเริ่มเซิร์ฟเวอร์: [SETUP.md](SETUP.md)
