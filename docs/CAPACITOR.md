# Capacitor mobile wrapper (scaffold)

> **Retired.** The web UI in `web/` and the `mobile/` folder this describes no longer exist. Android is built from `app/`: see [app/README.md](../app/README.md).

This is a configuration stub only. No Capacitor packages or native Android/iOS projects are installed/generated yet, and no native build has been verified. The web app stays in `web/`; Capacitor copies its built static bundle into platform projects from `web/dist`.

## Build and sync

1. From `web/`, configure the production API origin and OAuth client in the local `.env`. For an installed app, `VITE_MELODIFY_API_BASE` must be the absolute HTTPS API origin; relative `/api` requests would go to the WebView's local origin. Rebuild whenever these public build-time values change.
2. Build the web app: `npm run build` (from `web/`). Confirm `web/dist/index.html` exists.
3. From `mobile/`, install the Capacitor runtime, CLI, and platforms (first-time setup):

   ```sh
   npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
   npx cap add android
   npx cap add ios
   ```

   This will create native project folders and a local package/lock file. Review and commit those intentionally; they are not included in this scaffold.
4. After each web build, from `mobile/` run `npx cap sync`, then open/run with Android Studio or Xcode (`npx cap open android` / `npx cap open ios`).

`appId` is a provisional identifier. Replace `com.example.melodify` with an owned reverse-domain application ID before creating platform projects; changing it later changes the native app identity.

### Runtime configuration (`config.json`)

- **Hosted web (`web/dist/config.json`):** `web/public/config.json` is copied to `web/dist/config.json` during `npm run build` and loaded at runtime. You can update `apiBase` (e.g., when a Tailscale Funnel or staging worker URL changes), `googleClientId`, or `feedbackUrl` directly in `web/dist/config.json` without rebuilding the JS bundle.
- **Capacitor mobile builds:** Native apps copy static assets from `web/dist/` during `npx cap sync`. Update `web/public/config.json` (or `web/dist/config.json`) **before** running `npm run build` and `npx cap sync` so the new API origin is bundled into the Android/iOS project.

## Platform requirements

- **Android:** Capacitor 8 supports Android API 24+ and requires Android Studio with Android SDK/build tools; use a current Android System WebView/Chrome. See [Capacitor Android setup](https://capacitorjs.com/docs/android).
- **iOS:** Capacitor 8 supports iOS 15+ and requires macOS with Xcode 26+ and CocoaPods. Windows can build/test Android but cannot create or run the iOS app locally. See [Capacitor iOS setup](https://capacitorjs.com/docs/ios).
- The current Capacitor docs are v8. Check its [environment setup](https://capacitorjs.com/docs/getting-started) and version compatibility before installing; native tool requirements move over time.

## Integration risks to resolve on real devices

- **API and origins:** The web build emits `_headers` for hosted static deployments, but those headers are not applied to files loaded from a native bundle. Configure the API's CORS allowlist for the Capacitor origins actually used by iOS and Android, and verify CSP, HTTPS, and preflight behavior on device. Never ship an HTTP API endpoint or production cleartext traffic.
- **Google sign-in:** The current web client uses Google Identity Services in a browser page. An embedded WebView may not support the same Google sign-in UX/policy as Safari/Chrome. Test the exact production OAuth client and allowed origins on each platform. If it fails or is blocked, implement a native Google sign-in flow and securely pass/verify the resulting ID token with the existing API; do not embed a client secret. Account for app links/deep links if the native flow returns through a callback.
- **External URLs:** Do not set `server.url` or broadly allow external navigation for production; those are development/live-reload settings. Test feedback links, Google auth, and shared links, ensuring external sites open in the system browser where appropriate. Configure verified app/universal links separately if links should reopen the app.
- **Device features:** Validate file selection, microphone permission/recording, audio decoding/playback, large uploads, backgrounding, and PDF/Word/text export on physical devices. Browser file inputs, `getUserMedia`, downloads, and print dialogs can behave differently in WKWebView and Android WebView. Add native plugins only for gaps demonstrated by these checks.
- **Service worker/PWA:** The site registers a service worker and has a precache path. Verify its scope/cache behavior against Capacitor's local WebView origin and update lifecycle; don't assume hosted PWA caching implies native bundle updates.
- **Release readiness:** Verify sign-in and API calls, rotation/safe areas, low-memory behavior, no-network errors, accessibility, privacy disclosures, and store signing/review on real devices. This scaffold does not establish that the app is store-ready or runnable.

## ตารางทดสอบเครื่องจริง Android / iOS (Real-Device Verification Matrix)

ใช้ตารางนี้ตรวจเช็กบนเครื่องจริง (Android และ iOS) ก่อนเปิดทดลองใช้หรือส่งขึ้น Store:

| # | หัวข้อ (Test Area) | สิ่งที่ต้องทดสอบบนเครื่องจริง (What to Verify) | Android | iOS | หมายเหตุ / เกณฑ์ผ่าน (Pass Criteria) |
|---|---|---|---|---|---|
| 1 | **App install / home icon / launch splash** (ติดตั้งแอป / ไอคอน / หน้าเริ่มต้น) | ติดตั้งจาก Android Studio / Xcode หรือ PWA Add to Home Screen, ตรวจไอคอนบนหน้าหลักและหน้า splash ตอนเปิดแอป | ☐ | ☐ | ไอคอนคมชัด ไม่ตัดขอบ, splash ไม่ค้าง, เปิดเข้าหน้าแอปได้ปกติ |
| 2 | **Google Sign-In (`msu.ac.th`) + token expiry + sign-out** (เข้าสู่ระบบ + โทเคนหมดอายุ + ออกจากระบบ) | ล็อกอินด้วยบัญชี `@msu.ac.th` (และทดสอบบัญชีโดเมนอื่นถูกปฏิเสธ), ทดสอบเมื่อ token หมดอายุ (401 -> แจ้งให้ลงชื่อเข้าใช้ใหม่) และกด Sign-out | ☐ | ☐ | ได้ ID token ถูกต้อง, API ยอมรับ, ออกจากระบบแล้วล้างสถานะผู้ใช้และประวัติได้ครบ |
| 3 | **File picker (mp3/m4a/wav/mp4) & waveform trim** (เลือกไฟล์เสียงและเลือกช่วง) | เลือกไฟล์ `.mp3`, `.m4a`, `.wav`, `.mp4` จากตัวเลือกไฟล์ของเครื่อง และลากเลือกช่วงบน waveform ยาวได้ถึง 10 นาที (ค่าเริ่มต้นทั้งเพลง) | ☐ | ☐ | เปิดอ่านไฟล์และถอดรูปคลื่นเสียงได้ทุกสกุล, ช่วงที่ส่งตรงกับที่เลือก และเพลงยาวกว่า 10 นาทีถูกตัดที่ 10 นาที |
| 4 | **Microphone recording (`getUserMedia`, permission grant/denial)** (อัดเสียงไมโครโฟน + สิทธิ์) | กดอนุญาตไมโครโฟนเพื่ออัดเสียงพิณสด และทดสอบกรณีผู้ใช้กดปฏิเสธสิทธิ์ (deny) | ☐ | ☐ | อัดแล้วเล่นทวน/ส่งถอดโน้ตได้, เมื่อปฏิเสธสิทธิ์ต้องแสดงข้อความแนะนำวิธีเปิดสิทธิ์ชัดเจน ไม่ค้าง |
| 5 | **Queue progress + slow-down (`0.5×–1.25×` preserving pitch) + finger loop drag + note highlight** (คิว + ปรับความเร็ว + ลูป + ไฮไลต์โน้ต) | ส่งงานและดูสถานะคิวแบบ real-time, ปรับความเร็ว `0.5×–1.25×` โดยระดับเสียงไม่เพี้ยน, ใช้นิ้วลากช่วงลูปซ้ำ และตรวจไฮไลต์โน้ตตามจังหวะเล่น | ☐ | ☐ | คิวอัปเดตจนเสร็จ, เสียงไม่เปลี่ยนคีย์เมื่อปรับสปีด, ลากนิ้วบนจอสัมผัสลื่น, โน้ตไฮไลต์ตรงเสียง |
| 6 | **Projects (multi-section save/reopen/reorder + expired audio badge)** (โปรเจกต์หลายท่อน + เสียงหมดอายุ) | บันทึกโปรเจกต์ที่มีหลายท่อน, ปิดแล้วเปิดซ้ำ, สลับลำดับท่อน, และตรวจการแสดงป้ายเมื่อไฟล์เสียงหมดอายุตาม retention | ☐ | ☐ | โครงสร้างท่อนและโน้ตอยู่ครบหลังเปิดซ้ำ, สลับลำดับแล้วเล่นต่อเนื่องถูก, ป้ายเสียงหมดอายุแสดงชัด |
| 7 | **Share link (open guest without login, copy link, copy-to-account with audio, revoke)** (ลิงก์แชร์) | สร้างลิงก์แชร์, คัดลอกลิงก์ไปเปิดในโหมด guest (ไม่ต้องล็อกอิน), ทดสอบคัดลอกเข้าบัญชีพร้อมเสียง และกดยกเลิกลิงก์ (revoke) | ☐ | ☐ | Guest เปิดดูผลและฟังเสียงได้, copy-to-account คัดลอกงาน+เสียงเข้าบัญชีใหม่ได้, revoke แล้วลิงก์เข้าไม่ได้ทันที |
| 8 | **Offline queue (submit offline / server down -> auto-send on reconnect)** (คิวออฟไลน์) | ปิดเน็ตหรือจำลองเซิร์ฟเวอร์หยุดทำงานแล้วกดส่งงาน จากนั้นเปิดเน็ต/เซิร์ฟเวอร์กลับมา | ☐ | ☐ | งานถูกเก็บเข้าคิวออฟไลน์พร้อมแจ้งเตือนชัดเจน และส่งเข้าเซิร์ฟเวอร์อัตโนมัติเมื่อเชื่อมต่อได้ |
| 9 | **Export (PDF/print, Word `.docx`, `.txt`, correction JSON)** (ส่งออกไฟล์) | ทดสอบส่งออกทุกแบบ: พิมพ์/PDF, `.docx`, `.txt`, และ correction JSON | ☐ | ☐ | บันทึก/แชร์ไฟล์ออกนอกแอปได้ครบ, ภาษาไทยและสัญลักษณ์โน้ตไม่เพี้ยน |
| 10 | **Safe-area (notch / home indicator), rotation, dark/light theme, screen reader (TalkBack / VoiceOver)** (หน้าจอและการเข้าถึง) | ตรวจขอบจอรอยบาก/แถบ home ด้านล่าง, หมุนจอแนวตั้ง-แนวนอน, สลับธีมมืด/สว่าง, และทดลองใช้งานด้วย TalkBack (Android) / VoiceOver (iOS) | ☐ | ☐ | ปุ่มไม่ถูก notch/home bar บัง, layout ไม่พังเมื่อหมุนจอ, อ่านคอนทราสต์ชัด, TalkBack/VoiceOver อ่านปุ่มสำคัญครบ |

## References

- [Installing Capacitor into an existing web app](https://capacitorjs.com/docs/getting-started)
- [Capacitor configuration](https://capacitorjs.com/docs/config)
- [Capacitor Android](https://capacitorjs.com/docs/android)
- [Capacitor iOS](https://capacitorjs.com/docs/ios)
