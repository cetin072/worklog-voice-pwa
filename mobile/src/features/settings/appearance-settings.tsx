import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useAppAppearance, useMobileTheme } from '@/src/ui/appearance-provider';
import { homeControl, type AppearanceMode } from '@/src/ui/theme';

const options: ReadonlyArray<{ mode: AppearanceMode; label: string }> = [
  { mode: 'dark', label: '다크 모드' },
  { mode: 'light', label: '라이트 모드' },
];

export function AppearanceSettings() {
  const { mode, setMode, saveFailed } = useAppAppearance();
  const { colors, radius } = useMobileTheme();

  return <View style={styles.container}>
    <View accessibilityRole="radiogroup" accessibilityLabel="화면 모드" style={styles.options}>
      {options.map(option => {
        const checked = option.mode === mode;
        return <Pressable key={option.mode} accessibilityRole="radio" accessibilityLabel={option.label}
          accessibilityState={{ checked }} onPress={() => setMode(option.mode)}
          style={({ pressed }) => [styles.option, {
            borderRadius: radius.control, borderColor: checked ? colors.link : colors.border,
            backgroundColor: checked ? colors.selectionBackground : colors.surface,
          }, pressed && { opacity: 0.7 }]}>
          <View accessible={false} style={[styles.radio, { borderColor: checked ? colors.link : colors.textMuted }]}>
            {checked ? <View style={[styles.dot, { backgroundColor: colors.link }]} /> : null}
          </View>
          <Text style={[styles.label, { color: checked ? colors.link : colors.text }]}>{option.label}</Text>
        </Pressable>;
      })}
    </View>
    {saveFailed ? <Text accessibilityLiveRegion="polite" style={{ color: colors.danger }}>
      화면 모드를 저장하지 못했습니다. 원하는 모드를 다시 눌러주세요.
    </Text> : null}
  </View>;
}

const styles = StyleSheet.create({
  container: { padding: 12, gap: 8 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  option: { flex: 1, flexBasis: 125, minHeight: homeControl, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 8, paddingVertical: 8, borderWidth: 1 },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
});
