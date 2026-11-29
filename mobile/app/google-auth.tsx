import { ThemedIndicator as ActivityIndicator, ThemedText as Text } from '@/src/ui/themed-controls';
import { createThemedStyles } from '@/src/ui/theme';
import { useThemeStyles } from '@/src/ui/appearance-provider';
import { useEffect } from 'react';
import { SafeAreaView, StyleSheet } from 'react-native';
import { router } from 'expo-router';

import { usePlatform } from '@/src/providers/platform-provider';

export default function GoogleAuthCallbackScreen() {
  const styles = useThemeStyles(themedStyles);
  const { phase, session, authError, error } = usePlatform();

  useEffect(() => {
    if (session || authError || phase === 'error') router.replace('/');
  }, [session, authError, phase]);

  return (
    <SafeAreaView style={styles.page}>
      <ActivityIndicator size="large" />
      <Text style={styles.title}>계정 인증 완료 중</Text>
      <Text style={styles.body}>
        인증 결과를 확인한 뒤 업무수첩을 계속 시작합니다.
      </Text>
      {phase === 'error' && error ? <Text style={styles.error}>{error}</Text> : null}
    </SafeAreaView>
  );
}

const themedStyles = createThemedStyles(mobileTheme => StyleSheet.create({
  page: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
    backgroundColor: mobileTheme.colors.background,
  },
  title: { fontSize: 22, fontWeight: '800', color: mobileTheme.colors.text },
  body: { fontSize: 15, lineHeight: 22, color: mobileTheme.colors.textSecondary, textAlign: 'center' },
  error: { fontSize: 14, lineHeight: 20, color: mobileTheme.colors.danger, textAlign: 'center' },
}));
