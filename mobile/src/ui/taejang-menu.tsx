import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { mobileTheme } from './theme';

export const taejangMenuTitles = {
  journal: '일일 업무일지',
  attendance: '출퇴근 앱',
  strategy: '내 전략보고',
} as const;

type MenuKind = keyof typeof taejangMenuTitles;

const colors = {
  journal: { surface: '#edf4ff', border: '#cdddf5', icon: '#315d9b' },
  attendance: { surface: '#ebf7ef', border: '#cce5d5', icon: '#267251' },
  strategy: { surface: '#f3eefb', border: '#ded2ef', icon: '#674795' },
} as const;

export function TaejangMenuGrid({ children }: { children: ReactNode }) {
  return <View style={styles.grid}>{children}</View>;
}

export function TaejangMenuTile({ kind, disabled, busy = false, onPress }: {
  kind: MenuKind; disabled?: boolean; busy?: boolean; onPress: () => void;
}) {
  const { width, fontScale } = useWindowDimensions();
  const { surface, border, icon } = colors[kind];
  const title = taejangMenuTitles[kind];
  const unavailable = Boolean(disabled || busy);
  const wideTile = width < 300 || fontScale > 1.5;

  return <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ disabled: unavailable, busy }}
    disabled={unavailable} onPress={onPress}
    style={({ pressed }) => [
      styles.tile, wideTile && styles.wideTile, { backgroundColor: surface, borderColor: border },
      (pressed || unavailable) && styles.dimmed,
    ]}>
    <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.icon, { backgroundColor: icon }]}>
      {busy ? <ActivityIndicator size="small" color={ink} /> : <MenuIcon kind={kind} />}
    </View>
    <Text style={styles.title}>{title}</Text>
  </Pressable>;
}

function MenuIcon({ kind }: { kind: MenuKind }) {
  if (kind === 'journal') return <View style={styles.paper}>
    <View style={styles.paperRule} />
    <View style={styles.paperRule} />
  </View>;
  if (kind === 'attendance') return <View style={styles.clock}>
    <View style={styles.clockHand} />
    <View style={styles.clockMinute} />
  </View>;
  return <View style={styles.chart}>
    <View style={[styles.bar, { height: 6 }]} />
    <View style={[styles.bar, { height: 10 }]} />
    <View style={[styles.bar, { height: 14 }]} />
  </View>;
}

const ink = mobileTheme.colors.primaryText;
const styles = StyleSheet.create({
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
  paper: { width: 14, height: 18, paddingHorizontal: 2, justifyContent: 'center', gap: 3, borderWidth: 2, borderColor: ink, borderRadius: 3 },
  paperRule: { height: 2, borderRadius: 1, backgroundColor: ink },
  clock: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: ink },
  clockHand: { position: 'absolute', left: 6, top: 2, width: 2, height: 6, borderRadius: 1, backgroundColor: ink },
  clockMinute: { position: 'absolute', left: 6, top: 6, width: 5, height: 2, borderRadius: 1, backgroundColor: ink },
  chart: { width: 20, height: 18, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', paddingBottom: 2, borderBottomWidth: 2, borderColor: ink },
  bar: { width: 4, borderRadius: 1, backgroundColor: ink },
});
