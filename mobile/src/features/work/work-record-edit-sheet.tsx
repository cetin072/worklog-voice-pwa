import { ThemedIndicator as ActivityIndicator, ThemedText as Text, ThemedTextInput as TextInput } from '@/src/ui/themed-controls';
import { createThemedStyles } from '@/src/ui/theme';
import { useThemeStyles } from '@/src/ui/appearance-provider';
import { folderPath, type WorkFolder } from './work-folders-store';
import type { EditDestination } from './work-record-destination';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useSafeAreaInsets } from 'react-native-safe-area-context';



export type WorkRecordEditSheetProps = Readonly<{
  visible: boolean;
  title: string;
  date: string;
  time: string;
  loading: boolean;
  saving: boolean;
  ready: boolean;
  allowTitleWhileLoading?: boolean;
  allowFieldsWhileLoading?: boolean;
  actionKind?: 'task' | 'note';
  actionConversionAllowed?: boolean;
  statusText?: string;
  statusTone?: 'neutral' | 'success' | 'error';
  onTitle(value: string): void;
  suggestTitle?(title: string): Promise<string>;
  onDate(value: string): void;
  onTime(value: string): void;
  onActionKind?(value: 'task' | 'note'): void;
  onSave(): void;
  onCancel(): void;
  onRetry?(): void;
  onRepeat?(): void;
  folderDestination?: { value: EditDestination | null; folders: WorkFolder[]; canSchedule?: boolean; onChange(kind: EditDestination['kind'] | null): void; onFolder(id: string | null): void };
}>;

function pickerValue(date: string, time: string) {
  const dateMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const timeMatch = /^(\d{2}):(\d{2})$/.exec(time);
  if (!dateMatch) return new Date();
  return new Date(
    Number(dateMatch[1]),
    Number(dateMatch[2]) - 1,
    Number(dateMatch[3]),
    timeMatch ? Number(timeMatch[1]) : 9,
    timeMatch ? Number(timeMatch[2]) : 0,
  );
}

function pickerDateValue(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
}

function pickerTimeValue(value: Date) {
  return `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
}

function dateLabel(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return '날짜 선택';
  return `${Number(match[1])}. ${Number(match[2])}. ${Number(match[3])}.`;
}

// The editor is keyed by owner/record, this control by title. Discard late replies after either changes.
export function TitleSuggestion({ title, request, onApply }: {
  title: string;
  request(title: string): Promise<string>;
  onApply(value: string): void;
}) {
  const styles = useThemeStyles(themedStyles);
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState('');
  const [notice, setNotice] = useState('');
  const pending = useRef(false);
  useEffect(() => () => { pending.current = false; }, []);

  async function suggest() {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setNotice('');
    try {
      const next = await request(title);
      if (!pending.current) return;
      if (next === title.trim()) setNotice('현재 업무명을 그대로 사용해도 됩니다.');
      else setProposal(next);
    } catch (error) {
      if (pending.current) setNotice(error instanceof Error && error.message === 'LUNA_UNAVAILABLE'
        ? '지금은 Luna를 사용할 수 없습니다.'
        : '보정안을 받지 못했습니다. 다시 시도해 주세요.');
    } finally {
      if (pending.current) setBusy(false);
      pending.current = false;
    }
  }

  return <View style={styles.kindSection}>
    {proposal ? <>
      <Text style={styles.status} accessibilityLiveRegion="polite">Luna 제안 · {proposal}</Text>
      <View style={styles.kindRow}>
        <Pressable accessibilityRole="button" style={styles.kindChoice} onPress={() => setProposal('')}>
          <Text style={styles.kindChoiceText}>그대로 두기</Text>
        </Pressable>
        <Pressable accessibilityRole="button" style={[styles.kindChoice, styles.kindChoiceActive]} onPress={() => onApply(proposal)}>
          <Text style={styles.kindChoiceText}>업무명에 반영</Text>
        </Pressable>
      </View>
    </> : <>
      <Text style={styles.help}>보정을 요청하면 현재 업무명만 OpenAI에 전송합니다.</Text>
      <View style={styles.kindRow}>
        <Pressable accessibilityRole="button" style={styles.kindChoice} disabled={busy} onPress={suggest}>
          <Text style={styles.kindChoiceText}>{busy ? '보정 중…' : 'Luna로 업무명 보정'}</Text>
        </Pressable>
      </View>
      {notice ? <Text style={styles.help} accessibilityLiveRegion="polite">{notice}</Text> : null}
    </>}
  </View>;
}

export function WorkRecordEditSheet({
  visible,
  title,
  date,
  time,
  loading,
  saving,
  ready,
  allowTitleWhileLoading = false,
  allowFieldsWhileLoading = false,
  actionKind,
  actionConversionAllowed = false,
  statusText = '',
  statusTone = 'neutral',
  onTitle,
  suggestTitle,
  onDate,
  onTime,
  onActionKind,
  onSave,
  onCancel,
  onRetry,
  onRepeat,
  folderDestination,
}: WorkRecordEditSheetProps) {
  const styles = useThemeStyles(themedStyles);
  const insets = useSafeAreaInsets();
  const titleInput = useRef<TextInput>(null);
  const titleFocused = useRef(false);
  const [pickerMode, setPickerMode] = useState<'date' | 'time' | null>(null);
  const inputBlocked = loading || saving;
  const fieldsBlocked = saving || (!ready && !allowFieldsWhileLoading);
  const destination = folderDestination?.value;
  const scheduling = destination?.kind === 'schedule';
  const folderMove = destination && destination.kind !== 'schedule' ? destination : null;
  const destinations = [[null, '현재 유지'], ['task', '할 일'], ['note', '메모·자료'], ['schedule', '홈 일정']] as const;
  const saveBlocked = !ready || inputBlocked || !title.trim() || (scheduling && (!date || !time));

  useEffect(() => {
    if (!visible) {
      titleFocused.current = false;
      setPickerMode(null);
      return;
    }
    if (titleFocused.current || saving || (!ready && !allowTitleWhileLoading)) return;
    const timer = setTimeout(() => { titleFocused.current = true; titleInput.current?.focus(); }, 80);
    return () => clearTimeout(timer);
  }, [visible, saving, ready, allowTitleWhileLoading]);

  function close() {
    if (saving) return;
    setPickerMode(null);
    onCancel();
  }

  function selectDateTime(value?: Date) {
    if (!value) return;
    if (pickerMode === 'date') {
      onDate(pickerDateValue(value));
      return;
    }
    if (pickerMode === 'time') onTime(pickerTimeValue(value));
  }

  return <Modal
    animationType="slide"
    transparent
    visible={visible}
    statusBarTranslucent
    onRequestClose={close}
  >
    <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <Pressable accessibilityLabel="업무 수정 닫기" style={StyleSheet.absoluteFill} disabled={saving} onPress={close} />
      <ScrollView style={{maxHeight: '90%'}} contentContainerStyle={[styles.sheet, { paddingBottom: 18 + insets.bottom }]} keyboardShouldPersistTaps="handled" accessibilityViewIsModal>
        <View style={styles.dragHandle} />
        <View style={styles.head}>
          <View style={styles.headCopy}>
            <Text style={styles.title}>업무 수정</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel="업무 수정 닫기" hitSlop={8} disabled={saving} style={styles.close} onPress={close}>
            <Text style={styles.closeText}>×</Text>
          </Pressable>
        </View>

        {loading && !allowFieldsWhileLoading ? <View style={styles.loading}><ActivityIndicator /><Text style={styles.status}>{allowTitleWhileLoading ? '목록에 없는 시간·종류 정보를 불러오는 중입니다. 제목은 바로 수정할 수 있어요.' : '시간·종류 정보를 불러오는 중입니다.'}</Text></View> : null}

        <Text style={styles.label}>업무명</Text>
        <TextInput
          ref={titleInput}
          accessibilityLabel="수정할 업무명"
          autoCorrect
          editable={!saving && (ready || allowTitleWhileLoading)}
          maxLength={160}
          placeholder="업무명"
          selectTextOnFocus
          style={[styles.input, saving || (!ready && !allowTitleWhileLoading) ? styles.disabled : null]}
          value={title}
          onChangeText={onTitle}
        />
        {visible && ready && !inputBlocked && suggestTitle && title.trim() && title.trim().length <= 300 ?
          <TitleSuggestion key={title} title={title} request={suggestTitle} onApply={onTitle} /> : null}

        {folderDestination ? <View style={styles.kindSection}>
          <Text style={styles.label}>보관 방식</Text>
          <View style={styles.kindRow}>{destinations.filter(([kind]) => kind !== 'schedule' || folderDestination.canSchedule).map(([kind,label])=><Pressable key={label} accessibilityRole="button" accessibilityLabel={`${label} 선택`} accessibilityState={{selected:(destination?.kind || null)===kind}} disabled={!ready || inputBlocked} style={[styles.kindChoice,(destination?.kind || null)===kind && styles.kindChoiceActive]} onPress={()=>{setPickerMode(null);folderDestination.onChange(kind);}}><Text style={styles.kindChoiceText}>{label}</Text></Pressable>)}</View>
          {folderMove ? <>
            <Text style={styles.help}>날짜·시간을 없애고 업무 탭으로 옮깁니다. 앱 일정과 알림은 취소되며 원문은 보존됩니다. 구글에 전송한 일정은 별도로 확인해주세요.</Text>
            <Text style={styles.label}>폴더</Text>
            <View style={[styles.kindRow,{flexWrap:'wrap'}]}>{[null,...folderDestination.folders.map(folder=>folder.id)].map(id=><Pressable key={id || 'unclassified'} accessibilityRole="button" accessibilityLabel={`${folderPath(folderDestination.folders,id)} 폴더 선택`} accessibilityState={{selected:folderMove.folderId===id}} disabled={inputBlocked} style={[styles.kindChoice,{flex:0,paddingHorizontal:12},folderMove.folderId===id && styles.kindChoiceActive]} onPress={()=>folderDestination.onFolder(id)}><Text style={styles.kindChoiceText}>{folderPath(folderDestination.folders,id)}</Text></Pressable>)}</View>
          </> : null}
        </View> : null}
        {!folderDestination && actionKind ? <View style={styles.kindSection}>
          <Text style={styles.label}>종류</Text>
          <View style={styles.kindRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="할 일로 변경"
              disabled={!ready || inputBlocked || !actionConversionAllowed || !onActionKind}
              style={[styles.kindChoice, actionKind === 'task' ? styles.kindChoiceActive : null, !actionConversionAllowed ? styles.disabled : null]}
              onPress={() => onActionKind?.('task')}
            >
              <Text style={[styles.kindChoiceText, actionKind === 'task' ? styles.kindChoiceTextActive : null]}>할 일</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="메모 참고로 변경"
              disabled={!ready || inputBlocked || !actionConversionAllowed || !onActionKind}
              style={[styles.kindChoice, actionKind === 'note' ? styles.kindChoiceActive : null, !actionConversionAllowed ? styles.disabled : null]}
              onPress={() => onActionKind?.('note')}
            >
              <Text style={[styles.kindChoiceText, actionKind === 'note' ? styles.kindChoiceTextActive : null]}>메모 · 참고</Text>
            </Pressable>
          </View>
          <Text style={styles.help}>{actionConversionAllowed ? '종류를 바꾸면 저장할 때 함께 반영됩니다.' : '일정과 연결된 기록은 종류를 바꿀 수 없습니다.'}</Text>
        </View> : null}

        {!folderMove ? <>
        <View style={styles.dateRow}>
          <View style={styles.field}>
            <Text style={styles.label}>날짜</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="수정할 날짜 선택"
              disabled={fieldsBlocked}
              style={[styles.pickerTrigger, fieldsBlocked ? styles.disabled : null]}
              onPress={() => setPickerMode((current) => current === 'date' ? null : 'date')}
            >
              <Text style={[styles.pickerText, date ? null : styles.placeholder]}>{dateLabel(date)}</Text>
            </Pressable>
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>{scheduling ? '시작 시간' : <>시간 <Text style={styles.optional}>선택</Text></>}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="수정할 시간 선택"
              disabled={fieldsBlocked || !date}
              style={[styles.pickerTrigger, fieldsBlocked || !date ? styles.disabled : null]}
              onPress={() => setPickerMode((current) => current === 'time' ? null : 'time')}
            >
              <Text style={[styles.pickerText, time ? null : styles.placeholder]}>{time || '시간 선택'}</Text>
            </Pressable>
          </View>
        </View>

        {pickerMode && !fieldsBlocked ? <View style={styles.pickerBox}>
          <DateTimePicker
            value={pickerValue(date, time)}
            mode={pickerMode}
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            locale="ko-KR"
            is24Hour
            onChange={(_, value) => {
              if (Platform.OS === 'android') setPickerMode(null);
              selectDateTime(value);
            }}
          />
          {Platform.OS === 'ios' ? <Pressable accessibilityRole="button" style={styles.pickerDone} onPress={() => setPickerMode(null)}><Text style={styles.pickerDoneText}>선택 완료</Text></Pressable> : null}
        </View> : null}

        {scheduling ? <Text style={styles.help}>날짜와 시작 시간을 확인한 뒤 홈 일정에 저장하세요.</Text> : <View style={styles.helpRow}>
          <Text style={styles.help}>{date ? '기한을 변경하거나 없앨 수 있습니다.' : '현재 기한 없음'}</Text>
          {date || time ? <Pressable accessibilityRole="button" accessibilityLabel="기한 없음으로 변경" disabled={fieldsBlocked} onPress={() => { setPickerMode(null); onDate(''); onTime(''); }}><Text style={styles.clearDue}>기한 없음</Text></Pressable> : null}
        </View>}
        </> : null}
        <Text style={styles.help}>음성 원문은 그대로 보존됩니다.</Text>

        {statusText ? <Text accessibilityLiveRegion="polite" style={[styles.status, statusTone === 'success' ? styles.statusSuccess : statusTone === 'error' ? styles.statusError : null]}>{statusText}</Text> : null}
        {!ready && !loading && onRetry ? <Pressable accessibilityRole="button" style={styles.retry} onPress={onRetry}><Text style={styles.retryText}>다시 불러오기</Text></Pressable> : null}

        {!folderDestination?.value && onRepeat && ready && actionKind === 'task' ? <Pressable accessibilityRole="button" disabled={inputBlocked} style={styles.retry} onPress={onRepeat}><Text style={styles.retryText}>반복으로 관리</Text></Pressable> : null}
        {loading && allowFieldsWhileLoading ? <Text style={styles.help}>수정할 수 있습니다. 저장 전 최신 정보를 확인하고 있습니다.</Text> : null}
        <View style={styles.actions}>
          <Pressable accessibilityRole="button" disabled={saving} style={[styles.secondary, saving ? styles.disabled : null]} onPress={close}><Text style={styles.secondaryText}>취소</Text></Pressable>
          <Pressable accessibilityRole="button" disabled={saveBlocked} style={[styles.primary, saveBlocked ? styles.disabled : null]} onPress={onSave}><Text style={styles.primaryText}>{saving ? '저장 중…' : statusTone === 'success' ? '✓ 저장 완료' : scheduling ? '일정으로 저장' : '저장'}</Text></Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </Modal>;
}

const themedStyles = createThemedStyles(mobileTheme => StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: mobileTheme.colors.scrim },
  sheet: { gap: 10, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingHorizontal: 18, paddingTop: 10, paddingBottom: 18, backgroundColor: mobileTheme.colors.surface, borderWidth: 1, borderColor: mobileTheme.colors.border },
  dragHandle: { width: 44, height: 5, alignSelf: 'center', borderRadius: 999, backgroundColor: mobileTheme.colors.border, marginBottom: 2 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  headCopy: { flex: 1, minWidth: 0, gap: 2 },
  title: { fontSize: 19, fontWeight: '900', color: mobileTheme.colors.text },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  closeText: { fontSize: 28, lineHeight: 30, color: mobileTheme.colors.textSecondary },
  loading: { minHeight: mobileTheme.size.touchTarget, flexDirection: 'row', alignItems: 'center', gap: 9 },
  label: { fontSize: 12, fontWeight: '800', color: mobileTheme.colors.textSecondary },
  kindSection: { gap: 7 },
  kindRow: { flexDirection: 'row', gap: 8 },
  kindChoice: { flex: 1, minHeight: mobileTheme.size.touchTarget, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: mobileTheme.colors.border, borderRadius: 12, backgroundColor: mobileTheme.colors.surface },
  kindChoiceActive: { borderColor: mobileTheme.colors.primary, backgroundColor: mobileTheme.colors.neutralBackground },
  kindChoiceText: { fontSize: 13, fontWeight: '800', color: mobileTheme.colors.textSecondary, textAlign: 'center' },
  kindChoiceTextActive: { color: mobileTheme.colors.primary },
  optional: { fontSize: 11, fontWeight: '700', color: mobileTheme.colors.textMuted },
  input: { minHeight: mobileTheme.size.input, borderWidth: 1, borderColor: mobileTheme.colors.border, borderRadius: mobileTheme.radius.control, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: mobileTheme.colors.text, backgroundColor: mobileTheme.colors.surface },
  dateRow: { flexDirection: 'row', gap: 8 },
  field: { flex: 1, gap: 6 },
  pickerTrigger: { minHeight: mobileTheme.size.input, justifyContent: 'center', borderWidth: 1, borderColor: mobileTheme.colors.border, borderRadius: mobileTheme.radius.control, paddingHorizontal: 14, backgroundColor: mobileTheme.colors.surface },
  pickerText: { fontSize: 16, color: mobileTheme.colors.text },
  placeholder: { color: mobileTheme.colors.textMuted },
  pickerBox: { borderWidth: 1, borderColor: mobileTheme.colors.border, borderRadius: mobileTheme.radius.control, overflow: 'hidden', backgroundColor: mobileTheme.colors.surface },
  pickerDone: { minHeight: mobileTheme.size.touchTarget, alignItems: 'center', justifyContent: 'center', borderTopWidth: 1, borderTopColor: mobileTheme.colors.border },
  pickerDoneText: { color: mobileTheme.colors.link, fontSize: 13, fontWeight: '800' },
  helpRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  help: { flexShrink: 1, fontSize: 12, color: mobileTheme.colors.textMuted, lineHeight: 18 },
  clearDue: { color: mobileTheme.colors.link, fontSize: 12, fontWeight: '800', paddingVertical: 6, paddingHorizontal: 4 },
  status: { minHeight: 22, fontSize: 13, fontWeight: '800', color: mobileTheme.colors.textSecondary, lineHeight: 19 },
  statusSuccess: { color: mobileTheme.colors.success },
  statusError: { color: mobileTheme.colors.danger },
  retry: { minHeight: mobileTheme.size.touchTarget, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: mobileTheme.colors.border, backgroundColor: mobileTheme.colors.surface },
  retryText: { fontSize: 13, fontWeight: '800', color: mobileTheme.colors.link },
  actions: { flexDirection: 'row', gap: 10, paddingTop: 4 },
  secondary: { flex: 1, minHeight: 50, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', borderRadius: 12, borderWidth: 1, borderColor: mobileTheme.colors.border, backgroundColor: mobileTheme.colors.surface },
  secondaryText: { color: mobileTheme.colors.textSecondary, fontSize: 13, fontWeight: '800' },
  primary: { flex: 1.2, minHeight: 50, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: mobileTheme.colors.primary },
  primaryText: { color: mobileTheme.colors.primaryText, fontSize: 13, fontWeight: '800' },
  disabled: { opacity: 0.5 },
}));
