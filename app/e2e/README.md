# Android-sized Playwright smoke checks

Run `npm run test:e2e:mobile` from `app/`.

The Playwright project uses touch-enabled Chromium at a 412 × 915 phone viewport against Expo Web. It covers responsive rendering, the home actions, the community library’s sample state, and navigation into the practice screen. Community API requests are stubbed, so these tests need no account or server credentials.

This is a browser viewport simulation. It does not run the Android native binary, exercise Google native sign-in, microphone permission prompts, Android file pickers, or device audio playback. Those require installing an Android development/preview build on an emulator or phone and following the Android manual smoke checklist.
