import { ThemedIndicator as ActivityIndicator, ThemedButton as Button, ThemedText as Text } from '@/src/ui/themed-controls';
import { createThemedStyles } from '@/src/ui/theme';
import { useThemeStyles } from '@/src/ui/appearance-provider';
import { useEffect, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';

export function StartupScreen({ error = '', stage = 'briefing', onRetry, onSignOut }: { error?: string; stage?: 'account' | 'briefing'; onRetry?(): void; onSignOut?(): void }) {
  const styles = useThemeStyles(themedStyles);
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setSlow(false); const timer = setTimeout(() => setSlow(true), 20000); return () => clearTimeout(timer); }, [attempt, error]);
  const displayedError = error || (slow ? '연결이 지연되고 있어요. 네트워크를 확인하고 다시 시도해주세요.' : '');

  function retry() {
    setSlow(false);
    setAttempt(value => value + 1);
    onRetry?.();
  }

  return <ScrollView style={styles.page} contentContainerStyle={styles.content}>
    <View style={styles.brand}>
      <Image accessible={false} source={require('../../../assets/icons/worklog-launcher-1024.png')} style={styles.mark} />
      <Text accessibilityRole="header" style={styles.title}>업무수첩</Text>
      <Text style={styles.tagline}>말하면 기록되고, 일정까지 한눈에</Text>
    </View>
    {displayedError ? <View style={styles.error}>
      <Text accessibilityLiveRegion="polite" style={styles.status}>{displayedError}</Text>
      <Button title="다시 시도" onPress={retry} />
      {onSignOut ? <Button title="로그아웃" onPress={onSignOut} /> : null}
    </View> : <View style={styles.progress}>
      <ActivityIndicator />
      <Text accessibilityLiveRegion="polite" style={styles.status}>
        {stage === 'account' ? '내 업무공간에 연결하고 있어요' : '오늘의 업무와 일정을 준비하고 있어요'}
      </Text>
    </View>}
  </ScrollView>;
}

const themedStyles = createThemedStyles(({ colors, radius, spacing }) => StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.page, paddingVertical: 32, gap: 24 },
  brand: { alignItems: 'center', gap: spacing.compact, maxWidth: 360 },
  mark: { width: 88, height: 88, borderRadius: radius.card + 6, marginBottom: 4 },
  title: { color: colors.text, fontSize: 36, fontWeight: '800', letterSpacing: -0.7, textAlign: 'center' },
  tagline: { color: colors.textSecondary, fontSize: 17, fontWeight: '600', textAlign: 'center' },
  progress: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.compact, maxWidth: 340 },
  error: { gap: spacing.compact, width: '100%', maxWidth: 340 },
  status: { color: colors.textMuted, fontSize: 14, textAlign: 'center', flexShrink: 1 },
}));
