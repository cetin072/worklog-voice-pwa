import { ThemedText as Text, ThemedTextInput as TextInput } from '@/src/ui/themed-controls';
import { createThemedStyles } from '@/src/ui/theme';
import { useThemeStyles, useMobileTheme } from '@/src/ui/appearance-provider';
import { useRef, useState } from 'react';
import { setStringAsync } from 'expo-clipboard';
import { startActivityAsync } from 'expo-intent-launcher';
import { openURL } from 'expo-linking';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TaejangMenuIcon, TaejangMenuTile } from '../../ui/taejang-menu';

import { workspaceStyles as workspaceThemes } from '../../ui/workspace-styles';

const requestTitle = '새 모듈 제작 의뢰';
const recipient = 'cetin072072@gmail.com';
const subject = '[태장 업무수첩] 모듈 제작 의뢰';
const maxLength = 1500;

export function TaejangModuleRequest({ description, onChangeDescription }: {
  description: string;
  onChangeDescription: (value: string) => void;
}) {
  const styles = useThemeStyles(themedStyles);
  const workspaceStyles = useThemeStyles(workspaceThemes);
  const mobileTheme = useMobileTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [opening, setOpening] = useState(false);
  const [mailUnavailable, setMailUnavailable] = useState(false);
  const [copyNotice, setCopyNotice] = useState('');
  const activeCompose = useRef(false);
  const canCompose = Boolean(description.trim()) && !opening;

  async function composeRequest() {
    if (!description.trim() || activeCompose.current) return;
    activeCompose.current = true;
    setOpening(true);
    setMailUnavailable(false);
    setCopyNotice('');
    try {
      // mailto encodes line breaks as CRLF and treats each field as a separate value.
      const body = description.replace(/\r\n|\r|\n/g, '\r\n');
      const uri = `mailto:${recipient}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      if (Platform.OS === 'android') await startActivityAsync('android.intent.action.SENDTO', { data: uri });
      else await openURL(uri);
    } catch {
      setMailUnavailable(true);
    } finally {
      activeCompose.current = false;
      setOpening(false);
    }
  }

  async function copy(value: string, label: string) {
    try {
      if (await setStringAsync(value)) {
        setCopyNotice(`${label} 복사 완료`);
        return;
      }
    } catch { /* Leave the address and draft visible for manual copy. */ }
    setCopyNotice('복사하지 못했습니다. 주소나 내용을 길게 눌러 복사해 주세요.');
  }

  return <>
    <TaejangMenuTile kind="request" onPress={() => setOpen(true)} />
    {open ? <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={() => setOpen(false)}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[styles.screen, { paddingTop: insets.top }]}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[workspaceStyles.title, styles.flexText]}>{requestTitle}</Text>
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
            onChangeText={onChangeDescription} multiline style={styles.input}
            placeholder="예. 납품 예정 건을 한곳에서 보는 출고 일정 메뉴가 필요해요."
            placeholderTextColor={mobileTheme.colors.textMuted} />
          <Pressable accessibilityRole="button" accessibilityState={{ disabled: !canCompose, busy: opening }}
            disabled={!canCompose} onPress={() => void composeRequest()}
            style={[styles.button, !canCompose && styles.disabled]}>
            <Text accessibilityElementsHidden importantForAccessibility="no" style={styles.buttonText}>↗</Text>
            <Text style={[styles.buttonText, styles.flexText]}>{opening ? '메일 작성창 여는 중' : '메일로 의뢰하기'}</Text>
          </Pressable>
          <Text style={styles.description}>메일 작성창에서 내용을 확인하고 보낼 수 있습니다.</Text>
          {mailUnavailable ? <>
            <Text accessibilityLiveRegion="polite" style={styles.error}>메일 작성창을 열지 못했습니다. 받는 주소와 내용을 복사할 수 있습니다.</Text>
            <Text selectable style={styles.description}>{recipient}</Text>
            <View style={styles.copyActions}>
              <Pressable accessibilityRole="button" style={workspaceStyles.refresh} onPress={() => void copy(recipient, '받는 주소')}>
                <Text style={workspaceStyles.link}>받는 주소 복사</Text>
              </Pressable>
              <Pressable accessibilityRole="button" style={workspaceStyles.refresh} disabled={!description.trim()}
                accessibilityState={{ disabled: !description.trim() }} onPress={() => void copy(description, '요청 내용')}>
                <Text style={workspaceStyles.link}>요청 내용 복사</Text>
              </Pressable>
            </View>
            {copyNotice ? <Text accessibilityLiveRegion="polite" style={styles.description}>{copyNotice}</Text> : null}
          </> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal> : null}
  </>;
}

const themedStyles = createThemedStyles(mobileTheme => StyleSheet.create({
  screen: { flex: 1, backgroundColor: mobileTheme.colors.background },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: mobileTheme.spacing.compact,
    minHeight: mobileTheme.size.touchTarget, paddingHorizontal: mobileTheme.spacing.page, backgroundColor: mobileTheme.colors.surface,
    borderBottomWidth: 1, borderColor: mobileTheme.colors.border,
  },
  content: { padding: mobileTheme.spacing.page, gap: mobileTheme.spacing.control },
  intro: {
    gap: mobileTheme.spacing.control, backgroundColor: mobileTheme.colors.todayBackground, padding: mobileTheme.spacing.card,
    borderRadius: mobileTheme.radius.card, borderWidth: 1, borderColor: mobileTheme.colors.todayBorder, marginBottom: mobileTheme.spacing.compact,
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
  flexText: { flexShrink: 1 },
  copyActions: { flexDirection: 'row', flexWrap: 'wrap', gap: mobileTheme.spacing.compact },
  buttonText: { color: mobileTheme.colors.primaryText, fontSize: 16, fontWeight: '800' },
  error: { color: mobileTheme.colors.danger, fontSize: 14 },
}));
