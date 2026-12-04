import { ThemedIndicator as ActivityIndicator, ThemedText as Text } from '@/src/ui/themed-controls';
import { createThemedStyles } from '@/src/ui/theme';
import { useThemeStyles } from '@/src/ui/appearance-provider';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { usePlatform } from '@/src/providers/platform-provider';
import { getFreshAccessToken } from '@/src/platform/authenticated-access';

import { WorkRecordEditSheet } from '@/src/features/work/work-record-edit-sheet';
import { captureInbox, processCapture, readWorklogDetails, editCapture, undoCapture, restartCapture, applyCaptureSuggestion } from '@/src/features/capture/capture-runtime';
import { isUndatedCaptureReview, type CaptureEntry } from '@/src/features/capture/capture-inbox';

export default function CaptureScreen() {
  const styles = useThemeStyles(themedStyles);
  const { session, client } = usePlatform();
  const owner = session?.user.id || null;
  const { hash, shareAttempt, error: incomingError } = useLocalSearchParams<{ hash?: string; shareAttempt?: string; error?: string }>();
  const router = useRouter(); const insets = useSafeAreaInsets();
  const [entry, setEntry] = useState<CaptureEntry | null>(null);
  const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const [editing, setEditing] = useState(false); const [editLoading, setEditLoading] = useState(false);
  const [title, setTitle] = useState(''); const [date, setDate] = useState(''); const [time, setTime] = useState('');
  const [editReady, setEditReady] = useState(false); const [editError, setEditError] = useState('');
  const epoch = useRef(0);
  const editDirty = useRef({ title: false, date: false, time: false });
  const receive = useCallback(async () => {
    const current = ++epoch.current; setBusy(true);setError('');
    try {
      if (incomingError) throw new Error('CAPTURE_RECEIVE_FAILED');
      let next = hash && owner && await captureInbox.get(hash, null)
        ? await captureInbox.claim(hash, owner)
        : hash ? await captureInbox.get(hash, owner) : await captureInbox.pending(owner);
      if (!next && !owner) next = hash ? await captureInbox.get(hash, null) : await captureInbox.pending(null);
      if (!next) throw new Error('공유한 이미지가 준비되지 않았습니다. 이미지 한 장을 다시 공유해주세요.');
      if (current !== epoch.current) return;
      setEntry(next);
      if (owner && client && !next.undone) {
        next = await processCapture(next, client, owner);
        if (current !== epoch.current) return;
        setEntry(next);
      }
    } catch (e) {
      if (current === epoch.current) setError(incomingError
        ? '이미지를 가져오지 못했습니다. 이미지 한 장을 다시 공유하거나 직접 입력해주세요.'
        : e instanceof Error && e.message === 'CAPTURE_NO_TEXT'
          ? '글자를 읽지 못했습니다. 다시 공유하거나 직접 입력해주세요.'
          : e instanceof Error && e.message === 'CAPTURE_IMAGE_MISSING'
            ? '이전 등록에 사용한 사진이 없습니다. 같은 사진을 다시 공유해주세요.'
          : e instanceof Error && e.message === 'CAPTURE_RECORD_UNCONFIRMED'
            ? '저장 응답은 받았지만 서버 기록을 확인하지 못했습니다. 같은 캡처에서 다시 시도해 조회를 확인해주세요.'
          : e instanceof Error && e.message.includes('업무 저장 결과를 확인하지 못했습니다')
            ? '서버의 저장 결과가 불완전합니다. 같은 캡처에서 다시 시도하면 기존 요청으로 확인합니다.'
          : '자동 저장을 마치지 못했습니다. 로그인·네트워크를 확인하고 다시 시도해주세요.');
    } finally { if (current === epoch.current) setBusy(false); }
  }, [hash, owner, client, incomingError]);
  useEffect(() => { setEntry(null);setEditing(false);void receive();return () => { epoch.current++; }; }, [receive, shareAttempt]);
  const visible = entry && entry.owner === owner && (!hash || entry.hash === hash) ? entry : null;
  const id = visible?.saved?.dataCoreWorkRecordId || visible?.saved?.pageId;
  const confirmedSchedule = Boolean(visible?.saved?.scheduleCreated && visible?.saved?.scheduleId?.trim());
  const deadlineTask = visible?.decision?.kind === 'task';
  const savedNote = visible?.decision?.kind === 'note' && !visible.details?.dueDate;
  const placeHint = visible?.decision?.reason === 'ambiguous_chat_place' && !confirmedSchedule
    && !visible.details?.dueDate && !visible.details?.dueTime ? visible.decision.reviewHint : undefined;
  async function loadEditorDetails(recordId: string) {
    if (!client || busy) return;
    const current = ++epoch.current;
    // Captured/list details are a visual seed, never authority for a new write.
    setEditLoading(true);setEditReady(false);setEditError('');
    try {
      const details = await readWorklogDetails(await getFreshAccessToken(client), recordId);
      if (current !== epoch.current) return;
      // Hints are local suggestions only and must never replace saved fields.
      const hint = !details.dueDate && !details.dueTime && details.title === visible?.decision?.title ? visible.decision.reviewHint : null;
      if (!editDirty.current.title) setTitle(hint && visible?.decision?.reason === 'ambiguous_chat_place' ? '' : details.title);
      if (!editDirty.current.date) setDate(details.dueDate || hint?.date || '');
      if (!editDirty.current.time) setTime(details.dueTime || hint?.time || '');
      setEditReady(true);
    } catch { if (current === epoch.current) setEditError('저장된 최신 정보를 읽지 못했습니다. 다시 불러와주세요.'); }
    finally { if (current === epoch.current) setEditLoading(false); }
  }
  async function openEditor(suggestedDate?: string) {
    if (!client || !id || busy) return;
    const seed = visible?.details;
    editDirty.current = { title: false, date: Boolean(suggestedDate), time: false };
    setTitle(seed?.title || visible?.decision?.title || '');setDate(suggestedDate || seed?.dueDate || '');setTime(seed?.dueTime || '');
    setEditing(true);
    await loadEditorDetails(id);
  }
  async function saveEdit() {
    if (!client || !visible || busy || !editReady) return;
    if (visible.decision?.reason === 'ambiguous_chat_place' && !visible.details?.dueDate && !visible.details?.dueTime
      && (!title.trim() || title.trim() === visible.decision.title)) {
      setEditError('업무명에 약속 장소를 입력해 주세요.'); return;
    }
    const current = ++epoch.current; setBusy(true);setEditError('');
    try {
      const result = await editCapture(client, visible, { title, dueDate: date, dueTime: time });
      if (current === epoch.current) {
        setEntry(result.entry);setEditing(false);
      }
    } catch (e) { if (current === epoch.current) setEditError(e instanceof Error && /[가-힣]/.test(e.message) ? e.message : '수정을 저장하지 못했습니다. 입력은 유지됩니다. 연결을 확인하고 다시 시도해주세요.'); }
    finally { if (current === epoch.current) setBusy(false); }
  }
  async function applySuggestion() {
    if (!client || !visible?.suggestion || busy) return;
    const current = ++epoch.current; setBusy(true);setError('');
    try {
      const { entry: updated } = await applyCaptureSuggestion(client, visible);
      if (current === epoch.current) setEntry(updated);
    } catch (e) {
      if (current === epoch.current) setError(e instanceof Error && /[가-힣]/.test(e.message) ? e.message : '기존 기록에 적용하지 못했습니다. 다시 시도해주세요.');
    } finally { if (current === epoch.current) setBusy(false); }
  }
  async function undo() {
    if (!client || !visible || busy) return;
    const current = epoch.current; setBusy(true);setError('');
    try { const next = await undoCapture(client, visible);if (current === epoch.current) setEntry(next); }
    catch { if (current === epoch.current) setError('취소 또는 알림 정리를 마치지 못했습니다. 다시 시도해주세요.'); }
    finally { if (current === epoch.current) setBusy(false); }
  }
  async function registerAgain() {
    if (!client || !visible?.undone || !owner || busy) return;
    const current = ++epoch.current; setBusy(true);setError('');
    try {
      const pending = await restartCapture(client, visible);
      if (current !== epoch.current) return;
      setEntry(pending);
      const next = await processCapture(pending, client, owner);
      if (current === epoch.current) setEntry(next);
    } catch (e) {
      if (current === epoch.current) setError(e instanceof Error && e.message === 'CAPTURE_IMAGE_MISSING'
        ? '이전 등록에 사용한 사진이 없습니다. 같은 사진을 다시 공유해주세요.'
        : '다시 등록을 마치지 못했습니다. 같은 요청으로 다시 시도할 수 있습니다.');
    }
    finally { if (current === epoch.current) setBusy(false); }
  }
  async function leave(manual = false) {
    if (visible && !visible.saved) await captureInbox.put({ ...visible, paused: true });
    if (!manual && router.canGoBack()) router.back();
    else router.replace(manual ? '/capture-manual' : '/');
  }
  const savedDate = visible?.details ? visible.details.dueDate : deadlineTask ? '' : visible?.decision?.date;
  const savedTime = visible?.details ? visible.details.dueTime : visible?.decision?.time;
  const availableDate = visible?.decision?.reason === 'notice_check_available';
  const Button = ({ label, action, primary = false }: { label: string; action(): void; primary?: boolean }) => <Pressable accessibilityRole="button" disabled={busy} onPress={action} style={[styles.button, primary && styles.primaryButton]}><Text style={[styles.buttonText, primary && styles.primaryButtonText]}>{label}</Text></Pressable>;
  return <View style={[styles.page, { paddingTop: insets.top, paddingBottom: insets.bottom }]}><ScrollView contentContainerStyle={styles.content}>
    <Text accessibilityRole="header" style={styles.heading}>캡처로 업무·일정 등록</Text>
    {busy ? <View style={styles.card}><ActivityIndicator /><Text>이미지 확인·저장 중…</Text></View> : null}
    {!owner ? <View style={styles.card}><Text>이미지는 이 기기에 보관했습니다. 로그인하면 자동으로 저장합니다.</Text><Button label="로그인하기" action={() => router.replace('/')} /></View> : null}
    {visible?.saved ? <View style={styles.card}>
      <Text accessibilityLiveRegion="polite" style={styles.title}>{visible.undone ? '등록을 취소했습니다.' : confirmedSchedule ? '일정을 저장했습니다.' : deadlineTask ? '할 일을 저장했습니다.' : savedNote ? '메모를 저장했습니다.' : '확인 필요 기록으로 저장했습니다.'}</Text>
      {visible.undone ? <><Text>{visible.details?.title || visible.decision?.title}</Text><Text>{isUndatedCaptureReview(visible) ? (visible.uri ? '사진을 다시 읽어 등록합니다.' : '같은 사진을 다시 공유하면 새로 읽을 수 있습니다.') : '같은 캡처를 다시 등록할 수 있습니다.'}</Text><Button label="다시 등록" action={() => void registerAgain()} /></> : null}
      {!visible.undone ? <><Text style={styles.title}>{visible.details?.title || visible.decision?.title}</Text>{!savedNote ? <Text>{deadlineTask && !confirmedSchedule && savedDate ? `${availableDate ? '확인 가능일' : '기한'} ${savedDate}` : savedDate || placeHint?.date || '날짜 확인 필요'} {savedTime || placeHint?.time || ''}</Text> : null}{visible.decision?.description && visible.decision.description !== (visible.details?.title || visible.decision.title) ? <Text>{visible.decision.description}</Text> : null}
        {placeHint ? <Text>업무명에 약속 장소를 입력해 주세요.</Text> : null}
        {!placeHint && !confirmedSchedule && !deadlineTask && !savedNote && !visible.suggestion ? <Text>{savedDate ? '업무에 날짜를 저장했습니다. 홈에서 일정과 알림 상태를 확인할 수 있습니다.' : '업무로 보관했습니다. 날짜를 확인해 주세요.'}</Text> : null}
        {visible.suggestion && !savedDate ? <>
          <Text accessibilityLiveRegion="polite">다시 읽은 {visible.suggestion.reason === 'notice_check_available' ? '확인 가능일' : visible.suggestion.kind === 'task' ? '기한' : '일정'} {visible.suggestion.date} {visible.suggestion.time}</Text>
          <Button primary label={visible.suggestion.kind === 'task' ? '기존 할 일에 날짜 적용' : '기존 기록을 일정으로 저장'} action={() => void applySuggestion()} />
        </> : null}
        {!placeHint && !confirmedSchedule && !visible.details?.dueDate && !visible.details?.dueTime && visible.decision?.reviewHint ? <Text>읽은 값: {[visible.decision.reviewHint.date, visible.decision.reviewHint.time].filter(Boolean).join(' ')}. 확인한 뒤 저장해주세요.</Text> : null}
        {!savedDate ? visible.decision?.reviewDates?.map(day => <Button key={day} label={`${day} 기한 확인`} action={() => void openEditor(day)} />) : null}
        <Button primary={!visible.suggestion} label={placeHint ? '장소 수정' : savedDate || savedNote ? '내용 수정' : '날짜 수정'} action={() => void openEditor()} /><Button label="실행 취소" action={() => void undo()} /></> : null}
      {visible.reminderWarning ? <Text accessibilityLiveRegion="polite">{visible.reminderWarning}</Text> : null}
    </View> : null}
    {error ? <View style={styles.card}><Text accessibilityLiveRegion="polite">{error}</Text><Button primary label="다시 시도" action={() => void receive()} /><Button label="직접 입력" action={() => void leave(true)} /></View> : null}
    <Button label="업무수첩으로" action={() => void leave()} />
  </ScrollView><WorkRecordEditSheet visible={editing && Boolean(visible?.saved)} title={title} date={date} time={time} loading={editLoading} saving={busy} ready={editReady}
    statusText={editError} statusTone={editError ? 'error' : 'neutral'} onTitle={value => { editDirty.current.title = true;setTitle(value); }} onDate={value => { editDirty.current.date = true;setDate(value); }} onTime={value => { editDirty.current.time = true;setTime(value); }}
    onSave={() => void saveEdit()} onCancel={() => { epoch.current++;setEditLoading(false);setEditReady(false);setEditing(false); }} onRetry={() => { if (id) void loadEditorDetails(id); }} /></View>;
}
const themedStyles = createThemedStyles(mobileTheme => StyleSheet.create({
  page: { flex: 1, backgroundColor: mobileTheme.colors.background },content: { padding: 20, gap: 16 },
  heading: { fontSize: 25, fontWeight: '800', color: mobileTheme.colors.text },title: { fontSize: 18, fontWeight: '700' },
  card: { padding: 18, gap: 12, borderRadius: mobileTheme.radius.card, backgroundColor: mobileTheme.colors.surface },
  button: { minHeight: 48, padding: 12, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },primaryButton: { backgroundColor: mobileTheme.colors.primary }, primaryButtonText: { color: mobileTheme.colors.primaryText },
  buttonText: { color: mobileTheme.colors.link, fontSize: 16, fontWeight: '700' },
}));
