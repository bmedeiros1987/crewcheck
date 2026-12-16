#!/usr/bin/env bash
set -euo pipefail
image='system-images;android-35;default;x86_64'
sdkmanager --install emulator "$image"
if [[ ! -c /dev/kvm ]]; then
  echo 'KVM is not available on this runner; native smoke did not run.' >&2
  exit 1
fi
sudo chgrp "$(id -gn)" /dev/kvm
sudo chmod g+rw /dev/kvm
export ANDROID_AVD_HOME="$RUNNER_TEMP/agora-avds"
mkdir -p "$ANDROID_AVD_HOME"
avdmanager create avd --force --name agora_ci --path "$ANDROID_AVD_HOME/agora_ci.avd" --package "$image" --device pixel_6 </dev/null
if [[ ! -s "$ANDROID_AVD_HOME/agora_ci.avd/config.ini" ]]; then
  echo 'AVD manager did not write the test AVD configuration' >&2
  avdmanager list avd
  find "$ANDROID_AVD_HOME" -maxdepth 2 -type f
  exit 1
fi
if [[ ! -s "$ANDROID_AVD_HOME/agora_ci.ini" ]]; then
  printf 'avd.ini.encoding=UTF-8\npath=%s/agora_ci.avd\ntarget=android-35\n' "$ANDROID_AVD_HOME" > "$ANDROID_AVD_HOME/agora_ci.ini"
fi
sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Android SDK missing}}"
emu="$sdk/emulator/emulator"
test -x "$emu"
"$emu" -accel-check
adb start-server
"$emu" -avd agora_ci -port 5554 -no-window -no-audio -no-boot-anim -gpu swiftshader_indirect -no-snapshot -accel on >"$RUNNER_TEMP/agora-emulator.log" 2>&1 &
emu_pid=$!
trap 'adb -s emulator-5554 emu kill >/dev/null 2>&1 || kill "$emu_pid" 2>/dev/null || true' EXIT
export ANDROID_SERIAL=emulator-5554
for n in {1..75}; do
  if ! kill -0 "$emu_pid" 2>/dev/null; then tail -100 "$RUNNER_TEMP/agora-emulator.log"; exit 1; fi
  [[ "$(adb get-state 2>/dev/null || true)" == device ]] && break
  sleep 2
done
if [[ "$(adb get-state 2>/dev/null || true)" != device ]]; then
  tail -100 "$RUNNER_TEMP/agora-emulator.log"
  adb devices -l
  exit 1
fi
for n in {1..70}; do
  [[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" == "1" ]] && break
  sleep 2
done
if [[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" != "1" ]]; then
  tail -100 "$RUNNER_TEMP/agora-emulator.log"
  exit 1
fi
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
d=qa/crewcheck-agora-android
gradle -p "$d" --no-daemon :assembleDebugAndroidTest
mapfile -t main_apks < <(find "$d/build/outputs/apk/debug" -maxdepth 1 -name '*.apk')
mapfile -t test_apks < <(find "$d/build/outputs/apk/androidTest/debug" -maxdepth 1 -name '*.apk')
[[ ${#main_apks[@]} == 1 && ${#test_apks[@]} == 1 ]]
adb install "${main_apks[0]}"
adb install "${test_apks[0]}"
adb shell appwidget grantbind --package com.crewcheck.agora.qa
adb logcat -c
if ! timeout 150 adb shell am instrument -w com.crewcheck.agora.qa.test/com.crewcheck.agora.AgoraHostSmoke | tee "$RUNNER_TEMP/agora-smoke.log" ||
   ! grep -Fq 'AGORA_NATIVE_SMOKE_PASS' "$RUNNER_TEMP/agora-smoke.log"; then
  adb logcat -d -t 500 -s ActivityTaskManager ActivityManager AppWidgetHost AndroidRuntime chromium || true
  exit 1
fi
