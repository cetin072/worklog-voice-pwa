#!/usr/bin/env bash
set -euo pipefail
# Disposable synthetic CI emulator only; never attach a user's device.
output="${1:?capture directory}"
mkdir -p "$output"
app_package=com.cetin072.worklog
if [[ "${EXPO_PUBLIC_WORKLOG_APP_VARIANT:-production}" == "qa" ]]; then
  app_package=com.cetin072.worklog.qa
fi
restore() {
  adb shell settings put system font_scale 1.0 >/dev/null || true
  adb shell wm size reset >/dev/null || true
  adb shell wm density reset >/dev/null || true
}
trap restore EXIT
for spec in '320 1.0' '390 1.0' '320 1.4'; do
  read -r width scale <<<"$spec"
  name="home-${width}-font-${scale}"
  adb shell am force-stop "$app_package"
  adb shell wm density 160
  adb shell wm size "${width}x900"
  adb shell settings put system font_scale "$scale"
  adb shell am start -W -n "$app_package/.MainActivity" >/dev/null
  for attempt in $(seq 1 12); do
    adb shell uiautomator dump /sdcard/home-capture.xml >/dev/null
    adb pull /sdcard/home-capture.xml "$output/$name-top.xml" >/dev/null
    if grep -q '오늘 날짜로 이동' "$output/$name-top.xml"; then break; fi
    sleep 1
  done
  grep -q '오늘 날짜로 이동' "$output/$name-top.xml"
  grep -q '기록 메뉴 열기' "$output/$name-top.xml"
  if grep -q '음성 기록 시작' "$output/$name-top.xml"; then exit 1; fi
  if grep -q '회의 녹음 열기' "$output/$name-top.xml"; then exit 1; fi
  adb exec-out screencap -p > "$output/$name-top.png"
  # Real native bounds catch percentage rounding that can wrap the seventh column.
  python3 - "$output/$name-top.xml" <<'PYCALENDAR'
import re, sys, xml.etree.ElementTree as ET
nodes = list(ET.parse(sys.argv[1]).iter('node'))
def bounds(n):
    return tuple(map(int, re.findall(r'\d+', n.get('bounds', ''))))
weekdays = [next(n for n in nodes if n.get('text') == label) for label in ['일','월','화','수','목','금','토']]
dates = [n for n in nodes if re.match(r'^\d{4}-\d{2}-\d{2}(?: |$)', n.get('content-desc', ''))]
assert len(dates) == 7, 'Weekly calendar must expose seven dates'
assert len({bounds(n)[1] for n in weekdays}) == 1, 'Weekday label wrapped'
assert len({bounds(n)[1] for n in dates}) == 1, 'Date column wrapped'
for weekday, date in zip(weekdays, dates):
    wb, db = bounds(weekday), bounds(date)
    assert abs((wb[0]+wb[2])-(db[0]+db[2])) <= 4, 'Date/weekday column misaligned'
print('Android seven-column calendar alignment PASS')
PYCALENDAR
  # Scroll to verify the schedule and task interaction in the native layout.
  for page in 1 2 3; do
    adb shell input swipe "$((width / 2))" 540 "$((width / 2))" 220 500
    adb shell uiautomator dump /sdcard/home-capture.xml >/dev/null
    adb pull /sdcard/home-capture.xml "$output/$name-page-$page.xml" >/dev/null
    adb exec-out screencap -p > "$output/$name-page-$page.png"
  done
  # Return to the top, then tap the verified schedule row before checking its reminder.
  for page in 1 2 3; do
    adb shell input swipe "$((width / 2))" 260 "$((width / 2))" 650 400
  done
  reminder_verified=false
  for page in 0 1 2 3; do
    adb shell uiautomator dump /sdcard/home-capture.xml >/dev/null
    adb pull /sdcard/home-capture.xml "$output/$name-agenda-$page.xml" >/dev/null
    point=$(python3 - "$output/$name-agenda-$page.xml" <<'PYAGENDA'
import re, sys, xml.etree.ElementTree as ET
for node in ET.parse(sys.argv[1]).iter('node'):
    if '검수용 일정:' in node.get('content-desc', '') and node.get('clickable') == 'true':
        x1,y1,x2,y2 = map(int,re.findall(r'\d+',node.get('bounds')))
        if y2 - y1 >= 40:
            print((x1+x2)//2,(y1+y2)//2)
            break
PYAGENDA
)
    if [[ -n "$point" ]]; then
      read -r x y <<< "$point"
      adb shell input tap "$x" "$y"
      for detail in 0 1 2; do
        adb shell uiautomator dump /sdcard/home-capture.xml >/dev/null
        adb pull /sdcard/home-capture.xml "$output/$name-details-$detail.xml" >/dev/null
        if grep -q '검수용 일정:.*알림 확인 필요.*알림 설정 열기' "$output/$name-details-$detail.xml"; then
          adb exec-out screencap -p > "$output/$name-details.png"
          reminder_verified=true
          break
        fi
        adb shell input swipe "$((width / 2))" 590 "$((width / 2))" 340 400
      done
      break
    fi
    adb shell input swipe "$((width / 2))" 570 "$((width / 2))" 350 400
  done
  [[ "$reminder_verified" == true ]]
  # Connection belongs to Settings; disconnected schedules have no Calendar CTA.
  if grep -q 'Google 캘린더 · 연결 준비' "$output/$name-"*.xml; then exit 1; fi
  for page in 1 2 3 4; do
    adb shell input swipe "$((width / 2))" 220 "$((width / 2))" 660 300
  done
  adb shell uiautomator dump /sdcard/home-capture.xml >/dev/null
  adb pull /sdcard/home-capture.xml "$output/$name-settings-entry.xml" >/dev/null
  point=$(python3 - "$output/$name-settings-entry.xml" <<'PYXML'
import re, sys, xml.etree.ElementTree as ET
for node in ET.parse(sys.argv[1]).iter('node'):
    if node.get('content-desc') == '설정 열기':
        x1,y1,x2,y2 = map(int,re.findall(r'\d+',node.get('bounds')))
        print((x1+x2)//2,(y1+y2)//2)
        break
PYXML
)
  [[ -n "$point" ]]
  read -r x y <<< "$point"
  adb shell input tap "$x" "$y"
  calendar_captured=false
  for page in 0 1 2 3 4; do
    adb shell uiautomator dump /sdcard/calendar-settings.xml >/dev/null
    adb pull /sdcard/calendar-settings.xml "$output/$name-calendar-settings-$page.xml" >/dev/null
    if grep -q 'Google 캘린더 연결' "$output/$name-calendar-settings-$page.xml"; then
      grep -q '연결 안 됨' "$output/$name-calendar-settings-$page.xml"
      adb exec-out screencap -p > "$output/$name-calendar-settings.png"
      calendar_captured=true
      break
    fi
    adb shell input swipe "$((width / 2))" 660 "$((width / 2))" 300 500
  done
  [[ "$calendar_captured" == true ]]
done
