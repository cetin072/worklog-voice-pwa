import { ThemedText as Text, ThemedTextInput as TextInput } from '@/src/ui/themed-controls';
import { createThemedStyles, folderColor } from '@/src/ui/theme';
import { useThemeStyles } from '@/src/ui/appearance-provider';
import { LineIcon } from '@/src/ui/line-icon';
import { useMobileTheme } from '@/src/ui/appearance-provider';
import { WorkDocuments } from './work-documents';
import { workspaceStyles as workspaceThemes } from '@/src/ui/workspace-styles';
import { recordRowStyles as recordRowThemes } from '@/src/ui/record-row-styles';
import { RecordCompleteButton } from '@/src/ui/record-complete-button';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { randomUUID } from 'expo-crypto';
import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import type { BriefingTask } from '@/src/platform/worklog-api';

import { seoulDate } from '../home/home-calendar-model';
import { canMoveFolder, folderPath, loadWorkOverview, organizeRecord, saveFolder, type FolderRecord, type WorkFolder, type WorkOverview, type WorkScope, type WorkSection } from './work-folders-store';

type Props = {
  createNoteRef: { current: (() => void) | null };
  initialFolder?: string | null; initialSection?: WorkSection; onViewChange?: (scope: WorkScope, section: WorkSection) => void; client: PlatformSupabaseClient;
  userId: string; revision: number; busy: boolean;
  onCompleteNote: (record: FolderRecord) => Promise<boolean>;
  onComplete: (task: BriefingTask, onError: (message: string) => void) => Promise<boolean>;
  onJournal: () => void; onSearch: () => void;
  onEdit: (record: FolderRecord) => void; onDelete: (record: FolderRecord) => void; onReminder: (record: FolderRecord) => void;
  onReview?: (record: FolderRecord) => void;
  onConvertNote: (record: FolderRecord) => void;
  onAddDocumentTask: (document: { id: string; title: string; folder_id: string | null }) => Promise<void>;
};
export function WorkFolders({ createNoteRef, client, userId, revision, initialFolder, initialSection = 'tasks', busy: externalBusy,
  onViewChange, onCompleteNote, onComplete, onJournal, onSearch, onEdit, onDelete, onReminder, onReview, onConvertNote, onAddDocumentTask }: Props) {
  const theme = useMobileTheme();
  const [filterOpen, setFilterOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [query, setQuery] = useState('');
  const styles = useThemeStyles(themedStyles);
  // undefined means all; null explicitly means unclassified (including after conversion).
  const [scope, setScope] = useState<WorkScope>(initialFolder === undefined ? 'all' : initialFolder);
  const [section, setSection] = useState<WorkSection>(initialSection);
  const [snapshot, setSnapshot] = useState<WorkOverview | null>(null);
  const [loadedKey, setLoadedKey] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [nextOffset, setNextOffset] = useState(0);
  const [editor, setEditor] = useState<WorkFolder | null>(null);
  const [moving, setMoving] = useState<FolderRecord | WorkFolder | null>(null);
  const [menu, setMenu] = useState<'workspace' | FolderRecord | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [completionError, setCompletionError] = useState<{ id: string; message: string } | null>(null);
  const epoch = useRef(0), locked = useRef(false), mounted = useRef(true);
  const folderNameInput = useRef<TextInput>(null);
  const key = `${scope}:${section}`;
  const folders = snapshot?.folders || [];
  const currentFolder = folders.find(item => item.id === scope);
  const sameScope = loadedKey === key;
  const term = query.toLowerCase();
  const today = seoulDate();
  const folderTint = (path: string) => folderColor(path.split(' / ')[0], theme.palette);
  const records = sameScope ? (snapshot?.records || []).filter(row => !term ||
    [row.title, row.content, row.original_text].some(field => field?.toLowerCase().includes(term))) : [];
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; epoch.current++; }; }, []);
  useEffect(() => { setScope(initialFolder === undefined ? 'all' : initialFolder); setSection(initialSection); }, [initialFolder, initialSection]);
  useEffect(() => { onViewChange?.(scope, section); }, [scope, section]);
  useEffect(() => {
    const request = ++epoch.current;
    // Keep confirmed counts and rows during refresh. A different scope never shows old rows.
    setLoading(true); setError('');
    async function fetchOverview() {
      const result = await loadWorkOverview(client, scope, section);
      if (!query || section === 'notes') return result;
      let offset = result.records.length;
      while (request === epoch.current && offset < result.total_count) {
        const page = await loadWorkOverview(client, scope, section, offset);
        if (!page.records.length) break;
        result.records.push(...page.records);
        offset += page.records.length;
      }
      return result;
    }
    void fetchOverview()
      .then(next => { if (request === epoch.current) { setSnapshot(next); setNextOffset(next.records.length); setLoadedKey(key); } })
      .catch(e => { if (request === epoch.current) setError(e.message); })
      .finally(() => { if (request === epoch.current) setLoading(false); });
    return () => { epoch.current++; };
  }, [client, scope, section, revision, refresh, query]);

  async function mutate(action: () => Promise<void>) {
    if (locked.current || externalBusy) return;
    locked.current = true; setBusy(true); setError('');
    try {
      await action();
      if (!mounted.current) return;
      setEditor(null); setMoving(null); setMenu(null); setRefresh(n => n + 1);
    } catch (e) { if (mounted.current) setError(e instanceof Error ? e.message : '저장 확인이 필요합니다. 새로고침해주세요.'); }
    finally { locked.current = false; if (mounted.current) setBusy(false); }
  }
  async function loadMore() {
    if (locked.current || loading || !snapshot || !sameScope) return;
    locked.current = true; setLoading(true); setError('');
    const request = epoch.current;
    try {
      const next = await loadWorkOverview(client, scope, section, nextOffset);
      if (request === epoch.current) { setNextOffset(nextOffset + next.records.length); setSnapshot(current => current && ({ ...next, records: [...current.records, ...next.records.filter(row => !current.records.some(item => item.id === row.id))] })); }
    } catch (e) { if (request === epoch.current) setError(e instanceof Error ? e.message : '더 불러오지 못했습니다.'); }
    finally { locked.current = false; if (request === epoch.current) setLoading(false); }
  }
  const mutationBusy = busy || externalBusy || completingId !== null;
  const disabled = mutationBusy || loading;

  async function completeRecord(record: FolderRecord) {
    if (locked.current || disabled) return;
    locked.current = true;
    setCompletingId(record.id);
    setCompletionError(null);
    try {
      const saved = await onComplete({
        pageId: record.id,
        title: record.title,
        status: record.status === 'waiting' ? '대기' : record.status === 'needs_review' ? '확인필요' : '진행중',
        nextAttentionAt: record.next_attention_at || undefined,
      }, message => { if (mounted.current) setCompletionError({ id: record.id, message }); });
      if (saved && mounted.current) {
        setSnapshot(current => current && { ...current, records: current.records.filter(row => row.id !== record.id) });
      }
    } finally {
      locked.current = false;
      if (mounted.current) setCompletingId(null);
    }
  }

  const button = (label: string, action: () => void, off = disabled, text = label) => <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={off} style={[styles.button, off && styles.disabled]} onPress={action}><Text style={styles.buttonText}>{text}</Text></Pressable>;
  const closeDialog = () => { if (!busy) { setEditor(null); setMoving(null); setMenu(null); } };
  const scopeButton = (value: WorkScope, label: string, count?: number) => <Pressable key={value ?? 'unclassified'} accessibilityRole="button" accessibilityLabel={section === 'tasks' ? `${label} ${count ?? '확인 중'}개 할 일` : label} accessibilityState={{ selected: scope === value }} disabled={busy || externalBusy} style={[styles.folder, scope === value && styles.active]} onPress={() => { setScope(value); setExpanded(null); setFilterOpen(false); }}><Text style={[styles.folderName, scope === value && styles.selectedText]}>{label}</Text>{section === 'tasks' ? <Text style={[styles.count, value !== 'all' && { color: folderTint(label) }]}>{count ?? '—'}</Text> : null}</Pressable>;
  return <View style={styles.card}>
    <View style={styles.heading}><Text style={styles.title}>업무</Text><View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel="목록 검색" accessibilityState={{expanded: searchOpen}} style={styles.menuButton} onPress={() => { setSearchOpen(!searchOpen); setQuery(''); setDraft(''); }}><LineIcon name="search" color={theme.colors.link} /></Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="업무 메뉴" style={styles.menuButton} onPress={() => setMenu('workspace')}><LineIcon name="more" color={theme.colors.link} /></Pressable>
    </View></View>
    <View style={styles.tabs}>{([['tasks', '할 일'], ['notes', '메모·자료'], ['completed', '완료']] as const).map(([value, label]) => <Pressable key={value} accessibilityRole="tab" accessibilityState={{ selected: section === value }} disabled={busy || externalBusy} style={[styles.tab, section === value && styles.active]} onPress={() => { setSection(value); setExpanded(null); }}><Text style={[styles.tabText, section === value && styles.selectedText]}>{label}</Text></Pressable>)}</View>
    <Pressable accessibilityRole="button" accessibilityLabel="폴더 선택" accessibilityState={{ expanded: filterOpen }} style={styles.refresh} onPress={() => setFilterOpen(!filterOpen)}><Text style={[styles.link, scope !== 'all' && { color: folderTint(folderPath(folders, scope)) }]}>{scope === 'all' ? '전체 폴더' : folderPath(folders, scope)} {filterOpen ? '⌃' : '⌄'}</Text></Pressable>
    {filterOpen ? <>
    <View style={styles.folders}>
      {scopeButton('all', '전체', snapshot?.all_tasks)}
      {scopeButton(null, '미분류', snapshot?.unclassified_tasks)}
      {folders.map(item => scopeButton(item.id, folderPath(folders, item.id), item.task_count))}
    </View>
    </> : null}
    {searchOpen ? <View>
      <TextInput accessibilityLabel="현재 목록 검색" autoFocus placeholder="제목·본문 검색" value={draft} maxLength={160} onChangeText={setDraft} onSubmitEditing={() => setQuery(draft.trim())} returnKeyType="search" style={styles.input} />
      <View style={styles.actions}>{button('검색', () => setQuery(draft.trim()), false)}{button('과거 기록 검색', onSearch, false)}</View>
    </View> : null}
    {section !== 'tasks' ? <WorkDocuments createNoteRef={createNoteRef} search={query} key={key} completedOnly={section === 'completed'} onCompleteNote={onCompleteNote}
      client={client} owner={userId} scope={scope} folders={folders} revision={`${revision}:${refresh}`}
      notes={sameScope ? snapshot : null} busy={mutationBusy}
      onEditNote={onEdit} onDeleteNote={onDelete} onConvertNote={onConvertNote} onReminderNote={onReminder}
      onMoveNote={record => setMoving(record)} onAddDocumentTask={onAddDocumentTask} /> : null}
    {section === 'completed' ? <Pressable accessibilityRole="button" accessibilityLabel="날짜별 업무일지" style={styles.refresh} onPress={onJournal}><Text style={styles.link}>날짜별 업무일지 ›</Text></Pressable> : null}
    {section !== 'notes' && loading ? <Text accessibilityLiveRegion="polite" style={styles.help}>{snapshot ? '갱신 중…' : '불러오는 중…'}</Text> : null}
    {busy ? <Text accessibilityLiveRegion="polite" style={styles.help}>저장 확인 중…</Text> : null}
    {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
    {section === 'tasks' && sameScope && !loading && !error && !records.length ? <Text style={styles.empty}>{query ? '검색 결과가 없습니다.' : '남은 할 일이 없습니다.'}</Text> : null}
    {section !== 'notes' && records.map(record => {
      const path = folderPath(folders, record.folder_id);
      const due = record.due_at ? seoulDate(record.due_at) : '';
      const late = !!due && due < today;
      return <View key={record.id} style={styles.record}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${record.title} 내용 보기`} accessibilityState={{ expanded: expanded === record.id }} style={styles.open} onPress={() => setExpanded(value => value === record.id ? null : record.id)}>
          <Text style={styles.text}>{section === 'completed' ? '✓ ' : ''}{record.title}</Text>
          {record.has_linked_schedule ? <Text style={styles.help}>일정 연결 · 완료해도 일정은 유지됩니다</Text> : null}
          {scope === 'all' || (currentFolder && record.folder_id !== currentFolder.id) ? <Text style={[styles.help, { color: folderTint(path) }]}>{path}</Text> : null}
          {section === 'completed' ? <Text style={styles.help}>완료 {record.completed_at || record.acknowledged_at ? seoulDate(record.completed_at || record.acknowledged_at!) : '날짜 미확인'}</Text> : due ? <Text style={[styles.help, late && { color: theme.palette.sunday }]}>{late ? '기한 지남 · ' : '기한 '}{due}</Text> : null}
        </Pressable>
        <View style={styles.recordActions}>
          {section !== 'completed' ? <RecordCompleteButton label={`${record.title} 완료`} disabled={disabled} pending={completingId === record.id} onPress={() => void completeRecord(record)} /> : null}
        </View>
        {completionError?.id === record.id ? <Text accessibilityLiveRegion="polite" style={styles.error}>{completionError.message}</Text> : null}
        {expanded === record.id ? <View style={styles.details}>
          <Text selectable style={styles.body}>{record.content || record.original_text || '추가 본문이 없습니다.'}</Text>
          {!record.has_linked_schedule ? button(`${record.title} 관리`, () => setMenu(record), disabled, '관리') : null}
        </View> : null}
      </View>;
    })}
    {section !== 'notes' && sameScope && snapshot && nextOffset < snapshot.total_count ? button('더 불러오기', () => void loadMore(), disabled || Boolean(error)) : null}
    {editor || moving || menu ? <Modal transparent animationType="fade" onShow={() => editor && folderNameInput.current?.focus()} onRequestClose={closeDialog}>
      <KeyboardAvoidingView style={styles.editorOverlay} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={styles.editorScroll} contentContainerStyle={styles.editorContent} keyboardShouldPersistTaps="handled">
          <View style={styles.editorDialog} accessibilityViewIsModal>
            {editor ? <>
              <Text accessibilityRole="header" style={styles.title}>{editor.version === -1 ? '새 폴더' : '폴더 이름 변경'}</Text>
              <TextInput ref={folderNameInput} accessibilityLabel="폴더 이름" placeholder="폴더 이름" value={editor.name} maxLength={60} editable={!busy} style={styles.input} onChangeText={name => setEditor({ ...editor, name })} returnKeyType="done" onSubmitEditing={() => { if (!disabled && editor.name.trim()) void mutate(() => saveFolder(client, editor, userId)); }} />
              {button('폴더 저장', () => void mutate(() => saveFolder(client, editor, userId)), disabled || !editor.name.trim())}
            </> : moving ? <>
              <Text accessibilityRole="header" style={styles.title}>폴더 이동</Text><Text style={styles.help}>{'title' in moving ? moving.title : moving.name}</Text>
              {[null, ...folders.filter(item => 'title' in moving || canMoveFolder(folders, moving.id, item.id)).map(item => item.id)].map(id => <View key={id || 'root'}>{button(id ? folderPath(folders, id) : ('title' in moving ? '미분류로 이동' : '최상위로 이동'), () => void mutate(() => 'title' in moving ? organizeRecord(client, moving, { folder: id }, userId) : saveFolder(client, { ...moving, parent_id: id }, userId)))}</View>)}
            </> : menu === 'workspace' ? <>
              <Text accessibilityRole="header" style={styles.title}>업무 메뉴</Text>
              {button(currentFolder ? '하위 폴더 만들기' : '폴더 만들기', () => { setMenu(null); setEditor({ id: randomUUID(), name: '', parent_id: currentFolder?.id || null, version: -1 }); }, disabled || !snapshot)}
              {button('새로고침', () => { setMenu(null); setRefresh(n => n + 1); })}
              {button('날짜별 업무일지', () => { setMenu(null); onJournal(); }, false)}
              {currentFolder ? <>{button('폴더 이름 변경', () => { setEditor({ ...currentFolder }); setMenu(null); })}{button('폴더 이동', () => { setMoving(currentFolder); setMenu(null); })}</> : null}
              <Text style={styles.help}>음성으로 폴더 이름을 말하면 자동 분류합니다. 이름이 없거나 모호하면 미분류에 저장합니다. 폴더 숫자는 하위 폴더를 포함한 남은 할 일 수입니다.</Text>
            </> : menu ? <>
              <Text accessibilityRole="header" style={styles.title}>{menu.title}</Text>
              {section !== 'completed' ? button('편집', () => { setMenu(null); onEdit(menu); }) : null}
              {button('폴더 이동', () => { setMoving(menu); setMenu(null); })}
              {section === 'tasks' && onReview ? button('다시 확인 날짜', () => { const record = menu; setMenu(null); onReview(record); }) : null}
              {section !== 'completed' ? button('알림 설정', () => { const record = menu; setMenu(null); onReminder(record); }) : null}
              {button('삭제', () => { const record = menu; setMenu(null); onDelete(record); })}
            </> : null}
            {busy ? <Text accessibilityLiveRegion="polite" style={styles.help}>저장 확인 중…</Text> : null}
            {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
            {button(editor ? '편집 취소' : moving ? '이동 취소' : '닫기', closeDialog, busy)}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal> : null}
  </View>;
}
const themedStyles = createThemedStyles(mobileTheme => {
  const workspaceStyles = workspaceThemes[mobileTheme.mode];
  const recordRowStyles = recordRowThemes[mobileTheme.mode];
  return StyleSheet.create({
  card: workspaceStyles.card, heading: workspaceStyles.heading, refresh: workspaceStyles.refresh,
  link: workspaceStyles.link, title: workspaceStyles.title, text: recordRowStyles.taskTitle, help: recordRowStyles.taskMeta,
  body: { ...recordRowStyles.taskMeta, color: mobileTheme.colors.text }, empty: { ...workspaceStyles.empty, paddingVertical: 20 },
  actions: { flexDirection: 'row', gap: 4, alignItems: 'center' },
  folders: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  folder: { minHeight: mobileTheme.size.touchTarget, width: '48%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: 4, padding: 8, borderWidth: 1, borderColor: mobileTheme.colors.border, borderRadius: 12 },
  folderName: { ...recordRowStyles.taskMeta, color: mobileTheme.colors.text, flex: 1, fontWeight: '600' },
  count: { ...recordRowStyles.taskMeta, fontWeight: '700', fontVariant: ['tabular-nums'] },
  scopeLabel: { ...recordRowStyles.taskMeta, paddingTop: 6 },
  tabs: { flexDirection: 'row', gap: 6, paddingBottom: 6 },
  tab: { ...workspaceStyles.filter, flex: 1, alignItems: 'center', paddingHorizontal: 2 },
  tabText: { ...recordRowStyles.taskMeta, color: mobileTheme.colors.text, fontWeight: '700' },
  active: workspaceStyles.filterActive, selectedText: { color: mobileTheme.colors.link },
  button: { minHeight: 48, justifyContent: 'center', padding: 10, borderRadius: mobileTheme.radius.control, backgroundColor: mobileTheme.colors.surface, borderWidth: 1, borderColor: mobileTheme.colors.border },
  buttonText: { color: mobileTheme.colors.link, fontSize: 14, fontWeight: '700' }, disabled: { opacity: 0.5 },
  menuButton: { minWidth: 48, minHeight: 48, justifyContent: 'center', paddingHorizontal: 6 },
  editorOverlay: { flex: 1, backgroundColor: mobileTheme.colors.scrim }, editorScroll: { flex: 1 },
  editorContent: { flexGrow: 1, justifyContent: 'center', padding: 20 },
  editorDialog: { width: '100%', maxWidth: 460, alignSelf: 'center', padding: 20, gap: 12, borderRadius: 16, backgroundColor: mobileTheme.colors.surface },
  input: { minHeight: 48, padding: 12, borderWidth: 1, borderColor: mobileTheme.colors.border, borderRadius: 12, color: mobileTheme.colors.text },
  details: { width: '100%', gap: 8 },
  record: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingVertical: 10, borderTopWidth: 1, borderTopColor: mobileTheme.colors.borderSubtle },
  recordActions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  open: { flexGrow: 1, flexBasis: '60%', minHeight: 48, gap: 4, justifyContent: 'center' },
  error: { color: mobileTheme.colors.danger, lineHeight: 22 },
});
});
