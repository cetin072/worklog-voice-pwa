import { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { BriefingSchedule } from '@/src/platform/worklog-api';
import { LineIcon } from '@/src/ui/line-icon';
import { homeControl, type HomePalette } from '@/src/ui/theme';
import type { RepeatingWork } from '../recurring/recurrence-model';
import { CALENDAR_WEEKDAYS, calendarTime, eventsOnDay, shiftDay } from './home-calendar-model';
import { useHomeCalendarData, type HomeCalendarData } from './use-home-calendar-data';

type AgendaProps = {
  days: string[];
  title: string;
  palette: HomePalette;
  repeatingLoading: boolean;
  repeatingFailed: boolean;
  reloadRepeating?(): void;
  onWeekChange(start: string): void;
  onClose(): void;
};
type NextWeekProps = AgendaProps & {
  data?: HomeCalendarData;
  monthKey: string;
  revision: number;
  fallback: BriefingSchedule[];
  repeatingWorks: RepeatingWork[];
};

export function NextWeekAgenda({ data, monthKey, revision, fallback, repeatingWorks, ...props }: NextWeekProps) {
  const loaded = useHomeCalendarData(data ? '' : monthKey, revision, fallback, repeatingWorks);
  return <AgendaPage {...props} data={data ?? loaded} />;
}

function dateLabel(date: string) {
  const month = Number(date.slice(5, 7)), day = Number(date.slice(8));
  const weekday = CALENDAR_WEEKDAYS[new Date(date + 'T12:00:00Z').getUTCDay()];
  return { month, day, weekday, full: `${month}월 ${day}일 ${weekday}요일` };
}

function AgendaPage({ data, days, title, palette, repeatingFailed, repeatingLoading, reloadRepeating, onWeekChange, onClose }: AgendaProps & { data: HomeCalendarData }) {
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const pending = data.busy || data.external.loading || data.external.restoring || repeatingLoading;
  const incomplete = !data.loaded || data.limited || data.external.limited || Boolean(data.external.error) || repeatingFailed;
  const empty = pending ? '확인 중…' : incomplete ? '일정 확인 필요' : '일정 없음';
  const warning = data.error || data.external.error || (repeatingFailed ? '반복 일정을 불러오지 못했습니다.' :
    data.personalOnly ? '회사 일정을 불러오지 못했습니다.' : incomplete && !pending ? '일부 일정을 확인하지 못했습니다.' : '');
  const retry = () => {
    data.reloadLocal();
    data.external.refresh();
    if (repeatingFailed) reloadRepeating?.();
  };
  const back = () => { if (selectedDay) setSelectedDay(null); else onClose(); };
  const first = dateLabel(days[0]), last = dateLabel(days[days.length - 1]);
  const previousWeek = shiftDay(days[0], -7), followingWeek = shiftDay(days[0], 7);
  const selected = selectedDay ? dateLabel(selectedDay) : null;
  const selectedEvents = selectedDay ? eventsOnDay(data.events, selectedDay) : [];
  const range = `${first.month}월 ${first.day}일 ${first.weekday}요일 ~ ${last.month}월 ${last.day}일 ${last.weekday}요일`;
  const muted = { color: palette.muted };
  const text = { color: palette.text };
  const surface = { backgroundColor: palette.surface, borderColor: palette.line };
  const weekButton = (label: string, icon: 'previous' | 'next', start: string, disabled: boolean) => {
    const color = disabled ? palette.muted : palette.accent;
    return <Pressable accessibilityRole="button" accessibilityLabel={`${label}로 이동`} accessibilityState={{ disabled }}
      disabled={disabled} onPress={() => onWeekChange(start)} style={styles.weekButton}>
      {icon === 'previous' ? <LineIcon name={icon} color={color} size={16} /> : null}
      <Text style={[styles.weekLabel, { color }]}>{label}</Text>
      {icon === 'next' ? <LineIcon name={icon} color={color} size={16} /> : null}
    </Pressable>;
  };

  return <Modal visible animationType="slide" presentationStyle="fullScreen" statusBarTranslucent navigationBarTranslucent onRequestClose={back}>
    <SafeAreaView style={[styles.page, { backgroundColor: palette.background }]} accessibilityViewIsModal>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel={selectedDay ? '주간 일정으로 돌아가기' : '홈으로 돌아가기'} onPress={back} style={styles.back}>
          <LineIcon name="previous" color={palette.text} size={24} />
        </Pressable>
        <View style={styles.headerBody}>
          <Text accessibilityRole="header" style={[styles.title, text]}>{selected ? `${selected.full} 일정` : title}</Text>
          {!selected ? <Text style={[styles.meta, muted]}>{range}</Text> : null}
        </View>
      </View>
      {!selectedDay ? <View style={styles.weekNav}>
        {weekButton('이전 주', 'previous', previousWeek, previousWeek < '2000-01-01')}
        {weekButton('다음 주', 'next', followingWeek, shiftDay(followingWeek, 6) > '2099-12-31')}
      </View> : null}
      {pending || warning ? <View style={[styles.notice, surface]}>
        {pending ? <View style={styles.loading}>
          <ActivityIndicator color={palette.accent} />
          <Text accessibilityLiveRegion="polite" style={[styles.meta, muted]}>일정 불러오는 중…</Text>
        </View> : null}
        {warning ? <Text accessibilityLiveRegion="polite" style={[styles.meta, muted]}>{warning}</Text> : null}
        {!pending && (data.error || data.personalOnly || data.external.error || repeatingFailed) ? <Pressable accessibilityRole="button" onPress={retry} style={styles.retry}>
          <Text style={[styles.meta, { color: palette.accent }]}>다시 불러오기</Text>
        </Pressable> : null}
      </View> : null}
      <View style={styles.body}>
        <ScrollView key={days[0]} style={selectedDay ? styles.hidden : undefined} contentContainerStyle={styles.content}
          pointerEvents={selectedDay ? 'none' : 'auto'} accessibilityElementsHidden={Boolean(selectedDay)}
          importantForAccessibility={selectedDay ? 'no-hide-descendants' : 'auto'}>
          <View style={[styles.list, surface]}>
            {days.map((day, index) => {
              const date = dateLabel(day);
              const [firstEvent, ...more] = eventsOnDay(data.events, day);
              const time = firstEvent ? calendarTime(firstEvent, day) : '';
              const detail = firstEvent ? `${time} ${firstEvent.title}` : empty;
              const count = more.length ? `외 ${more.length}건` : '';
              const border = index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: palette.line };
              return <Pressable key={day} accessibilityRole="button"
                accessibilityLabel={[date.full, detail, count].filter(Boolean).join(', ')}
                onPress={() => setSelectedDay(day)} style={[styles.row, border]}>
                <Text style={[styles.date, { color: date.weekday === '일' ? palette.sunday : date.weekday === '토' ? palette.saturday : palette.text }]}>
                  {date.weekday} {date.day}
                </Text>
                <View style={styles.rowBody}>
                  <Text numberOfLines={2} style={[styles.eventTitle, firstEvent ? text : muted]}>{detail}</Text>
                  {count ? <Text style={[styles.meta, muted]}>{count}</Text> : null}
                </View>
                <LineIcon name="next" color={palette.muted} size={16} />
              </Pressable>;
            })}
          </View>
        </ScrollView>
        {selectedDay ? <ScrollView key={selectedDay} style={StyleSheet.absoluteFill} contentContainerStyle={styles.content}>
          <View style={[styles.list, surface]}>
            {selectedEvents.map((event, index) => <View key={event.id}
              style={[styles.row, index > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: palette.line }]}>
              <Text style={[styles.time, muted]}>{calendarTime(event, selectedDay)}</Text>
              <View style={styles.rowBody}>
                <Text style={[styles.eventTitle, text]}>{event.title}</Text>
                {event.location ? <Text style={[styles.meta, muted]}>{event.location}</Text> : null}
              </View>
            </View>)}
            {!selectedEvents.length ? <Text style={[styles.empty, muted]}>{empty}</Text> : null}
          </View>
        </ScrollView> : null}
      </View>
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  body: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 10 },
  back: { minWidth: homeControl, minHeight: homeControl, alignItems: 'center', justifyContent: 'center' },
  headerBody: { flex: 1, minWidth: 0, gap: 4 },
  title: { fontSize: 24, fontWeight: '800' },
  meta: { fontSize: 14 },
  weekNav: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingHorizontal: 16, marginBottom: 4 },
  weekButton: { minHeight: homeControl, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 8 },
  weekLabel: { fontSize: 14, fontWeight: '700' },
  content: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 24 },
  list: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  row: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10 },
  date: { minWidth: 44, fontSize: 16, fontWeight: '800', flexShrink: 0 },
  time: { minWidth: 48, fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  rowBody: { flex: 1, minWidth: 0, gap: 4 },
  eventTitle: { fontSize: 16, fontWeight: '700' },
  empty: { padding: 16, fontSize: 15 },
  hidden: { opacity: 0 },
  notice: { marginHorizontal: 16, marginBottom: 8, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 10, gap: 6 },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  retry: { alignSelf: 'flex-start', minHeight: homeControl, justifyContent: 'center', paddingHorizontal: 6 },
});
