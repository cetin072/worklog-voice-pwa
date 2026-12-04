import { ThemedText as Text, ThemedTextInput as TextInput } from '@/src/ui/themed-controls';
import { createThemedStyles } from '@/src/ui/theme';
import { useThemeStyles } from '@/src/ui/appearance-provider';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { REPEAT_LABEL, REPEAT_ORDINALS, REPEAT_WEEKDAYS, repeatRuleLabel, repeatWeekday, repeatWeekdayOrdinal, validDay, type RepeatRule } from './recurrence-model';

const repeatKinds = ['daily', 'weekly', 'monthly', 'yearly', 'after-completion'] as const;

export function RepeatOptions({ value, anchor, disabled, onChange }: { value: RepeatRule | null; anchor: string; disabled?: boolean; onChange(rule: RepeatRule | null): void }) {
  const s = useThemeStyles(themedStyles);
  const [open, setOpen] = useState(!!value);
  const kind = value?.kind === 'monthly-weekday' ? 'monthly' : value?.kind;
  const byWeekday = value?.kind === 'monthly-weekday';
  const change = (patch: Partial<RepeatRule>) => onChange({ kind:'weekly', interval:1, weekdays:[5], unit:'day', ...value, anchor, ...patch });

  function selectKind(nextKind: typeof repeatKinds[number]) {
    if (nextKind !== kind) change({ kind: nextKind, ordinal: undefined });
  }

  function selectMonthlyWeekday() {
    if (byWeekday) return;
    const hasAnchor = validDay(anchor);
    change({
      kind: 'monthly-weekday',
      ordinal: hasAnchor ? repeatWeekdayOrdinal(anchor) : 1,
      weekdays: [hasAnchor ? repeatWeekday(anchor) : 5],
    });
  }

  const option = (label: string, selected: boolean, onPress: () => void, accessibilityLabel?: string) =>
    <Pressable key={label} accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      accessibilityState={{ selected }} disabled={disabled} style={[s.button, selected ? s.selected : null]} onPress={onPress}>
      <Text style={s.label}>{label}</Text>
    </Pressable>;

  return <View style={s.root}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} disabled={disabled} style={s.button} onPress={() => setOpen(!open)}>
      <Text style={s.label}>반복 {value ? repeatRuleLabel(value) : '없음'} {open ? '⌃' : '⌄'}</Text>
    </Pressable>
    {open ? <>
      <View style={s.row}>
        {option('반복 없음', !value, () => onChange(null))}
        {repeatKinds.map(item => option(REPEAT_LABEL[item], kind === item, () => selectKind(item)))}
      </View>
      {value ? <>
        <Text style={s.meta}>시작일 {anchor || '업무 날짜를 선택해주세요.'}</Text>
        {kind === 'monthly' ? <View style={s.row}>
          {option('같은 날짜', !byWeekday, () => change({ kind: 'monthly', ordinal: undefined }))}
          {option('몇째 요일', byWeekday, selectMonthlyWeekday)}
        </View> : null}
        {byWeekday ? <View style={s.row}>
          {REPEAT_ORDINALS.map((label, i) => option(label, value.ordinal === i + 1, () => change({ ordinal: i + 1 })))}
        </View> : null}
        {kind === 'weekly' || byWeekday ? <View style={s.row}>
          {REPEAT_WEEKDAYS.map((label, i) => {
            const day = i + 1;
            const selected = value.weekdays.includes(day);
            const weekdays = byWeekday ? [day] : selected ? value.weekdays.filter(d => d !== day) : [...value.weekdays, day];
            return option(label, selected, () => change({ weekdays }), `반복 ${label}요일`);
          })}
        </View> : null}
        {byWeekday ? <Text style={s.meta}>시작일부터 적용합니다. 다섯째 요일이 없는 달은 건너뜁니다.</Text> : null}
        <View style={s.row}>
          <Text style={s.label}>간격</Text>
          <TextInput accessibilityLabel="반복 간격" keyboardType="number-pad" editable={!disabled} value={String(value.interval)} style={s.input} onChangeText={text => change({ interval: Number(text) })} />
          <Text style={s.meta}>{kind === 'weekly' ? '주' : kind === 'monthly' ? '개월' : kind === 'yearly' ? '년' : kind === 'after-completion' ? '실제 완료 후' : '일'}</Text>
        </View>
        {kind === 'after-completion' ? <View style={s.row}>
          {option('일 뒤', value.unit === 'day', () => change({ unit: 'day' }))}
          {option('주 뒤', value.unit === 'week', () => change({ unit: 'week' }))}
        </View> : null}
      </> : null}
    </> : null}
  </View>;
}

const themedStyles = createThemedStyles(mobileTheme => {
  const c=mobileTheme.colors;
  return StyleSheet.create({root:{gap:8},row:{flexDirection:'row',flexWrap:'wrap',alignItems:'center',gap:6},button:{minHeight:48,paddingHorizontal:12,justifyContent:'center',borderWidth:1,borderColor:c.border,borderRadius:mobileTheme.radius.control},selected:{backgroundColor:c.todayBackground,borderColor:c.todayBorder},label:{fontSize:15,color:c.text},meta:{fontSize:13,color:c.textSecondary},input:{minWidth:65,minHeight:48,borderWidth:1,borderColor:c.border,borderRadius:12,paddingHorizontal:12,fontSize:16,color:c.text}});
});
