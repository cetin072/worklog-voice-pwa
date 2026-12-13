import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import type { BriefingSchedule, BriefingTask, MobileBriefing } from '@/src/platform/worklog-api';
import { homeControl, type HomePalette } from '@/src/ui/theme';
import { seoulDate } from './home-calendar-model';
import { buildPersonalBriefing, loadBriefingFolders, personalBriefingTasks } from './personal-briefing';

type Props = {
  client: PlatformSupabaseClient;
  ownerId: string;
  briefing: MobileBriefing;
  structure: MobileBriefing['structure'];
  now: number;
  palette: HomePalette;
  startCollapsed: boolean;
  formatSchedule(schedule: BriefingSchedule): string;
  onTask(task: BriefingTask): void;
  onSchedule(schedule: BriefingSchedule): void;
};

const pageSize = 5;
const emptyFolders = new Map<string, string>();

export function PersonalBriefingPanel({ client, ownerId, briefing, structure, now, palette, startCollapsed, formatSchedule, onTask, onSchedule }: Props) {
  const [open, setOpen] = useState(!startCollapsed);
  const [expanded, setExpanded] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [snapshot, setSnapshot] = useState<{ ownerId: string; briefing: MobileBriefing; folders: Map<string, string> | null }>();
  const folders = snapshot?.ownerId === ownerId && snapshot.briefing === briefing ? snapshot.folders : undefined;
  useEffect(() => {
    if (!open || folders !== undefined) return;
    let active = true;
    void loadBriefingFolders(client, ownerId, personalBriefingTasks(briefing))
      .catch(() => null)
      .then(result => { if (active) setSnapshot({ ownerId, briefing, folders: result }); });
    return () => { active = false; };
  }, [open, client, ownerId, briefing, folders]);

  // Home has already merged resurfaced tasks and replaced recurring masters with their occurrences.
  const { priorities, groups, nextSchedule } = useMemo(() => buildPersonalBriefing(
    { ...briefing, structure, resurface: [] }, folders || emptyFolders, now,
  ), [briefing, structure, folders, now]);
  const text = { color: palette.text }, muted = { color: palette.muted }, accent = { color: palette.accent };
  const row = [styles.row, { borderTopColor: palette.line }];
  const today = useMemo(() => seoulDate(now), [now]);
  function taskRow(task: BriefingTask, index: number) {
    const due = task.dueKey;
    const date = due === today ? '오늘' : due?.slice(0, 4) === today.slice(0, 4) ? due.slice(5).replace('-', '/') : due;
    return <Pressable key={task.pageId || index} accessibilityRole="button" disabled={!task.pageId}
      accessibilityLabel={`${task.title || '업무'} 열기`} onPress={() => onTask(task)} style={row}>
      <Text style={[styles.body, text]} numberOfLines={2}>{task.title || '업무'}</Text>
      {due ? <Text style={[styles.meta, due < today ? { color: palette.sunday } : muted]}>{[date, task.dueTime].filter(Boolean).join(' ')}</Text> : null}
    </Pressable>;
  }
  return <View style={[styles.panel, { backgroundColor: palette.surface }]}>
    <Pressable style={styles.head} accessibilityRole="button" accessibilityLabel="개인 브리핑"
      accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)}>
      <Text style={[styles.title, text]}>개인 브리핑</Text>
      <Text style={[styles.meta, accent]}>{open ? '접기' : '펼치기'}</Text>
    </Pressable>
    {open ? <>
      {nextSchedule ? <Pressable accessibilityRole="button" style={[styles.next, { backgroundColor: palette.selected }]} onPress={() => onSchedule(nextSchedule)}>
        <Text style={[styles.meta, accent]}>업무수첩 다음 일정 · {formatSchedule(nextSchedule)}</Text>
        <Text style={[styles.title, text]} numberOfLines={2}>{nextSchedule.title || '일정'}</Text>
      </Pressable> : <Text style={[styles.meta, muted]}>브리핑에 표시할 다음 일정이 없습니다.</Text>}
      {priorities.length ? <><Text style={[styles.section, muted]}>우선 확인</Text>{priorities.map(taskRow)}</> : null}
      {groups.length ? <>
        <Text style={[styles.section, muted]}>폴더별 업무 · 브리핑 기준</Text>
        {folders === null ? <Pressable style={row} accessibilityRole="button" accessibilityLabel="폴더 다시 불러오기" onPress={() => setSnapshot(undefined)}>
          <Text style={[styles.preview, muted]}>폴더 확인 실패</Text>
          <Text style={[styles.meta, accent]}>폴더 다시 불러오기</Text>
        </Pressable> : null}
        {folders === undefined ? <Text style={[styles.meta, muted]}>폴더 확인 중…</Text> : groups.map(({ name, tasks }) => {
          const selected = expanded === name;
          return <View key={name}>
            <Pressable style={row} accessibilityRole="button" accessibilityLabel={`${name} ${tasks.length}건`}
              accessibilityState={{ expanded: selected }} onPress={() => { setExpanded(selected ? '' : name); setLimit(pageSize); }}>
              <Text style={[styles.folder, text]} numberOfLines={1}>{name}</Text>
              <Text style={[styles.meta, accent]}>{tasks.length}건</Text>
              <Text style={[styles.preview, muted]} numberOfLines={1}>{tasks[0].title}</Text>
              <Text style={muted}>{selected ? '⌃' : '⌄'}</Text>
            </Pressable>
            {selected ? <View style={styles.details}>
              {tasks.slice(0, limit).map(taskRow)}
              {tasks.length > limit ? <Pressable style={row} accessibilityRole="button" onPress={() => setLimit(n => n + pageSize)}>
                <Text style={[styles.meta, accent]}>더 보기 · {tasks.length - limit}건 남음</Text>
              </Pressable> : null}
            </View> : null}
          </View>;
        })}
      </> : <Text style={[styles.section, muted]}>브리핑에 표시할 업무가 없습니다.</Text>}
    </> : null}
  </View>;
}

const styles = StyleSheet.create({
  panel: { borderRadius: 14, paddingHorizontal: 14, paddingBottom: 8 },
  head: { minHeight: homeControl, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 17, fontWeight: '800' },
  next: { padding: 12, gap: 4, borderRadius: 10 },
  section: { fontSize: 13, fontWeight: '700', paddingTop: 14, paddingBottom: 6 },
  row: { minHeight: homeControl, paddingVertical: 6, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  body: { flex: 1, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  meta: { fontSize: 13, fontWeight: '600' },
  folder: { maxWidth: '40%', fontSize: 15, fontWeight: '700' },
  preview: { flex: 1, fontSize: 14 },
  details: { paddingLeft: 12 },
});
