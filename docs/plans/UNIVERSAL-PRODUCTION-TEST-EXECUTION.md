# Melodify — แผนทดสอบและส่งต่องานก่อนขึ้น Production

สถานะ 30 พฤศจิกายน 2026 · แผนพร้อมแบ่งงาน · ครอบคลุม Expo Android, iOS/iPadOS, Expo Web, เว็บ Vite และ Python Worker · รุ่นอ้างอิง `1c7210d` พร้อมงานในเครื่องที่ยังรอคัดเข้า commit

**เป้าหมาย** ให้เพื่อนติดตั้งหรือเปิดรุ่นทดลองได้ด้วยคำสั่งที่ยืนยันแล้วจากเครื่องใหม่ อัดหรือเลือกเสียง ถอดโน้ต ฝึก แก้ และกลับมาเปิดงานเดิมได้ หลักฐานสำหรับบอกว่า “พร้อมส่งให้เพื่อน” และ “พร้อมขึ้น production” อยู่คนละด่าน เพราะรุ่นทดลองอาจใช้ fixture และยังไม่เปิดทุกฟังก์ชัน

## จุดตั้งต้นที่พบใน repo

| ส่วน | มีอยู่แล้ว | ช่องว่างที่แผนนี้ปิด |
|---|---|---|
| Expo | SDK 58, RN 0.88, TypeScript strict, Expo Router, Jest Expo และ RNTL, build เว็บแบบ static | Native release builds, native Google sign-in จริง, flow ภายใต้การขาดเน็ตและสิทธิ์อุปกรณ์, ทดสอบสำคัญแยกแพลตฟอร์ม |
| เบราว์เซอร์ | Vite และ Expo มี Playwright คนละ config, Expo รัน Chromium ผ่าน dev server | รันกับ artifact จาก production build และ hosting rules จริง, WebKit/Firefox, viewport ขนาดเล็ก, a11y และ deep link จาก hard refresh |
| Worker | pytest ครอบคลุมคิว การเก็บข้อมูล สิทธิ์ แชร์ pipeline และชุดประเมินเสียง | ทำให้ทดสอบผ่าน API จริงกับแอปที่รันอยู่ คุม contract และคลิปอิสระสำหรับพิณ/กีตาร์ |
| CI และสถานะโค้ด | พบ `.github/workflows/checks.yml` ใน working tree ครอบคลุม lint, Jest, Chromium และ pytest | ตรวจว่าทุกไฟล์เข้ารุ่นที่จะส่ง จัด CI ข้ามแพลตฟอร์ม กำหนด baseline และรักษาหลักฐานต่อ SHA |
| มือถือและ release | iPad เปิดใน app config และโค้ดมีจุดแยกแพลตฟอร์ม | ต้องยืนยัน package ID, signing, EAS profile และ runtime policy ตั้งแต่ต้น รวมถึงมีเครื่องจริงสำหรับ audio และ OAuth |
| ชุดเสียง | มีเสียงพิณจริงและเทสต์คอร์ดสังเคราะห์ | หาคลิปกีตาร์จริงที่มีสิทธิ์ใช้ พร้อมเฉลยต่างแหล่งและตรวจการตั้งสาย/คาโป้ |

บน checkout ปัจจุบัน หน้าล็อกอิน native ยังแสดง “เชื่อมต่อบัญชีทดสอบ” เมื่อชี้ Worker จริง และเครื่อง Windows นี้พบ FFmpeg แต่คำสั่ง ADB, Java และ Maestro ยังไม่อยู่ใน PATH ให้ A03/D01/D02 ยืนยัน toolchain และตัวตนของ mobile build ก่อนเริ่มรัน native suites

ใช้ [แผนทดสอบเดิม](PRODUCTION-TEST-PLAN.md) เป็นรายการความเสี่ยงหลักและอ้าง TEST-ID เดิมเมื่อมี แผนนี้เพิ่มลำดับลงมือ เจ้าของใบงาน และด่านส่งต่องานจากเครื่องใหม่ สถานะในตารางเป็นหลักฐานจาก checkout ปัจจุบัน และต้องยืนยันจาก SHA ที่เลือกก่อนรวมงาน

## เฟสและด่านผ่าน

| เฟส | ใบงาน | ข้อกำหนดก่อนเริ่ม | หลักฐานจบเฟส |
|---|---|---|---|
| 0. ตั้ง baseline | A01–A06 | checkout ปัจจุบัน | รุ่นเป้าหมายและรายการไฟล์ที่ยังไม่ commit, toolchain, คำสั่งรัน, matrix, fixture, แผนบัญชีและเครื่องทดสอบ |
| 1. จับบั๊กจากโค้ดและ API | B01–B07 | สัญญา API จาก A04 และ fixture จาก A05 | เคสก่อน/หลังสำหรับบั๊กสำคัญ, เทสต์ข้อมูลเก่า, HTTP error/offline และ contract ระหว่าง Expo/Vite/Worker |
| 2. ทดสอบเว็บที่ build แล้ว | C01–C07 | รุ่น build และ contract เสถียร | browser matrix, hard refresh และ audio fixture จริง, การเข้าถึง, ผลวัดประสิทธิภาพ |
| 3. ทดสอบแอปบน OS จริง | D01–D07 | package ID/runner พร้อมและ artifact มีรหัสอ้างอิง | Maestro บน Android/iOS, เครื่องจริงอย่างน้อยแพลตฟอร์มละหนึ่งเครื่องที่ประกาศรองรับ และ Android สเปกต่ำหนึ่งเครื่อง |
| 4. ตรวจความแม่นและความเสถียร | E01–E05 | build ถูกล็อกและชุดเฉลยอิสระพร้อม | รายงานแยกเครื่องดนตรี, ผลซ้อมหลุดเน็ต/เครื่องช้า, mutation report และ regression ของ audio/timing |
| 5. ซ้อมส่งต่อและ release | F01–F04 | ผลเฟสก่อนครบตามขอบเขตรุ่น | ซ้อมแตก ZIP แล้วติดตั้งจากศูนย์, คู่มือและรุ่นทดลอง, monitoring/rollback checklist, บันทึก go/no-go |

เฟส 1–3 เดินขนานได้หลังสัญญา API ตกลงกัน Native build/signing เริ่มสำรวจพร้อมเฟส 0 ส่วนการวัด accuracy เริ่มจัดคลิปได้ทันทีแต่คำนวณคะแนนบนรุ่นที่ล็อกแล้ว

### ด่านส่งให้เพื่อน

- เลือกแพลตฟอร์มจากผลทดสอบจริง ระบุ build ID/URL และวิธีเริ่มที่ตรวจจากเครื่องสะอาดแล้ว เพื่อนทดลองด้วยบัญชีแยกและไฟล์ที่อนุญาตให้ใช้
- P0 ของแพลตฟอร์มที่จะให้ลองต้องผ่าน อย่างน้อยเปิดแอป เข้าสู่ระบบตามที่ประกาศ เลือกเสียง ส่งงาน เปิดผล ฝึก และเปิดงานซ้ำ หากใช้ demo ให้ติดป้ายและระบุว่าจะเห็นผลจำลอง
- ZIP ผ่านการแตกและรันจากโฟลเดอร์ใหม่ มีรายงานผลและรายการขอบเขตรุ่นทดลอง การให้เพื่อนใช้แอปใช้ artifact หรือ URL ที่ทดสอบแล้วตามแพลตฟอร์ม ส่วน ZIP ใช้พัฒนาและรันเทสต์ต่อ

### ด่าน production

- รัน critical flows บน release build ของ Android และ iOS พร้อม Expo Web จาก static export ที่เสิร์ฟผ่านกฎเส้นทางของ staging ทดสอบ Vite เพิ่มเมื่อมี URL หรือหน้าแชร์ Vite ในขอบเขต release
- ต้องมี OAuth จริงผ่านบัญชีทดสอบภายนอก MSU ในแต่ละแพลตฟอร์มที่อ้างว่ารองรับ เช็ก OAuth ยกเลิก, session หมดอายุ, Google popup, deep link กลับแอปและกลับร่างเดิม ถ้าแพลตฟอร์มยังเรียกบัญชีทดสอบ ให้ถือว่า native auth ยังไม่ผ่านด่านนี้
- P0 ต้องไม่มี test ค้าง, skip หรือ quarantine โดยไม่มีผลตรวจทดแทนและการตัดสินใจของผู้รับผิดชอบ release รายงาน flaky จากผลรันซ้ำ พร้อมจำนวนครั้งที่ใช้เป็นฐานและแยก first-attempt ออกจาก retry เป้าหมาย < 2% เมื่อข้อมูลเพียงพอ
- รัน coverage ตั้งต้นก่อน เสนอเป้า lines ≥ 85% และ branches ≥ 80% สำหรับโมดูลเสี่ยงที่ตกลงขอบเขต ได้แก่ auth/queue, consent/storage และ timing/notation ใช้ mutation score ≥ 70% เฉพาะขอบเขตที่ประกาศและรันซ้ำได้ รายงาน coverage รวมทั้งแอปคู่กัน
- ตรวจเสียงจริงบนชุด held-out ตาม release gate ของ repo พิณอย่างน้อย 4 คลิป/250 โน้ต กีตาร์ 2 คลิป/100 โน้ต ตรวจอีกครั้งจาก config ณ SHA ที่ส่ง ให้เก็บผล onset, pitch, H/P, คอร์ดและการจัดสายแยกหมวด รวมทั้งรายงาน slide/bend ที่รองรับการใส่เองแยกจากการตรวจจับอัตโนมัติ ผลสังเคราะห์เป็น regression evidence ของ pipeline
- บันทึกรุ่นแอป API model และ artifact hash เดียวกับผลเทส ปิด P0 เช่น งานหาย ถอดซ้ำ เปิดข้อมูลข้ามบัญชี และ crash ตอนเล่นเสียงก่อนปล่อย เก็บผลซ้อม rollback และ monitoring จาก staging

## ใบงาน 36 ชุดสำหรับ dispatch

หนึ่งใบงานต่อหนึ่งผู้รับผิดชอบ กำหนดพื้นที่เขียนก่อนเริ่ม ไฟล์กลางอย่าง workflow, config และ schema มีผู้รวมคนเดียวต่อเฟส รหัสในตารางใช้เป็น TEST-ID สำหรับรายการที่มีความเสี่ยงตรวจได้ หรือเป็นรหัสงานเตรียมสภาพแวดล้อมสำหรับใบงานโครงสร้างพื้นฐาน

| ID | งาน | พื้นที่และผลรับมอบ |
|---|---|---|
| A01 | ตรึงรุ่นที่จะทดสอบ | ตรวจ `git status` และสิ่งที่ repo ยังไม่ track, ใช้ SHA + manifest สำหรับงานท้องถิ่น, รัน baseline จาก checkout ใหม่ |
| A02 | ทำ inventory เทสต์และ CI | `docs/plans/` และรายงานจาก `.github/` ตรวจ entry points ของ app, web, worker และสถานะสคริปต์เดิม |
| A03 | ระบุเครื่องมือและ build targets | รายการ Node/npm, Python, FFmpeg, CPU/CUDA, Android SDK/JDK, package/bundle ID, macOS/Xcode/runner และสิทธิ์ลงนาม |
| A04 | ล็อก contract | FastAPI OpenAPI + ตัวอย่าง multipart/result, queue ID/job ID, capo/tuning, errors, cookie/ownership, หัวหน้ารวม contract คนเดียว |
| A05 | เตรียม fixtures กลาง | WAV, MP4, silent, corrupt, oversized boundary, ชื่อไทย/emoji, ท่อนช่วงกลางไฟล์, บัญชี A/B และข้อมูลเก่า พร้อม hash/สิทธิ์ |
| A06 | เตรียม test environments | loopback, staging HTTPS, browser cookie/origin, Android emulator/เครื่องจริงและ iOS, test data dir แยกจากข้อมูลส่วนตัว |
| B01 | Auth และ session | เข้าครั้งแรก/ซ้ำ, 401/หมดอายุ, sign-out, จำ 30 วัน, กลับจาก login โดยช่วงและ draft อยู่ |
| B02 | คิวและ retry | Worker ช้า/500/timeout/429, กดรัว, รีเฟรชหลังรับงาน ทวน queue/job ID และจำนวนงานที่สร้างจริง |
| B03 | ไฟล์ ไมค์ และ consent | file picker cancel/เสีย/ใหญ่, mic denied, ช่วงตัดตรง, consent เปลี่ยนเมื่อเปลี่ยนไฟล์ และผลการตั้งเก็บเสียง |
| B04 | Storage และ migrations | ร่างหลัง reload, ข้อมูลเก่า, blob หมดอายุ, storage เต็ม, restore/loss และการบันทึกสองหน้าต่าง |
| B05 | แผ่นโน้ตและการแก้ | H/P, Undo/Redo, ข้อมูลเสียงกับตำแหน่ง playhead, ลายพิณ, กีตาร์ capo/Drop D/Eb และตำแหน่งที่เล่นไม่ได้ |
| B06 | แชร์และแยกสิทธิ์ A/B | ผู้รับอ่านได้ตามสิทธิ์, revoke/copy, ไฟล์เสียงหมดอายุ, ห้ามข้อมูลบัญชี A ปรากฏในเซสชัน B |
| B07 | ตรวจคุณภาพเทสต์ | Jest baseline รายโมดูลและ platform projects ที่รองรับ, test ที่ล้มเมื่อเปลี่ยนพฤติกรรม, ตรวจ coverage/skip |
| C01 | Expo export และ routes | ตั้ง harness เปิด static build ด้วย routing แบบเดียวกับ hosting, reload/deep link ทุกเส้นทางสำคัญและ not-found |
| C02 | Playwright Expo matrix | Chromium, WebKit, Firefox ตามที่รองรับ ตรวจ login fixture, upload → เปิดผล → ฝึก → reload บนจอกว้าง/แคบพร้อม trace |
| C03 | เว็บ Vite และลิงก์แชร์ | guest เปิดได้จาก browser context ใหม่, notation และ capo ตรง, fresh load/revoke, regression ไม่บังด้วย service worker |
| C04 | Browser + Worker จริง | ใช้ HTTP และ datastore ทดสอบจริงกับคลิปที่รู้เฉลย ตรวจช่วงที่ Worker ได้จริงและผลผ่าน UI |
| C05 | การเข้าถึง | axe แบบอัตโนมัติ + keyboard, focus modal, screen reader ภาษาไทย, zoom/font scale, คุมแถบเครื่องมือและแท็บหกสาย |
| C06 | Visual layouts | screenshot เฉพาะหน้าที่มีความเสี่ยงที่ 320/375/768/1440 CSS px, คอม+แท็บเล็ต, ข้อความไทยยาวและ zoom |
| C07 | Performance เว็บ | Lighthouse CI, bundle gzip, cold/warm, performance trace สำหรับแผ่นยาว เสียงและ waveform, field CWV เมื่อมี staging/pilot traffic |
| D01 | Android artifact | build สำหรับ QA ที่ใช้ runtime ใกล้ release, เก็บ build ID และตรวจติดตั้งบน emulator กับอุปกรณ์ |
| D02 | iOS/iPadOS artifact | simulator build บน macOS/EAS ตามสิทธิ์, internal/store beta สำหรับเครื่องจริง ตรวจ signing กับรหัสแพ็กเกจ |
| D03 | Maestro critical | first launch, auth test flow, เลือก/อัดเสียง, ส่ง, เล่น, แก้และเปิดซ้ำ แยก flow Google จริงที่มีขั้นเลือกบัญชี |
| D04 | Android exploratory | Back, หมุนจอภายใต้ config ที่รองรับ, keyboard, lifecycle, permission, เน็ตหลุด, เครื่อง RAM ต่ำ |
| D05 | iOS/iPad exploratory | VoiceOver, safe area, keyboard, file picker, mic, audio interruption, Split View ตามที่รองรับ |
| D06 | Device acoustics | ทดสอบไมค์/หูฟัง/ลำโพง, BT latency, การเข้ามารบกวนจากแอปอื่น, จดเวลาตรงกับโน้ตและช่วงเสียง |
| D07 | Native CI | ให้ `critical` รันตาม PR/branch ที่กำหนด และ `regression` ตอน nightly เก็บ screenshot/trace/OS/build ID |
| E01 | จัดชุดเฉลยจริง | แยกคลิปต้นทางตามรอบบันทึกและเครื่องดนตรี, capo/tuning/case labels, ผู้ตรวจเฉลยอีกคน, hash manifest |
| E02 | Release accuracy | รัน Worker ด้วย CPU และเครื่องใช้งานจริงที่รองรับ ทดลอง clean/mix, คะแนน onset/pitch/chord/H/P, รายงานคลิปที่ล้ม |
| E03 | Native performance และ stability | debugger ปิด, cold start, FPS/CPU/RAM, long-session และ repeated audio seek บนเครื่องสเปกต่ำ |
| E04 | Mutation testing | Stryker กับโมดูล pure ที่เลือก เริ่มจากช่วงเสียง, timeline, chord fingering และ parser ที่ใช้จริง ตรวจ survivors และ equivalent mutants |
| E05 | ตรวจอิสระและซ้อมเสียหาย | ดู diff และ fail-before/pass-after, จำลอง worker restart/network loss, clean rebuild, ฟันธง P0 จากหลักฐาน |
| F01 | ทำแพ็กเกจย้ายเครื่อง | manifest, checksum, setup และ smoke commands ตรวจไฟล์ตกหล่น/ข้อมูลส่วนตัว แล้วแตกบนเครื่องสะอาด |
| F02 | เตรียมคู่มือเพื่อนทดสอบ | แนะนำวิธีใช้ preview 5–10 นาที, ฟอร์มบั๊กสั้น, ระบุเวอร์ชันและช่องทางแนบหลักฐานตามสิทธิ์ |
| F03 | Monitoring / rollback | ตั้ง checklist สำหรับ source maps, crash-free/error alerts, runtime/channel, flag ที่มีผลจริง และซ้อม rollback staging |
| F04 | ตรวจรับรุ่น | ทวนหลักฐานต่อ SHA/เครื่อง/แพลตฟอร์มและสิทธิ์คลิป, สรุป go/no-go สำหรับเพื่อนและ production แยกกัน |

### วิธีปล่อยงานเป็นชุด

เริ่มจาก A01–A03 แล้ว A04–A06 หลังจากนั้นเปิดงานคนละพื้นที่พร้อมกัน เช่น B01, B03, C01 ต่อด้วยชุด B02/B04/C03 และทยอยเปิด D01/D02 ตั้งแต่ runner พร้อม เลือกตาม dependency ในตาราง ทุกใบงานมีคิว `ready → running → ready-for-review → verified` และใช้ `blocked` เมื่อระบุ dependency พร้อมผู้รับผิดชอบได้

มี 36 ใบงานที่แบ่งให้หลายสิบ agent ได้ ใน session นี้รองรับ 4 ช่องรวมตัวประสานงาน จึงรันผู้ลงมือสูงสุด 3 ตัวต่อชุด ใช้ worktree คนละชุดเมื่อแตะหลายไฟล์ และให้ผู้ประสานงานรวมผลก่อนเปลี่ยน SHA อ้างอิง การเพิ่ม runner ภายนอกใช้เมื่อมีทรัพยากรและสิทธิ์พร้อม ผู้ตรวจต้องเป็นคนละตัวกับผู้เขียนสำหรับงาน P0 และ release gate

| ชุดที่ปล่อย | เปิดเมื่อ | วิธีแบ่งงาน |
|---|---|---|
| 1 | เริ่มงาน | A01 เก็บ SHA/สถานะไฟล์และ baseline commands, A02 ทำบัญชีเทสต์กับ CI, A03 ตรวจ runner และอุปกรณ์ ทั้งสามอ่าน repo ก่อนแก้ |
| 2 | A01–03 มีผล | A04 ล็อก API, A05 ทำ fixtures, A06 ตั้ง environment ให้ D01/D02 เริ่มได้เมื่อ A03/A06 พร้อม |
| 3 | A04 และ A05 พร้อม | B01–B06 แบ่งตาม auth, queue, media, storage, score, share C01 เริ่ม build harness ได้จาก A01/A03 และ C05/C06 เริ่มจาก C01 |
| 4 | C01 และ B01–B03 มี flow ผ่าน | C02/C03/C04 และ C07 รันตาม browser และเครื่องที่จอง ส่วน D03 รอ artifact D01/D02 ทีละแพลตฟอร์ม D04–D06 ทำ exploratory บน artifact เดียวกัน |
| 5 | รายงาน integration และ native รอบแรกพร้อม | B07/E04 ตรวจ coverage/mutation, E01/E02 ตรวจคลิปเฉลย, E03/E05 วัดเครื่องจริงและตรวจซ้ำ D07 รวม workflow หลังมีคำสั่ง native ที่รันได้ |
| 6 | รุ่นทดลองถูกล็อก | F01/F02 จัดแพ็กเกจและคู่มือ F03 ซ้อม monitoring/rollback F04 เป็นผู้ตรวจรับจากหลักฐานที่ได้ก่อนส่งเพื่อนและก่อนขึ้น production |

หากมี runner ภายนอกเพิ่ม ให้ขยายจำนวนงานที่อ่าน repo หรือทดสอบอิสระก่อน เช่น browser/device matrix จำกัดงานเขียนที่แตะ schema, workflow หรือ fixture registry กลางไว้ที่เจ้าของคนเดียว ชุดที่เริ่มวัดผลบนอุปกรณ์ต้องจอง emulator, พอร์ต และ data directory แยกกัน

ใบงานที่ส่งให้ทุกตัวต้องมี `ID, SHA, worktree, dependency, files owned, scenario, expected observable result, commands, artifact location, stop condition` ตัวอย่างที่พร้อมส่ง:

> B02 · ใช้ SHA ที่ A01 บันทึกและ contract A04 · เขียนเทสต์ที่ `app/tests/` และ `web/tests/expo/` ตามไฟล์ที่จองไว้ · ตัด network หลัง Worker รับงานแล้ว · เมื่อกลับมาให้ UI แสดงงานเดิมและตรวจจำนวน submit จากฝั่ง Worker · เก็บ trace ที่ปิดข้อมูลส่วนตัว พร้อมรายงาน fail-before/pass-after และระบุส่วนที่ใช้ fixture

ผู้เขียนเทสต์เลือก role/label และผลจาก UI ที่สังเกตได้ ใช้ selector ที่คงที่เฉพาะกรณีองค์ประกอบไม่มี semantic label แทน SDK ภายนอกในเทสต์อัตโนมัติได้ แต่ต้องมีผลจริงแยกสำหรับ Google, OS permissions และ Worker การเจอบั๊กจาก exploratory ให้บันทึกขั้นทำซ้ำ พร้อม screenshot/trace ที่ซ่อนข้อมูลส่วนตัวและผูกเทสต์กันย้อนกลับ หากจำเป็นต้องเปลี่ยน assertion ให้อธิบายว่า behavior เปลี่ยนตามข้อกำหนดไหน ห้ามแก้เพื่อให้ CI เขียว และให้คนตรวจเป็นผู้ตัดสิน release

## เครื่องมือและเกณฑ์วัด

- ด่าน PR ใช้ strict typecheck, lint, Jest/RNTL, Vitest และ pytest ที่มีอยู่ เพิ่ม Playwright smoke จาก artifact ที่ build แล้ว เทสต์ API เริ่มด้วย fixture ตรวจคำขอจริงที่ network boundary เพิ่ม MSW เมื่อทำให้ browser และ integration ใช้ contract เดียวกันได้โดยไม่ทำให้ test setup ซ้ำ รับรองแยกจาก staging Worker จริง
- ใช้ Playwright projects สำหรับ browser matrix และ Maestro สำหรับ native ตรวจ compatibility ของ suite แบบ universal ก่อนเปิดทุก target ตั้ง jobs แบบ nightly สำหรับ regression/ฟิกซ์เจอร์ยาว ส่วน flow การสมัครและ login ใช้บัญชีทดสอบจริงภายใต้สิทธิ์ของผู้ทดสอบ [Playwright projects](https://playwright.dev/docs/test-projects) · [Expo Maestro E2E](https://docs.expo.dev/eas/workflows/examples/e2e-tests/)
- Performance เริ่มเก็บ baseline บนเครื่องเดียวกันและโปรไฟล์เครือข่ายเดียวกัน วัด 5 รอบต่อกรณี cold/warm บันทึก median/p95 พร้อมข้อมูลดิบ สำหรับเว็บเป้า field p75 คือ LCP ≤ 2.5 s, INP ≤ 200 ms, CLS ≤ 0.1 แยกมือถือ/เดสก์ท็อป ตั้ง Lighthouse lab ≥ 90 และ accessibility ≥ 95 ในหน้าตัวแทนตามที่กำหนด วัด JS รวมของ initial route เป็น gzip ก่อนกำหนดด่าน 300 KB [Core Web Vitals](https://web.dev/articles/vitals)
- Native ตั้งเป้า ≥ 55 fps ตอนเลื่อนแผ่นโน้ตบน Android สเปกต่ำ และ cold start < 2 วินาทีบนรุ่นที่ใช้อ้างอิง วัด release build ก่อน ใช้ Flashlight เมื่อมี Android ที่คุมเงื่อนไขได้ และ Reassure เพื่อหาสาเหตุเมื่อสงสัยจำนวน render วัดแยกเวลาเปิดไฟล์ ตัดเสียง network คิว และ inference
- Mutation ใช้ Stryker กับ Jest หลัง flow หลักเขียว เลือกขอบเขตให้ชัดและรายงาน survivors ทีละพฤติกรรม CI ที่ไม่มีข้อมูลหรือ runner ต้องแสดงว่า “ยังไม่ยืนยัน” Agent triage อ่านรายงานแล้วร่าง regression หรือแนวทางแก้ ให้ผู้ตรวจยืนยันก่อนรวม [Stryker Jest runner](https://stryker-mutator.io/docs/stryker-js/jest-runner/)
- ตั้งเกณฑ์ pilot crash-free users ≥ 99.5% เมื่อข้อมูลเพียงพอ กำหนดจำนวน session ขั้นต่ำกับเจ้าของ release และทบทวน incidents รายกรณีเมื่อกลุ่มเล็ก ซ้อมถอนรุ่นเว็บและ OTA ใน staging โดยบันทึก runtime, channel และ artifact ที่ใช้กู้คืนจริง ตรวจ Android APK สำหรับ internal และ iOS Simulator/เครื่องจริงเป็นคนละ artifact [Expo internal distribution](https://docs.expo.dev/build/internal-distribution/) · [Expo Update deployment](https://docs.expo.dev/eas-update/deployment/)

## สัญญาการย้ายโปรเจกต์

1. เลือก SHA ที่เป็นแหล่งจริง ซิงก์งานที่จำเป็นจาก working tree เข้า branch ตรวจแล้วก่อนสร้างไฟล์ส่งต่อ จัด ZIP ให้รักษารากเดียวกันของ `app/`, `web/`, `worker/`, `profiles/`, `docs/`, fixture ที่ได้รับสิทธิ์ และไฟล์ workflow/config ที่ใช้จริง โดยเฉพาะ Metro ใช้ตำแหน่งของ `profiles/`
2. เก็บ lockfile, package scripts, `pyproject.toml`, วิธีติดตั้ง Python dependencies ที่ทำซ้ำได้, ตัวอย่าง env, schema/config, asset จำเป็น และรายการดาวน์โหลด model พร้อมรุ่น/hash ตามที่มีสิทธิ์แจก USB/ZIP เป็นสำเนา source ถ้าต้องการ history ให้ใช้ repo หรือ Git bundle แยก ไม่พึ่งโฟลเดอร์ `.git` เดิมที่เปิดจากเครื่องอื่น
3. สร้างจากรายการไฟล์ใน SHA หรือ allowlist ที่ตรวจแล้ว เก็บ secret และข้อมูลผู้ใช้นอก ZIP รวมถึง `.env` จริง, signing keys, cache, DB/upload ของ Worker, โฟลเดอร์ `node_modules`, `.venv` และไฟล์คลิปส่วนตัว ตรวจไฟล์ชื่อซ้ำ ขนาด และ path แบบ Windows รวมทั้งลองแตกใน path ที่มีช่องว่าง
4. คู่มือเครื่องปลายทางให้ pin รุ่น Node/npm, Python, FFmpeg และลำดับติดตั้ง รัน `npm ci` ใน `app/` และ `web/` สร้าง Python venv ใหม่แล้วติดตั้ง Worker ตามเอกสาร รัน smoke ผ่าน CPU ก่อน GPU จัดพอร์ต Worker/Expo/Vite, staging URL และ CORS จาก config ของเครื่องใหม่ อธิบายว่า OAuth origin/redirect ที่ใช้จริงต้องได้รับการตั้งค่าของโปรเจกต์ทดสอบ
5. คนที่สองแตก ZIP ใน working directory ใหม่และรัน typecheck, lint, Jest, Vite build, Expo export, Playwright smoke, Worker health/pytest และทดสอบคลิปอ้างอิงอย่างน้อยหนึ่งชุด บันทึกผล SHA, SHA-256 ของ ZIP, OS/tool versions และคำสั่งที่ใช้ รายงานทดสอบเครื่องจริงและใบงานที่เหลือแนบไปด้วย

รูปแบบบันทึกหลักฐานต่อหนึ่งเคสใช้ `TEST-ID | SHA | app/worker/model versions | OS/browser/device | fixture hash | real/fixture boundary | command | exit code | artifact | ข้อจำกัด` เคส 4xx, 5xx, timeout, offline, ผิด permission และ schema เสียให้ทดสอบด้วยข้อมูลทดลอง เก็บหลักฐานเป็นข้อมูลที่เพื่อนหรือผู้ตรวจเปิดได้โดยไม่ต้องเข้าถึงรหัสลับหรือบัญชีของเจ้าของโปรเจกต์

## คำสั่งที่ใช้ตรวจตั้งต้น

รันแยกตาม working directory และบันทึก exit code ของแต่ละคำสั่ง หยุด lane เมื่อคำสั่งสำคัญล้ม

| Working directory | คำสั่งใน repo |
|---|---|
| `app/` | `npm ci` → `npm run lint` → `npx --no-install tsc --noEmit` → `npm test` → `npx expo export --platform web` |
| `web/` | `npm ci` → `npm test` → `npm run build` → ติดตั้ง browser ตาม Playwright config → `npm run test:e2e` และ `npm run test:e2e:expo` |
| `worker/` | สร้าง venv และติดตั้งตาม [SETUP](../SETUP.md) → `python -m pytest -q` → เปิด real audio lane ตามเงื่อนไขใน `tests/test_real_audio_smoke.py` |
| `worker/` · ความแม่น | `python ../eval/run.py --system melodify --split test --instrument phin --release-gate --no-history` แล้วรันซ้ำสำหรับ `guitar` เมื่อชุด held-out ครบ ดูวิธีเตรียมข้อมูลใน [eval README](../../eval/README.md) |

CI ที่พบ pin Node 22 และ Python 3.11 ส่วนเครื่องตรวจแผนใช้ Node 26.13.1 และ Python 3.11.9 ให้ A01/A03 ทดสอบรุ่น Node ที่ CI ใช้จากเครื่องสะอาดก่อนเขียนว่าเป็นรุ่นที่นำไปติดตั้งได้ Worker ต้องตรวจการติดตั้ง Basic Pitch และ FFmpeg แยก เพราะชุดเทสต์บางส่วนมีเงื่อนไข skip ถ้า runtime ขาด

### ผลตรวจ baseline ในเครื่องนี้

| ตรวจเมื่อ 30 พฤศจิกายน 2026 | สถานะ | ขอบเขตหลักฐาน |
|---|---|---|
| Expo typecheck, lint, Jest | ผ่าน · Jest 29 เคส | Working tree ปัจจุบันบน Windows |
| Vite unit และ build | ผ่าน · Vitest 131 เคส | ทดสอบโค้ดและ build Vite ในเครื่อง |
| Expo Playwright | ผ่าน 5 เคส | Chromium, Expo dev server, OAuth fixture รวมถึงเปิดตัวอย่างและคืนร่าง |
| Worker pytest | ผ่าน 159 เคส · skip 1 | ของจริงและ fixture ตามที่ suite ระบุ โดย real-audio smoke เป็น lane opt-in |
| Native Android/iOS release, multi-browser production export, accuracy held-out และ ZIP round-trip | ยังไม่ยืนยันในรอบนี้ | เป็นเกณฑ์รับมอบเฟส C–F |

ตัวเลขนี้อ้างถึง working tree ตอนทำแผน ใช้ A01 เก็บผลซ้ำจาก branch หรือ SHA ที่แพ็กได้ก่อนส่งให้เพื่อน
