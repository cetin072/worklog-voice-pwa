import { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { secureSessionStorage } from '@/src/platform/secure-storage';
import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import type { BriefingSchedule, BriefingTask, MobileBriefing } from '@/src/platform/worklog-api';
import { homeControl, folderColor, type HomePalette } from '@/src/ui/theme';
import { seoulDate } from './home-calendar-model';
import { buildPersonalBriefing, loadBriefingFolders, personalBriefingTasks } from './personal-briefing';
import { moveRow, orderedRows, parseBriefingOrder, type BriefingOrder } from './briefing-order';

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
  onComplete(task: BriefingTask, onError: (message: string) => void): Promise<boolean>;
  busy: boolean;
};

const pageSize = 5;
const emptyFolders = new Map<string, string>();
const taskId = (task: BriefingTask) => task.pageId || '';

function useBriefingOrder(ownerId: string, open: boolean) {
  const storageKey = 'briefing-order-v1.' + ownerId;
  const [saved, setSaved] = useState<BriefingOrder>();
  const [draft, setDraft] = useState<BriefingOrder>();
  const [saving, setSaving] = useState(false);
  const [orderError, setOrderError] = useState('');
  const savingRef = useRef(false);
  useEffect(() => {
    if (!open || saved) return;
    setOrderError('');
    let active = true;
    async function read() {
      try {
        const order = parseBriefingOrder(await secureSessionStorage.getItem(storageKey));
        if (active) setSaved(order);
      } catch {
        if (active) setOrderError('순서를 불러오지 못했습니다. 접었다 펼쳐 다시 시도하세요.');
      }
    }
    void read();
    return () => { active = false; };
  }, [open, storageKey, saved]);

  function cancel() {
    setDraft(undefined);
    setOrderError('');
  }

  async function save() {
    if (!draft || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await secureSessionStorage.setItem(storageKey, JSON.stringify(draft));
      setSaved(draft);
      cancel();
    } catch {
      setOrderError('순서 저장 실패 · 다시 저장해 주세요.');
    } finally {
      setSaving(false);
      savingRef.current = false;
    }
  }

  return { saved, draft, setDraft, saving, cancel, save, orderError };
}

export function PersonalBriefingPanel({ client, ownerId, briefing, structure, now, palette, startCollapsed,
  formatSchedule, onTask, onSchedule, onComplete, busy }: Props) {
  const [open, setOpen] = useState(!startCollapsed);
  const [expanded, setExpanded] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const [snapshot, setSnapshot] = useState<{ ownerId: string; briefing: MobileBriefing; folders: Awaited<ReturnType<typeof loadBriefingFolders>> | null }>();
  const cached = snapshot?.ownerId === ownerId ? snapshot : undefined;
  const folders = cached?.briefing === briefing ? cached.folders : undefined;
  useEffect(() => {
    if (!open || folders !== undefined) return;
    let active = true;
    void loadBriefingFolders(client, ownerId, personalBriefingTasks(briefing))
      .catch(() => null)
      .then(result => { if (active) setSnapshot({ ownerId, briefing, folders: result }); });
    return () => { active = false; };
  }, [open, client, ownerId, briefing, folders]);

  const { saved, draft, setDraft, saving, cancel, save, orderError } = useBriefingOrder(ownerId, open);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const inFlight = useRef(false);

  async function complete(task: BriefingTask) {
    if (busy || inFlight.current || !task.pageId) return;
    inFlight.current = true;
    setPending(task.pageId);
    setError('');
    try {
      let reason = '';
      const ok = await onComplete(task, message => { reason = message; });
      if (!ok) setError(reason || '완료를 확인하지 못했습니다. 다시 시도해 주세요.');
    } catch {
      setError('완료를 확인하지 못했습니다. 다시 시도해 주세요.');
    } finally {
      setPending('');
      inFlight.current = false;
    }
  }

  // Retain folder labels while refreshing the same account after a completion.
  const labels = cached?.folders?.labels || emptyFolders;
  const rootIds = cached?.folders?.rootIds || emptyFolders;
  const model = useMemo(() => buildPersonalBriefing(briefing, labels, now, structure),
    [structure, briefing, labels, now]);
  const { nextSchedule } = model;
  const order = draft || saved || {};
  const groupId = (group: { name: string }) => rootIds.get(group.name) || group.name;
  const defaultOrder = ['미분류', '반복 업무', ...rootIds.values()];
  const groups = orderedRows(model.groups, order.folders || defaultOrder, groupId);
  const priorities = orderedRows(model.priorities, order.priority, taskId);
  const today = useMemo(() => seoulDate(now), [now]);
  const text = { color: palette.text }, muted = { color: palette.muted }, accent = { color: palette.accent };
  const row = [styles.row, { borderTopColor: palette.line }];
  const color = (name: string) => folderColor(name, palette);
  const groupIds = groups.map(groupId);

  function arrows(scope: string, ids: string[], index: number, title: string) {
    if (!draft || ids.length < 2) return null;
    return ([-1, 1] as const).map(direction => {
      const off = saving || !ids[index] || !ids[index + direction];
      return <Pressable key={direction} disabled={off} accessibilityRole="button"
        accessibilityLabel={title + (direction < 0 ? ' 위로' : ' 아래로')}
        style={[styles.control, off && styles.disabled]}
        onPress={() => {
          setDraft({ ...draft, [scope]: moveRow(ids, index, direction) });
          if (scope.startsWith('folder.') && index + direction >= limit) setLimit(limit + pageSize);
        }}>
        <Text style={[styles.arrow, accent]}>{direction < 0 ? '↑' : '↓'}</Text>
      </Pressable>;
    });
  }

  function taskRows(tasks: BriefingTask[], scope: string, count = tasks.length) {
    const ids = tasks.map(taskId);
    return tasks.slice(0, count).map((task, index) => {
      const title = task.title || '업무';
      const due = task.dueKey;
      const date = due === today ? '오늘' : due?.slice(0, 4) === today.slice(0, 4) ? due.slice(5).replace('-', '/') : due;
      const late = !!due && due < today;
      const folder = task.pageId?.startsWith('repeat:') ? '반복 업무' : labels.get(taskId(task));
      const processing = pending === task.pageId;
      const disabled = busy || !!pending;
      return <View key={task.pageId || index} style={row}>
        {!draft && task.pageId ? <Pressable accessibilityRole="checkbox" accessibilityLabel={title + ' 완료 처리'}
          accessibilityState={{ checked: false, busy: processing, disabled }} disabled={disabled}
          style={[styles.control, styles.checkTarget]} onPress={() => void complete(task)}>
          {processing ? <Text style={accent}>…</Text> :
            <View style={[styles.box, { borderColor: folder ? color(folder) : palette.muted }]} />}
        </Pressable> : null}
        <Pressable style={styles.content} accessibilityRole="button" disabled={!task.pageId || !!draft}
          accessibilityLabel={title + ' 열기'} onPress={() => onTask(task)}>
          <Text style={[styles.body, text]} numberOfLines={draft ? 3 : 2}>{title}</Text>
          {due ? <Text style={[styles.meta, late ? { color: palette.sunday } : muted]}>
            {[late && '기한 지남 ·', date, task.dueTime].filter(Boolean).join(' ')}
          </Text> : null}
        </Pressable>
        {arrows(scope, ids, index, title)}
      </View>;
    });
  }

  const actions = draft ? <View style={styles.actions}>
    <Pressable style={styles.control} disabled={saving} onPress={cancel} accessibilityRole="button">
      <Text style={[styles.meta, muted]}>취소</Text>
    </Pressable>
    <Pressable style={styles.control} disabled={saving} onPress={() => void save()} accessibilityRole="button">
      <Text style={[styles.meta, accent]}>{saving ? '저장 중' : '저장'}</Text>
    </Pressable>
  </View> : null;
  return <View style={[styles.panel, { backgroundColor: palette.surface }]}>
    <View style={styles.head}>
      {draft ? <Text style={[styles.title, text]}>순서 편집</Text> :
        <Pressable style={styles.toggle} accessibilityRole="button" accessibilityLabel="개인 브리핑"
          accessibilityState={{ expanded: open }} onPress={() => { setOpen(!open); setError(''); }}>
          <Text style={[styles.title, text]}>개인 브리핑</Text>
          <Text style={[styles.meta, accent]}>{open ? '접기' : '펼치기'}</Text>
        </Pressable>}
      {actions || (open && saved && folders && groups.length && (groups.length > 1 || groups[0].tasks.length > 1) ?
        <Pressable accessibilityRole="button" accessibilityLabel="순서 편집" disabled={!!pending}
          style={styles.edit} onPress={() => { setDraft({ ...saved, folders: groupIds }); setError(''); }}>
          <Text style={[styles.meta, accent]}>순서 편집</Text>
        </Pressable> : null)}
    </View>
    {open ? <>
      {orderError || error ? <Text style={[styles.meta, { color: palette.sunday }]} accessibilityLiveRegion="polite">{orderError || error}</Text> : null}
      {!draft && (nextSchedule ? <Pressable accessibilityRole="button" style={[styles.next, { backgroundColor: palette.selected }]} onPress={() => onSchedule(nextSchedule)}>
        <Text style={[styles.meta, accent]}>업무수첩 다음 일정 · {formatSchedule(nextSchedule)}</Text>
        <Text style={[styles.title, text]} numberOfLines={2}>{nextSchedule.title || '일정'}</Text>
      </Pressable> : <Text style={[styles.meta, muted]}>브리핑에 표시할 다음 일정이 없습니다.</Text>)}
      {priorities.length ? <><Text style={[styles.section, muted]}>우선 확인</Text>{taskRows(priorities, 'priority')}</> : null}
      {groups.length ? <>
        <Text style={[styles.section, muted]}>폴더별 업무</Text>
        {folders === null ? <Pressable style={row} accessibilityRole="button" accessibilityLabel="폴더 다시 불러오기" onPress={() => setSnapshot(undefined)}>
          <Text style={[styles.preview, muted]}>폴더 확인 실패</Text>
          <Text style={[styles.meta, accent]}>폴더 다시 불러오기</Text>
        </Pressable> : null}
        {!cached ? <Text style={[styles.meta, muted]}>폴더 확인 중…</Text> : groups.map((group, index) => {
          const { name } = group;
          const id = groupId(group);
          const scope = 'folder.' + id;
          const tasks = orderedRows(group.tasks, order[scope], taskId);
          const selected = expanded === id;
          return <View key={id}>
            <View style={row}>
              <Pressable style={[styles.folderHead, draft && styles.editFolder]} accessibilityRole="button" accessibilityLabel={name + ' ' + tasks.length + '건'}
                accessibilityState={{ expanded: selected }} onPress={() => { setExpanded(selected ? '' : id); setLimit(pageSize); }}>
                <View style={[styles.marker, { backgroundColor: color(name) }]} />
                <View style={styles.content}>
                  <View style={styles.nameLine}>
                    <Text style={[styles.folder, text]} numberOfLines={2}>{name}</Text>
                    <Text style={[styles.meta, { color: color(name) }]}>{tasks.length}건</Text>
                  </View>
                  {!selected && !draft ? <Text style={[styles.preview, muted]} numberOfLines={1}>{tasks[0].title}</Text> : null}
                </View>
                <Text style={[styles.chevron, muted]}>{selected ? '⌃' : '⌄'}</Text>
              </Pressable>
              {arrows('folders', groupIds, index, name)}
            </View>
            {selected ? <View style={styles.details}>
              {taskRows(tasks, scope, limit)}
              {tasks.length > limit ? <Pressable style={row} accessibilityRole="button" onPress={() => setLimit(n => n + pageSize)}>
                <Text style={[styles.meta, accent]}>더 보기 · {tasks.length - limit}건 남음</Text>
              </Pressable> : null}
            </View> : null}
          </View>;
        })}
      </> : <Text style={[styles.section, muted]}>브리핑에 표시할 업무가 없습니다.</Text>}
      {draft && orderError ? <Text style={[styles.meta, { color: palette.sunday }]}>{orderError}</Text> : null}
      {actions}
    </> : null}
  </View>;
}

const styles = StyleSheet.create({
  panel: { borderRadius: 14, paddingHorizontal: 14, paddingBottom: 8 },
  head: { minHeight: homeControl, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: homeControl },
  title: { fontSize: 17, fontWeight: '800', flexShrink: 1 },
  edit: { minHeight: homeControl, justifyContent: 'center', paddingLeft: 8 },
  next: { padding: 12, gap: 4, borderRadius: 10 },
  section: { fontSize: 13, fontWeight: '700', paddingTop: 13, paddingBottom: 6 },
  row: { minHeight: homeControl, flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth },
  content: { flex: 1, minWidth: 0, minHeight: homeControl, justifyContent: 'center', gap: 2, paddingVertical: 8 },
  body: { fontSize: 15, lineHeight: 21, fontWeight: '600' },
  meta: { fontSize: 13, fontWeight: '600' },
  control: { minWidth: homeControl, minHeight: homeControl, alignItems: 'center', justifyContent: 'center' },
  checkTarget: { marginLeft: -10 },
  box: { width: 20, height: 20, borderWidth: 2, borderRadius: 6 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end' },
  disabled: { opacity: 0.26 },
  arrow: { fontSize: 19, fontWeight: '700' },
  editFolder: { marginRight: 6, paddingRight: 4 },
  folderHead: { flexDirection: 'row', flex: 1, minWidth: 0, gap: 10, alignItems: 'center' },
  marker: { width: 4, borderRadius: 2, alignSelf: 'stretch', marginVertical: 13 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  folder: { flexShrink: 1, fontSize: 15, fontWeight: '700' },
  preview: { flexShrink: 1, fontSize: 14, lineHeight: 20 },
  chevron: { fontSize: 18, paddingBottom: 4 },
  details: { paddingLeft: 12 },
});
