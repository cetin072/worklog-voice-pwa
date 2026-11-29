import { useMobileTheme } from '@/src/ui/appearance-provider';
import { measureStartup } from '../startup/startup-timing';
import { useExternalCalendar } from '../calendar/use-external-calendar';
import { mergeCalendarEvents } from '../calendar/calendar-read';
import { recurringCalendarEvents } from '../recurring/recurrence-calendar';
import type { RepeatingWork } from '../recurring/recurrence-model';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { usePlatform } from '@/src/providers/platform-provider';
import { personalCalendarMessage, readHomeCalendarMonth, type PersonalCalendarEvent } from '../calendar/personal-calendar-api';
import type { BriefingSchedule } from '@/src/platform/worklog-api';
import { CALENDAR_WEEKDAYS, calendarDays, calendarTime, eventsOnDay, seoulDate, shiftDay, shiftMonth } from './home-calendar-model';
import { ScheduleReminderWarning } from './schedule-reminder-label';
import { captureBlue, homeControl, type HomePalette } from '@/src/ui/theme';
import { LineIcon } from '@/src/ui/line-icon';

export function HomeCalendar({ repeatingWorks = [], onOpenRepeating, revision, today, fallback, onOpenCalendar, palette: paletteOverride, todayRevision = 0, onAgendaLayout, renderSchedule, focusId, focusDate, onTodayCount }: {
  repeatingWorks?: RepeatingWork[]; onOpenRepeating?(id:string,date?:string): void;
  revision: number; today: string; fallback: BriefingSchedule[]; onOpenCalendar(day?: string, create?: boolean): void; onTodayCount(count: number | null): void;
  palette?: HomePalette; todayRevision?: number; onAgendaLayout?(y: number): void;
  renderSchedule(schedule: BriefingSchedule): ReactNode; focusId?: string | null; focusDate?: string;
}) {
  const { palette: themePalette } = useMobileTheme();
  const palette = paletteOverride ?? themePalette;
  const { client, config, session } = usePlatform();
  const [selected, setSelected] = useState(today), [expanded, setExpanded] = useState(false);
  const [opened, setOpened] = useState<string | null>(null), [reload, setReload] = useState(0);
  const [result, setResult] = useState<{ key: string; events: PersonalCalendarEvent[]; limited: boolean; personalOnly: boolean } | null>(null);
  const [error, setError] = useState('');
  const owner = session?.user.id, integrated = config?.dataSchema === 'worklog';
  const days = calendarDays(selected, expanded);
  const months = [...new Set(days.filter((d): d is string => !!d).map(d => d.slice(0, 7)))].filter(m => m >= '2000-01' && m <= '2099-12');
  const monthKey = months.join(','), key = `${owner}:${monthKey}:${revision}:${reload}`;
  const external = useExternalCalendar(monthKey, revision);
  const latest = useRef({ owner, key }); latest.current = { owner, key };
  useEffect(() => { setSelected(today); setOpened(null); }, [today, todayRevision]);
  useEffect(() => {
    if (focusId && focusDate && Number.isFinite(Date.parse(focusDate))) { setSelected(seoulDate(focusDate)); setOpened(focusId); }
  }, [focusId, focusDate]);
  useEffect(() => {
    let alive = true;
    const current = () => alive && latest.current.owner === owner && latest.current.key === key;
    setError('');
    if (!integrated || !client || !config || !owner) return;
    const access = { client, config, ownerId: owner, current };
    void measureStartup('calendar', () => Promise.all(monthKey.split(',').map(month => readHomeCalendarMonth(access, month))))
      .then(values => { if (current()) setResult({ key, events: values.flatMap(v => v.events), limited: values.some(v => v.limited), personalOnly: values.some(v => v.personalOnly) }); })
      .catch(e => { if (current()) { const message = personalCalendarMessage(e); setError(message.includes('입력은 유지') ? '일정을 불러오지 못했습니다. 다시 시도해주세요.' : message); } });
    return () => { alive = false; };
  }, [client, config, owner, key, integrated, monthKey]);
  const loaded = result?.key === key;
  const busy = integrated && !loaded && !error;
  // A legacy briefing is only a known window, never evidence of an empty month.
  const legacy = fallback.map((s, i): PersonalCalendarEvent => ({ id: s.scheduleId || `legacy-${i}`, source: 'personal', title: s.title || '제목 없는 일정', starts_at: s.startsAt || `${s.dateKey}T00:00:00+09:00`, ends_at: null, all_day: !!s.allDay, location: s.location || null, description: '', status: s.status || 'confirmed', updated_at: '', editable: false }));
  const events = integrated && loaded ? result.events : legacy;
  const sourceIds=new Set(repeatingWorks.flatMap(w=>w.state.revisions.flatMap(r=>r.sourceScheduleIds||[r.sourceScheduleId]).filter(Boolean)));
  const projected=repeatingWorks.length?months.flatMap(m=>recurringCalendarEvents(repeatingWorks,m)):[];
  const combined = mergeCalendarEvents([...events.filter(e=>!sourceIds.has(e.id)),...projected], external.events);
  const rows = eventsOnDay(combined, selected);
  useEffect(() => { onTodayCount(loaded && (!external.connected || months.includes(today.slice(0, 7))) && !result.limited && !external.restoring && !external.loading && !external.error && !external.limited
    ? eventsOnDay(combined, today).length : null); }, [result, key, today, onTodayCount, external.events, external.connected, external.restoring, external.loading, external.error, external.limited]);
  const weekendColorByColumn: Partial<Record<number, string>> = { 0: palette.sunday, 6: palette.saturday };
  const action = (label: string, onPress: () => void) => <Pressable accessibilityRole="button" style={styles.action} onPress={onPress}>
    <Text style={[styles.link, { color: palette.accent }]}>{label}</Text>
  </Pressable>;
  const dateHeader = expanded ? `${Number(selected.slice(0, 4))}년 ${Number(selected.slice(5, 7))}월`
    : days.includes(today) ? '이번 주' : `${Number(selected.slice(5, 7))}월 ${Number(selected.slice(8))}일 주간`;
  return <View style={styles.root}>
    <View style={[styles.calendar, { backgroundColor: palette.surface, borderColor: palette.line }]}>
      <View style={styles.row}>
        <Pressable accessibilityRole="button" accessibilityLabel="오늘 날짜로 이동" style={styles.monthTitle} onPress={() => { setSelected(today); setOpened(null); }}>
          <Text style={[styles.title, { color: palette.text }]}>{dateHeader}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={expanded ? '이전 달' : '이전 주'} disabled={selected <= '2000-01-07'} style={styles.nav}
          onPress={() => { setSelected(expanded ? shiftMonth(selected, -1) : shiftDay(selected, -7)); setOpened(null); }}>
          <LineIcon name="previous" color={palette.text} size={18} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={expanded ? '다음 달' : '다음 주'} disabled={selected >= '2099-12-25'} style={styles.nav}
          onPress={() => { setSelected(expanded ? shiftMonth(selected, 1) : shiftDay(selected, 7)); setOpened(null); }}>
          <LineIcon name="next" color={palette.text} size={18} />
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded }} style={styles.action} onPress={() => setExpanded(v => !v)}>
          <Text style={[styles.link, { color: palette.accent }]}>{expanded ? '주 보기' : '월 보기'}</Text>
        </Pressable>
      </View>
      <View style={styles.week}>{CALENDAR_WEEKDAYS.map((weekday, column) => <View key={weekday} style={styles.weekday}>
        <Text style={[styles.muted, { color: weekendColorByColumn[column] ?? palette.muted }]}>{weekday}</Text>
      </View>)}</View>
      {Array.from({length: Math.ceil(days.length / 7)}, (_, week) => <View key={week} style={styles.week}>
        {days.slice(week * 7, week * 7 + 7).map((day, column) => {
          if (!day) return <View key={`blank-${column}`} style={styles.day} />;
          const isSelected = day === selected;
          const isToday = day === today;
          const hasEvents = eventsOnDay(combined, day).length > 0;
          return <Pressable key={day} accessibilityRole="button"
            accessibilityLabel={`${day}${isToday ? ' 오늘' : ''}${hasEvents ? ' 일정 있음' : ''}`}
            accessibilityState={{ selected: isSelected }} disabled={day < '2000-01-01' || day > '2099-12-31'}
            onPress={() => { setSelected(day); setOpened(null); }} style={styles.day}>
            <View style={[styles.dateMark, isSelected && { backgroundColor: captureBlue }]}>
              <Text numberOfLines={1} style={[styles.dayNumber,
                { color: isSelected ? palette.overviewText : weekendColorByColumn[column] ?? palette.text },
                (isToday || isSelected) && styles.today]}>{Number(day.slice(8))}</Text>
            </View>
            <View style={[styles.dot, hasEvents && { backgroundColor: palette.accent }]} />
          </Pressable>;
        })}
      </View>)}
      {expanded && integrated ? <View style={styles.monthFooter}>{action('내 캘린더 열기', () => onOpenCalendar(selected))}</View> : null}
    </View>
    <View style={styles.agenda} onLayout={event => onAgendaLayout?.(event.nativeEvent.layout.y)}>
    <View style={styles.row}>
      <Text accessibilityRole="header" style={[styles.subtitle, { color: palette.text }]}>{selected === today ? '오늘 일정' : `${Number(selected.slice(5, 7))}월 ${Number(selected.slice(8))}일 일정`}</Text>
      {integrated ? <Pressable accessibilityRole="button" style={styles.action} onPress={() => onOpenCalendar(selected, true)}>
        <View style={[styles.add, { borderColor: palette.line, backgroundColor: palette.surface }]}>
          <LineIcon name="calendarAdd" color={palette.accent} size={17} />
          <Text style={[styles.link, { color: palette.accent }]}>일정 추가</Text>
        </View>
      </Pressable> : null}
    </View>
    {busy || (!rows.length && (external.restoring || external.loading)) ? <View style={styles.row}><ActivityIndicator /><Text style={[styles.muted, { color: palette.muted }]}>일정 불러오는 중…</Text></View> : null}
    {error ? <View><Text accessibilityLiveRegion="polite" style={[styles.error, { color: palette.sunday }]}>{error}</Text>{action('일정 다시 불러오기', () => setReload(n => n + 1))}</View> : null}
    {loaded && result.personalOnly ? <View><Text accessibilityLiveRegion="polite" style={[styles.muted, { color: palette.muted }]}>업무수첩 개인 일정은 표시 중입니다. 회사 일정은 불러오지 못했습니다. ERP 역할 미리보기 중이라면 종료 후 다시 불러와 주세요.</Text>{action('일정 다시 불러오기', () => setReload(n => n + 1))}</View> : null}
    {(loaded && result.limited && !result.personalOnly) || external.error || external.limited ? <Text accessibilityLiveRegion="polite" style={[styles.error, { color: palette.sunday }]}>일부 일정을 표시할 수 없습니다.</Text> : null}
    {!busy && !error && !external.restoring && !external.loading && !external.error && !external.limited && !rows.length ? <Text style={[styles.muted, { color: palette.muted }]}>{integrated && loaded && !result.limited ? '이 날짜에 등록된 일정이 없습니다.' : '현재 확인된 일정이 없습니다.'}</Text> : null}
    {rows.length ? <View style={[styles.timeline, { backgroundColor: palette.surface }]}>
      {rows.map((event, index) => {
        const known = fallback.find(s => s.scheduleId === event.id);
        const repeating = event.id.startsWith('repeat:');
        const externalEvent = event.source === 'external';
        return <View key={event.id}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${calendarTime(event, selected)} ${event.title}`}
            accessibilityHint="일정 상세 열기" accessibilityState={{ expanded: opened === event.id }}
            style={[styles.event, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: palette.line }]}
            onPress={() => repeating ? onOpenRepeating?.(event.id, seoulDate(event.starts_at)) : setOpened(id => id === event.id ? null : event.id)}>
            <View style={styles.track} accessible={false}>
              {index > 0 ? <View style={[styles.trackBefore, { backgroundColor: palette.line }]} /> : null}
              {index < rows.length - 1 ? <View style={[styles.trackAfter, { backgroundColor: palette.line }]} /> : null}
              <View style={[styles.marker, { borderColor: index === 0 ? palette.accent : palette.muted, backgroundColor: palette.surface }]} />
            </View>
            <Text style={[styles.time, { color: palette.muted }]}>{calendarTime(event, selected)}</Text>
            <View style={styles.eventMain}>
              <View style={styles.eventTitleRow}>
                <Text numberOfLines={2} style={[styles.eventTitle, { color: palette.text }]}>{event.title}</Text>
                {repeating ? <LineIcon name="repeat" color={palette.muted} size={16} /> : null}
              </View>
              {known?.scheduleId ? <ScheduleReminderWarning id={known.scheduleId} /> : null}
            </View>
            <LineIcon name="next" color={palette.muted} size={16} />
          </Pressable>
          {opened === event.id ? <View style={styles.details}>
            {known ? renderSchedule(known) : <>
              {event.location ? <Text style={{ color: palette.text }}>{event.location}</Text> : null}
              {event.description ? <Text style={{ color: palette.text }}>{event.description}</Text> : null}
            </>}
            {externalEvent ? <Text style={[styles.muted, { color: palette.muted }]}>Google 캘린더 · 읽기 전용</Text> : null}
            {!externalEvent && integrated ? action('내 캘린더에서 확인·수정', () => onOpenCalendar(selected)) : null}
          </View> : null}
        </View>;
      })}
    </View> : null}
    {focusId && !busy && !rows.some(row => row.id === focusId) ? <View style={styles.details}>{fallback.find(s => s.scheduleId === focusId) ? renderSchedule(fallback.find(s => s.scheduleId === focusId)!) : <Text style={[styles.muted, { color: palette.muted }]}>선택한 일정은 해당 날짜의 업무일지 또는 내 캘린더에서 확인해주세요.</Text>}</View> : null}
    </View>
  </View>;
}
const styles = StyleSheet.create({
  root: { gap: 10 },
  calendar: { paddingHorizontal: 10, paddingBottom: 4, borderRadius: 13, borderWidth: StyleSheet.hairlineWidth },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  monthTitle: { flexGrow: 1, minHeight: homeControl, justifyContent: 'center', paddingHorizontal: 3 },
  nav: { minWidth: homeControl, minHeight: homeControl, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 16, fontWeight: '800' },
  subtitle: { fontSize: 18, fontWeight: '800' },
  action: { minHeight: homeControl, justifyContent: 'center', paddingHorizontal: 5 },
  link: { fontSize: 13, fontWeight: '700' },
  add: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 6, paddingVertical: 7, paddingHorizontal: 10, borderWidth: 1, borderRadius: 9 },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, minWidth: 0, alignItems: 'center' },
  day: { flex: 1, minWidth: 0, minHeight: homeControl, paddingVertical: 2, alignItems: 'center', justifyContent: 'center', gap: 2 },
  dateMark: { minWidth: 28, minHeight: 28, borderRadius: 18, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 3 },
  dayNumber: { textAlign: 'center', fontSize: 15, fontVariant: ['tabular-nums'] },
  today: { fontWeight: '800' },
  dot: { width: 4, height: 4, borderRadius: 2 },
  monthFooter: { alignItems: 'flex-end' },
  agenda: { gap: 3 },
  timeline: { borderRadius: 12, overflow: 'hidden' },
  event: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: 7, paddingRight: 11 },
  track: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', width: 26 },
  trackBefore: { position: 'absolute', top: 0, bottom: '50%', width: 1 },
  trackAfter: { position: 'absolute', top: '50%', bottom: 0, width: 1 },
  marker: { width: 8, height: 8, borderWidth: 1.5, borderRadius: 4 },
  time: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'], minWidth: 44 },
  eventMain: { flex: 1, minWidth: 0, gap: 2, paddingVertical: 6 },
  eventTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  eventTitle: { flexShrink: 1, fontSize: 15, fontWeight: '700' },
  muted: { fontSize: 12 },
  error: { fontSize: 13 },
  details: { paddingHorizontal: 12, paddingBottom: 8, gap: 4 },
});
