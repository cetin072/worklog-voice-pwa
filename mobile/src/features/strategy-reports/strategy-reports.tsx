import { ThemedText as Text } from '@/src/ui/themed-controls';
import { createThemedStyles } from '@/src/ui/theme';
import { useThemeStyles, useMobileTheme } from '@/src/ui/appearance-provider';
import { useEffect, useRef, useState } from 'react';
import { openURL } from 'expo-linking';
import { Alert, AppState, Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { PublicPlatformConfig } from '../../platform/config';
import type { PlatformSupabaseClient } from '../../platform/supabase';

import { workspaceStyles as workspaceThemes } from '../../ui/workspace-styles';
import { TaejangMenuTile, taejangMenuTitles } from '../../ui/taejang-menu';
import { seoulDate } from '../home/home-calendar-model';
import { strategyReportLinkParts } from './strategy-report-links';
import { canUseStrategyReportSource, loadStrategyReportMonth, StrategyReportDenied, strategyReportSlotLabel, type StrategyReport } from './strategy-report-api';

const themedStyles = createThemedStyles(mobileTheme => StyleSheet.create({
  screen: { flex: 1, backgroundColor: mobileTheme.colors.background },
  header: {
    paddingHorizontal: mobileTheme.spacing.page, minHeight: mobileTheme.size.touchTarget,
    backgroundColor: mobileTheme.colors.surface, borderBottomWidth: 1, borderColor: mobileTheme.colors.border,
  },
  content: { padding: mobileTheme.spacing.section, gap: mobileTheme.spacing.control },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: mobileTheme.spacing.compact },
  body: { color: mobileTheme.colors.text, fontSize: 15, lineHeight: 24 },
  link: { color: mobileTheme.colors.link, textDecorationLine: 'underline' },
  section: { color: mobileTheme.colors.text, backgroundColor: mobileTheme.colors.neutralBackground, fontSize: 17, fontWeight: '700' },
  number: { color: mobileTheme.colors.primaryText, backgroundColor: mobileTheme.colors.primary },
  subject: { color: mobileTheme.colors.text, fontWeight: '700' },
  field: { color: mobileTheme.colors.textMuted, fontWeight: '700' },
}));

function linkedText(value: string) {
  const reportStyles = useThemeStyles(themedStyles);
  return strategyReportLinkParts(value).map(({ text, url }, index) => url
    ? <Text key={index} accessibilityRole="link" style={reportStyles.link}
      onPress={() => void openURL(url).catch(() => Alert.alert('링크를 열 수 없습니다', '주소를 확인한 뒤 다시 시도해 주세요.'))}>
      {text}
    </Text>
    : text);
}

function StrategyReportBody({ content }: { content: string }) {
  const reportStyles = useThemeStyles(themedStyles);
  if (!content.startsWith('1. 핵심 요약')) return <Text selectable style={reportStyles.body}>{linkedText(content)}</Text>;
  const lines = content.split('\n');
  return <Text selectable style={reportStyles.body}>
    {lines.map((line, index) => {
      const ending = index < lines.length - 1 ? '\n' : '';
      const section = /^([1-5]\.)( (핵심 요약|매출 기회·결정|처리 결과|다음 행동|확인 상태))$/.exec(line);
      if (section) return <Text key={index}>
        <Text style={reportStyles.section}><Text style={reportStyles.number}>{section[1]}</Text>{section[2]}</Text>{ending}
      </Text>;
      if (line.startsWith('□ ')) return <Text key={index} style={reportStyles.subject}>{linkedText(line)}{ending}</Text>;
      const field = /^(○ \((?:상태|다음|기한|담당|결과)\)) (.+)$/.exec(line);
      if (field) return <Text key={index}><Text style={reportStyles.field}>{field[1]}</Text>{' '}{linkedText(field[2])}{ending}</Text>;
      return <Text key={index}>{linkedText(line)}{ending}</Text>;
    })}
  </Text>;
}

function previousMonth(month: string) {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value - 2, 1)).toISOString().slice(0, 7);
}

export function useTaejangStrategyReportAccess(
  client: PlatformSupabaseClient | null, config: PublicPlatformConfig | null, ownerId: string | undefined, tabActive: boolean,
) {
  const latestMonth = seoulDate().slice(0, 7);
  const supported = !!(client && config && ownerId && canUseStrategyReportSource(config));
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null);
  const month = selectedMonth ?? latestMonth;
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{ month: string; reports: StrategyReport[]; limited: boolean; loadedAt: number } | null>(null);
  const [grant, setGrant] = useState<{ client: PlatformSupabaseClient; config: PublicPlatformConfig; ownerId: string } | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed' | 'denied'>('loading');
  const sessionValid = useRef(false);
  const generation = useRef(0);
  const tabWasActive = useRef(false);

  useEffect(() => {
    setGrant(null);
    setState(null);
    setStatus('loading');
    sessionValid.current = supported;
    if (!client || !supported) return;
    const auth = client.auth.onAuthStateChange((event, session) => {
      if (event !== 'INITIAL_SESSION' && session?.user.id !== ownerId) {
        sessionValid.current = false;
        setGrant(null);
        setState(null);
        setStatus('denied');
      }
    });
    const app = AppState.addEventListener('change', next => {
      generation.current++;
      if (next !== 'active') {
        setState(null);
        setStatus(previous => previous === 'denied' ? previous : 'loading');
      } else if (sessionValid.current) setRevision(value => value + 1);
    });
    return () => {
      sessionValid.current = false;
      auth.data.subscription.unsubscribe();
      app.remove();
    };
  }, [client, config, ownerId, supported]);

  useEffect(() => {
    let active = true;
    const started = generation.current;
    const current = () => active && sessionValid.current && generation.current === started;
    if (!client || !config || !ownerId || !current() || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
    setStatus('loading');
    void loadStrategyReportMonth({ client, config, ownerId, current }, month)
      .then(result => {
        if (!current()) return;
        setGrant({ client, config, ownerId });
        setState({ month, ...result, loadedAt: Date.now() });
        setStatus('ready');
      })
      .catch(error => {
        if (!current()) return;
        setState(null);
        if (error instanceof StrategyReportDenied) {
          setGrant(null);
          setStatus('denied');
        } else setStatus('failed');
      });
    return () => { active = false; };
  }, [client, config, ownerId, month, revision]);

  useEffect(() => {
    const entered = tabActive && !tabWasActive.current;
    tabWasActive.current = tabActive;
    if (!tabActive) {
      setSelectedMonth(null);
      return;
    }
    const stale = state?.month === month && Date.now() - state.loadedAt >= 60_000;
    if (entered && (status === 'failed' || (status === 'ready' && stale))) setRevision(value => value + 1);
  }, [tabActive, state, status, month]);

  const canRead = supported && status !== 'denied' && grant !== null && grant.ownerId === ownerId
    && grant.client === client && grant.config === config;
  return {
    canRead, latestMonth, month, state, status,
    changeMonth: (next: string) => setSelectedMonth(next === latestMonth ? null : next),
    refresh: () => setRevision(value => value + 1),
  };
}

export function TaejangStrategyReports({ access }: { access: ReturnType<typeof useTaejangStrategyReportAccess> }) {
  const reportStyles = useThemeStyles(themedStyles);
  const workspaceStyles = useThemeStyles(workspaceThemes);
  const mobileTheme = useMobileTheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const { latestMonth, month, state, status, refresh } = access;
  const loading = status === 'loading';
  const failed = status === 'failed';
  const reports = state?.month === month ? state.reports : [];
  const selectedReport = reports.find(item => item.id === selectedId);
  const viewingReport = !!(selectedReport || (selectedId && loading));
  function changeMonth(next: string) {
    setSelectedId(null);
    access.changeMonth(next);
  }
  function goBack() {
    if (viewingReport) setSelectedId(null);
    else { setSelectedId(null); setOpen(false); }
  }
  if (!access.canRead) return null;

  return <>
    <TaejangMenuTile kind="strategy" onPress={() => setOpen(true)} />
    {open ? <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={goBack}>
      <View style={[reportStyles.screen, { paddingTop: insets.top }]}>
        <View style={[workspaceStyles.heading, reportStyles.header]}>
          <Text accessibilityRole="header" style={workspaceStyles.title}>{taejangMenuTitles.strategy}</Text>
          <Pressable accessibilityRole="button" style={workspaceStyles.refresh} onPress={goBack}>
            <Text style={workspaceStyles.link}>{viewingReport ? '목록' : '닫기'}</Text>
          </Pressable>
        </View>
        <ScrollView key={viewingReport ? selectedId : 'list'}
          contentContainerStyle={[reportStyles.content, { paddingBottom: insets.bottom + mobileTheme.spacing.section }]}>
          {selectedReport ? <View style={workspaceStyles.card}>
            <Text style={workspaceStyles.empty}>{selectedReport.date} · {strategyReportSlotLabel[selectedReport.slot]}</Text>
            <Text accessibilityRole="header" style={workspaceStyles.title}>{selectedReport.title}</Text>
            <StrategyReportBody content={selectedReport.content} />
          </View> : viewingReport ? <Text accessibilityLiveRegion="polite">전략보고를 불러오는 중입니다.</Text> : <>
            <Text accessibilityRole="header" style={workspaceStyles.title}>{month}</Text>
            <View style={reportStyles.controls}>
              <Pressable accessibilityRole="button" style={workspaceStyles.refresh}
                onPress={() => changeMonth(previousMonth(month))}><Text style={workspaceStyles.link}>이전 달</Text></Pressable>
              {month !== latestMonth ? <Pressable accessibilityRole="button" style={workspaceStyles.refresh}
                onPress={() => changeMonth(latestMonth)}><Text style={workspaceStyles.link}>이번 달</Text></Pressable> : null}
              <Pressable accessibilityRole="button" style={workspaceStyles.refresh}
                disabled={loading} onPress={refresh}><Text style={workspaceStyles.link}>새로고침</Text></Pressable>
            </View>
            {loading ? <Text accessibilityLiveRegion="polite">전략보고를 불러오는 중입니다.</Text> : null}
            {failed ? <Text accessibilityLiveRegion="polite">불러오지 못했습니다. 새로고침해 주세요.</Text> : null}
            {!loading && !failed && state?.month === month && !reports.length ? <Text>저장된 전략보고가 없습니다.</Text> : null}
            {state?.month === month && state.limited ? <Text>일부 기록만 표시됩니다.</Text> : null}
            {reports.map(item => <Pressable accessibilityRole="button" key={item.id} style={workspaceStyles.card}
              onPress={() => setSelectedId(item.id)}>
              <Text style={workspaceStyles.empty}>{item.date} · {strategyReportSlotLabel[item.slot]}</Text>
              <Text style={workspaceStyles.title}>{item.title}</Text>
            </Pressable>)}
          </>}
        </ScrollView>
      </View>
    </Modal> : null}
  </>;
}
