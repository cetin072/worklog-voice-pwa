import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { CryptoDigestAlgorithm, digestStringAsync, getRandomBytesAsync } from 'expo-crypto';
import { usePlatform } from '@/src/providers/platform-provider';
import { getApiBaseUrl } from '@/src/platform/config';
import { verifiedPublicRpc } from '@/src/platform/verified-public-rpc';
import { ThemedText as Text } from '@/src/ui/themed-controls';
import { createThemedStyles } from '@/src/ui/theme';
import { useThemeStyles } from '@/src/ui/appearance-provider';

export function CalendarFeedSettings() {
  const styles = useThemeStyles(themedStyles);
  const { client, config, session } = usePlatform();
  const ownerId = session?.user.id;
  const live = useRef(false);
  const flight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    live.current = true;
    return () => { live.current = false; };
  }, []);

  if (!client || config?.dataSchema !== 'worklog' || !ownerId) return null;
  async function change(revoke: boolean) {
    if (flight.current || !live.current || !client || !config || !ownerId) return;
    flight.current = true;
    setBusy(true);
    setMessage('');
    try {
      const token = revoke ? '' : Array.from(await getRandomBytesAsync(32), byte => byte.toString(16).padStart(2, '0')).join('');
      const hash = token ? await digestStringAsync(CryptoDigestAlgorithm.SHA256, token) : null;
      const nextUrl = token ? getApiBaseUrl() + '/api/calendar.ics?token=' + token : '';
      await verifiedPublicRpc({ client, config, ownerId, current: () => live.current },
        'rotate_my_worklog_calendar_feed', { p_token_hash: hash },
        { ownerChanged: 'CALENDAR_OWNER_CHANGED', unavailable: 'CALENDAR_FEED_UNAVAILABLE' });
      if (live.current) {
        setUrl(nextUrl);
        setMessage(revoke ? '기존 구독 주소를 해제했습니다.' : '주소를 길게 눌러 복사하세요.');
      }
    } catch {
      if (live.current) setMessage('처리 결과를 확인하지 못했습니다. 재발급하면 이전 주소가 만료됩니다.');
    } finally {
      flight.current = false;
      if (live.current) setBusy(false);
    }
  }
  function confirm(revoke: boolean) {
    Alert.alert(revoke ? '구독 주소를 해제할까요?' : '구독 주소를 발급할까요?',
      '이전에 발급한 주소가 있으면 더 이상 사용할 수 없습니다.', [
        { text: '취소', style: 'cancel' },
        { text: revoke ? '해제' : '발급', onPress: () => void change(revoke) },
      ]);
  }
  return <View style={styles.card}>
    <Text style={styles.title}>다른 캘린더에서 내 일정 보기</Text>
    <Text style={styles.hint}>이 주소를 아는 사람은 내 일정의 제목과 설명을 볼 수 있습니다. 주소는 발급할 때만 표시됩니다.</Text>
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => confirm(false)} style={styles.button}><Text style={styles.link}>발급·재발급</Text></Pressable>
      <Pressable accessibilityRole="button" disabled={busy} onPress={() => confirm(true)} style={styles.button}><Text style={styles.link}>구독 주소 해제</Text></Pressable>
    </View>
    {busy || message ? <Text accessibilityLiveRegion="polite" style={styles.hint}>{busy ? '처리 중…' : message}</Text> : null}
    {url ? <Text selectable style={styles.link}>{url}</Text> : null}
  </View>;
}

const themedStyles = createThemedStyles(theme => StyleSheet.create({
  card: { padding: 14, gap: 8 },
  title: { fontSize: 16, fontWeight: '800', color: theme.colors.text },
  hint: { fontSize: 13, color: theme.colors.textMuted },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  button: { minHeight: theme.size.touchTarget, justifyContent: 'center', paddingHorizontal: 12, borderColor: theme.colors.border, borderWidth: 1, borderRadius: 10 },
  link: { fontSize: 14, color: theme.colors.link },
}));
