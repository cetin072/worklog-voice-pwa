#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
ANDROID_DIR="$ROOT/mobile/android"
APK="$ANDROID_DIR/app/build/outputs/apk/release/app-release.apk"
PACKAGE="com.cetin072.worklog"
if [[ "${EXPO_PUBLIC_WORKLOG_APP_VARIANT:-production}" == "qa" ]]; then
  PACKAGE="com.cetin072.worklog.qa"
fi
ACTIVITY="$PACKAGE/.MainActivity"

cd "$ANDROID_DIR"
if [[ ! -f "$APK" ]]; then
  echo "Prebuilt authenticated-home touch APK is missing: $APK"
  exit 1
fi

# Suppress unrelated launcher ANR dialogs; the emulator is started only after
# the release APK is fully built, so app interaction is measured in isolation.
adb shell settings put global hide_error_dialogs 1 || true
adb shell am broadcast -a android.intent.action.CLOSE_SYSTEM_DIALOGS >/dev/null 2>&1 || true

adb install -r "$APK"
adb shell pm grant "$PACKAGE" android.permission.RECORD_AUDIO || true
adb shell am force-stop "$PACKAGE" || true
adb logcat -c || true
APP_START_MS="$(date +%s%3N)"
adb shell am start -W -n "$ACTIVITY"

adb shell pidof "$PACKAGE"
WINDOW_XML=/tmp/worklog-window.xml

dump_window() {
  local remote="$1"
  local local_path="$2"
  adb shell uiautomator dump "$remote" >/dev/null
  adb pull "$remote" "$local_path" >/dev/null
}

find_node_center() {
  python3 - "$1" "$2" "${3:-first}" <<'PYSELECT'
import re
import sys
import xml.etree.ElementTree as ET

root = ET.parse(sys.argv[1]).getroot()
needle = sys.argv[2]
candidates = []
for node in root.iter("node"):
    if node.attrib.get("enabled") == "false":
        continue
    if node.attrib.get("text", "") != needle and node.attrib.get("content-desc", "") != needle:
        continue
    match = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.attrib.get("bounds", ""))
    if not match:
        continue
    x1, y1, x2, y2 = map(int, match.groups())
    if x2 > x1 and y2 > y1:
        candidates.append(((x1 + x2) // 2, (y1 + y2) // 2))
if not candidates:
    raise SystemExit(1)
print(*candidates[-1] if sys.argv[3] == "last" else candidates[0])
PYSELECT
}

find_quickstep_wait_center() {
  python3 - "$1" <<'PY'
import re
import sys
import xml.etree.ElementTree as ET

root = ET.parse(sys.argv[1]).getroot()
for node in root.iter("node"):
    if node.attrib.get("resource-id") != "android:id/aerr_wait" and node.attrib.get("text") != "Wait":
        continue
    match = re.fullmatch(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", node.attrib.get("bounds", ""))
    if not match:
        continue
    x1, y1, x2, y2 = map(int, match.groups())
    print((x1 + x2) // 2, (y1 + y2) // 2)
    raise SystemExit(0)
raise SystemExit(1)
PY
}

open_capture_menu() {
  local xml="$1" coords x y
  coords="$(find_node_center "$xml" '기록 메뉴 열기')"
  read -r x y <<< "$coords"
  adb shell input tap "$x" "$y"
  dump_window /sdcard/worklog-capture-menu.xml "$xml"
}

rendered=0
for attempt in $(seq 1 24); do
  dump_window /sdcard/worklog-window.xml "$WINDOW_XML"

  if grep -q '설정 열기' "$WINDOW_XML" && grep -q '기록 메뉴 열기' "$WINDOW_XML"; then
    rendered=1
    break
  fi

  if grep -q "Quickstep isn't responding" "$WINDOW_XML"; then
    if WAIT_COORDS="$(find_quickstep_wait_center "$WINDOW_XML")"; then
      read -r WAIT_X WAIT_Y <<<"$WAIT_COORDS"
      adb shell input tap "$WAIT_X" "$WAIT_Y"
      sleep 1
      adb shell am start -W -n "$ACTIVITY" >/dev/null || true
    else
      echo "Quickstep ANR was visible but its Wait action could not be located."
      cat "$WINDOW_XML"
      exit 1
    fi
  fi
  sleep 0.25
done

if [[ "$rendered" != "1" ]]; then
  echo "Production HomeScreenApp did not render its authenticated controls."
  cat "$WINDOW_XML"
  adb logcat -d -t 300 | grep -E "$PACKAGE|ReactNativeJS|AndroidRuntime" || true
  exit 1
fi

PLATFORM_LOG="$(adb logcat -d -v brief | grep '\[android-touch-smoke\]' || true)"
for marker in 'platform-phase=loading' 'platform-session-restored' 'platform-phase=ready' 'calendar-pkce-native=verified'; do
  if ! printf '%s\n' "$PLATFORM_LOG" | grep -q "$marker"; then
    echo "PlatformProvider smoke lifecycle marker missing: $marker"
    printf '%s\n' "$PLATFORM_LOG"
    exit 1
  fi
done

FIRST_TOUCH_MS="$(date +%s%3N)"
echo "Android first-touch latency after activity start: $((FIRST_TOUCH_MS - APP_START_MS)) ms"

# Open the journal through Settings, using the same production menu as users.
open_journal_from_settings() {
  local source_xml="$1"
  local coords
  coords="$(find_node_center "$source_xml" "설정 열기")"
  read -r HEADER_X HEADER_Y <<<"$coords"
  adb shell input tap "$HEADER_X" "$HEADER_Y"
  dump_window /sdcard/worklog-settings.xml /tmp/worklog-settings.xml
  coords="$(find_node_center /tmp/worklog-settings.xml "업무일지 열기")"
  read -r HEADER_X HEADER_Y <<<"$coords"
  adb shell input tap "$HEADER_X" "$HEADER_Y"
}
open_journal_from_settings "$WINDOW_XML"
dump_window /sdcard/worklog-header-after.xml /tmp/worklog-header-after.xml
if ! grep -q '업무일지' /tmp/worklog-header-after.xml || ! grep -q '닫기' /tmp/worklog-header-after.xml; then
  echo "HomeScreenApp did not navigate to the production journal screen."
  cat /tmp/worklog-header-after.xml
  exit 1
fi

CLOSE_COORDS="$(find_node_center /tmp/worklog-header-after.xml "닫기")"
read -r CLOSE_X CLOSE_Y <<<"$CLOSE_COORDS"
adb shell input tap "$CLOSE_X" "$CLOSE_Y"
sleep 1
dump_window /sdcard/worklog-settings-return.xml /tmp/worklog-settings-return.xml
if ! grep -q '내 업무공간' /tmp/worklog-settings-return.xml; then
  echo "Journal close did not return to Settings."
  exit 1
fi
adb shell input keyevent KEYCODE_BACK
dump_window /sdcard/worklog-home-return.xml /tmp/worklog-home-return.xml
if ! grep -q '기록 메뉴 열기' /tmp/worklog-home-return.xml; then
  echo "Production journal close did not return to HomeScreenApp."
  cat /tmp/worklog-home-return.xml
  exit 1
fi

# The floating dock wrapper must be pass-through: its actual side action opens
# the production direct-input screen and Home remains reachable afterwards.
open_capture_menu /tmp/worklog-home-return.xml
MANUAL_COORDS="$(find_node_center /tmp/worklog-home-return.xml "업무 직접 입력 열기")"
read -r MANUAL_X MANUAL_Y <<<"$MANUAL_COORDS"
adb shell input tap "$MANUAL_X" "$MANUAL_Y"
sleep 1
dump_window /sdcard/worklog-manual-input.xml /tmp/worklog-manual-input.xml
if ! grep -q '직접 입력' /tmp/worklog-manual-input.xml || ! grep -q '닫기' /tmp/worklog-manual-input.xml; then
  echo "Floating Quick Voice side action did not open the production direct-input screen."
  cat /tmp/worklog-manual-input.xml
  exit 1
fi

CLOSE_COORDS="$(find_node_center /tmp/worklog-manual-input.xml "닫기")"
read -r CLOSE_X CLOSE_Y <<<"$CLOSE_COORDS"
adb shell input tap "$CLOSE_X" "$CLOSE_Y"
sleep 1
dump_window /sdcard/worklog-home-after-manual.xml /tmp/worklog-home-after-manual.xml
if ! grep -q '기록 메뉴 열기' /tmp/worklog-home-after-manual.xml; then
  echo "Quick Voice side-action close did not return to HomeScreenApp."
  cat /tmp/worklog-home-after-manual.xml
  exit 1
fi

# Preserve the real synthetic Home before later checks (including microphone)
# can fail. This fixture includes the server's numeric structure counters.
if [[ "${CI:-}" == "true" && -n "${RUNNER_TEMP:-}" ]]; then
  mkdir -p "$RUNNER_TEMP/launcher-evidence"
  adb exec-out screencap -p > "$RUNNER_TEMP/launcher-evidence/home-before-recording.png"
  cp /tmp/worklog-home-after-manual.xml "$RUNNER_TEMP/launcher-evidence/home-before-recording.xml"
fi

# Tap the actual Quick Voice Pressable. Audio streaming keeps React Native busy
# enough that uiautomator may not produce a post-tap XML dump, so verify the
# VoiceRecorderCard's state transition through the release runtime log instead.
open_capture_menu /tmp/worklog-home-after-manual.xml
MIC_COORDS="$(find_node_center /tmp/worklog-home-after-manual.xml "음성 기록 시작")"
read -r MIC_X MIC_Y <<<"$MIC_COORDS"
adb shell input tap "$MIC_X" "$MIC_Y"
recording=0
for attempt in 1 2 3 4 5 6 7 8 9 10; do
  if adb logcat -d -v brief | grep -q 'quick-voice-phase=recording'; then
    recording=1
    break
  fi
  sleep 1
done
if [[ "$recording" != "1" ]]; then
  echo "HomeScreenApp Quick Voice Pressable did not enter recording state."
  echo "Tapped at: $MIC_X $MIC_Y"
  adb logcat -d -t 300 | grep -E "$PACKAGE|ReactNativeJS|AndroidRuntime|quick-voice" || true
  exit 1
fi

# The CI-only timer freeze keeps this rendered state idle. Require the actual
# mic accessibility node to change; a click/console event alone is insufficient.
dump_window /sdcard/worklog-mic-after.xml /tmp/worklog-mic-after.xml
if [[ "${CI:-}" == "true" && -n "${RUNNER_TEMP:-}" ]]; then
  mkdir -p "$RUNNER_TEMP/launcher-evidence"
  cp /tmp/worklog-mic-after.xml "$RUNNER_TEMP/launcher-evidence/recording-controls.xml"
  adb exec-out screencap -p > "$RUNNER_TEMP/launcher-evidence/recording-controls.png"
fi
if ! grep -Eq '음성 기록 종료 후 바로 저장|녹음 중' /tmp/worklog-mic-after.xml; then
  echo "HomeScreenApp Quick Voice recording UI did not render after Android tap."
  cat /tmp/worklog-mic-after.xml
  exit 1
fi

if ! CANCEL_COORDS="$(find_node_center /tmp/worklog-mic-after.xml "녹음 취소")"; then
  echo "Recording cancel control is absent, disabled or has no touch bounds."
  cat /tmp/worklog-mic-after.xml
  exit 1
fi
read -r CANCEL_X CANCEL_Y <<<"$CANCEL_COORDS"
adb shell input tap "$CANCEL_X" "$CANCEL_Y"
sleep 1
dump_window /sdcard/worklog-cancel-after.xml /tmp/worklog-cancel-after.xml
if ! grep -q '기록 메뉴 열기' /tmp/worklog-cancel-after.xml; then
  echo "Quick Voice cancel did not return HomeScreenApp recorder to idle."
  cat /tmp/worklog-cancel-after.xml
  exit 1
fi

# After cancellation, exercise the same production navigation path again.
open_journal_from_settings /tmp/worklog-cancel-after.xml
dump_window /sdcard/worklog-header-retry.xml /tmp/worklog-header-retry.xml
if ! grep -q '업무일지' /tmp/worklog-header-retry.xml || ! grep -q '닫기' /tmp/worklog-header-retry.xml; then
  echo "HomeScreenApp did not navigate after Quick Voice cancellation."
  cat /tmp/worklog-header-retry.xml
  exit 1
fi

echo "Android production HomeScreenApp E2E PASS: navigation, Quick Voice recording, cancel, and post-cancel navigation."

# Return journal -> Settings -> Home, then exercise the real system photo picker.
# Cancel without selecting bytes: no user data or backend write is involved.
adb shell input keyevent KEYCODE_BACK
dump_window /sdcard/worklog-gallery-settings.xml /tmp/worklog-gallery-settings.xml
if ! grep -q '내 업무공간' /tmp/worklog-gallery-settings.xml; then
  echo "Journal back did not return to Settings before closing Settings."
  exit 1
fi
adb shell input keyevent KEYCODE_BACK
GALLERY_COORDS=""
for attempt in 1 2 3 4 5; do
  dump_window /sdcard/worklog-gallery-home.xml /tmp/worklog-gallery-home.xml
  if grep -q '기록 메뉴 열기' /tmp/worklog-gallery-home.xml; then open_capture_menu /tmp/worklog-gallery-home.xml; fi
  GALLERY_COORDS="$(find_node_center /tmp/worklog-gallery-home.xml "사진 · 캡처 가져오기" last || true)"
  if [[ -n "$GALLERY_COORDS" ]]; then break; fi
  adb shell input swipe 500 1500 500 500 300
done
if [[ -z "$GALLERY_COORDS" ]]; then
  echo "Capture import button was not reachable on Home."
  exit 1
fi
if ! grep -q '사진' /tmp/worklog-gallery-home.xml; then
  echo "The photo shortcut was not rendered in the Quick Voice dock."
  exit 1
fi
read -r GALLERY_X GALLERY_Y <<<"$GALLERY_COORDS"
adb shell input tap "$GALLERY_X" "$GALLERY_Y"
sleep 1
dump_window /sdcard/worklog-gallery-picker.xml /tmp/worklog-gallery-picker.xml
if ! grep -Eq 'com\.(google\.android|android)\.(providers\.media|documentsui)' /tmp/worklog-gallery-picker.xml; then
  echo "Capture import did not open the Android system photo/document picker."
  cat /tmp/worklog-gallery-picker.xml
  exit 1
fi
adb shell input keyevent KEYCODE_BACK
sleep 1
dump_window /sdcard/worklog-gallery-cancel.xml /tmp/worklog-gallery-cancel.xml
if ! grep -q '캡처 가져오기' /tmp/worklog-gallery-cancel.xml; then
  echo "Canceling the picker did not return to the capture import button."
  cat /tmp/worklog-gallery-cancel.xml
  exit 1
fi
echo "Android capture gallery picker/cancel E2E PASS."
