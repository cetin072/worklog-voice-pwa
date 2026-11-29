import { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TaejangMenuIcon, TaejangMenuTile } from '../../ui/taejang-menu';
import { mobileTheme } from '../../ui/theme';
import { workspaceStyles } from '../../ui/workspace-styles';

const requestTitle = '새 모듈 제작 의뢰';
const maxLength = 1500;

export function TaejangModuleRequest() {
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [sharing, setSharing] = useState(false);
  const [failed, setFailed] = useState(false);
  const activeShare = useRef(false);
  const canShare = Boolean(description.trim()) && !sharing;

  async function shareRequest() {
    const details = description.trim();
    if (!details || activeShare.current) return;
    activeShare.current = true;
    setSharing(true);
    setFailed(false);
    try {
      await Share.share({ title: requestTitle, message: `${requestTitle}\n\n${details}` });
    } catch {
      setFailed(true);
    } finally {
      activeShare.current = false;
      setSharing(false);
    }
  }

  return <>
    <TaejangMenuTile kind="request" onPress={() => setOpen(true)} />
    {open ? <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setOpen(false)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.screen, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={workspaceStyles.title}>{requestTitle}</Text>
          <Pressable accessibilityRole="button" style={workspaceStyles.refresh} onPress={() => setOpen(false)}>
            <Text style={workspaceStyles.link}>닫기</Text>
          </Pressable>
        </View>
        <ScrollView keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + mobileTheme.spacing.page }]}>
          <View style={styles.intro}>
            <TaejangMenuIcon kind="request" large />
            <Text style={styles.prompt}>어떤 기능이 필요하세요?</Text>
            <Text style={styles.description}>업무수첩에 필요한 모듈이나 메뉴를 적어 주세요.</Text>
          </View>
          <Text style={styles.label}>필요한 모듈 또는 메뉴</Text>
          <TextInput accessibilityLabel="필요한 모듈 또는 메뉴" value={description} maxLength={maxLength}
            onChangeText={setDescription} multiline style={styles.input}
            placeholder="예. 납품 예정 건을 한곳에서 보는 출고 일정 메뉴가 필요해요."
            placeholderTextColor={mobileTheme.colors.textMuted} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canShare, busy: sharing }}
            disabled={!canShare} onPress={() => void shareRequest()}
            style={[styles.button, !canShare && styles.disabled]}>
            <Text accessibilityElementsHidden importantForAccessibility="no" style={styles.buttonText}>↗</Text>
            <Text style={styles.buttonText}>{sharing ? '공유 열기 중' : '요청 내용 공유'}</Text>
          </Pressable>
          <Text style={styles.description}>공유 화면에서 담당자나 보낼 앱을 선택할 수 있습니다.</Text>
          {failed ? <Text accessibilityLiveRegion="polite" style={styles.error}>공유를 열지 못했습니다. 다시 시도해 주세요.</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal> : null}
  </>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: mobileTheme.colors.background },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: mobileTheme.spacing.compact,
    minHeight: mobileTheme.size.touchTarget, paddingHorizontal: mobileTheme.spacing.page, backgroundColor: mobileTheme.colors.surface,
    borderBottomWidth: 1, borderColor: mobileTheme.colors.border,
  },
  content: { padding: mobileTheme.spacing.page, gap: mobileTheme.spacing.control },
  intro: {
    gap: mobileTheme.spacing.control, backgroundColor: '#fff5e5', padding: mobileTheme.spacing.card,
    borderRadius: mobileTheme.radius.card, borderWidth: 1, borderColor: '#f0d8b3', marginBottom: mobileTheme.spacing.compact,
  },
  prompt: { color: mobileTheme.colors.text, fontSize: 21, fontWeight: '800' },
  description: { color: mobileTheme.colors.textSecondary, fontSize: 14 },
  label: { color: mobileTheme.colors.text, fontSize: 16, fontWeight: '700' },
  input: {
    color: mobileTheme.colors.text, backgroundColor: mobileTheme.colors.surface, minHeight: 140,
    borderWidth: 1, borderColor: mobileTheme.colors.border, borderRadius: mobileTheme.radius.control,
    padding: mobileTheme.spacing.section, textAlignVertical: 'top', fontSize: 16,
  },
  button: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: mobileTheme.spacing.compact,
    minHeight: mobileTheme.size.input, padding: mobileTheme.spacing.control,
    backgroundColor: mobileTheme.colors.primary, borderRadius: mobileTheme.radius.control,
  },
  disabled: { opacity: 0.55 },
  buttonText: { color: mobileTheme.colors.primaryText, fontSize: 16, fontWeight: '800' },
  error: { color: mobileTheme.colors.danger, fontSize: 14 },
});
