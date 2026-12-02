@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"
title Melodify - Android app

:menu
cls
echo ========================================
echo       MELODIFY - REACT NATIVE APP
echo ========================================
echo 1. Build and run on Android phone / emulator
echo 2. Open Expo Web in the browser
echo 3. Run Playwright mobile viewport checks
echo 4. Build Android APK (EAS preview)
echo 5. Start local Python API for the Expo app
echo 0. Exit
echo.
echo Requirements: Node.js/npm and dependencies in app\node_modules.
echo Android local run: Android Studio/SDK, JDK, ADB, and an authorized device or emulator.
echo APK build: Expo account login, linked Expo project, and app build env.
echo Web/Playwright: Chromium installed for the first test run.
echo.
choice /c 123450 /n /m "Select an option: "
if errorlevel 6 goto :eof
if errorlevel 5 goto api
if errorlevel 4 goto apk
if errorlevel 3 goto playwright
if errorlevel 2 goto web
if errorlevel 1 goto android
goto menu

:android
call :check_app_deps
if errorlevel 1 goto menu
if not defined JAVA_HOME if exist "%ProgramFiles%\Android\Android Studio\jbr\bin\java.exe" (
  set "JAVA_HOME=%ProgramFiles%\Android\Android Studio\jbr"
  set "PATH=%ProgramFiles%\Android\Android Studio\jbr\bin;%PATH%"
  echo Using Android Studio JBR for this launcher session.
)
if not defined ANDROID_HOME if defined ANDROID_SDK_ROOT set "ANDROID_HOME=%ANDROID_SDK_ROOT%"
if not defined ANDROID_HOME if exist "%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe" (
  set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
  echo Using Android SDK for this launcher session.
)
if not defined ANDROID_SDK_ROOT if defined ANDROID_HOME set "ANDROID_SDK_ROOT=%ANDROID_HOME%"
if defined ANDROID_HOME set "PATH=%ANDROID_HOME%\platform-tools;%ANDROID_HOME%\emulator;%PATH%"
if not defined JAVA_HOME (
  echo.
  echo [Prerequisite missing] JAVA_HOME is not set and Android Studio JBR was not found.
  echo Install Android Studio with its bundled JBR, or set JAVA_HOME for your user.
  pause
  goto menu
)
if not exist "%JAVA_HOME%\bin\java.exe" (
  echo.
  echo [Prerequisite missing] JAVA_HOME does not contain bin\java.exe: "%JAVA_HOME%"
  echo Set JAVA_HOME to an installed JDK, or install Android Studio with its bundled JBR.
  pause
  goto menu
)
if not defined ANDROID_HOME (
  echo.
  echo [Prerequisite missing] ANDROID_HOME is not set and the default Android SDK was not found.
  echo Install Android Studio and its Android SDK, or set ANDROID_HOME for your user.
  pause
  goto menu
)
if not exist "%ANDROID_HOME%\platform-tools\adb.exe" (
  echo.
  echo [Prerequisite missing] Android SDK platform-tools were not found under "%ANDROID_HOME%".
  echo Install Android SDK Platform-Tools, or set ANDROID_HOME to the installed SDK folder.
  pause
  goto menu
)
where adb >nul 2>nul
if errorlevel 1 (
  echo.
  echo [Prerequisite missing] Android SDK platform-tools (adb) is not in PATH.
  echo Install Android Studio/platform-tools, or add the Android SDK platform-tools folder to PATH.
  pause
  goto menu
)
echo.
echo Building the native Android development app and opening the connected device/emulator...
echo The first native build can take several minutes.
pushd app
call npm run android -- --device
popd
pause
goto menu

:web
call :check_app_deps
if errorlevel 1 goto menu
echo.
echo Starting the React Native app through Expo web for preview and Playwright...
pushd app
call npm run web
popd
pause
goto menu

:playwright
call :check_app_deps
if errorlevel 1 goto menu
if not exist "app\playwright.config.ts" (
  echo.
  echo [Prerequisite missing] app\playwright.config.ts was not found.
  echo Install/configure the app Playwright checks before selecting this option.
  pause
  goto menu
)
echo.
echo Running the Android-sized mobile viewport project in Playwright...
pushd app
call npm run test:e2e:mobile
popd
pause
goto menu

:apk
call :check_app_deps
if errorlevel 1 goto menu
if not exist "app\eas.json" (
  echo.
  echo [Prerequisite missing] app\eas.json was not found.
  pause
  goto menu
)
echo.
echo Building an Android APK with the EAS preview profile.
echo This needs an Expo login, linked Expo project, network access,
echo and EXPO_PUBLIC API/Google client settings configured in EAS.
echo.
pushd app
call npx eas-cli@latest build --platform android --profile preview
popd
pause
goto menu

:api
echo.
echo Starting the Melodify API at http://127.0.0.1:8000/api/health
if not exist "worker\.venv\Scripts\python.exe" (
  echo [Prerequisite missing] worker\.venv\Scripts\python.exe
  echo See docs\SETUP.md to install the Python API environment.
  pause
  goto menu
)
echo For USB Android with a localhost API URL, run adb reverse tcp:8000 tcp:8000.
"worker\.venv\Scripts\python.exe" -m uvicorn melodify.server:create_app --factory --host 127.0.0.1 --port 8000
if errorlevel 1 pause
goto menu

:check_app_deps
if exist "app\node_modules\.bin\expo.cmd" exit /b 0
echo.
echo [Prerequisite missing] Expo dependencies are not installed in app\node_modules.
echo Run "cd app" then "npm ci", and rerun this launcher.
pause
exit /b 1
