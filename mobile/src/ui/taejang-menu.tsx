import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { captureBlue, createThemedStyles } from './theme';
import { useMobileTheme, useThemeStyles } from './appearance-provider';

export const taejangMenuTitles = {
  journal: '일일 업무일지',
  attendance: '출퇴근 앱',
  strategy: '내 전략보고',
  request: '모듈 추가',
} as const;

type MenuKind = keyof typeof taejangMenuTitles;

const iconBackground = { journal: captureBlue, attendance: '#236447', strategy: '#465781', request: '#865217' } as const;
const ink = '#ffffff';

export function TaejangMenuGrid({ children }: { children: ReactNode }) {
  const styles = useThemeStyles(themedStyles);
  return <View style={styles.grid}>{children}</View>;
}

export function TaejangMenuTile({ kind, disabled, busy = false, onPress }: {
  kind: MenuKind; disabled?: boolean; busy?: boolean; onPress: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const styles = useThemeStyles(themedStyles);
  const { colors: { surface, border } } = useMobileTheme();
  const title = taejangMenuTitles[kind];
  const unavailable = Boolean(disabled || busy);
  const wideTile = width < 300 || fontScale > 1.5;

  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: unavailable, busy }}
    disabled={unavailable} onPress={onPress}
    style={({ pressed }) => [
      styles.tile, wideTile && styles.wideTile, { backgroundColor: surface, borderColor: border },
      (pressed || unavailable) && styles.dimmed,
    ]}>
    <TaejangMenuIcon kind={kind} busy={busy} />
    <Text style={styles.title}>{title}</Text>
  </Pressable>;
}

export function TaejangMenuIcon({ kind, large = false, busy = false }: {
  kind: MenuKind; large?: boolean; busy?: boolean;
}) {
  const styles = useThemeStyles(themedStyles);
  return <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={[styles.icon, kind === 'request' && styles.requestIcon, large && styles.largeIcon, { backgroundColor: iconBackground[kind] }]}>
    {busy ? <ActivityIndicator size="small" color={ink} /> : <MenuIcon kind={kind} />}
  </View>;
}

function MenuIcon({ kind }: { kind: MenuKind }) {
  const styles = useThemeStyles(themedStyles);
  if (kind === 'journal') return <View style={styles.paper}>
    <View style={styles.paperRule} />
    <View style={styles.paperRule} />
  </View>;
  if (kind === 'attendance') return <View style={styles.clock}>
    <View style={styles.clockHand} />
    <View style={styles.clockMinute} />
  </View>;
  if (kind === 'request') return <View style={styles.plus}>
    <View style={styles.plusVertical} />
    <View style={styles.plusHorizontal} />
  </View>;
  return <View style={styles.chart}>
    <View style={[styles.bar, { height: 6 }]} />
    <View style={[styles.bar, { height: 10 }]} />
    <View style={[styles.bar, { height: 14 }]} />
  </View>;
}

const themedStyles = createThemedStyles(mobileTheme => StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: mobileTheme.spacing.control },
  tile: {
    width: '48%', minHeight: 122, justifyContent: 'space-between', alignItems: 'flex-start',
    gap: mobileTheme.spacing.control, padding: mobileTheme.spacing.section,
    borderWidth: 1, borderRadius: mobileTheme.radius.card,
  },
  wideTile: { width: '100%' },
  dimmed: { opacity: 0.7 },
  title: { fontSize: 17, fontWeight: '800', color: mobileTheme.colors.text },
  icon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  requestIcon: { width: 44, height: 44, borderRadius: 14 },
  largeIcon: { width: 64, height: 64, borderRadius: mobileTheme.radius.card },
  plus: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  plusVertical: { position: 'absolute', width: 4, height: 24, borderRadius: 2, backgroundColor: ink },
  plusHorizontal: { position: 'absolute', width: 24, height: 4, borderRadius: 2, backgroundColor: ink },
  paper: { width: 14, height: 18, paddingHorizontal: 2, justifyContent: 'center', gap: 3, borderWidth: 2, borderColor: ink, borderRadius: 3 },
  paperRule: { height: 2, borderRadius: 1, backgroundColor: ink },
  clock: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: ink },
  clockHand: { position: 'absolute', left: 6, top: 2, width: 2, height: 6, borderRadius: 1, backgroundColor: ink },
  clockMinute: { position: 'absolute', left: 6, top: 6, width: 5, height: 2, borderRadius: 1, backgroundColor: ink },
  chart: { width: 20, height: 18, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingBottom: 2, borderBottomWidth: 2, borderColor: ink },
  bar: { width: 4, borderRadius: 1, backgroundColor: ink },
}));
