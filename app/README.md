# Melodify Android app

Melodify runs on Android and has an Expo Web build for browsers.

## Run locally

From this directory:

```bash
npm ci
npm run android -- --device
```

For web-based Playwright checks, start Expo web with `npm run web`.

On Windows, the native build uses CMake 3.31.6 from the Android SDK and
requires Windows long paths to be enabled.

For a USB-connected phone using `EXPO_PUBLIC_MELODIFY_API_BASE=http://localhost:8000`,
start the local Python API with option 5 in `start-melodify.bat`, then run
`adb reverse tcp:8000 tcp:8000` on the PC. This supports testing the public library.
Google sign-in and authenticated Android requests need an HTTPS API URL.

## Build an installable Android APK

1. Configure the public API base URL and Google Sign-In client ID in the Expo
   build environment. These are public client settings; never put server secrets
   in the app bundle.
2. Sign in to Expo with `npx eas-cli@latest login`.
3. Link this app to an Expo project with `npx eas-cli@latest build:configure`
   if it has not been linked yet.
4. Build an APK for a phone or emulator:

   ```bash
   npx eas-cli@latest build --platform android --profile preview
   ```

5. Install the APK and check Google sign-in, audio selection/recording,
   transcription, practice, and community flows against a reachable API.

The `development` profile builds an internal development APK. The `production`
profile builds an Android App Bundle for Google Play distribution.
