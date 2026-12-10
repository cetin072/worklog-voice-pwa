import { Pressable, StyleSheet, Text, View } from 'react-native';
import { homeControl, type HomePalette } from '@/src/ui/theme';

export function HomeOverviewPanel({ date, tasks, schedules, overdue, palette, showTasks, showSchedules, showOverdue }: {
  date: string; tasks: number | null; schedules: number | null; overdue: number | null; palette: HomePalette;
  showTasks(): void; showSchedules(): void; showOverdue(): void;
}) {
  const stats = [
    { title: '오늘 마감', count: tasks, action: showTasks, highlight: false },
    { title: '오늘 일정', count: schedules, action: showSchedules, highlight: false },
    { title: '기한 지남', count: overdue, action: showOverdue, highlight: (overdue ?? 0) > 0 },
  ];
  return <View style={[styles.panel, { backgroundColor: palette.overview }]}>
    <Text accessibilityRole="header" style={[styles.date, { color: palette.overviewText }]}>{date}</Text>
    <View style={styles.grid}>
      {stats.map(({ title, count, action, highlight }, index) => <Pressable key={title}
        accessibilityRole="button" disabled={count === null} accessibilityState={{ disabled: count === null }} accessibilityLabel={`${title} ${count === null ? '건수 확인 중' : count + '건'}`}
        style={({ pressed }) => [styles.stat, index > 0 && { borderLeftWidth: StyleSheet.hairlineWidth, borderLeftColor: palette.overviewDivider }, pressed && styles.pressed]}
        onPress={action}>
        <Text style={[styles.count, { color: highlight ? palette.late : palette.overviewText }]}>{count ?? '—'}</Text>
        <Text style={[styles.label, { color: palette.overviewMuted }]}>{title}</Text>
      </Pressable>)}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  panel: { borderRadius: 14, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 8, gap: 6 },
  date: { fontSize: 19, fontWeight: '800' },
  grid: { flexDirection: 'row', alignItems: 'stretch' },
  stat: { flex: 1, minWidth: 0, minHeight: homeControl, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', paddingBottom: 2 },
  count: { fontSize: 24, fontWeight: '800', fontVariant: ['tabular-nums'] },
  label: { fontSize: 12, textAlign: 'center', fontWeight: '600' },
  pressed: { opacity: 0.72 },
});
