import { ThemedButton as Button } from '@/src/ui/themed-controls';
import { mobileThemeForMode } from '@/src/ui/theme';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaView } from 'react-native-safe-area-context';

// The approved brand entrance uses ivory in both appearance modes.
const { colors } = mobileThemeForMode('light');
const pageInset = 24;

export function StartupScreen({ error = '', stage = 'briefing', onRetry, onSignOut }: { error?: string; stage?: 'account' | 'briefing'; onRetry?(): void; onSignOut?(): void }) {
  const { width, height } = useWindowDimensions();
  const artworkWidth = Math.max(0, Math.min(width - 2 * pageInset, height / 2, 440));
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), 20000);
    return () => clearTimeout(timer);
  }, [attempt, error]);
  const displayedError = error || (slow ? '연결이 지연되고 있어요. 네트워크를 확인하고 다시 시도해주세요.' : '');

  function retry() {
    setSlow(false);
    setAttempt(value => value + 1);
    onRetry?.();
  }

  return <SafeAreaView style={styles.page}>
    <StatusBar style="dark" />
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.hero}>
        <View style={styles.brand}>
          <Text accessibilityRole="header" style={styles.title}>업무수첩</Text>
          <Text style={styles.tagline}>당신의 하루를 놓치지 않도록.</Text>
        </View>
        {displayedError ? <View style={styles.error}>
          <Text accessibilityLiveRegion="polite" style={styles.status}>{displayedError}</Text>
          <Button color={colors.primary} title="다시 시도" onPress={retry} />
          {onSignOut ? <Button color={colors.primary} title="로그아웃" onPress={onSignOut} /> : null}
        </View> : null}
        <Image accessible={false} resizeMode="contain"
          source={require('../../../assets/brand/startup-planner.jpg')}
          style={{ width: artworkWidth, height: artworkWidth * 0.75 }} />
      </View>
      {!displayedError ? <View style={styles.progress}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text accessibilityLiveRegion="polite" style={styles.status}>
          {stage === 'account' ? '내 업무공간에 연결하고 있어요' : '오늘의 업무와 일정을 준비하고 있어요'}
        </Text>
      </View> : null}
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: { flexGrow: 1, alignItems: 'center', paddingHorizontal: pageInset, paddingBottom: 28 },
  hero: { flexGrow: 1, width: '100%', alignItems: 'center', justifyContent: 'center', paddingVertical: 20, gap: 40 },
  brand: { alignItems: 'center', gap: 18, width: '100%', maxWidth: 440 },
  title: { color: colors.text, fontSize: 52, fontWeight: '800', letterSpacing: -1.5, textAlign: 'center' },
  tagline: { color: colors.text, fontSize: 18, lineHeight: 25, fontWeight: '500', textAlign: 'center' },
  progress: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, maxWidth: 360 },
  error: { gap: 12, width: '100%', maxWidth: 360 },
  status: { color: colors.textSecondary, fontSize: 13, lineHeight: 21, textAlign: 'center', flexShrink: 1 },
});
