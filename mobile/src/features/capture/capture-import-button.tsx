import { ThemedText as Text } from '@/src/ui/themed-controls';
import { type HomePalette, createThemedStyles, quickCaptureControl } from '@/src/ui/theme';
import { useThemeStyles, useMobileTheme } from '@/src/ui/appearance-provider';
import { useEffect, useRef, useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useRouter } from 'expo-router';
import { usePlatform } from '@/src/providers/platform-provider';
import { importCaptureFromGallery } from './capture-gallery';
import { LineIcon } from '@/src/ui/line-icon';


export function CaptureImportButton({ compact = false, disabled = false, label, onFinish, palette: paletteOverride }: { compact?: boolean; disabled?: boolean; label?: string; onFinish?: () => void; palette?: HomePalette }) {
  const styles = useThemeStyles(themedStyles);
  const mobileTheme = useMobileTheme();
  const palette = paletteOverride ?? mobileTheme.palette;
  const { session } = usePlatform(); const router = useRouter();
  const owner = session?.user.id || null;
  const account = useRef(owner); account.current = owner;
  const mounted = useRef(false), pending = useRef(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function choose() {
    if (!owner || pending.current || disabled) return;
    pending.current = true;setBusy(true);setError('');
    const current = () => mounted.current && account.current === owner;
    try { await importCaptureFromGallery(owner, current, hash => router.push({ pathname: '/capture', params: { hash } })); }
    catch { if (current()) { const message = '이미지를 가져오지 못했습니다. 다시 선택하거나 갤러리에서 공유해주세요.'; if (compact) Alert.alert('사진 가져오기', message); else setError(message); } }
    finally { pending.current = false;if (mounted.current) { setBusy(false); onFinish?.(); } }
  }
  if (Platform.OS !== 'android') return null;
  if (compact) return <Pressable accessibilityRole="button" accessibilityLabel="사진 · 캡처 가져오기" accessibilityHint="갤러리에서 사진이나 캡처 한 장을 선택해 업무로 등록합니다" disabled={busy || !owner || disabled} onPress={() => void choose()} style={[label ? styles.homeButton : styles.quickButton, busy || disabled ? styles.disabled : null]}>
    {label ? <LineIcon name="photo" color={palette.text} size={18} /> : <Text allowFontScaling={false} style={styles.quickIcon}>🖼️</Text>}
    <Text numberOfLines={label ? undefined : 1} adjustsFontSizeToFit={!label} maxFontSizeMultiplier={label ? undefined : 1.2}
      style={[styles.quickLabel, label ? [styles.homeLabel, { color: palette.text }] : null]}>{busy ? '가져오는 중' : label || '사진 등록'}</Text>
  </Pressable>;
  return <View style={styles.group}><Pressable accessibilityRole="button" accessibilityLabel="사진 가져오기" accessibilityHint="갤러리에서 이미지 한 장을 선택하면 자동으로 기록합니다" disabled={busy || !owner || disabled} onPress={() => void choose()} style={[styles.button, busy || !owner || disabled ? styles.disabled : null]}>
    <Text style={styles.title}>{busy ? '이미지 가져오는 중…' : '🖼️ 사진 가져오기'}</Text><Text style={styles.help}>카톡 캡처·사진 속 내용을 업무로 등록해요</Text>
  </Pressable><Text style={styles.help}>갤러리·카톡에서도 사진 → 공유 → 업무수첩으로 보낼 수 있어요.</Text>{error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}</View>;
}
const themedStyles = createThemedStyles(mobileTheme => StyleSheet.create({ group: { gap: 8 }, button: { minHeight: 64, padding: 16, borderRadius: 16, backgroundColor: mobileTheme.colors.selectionBackground, gap: 4 }, title: { fontSize: 18, fontWeight: '700', color: mobileTheme.colors.text }, help: { fontSize: 14, color: mobileTheme.colors.textSecondary }, error: { color: mobileTheme.colors.danger, fontSize: 15 }, homeButton: { ...quickCaptureControl, flexGrow: 1, alignSelf: 'stretch' }, homeLabel: { includeFontPadding: false, fontSize: 13, fontWeight: '700', textAlign: 'center', flexShrink: 1 }, quickButton: { width: '100%', height: '100%', minHeight: mobileTheme.size.touchTarget, alignItems: 'center', justifyContent: 'center', gap: 1 }, quickIcon: { fontSize: 18 }, quickLabel: { fontSize: 10, fontWeight: '800', color: mobileTheme.colors.textSecondary }, disabled: { opacity: 0.4 } }));
