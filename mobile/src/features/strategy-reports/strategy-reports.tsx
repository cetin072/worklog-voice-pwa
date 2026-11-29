import { useEffect, useRef, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { VerifiedRpcAccess } from '../../platform/verified-public-rpc';
import { mobileTheme } from '../../ui/theme';
import { workspaceStyles } from '../../ui/workspace-styles';
import { seoulDate } from '../home/home-calendar-model';
import { canUseStrategyReportSource, loadStrategyReportMonth, StrategyReportDenied, type StrategyReport } from './strategy-report-api';

const reportStyles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: mobileTheme.colors.background },
  header: {
    paddingHorizontal: mobileTheme.spacing.page, minHeight: mobileTheme.size.touchTarget,
    backgroundColor: mobileTheme.colors.surface, borderBottomWidth: 1, borderColor: mobileTheme.colors.border,
  },
  content: { padding: mobileTheme.spacing.section, gap: mobileTheme.spacing.control },
  controls: { flexDirection: 'row', flexWrap: 'wrap', gap: mobileTheme.spacing.compact },
  body: { color: '#172b34', fontSize: 15, lineHeight: 24 },
  section: { color: '#172b34', backgroundColor: '#edf2f8', fontSize: 17, fontWeight: '700' },
  number: { color: '#ffffff', backgroundColor: '#1f3a5f' },
  subject: { color: '#172b34', fontWeight: '700' },
  field: { color: '#526575', fontWeight: '700' },
});

function StrategyReportBody({ content }: { content: string }) {
  if (!content.startsWith('1. 핵심 요약')) return <Text selectable>{content}</Text>;
  const lines = content.split('\n');
  return <Text selectable style={reportStyles.body}>
    {lines.map((line, index) => {
      const ending = index < lines.length - 1 ? '\n' : '';
      const section = /^([1-5]\.)( (핵심 요약|매출 기회·결정|처리 결과|다음 행동|확인 상태))$/.exec(line);
      if (section) return <Text key={index}>
        <Text style={reportStyles.section}><Text style={reportStyles.number}>{section[1]}</Text>{section[2]}</Text>{ending}
      </Text>;
      if (line.startsWith('□ ')) return <Text key={index} style={reportStyles.subject}>{line}{ending}</Text>;
      const field = /^(○ \((?:상태|다음|기한|담당|결과)\)) (.+)$/.exec(line);
      if (field) return <Text key={index}><Text style={reportStyles.field}>{field[1]}</Text>{' '}{field[2]}{ending}</Text>;
      return <Text key={index}>{line}{ending}</Text>;
    })}
  </Text>;
}

function previousMonth(month: string) {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value - 2, 1)).toISOString().slice(0, 7);
}

export function TaejangStrategyReports({ client, config, ownerId }: Omit<VerifiedRpcAccess, 'current'>) {
  const insets = useSafeAreaInsets();
  const latestMonth = seoulDate().slice(0, 7);
  const supported = canUseStrategyReportSource(config);
  const [month, setMonth] = useState(latestMonth);
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [state, setState] = useState<{ month: string; reports: StrategyReport[]; limited: boolean } | null>(null);
  const [grant, setGrant] = useState<{ client: typeof client; config: typeof config; ownerId: string } | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed' | 'denied'>('loading');
  const sessionValid = useRef(true);
  const generation = useRef(0);

  useEffect(() => {
    sessionValid.current = true;
    if (!supported) return;
    const auth = client.auth.onAuthStateChange((event, session) => {
      if (event !== 'INITIAL_SESSION' && session?.user.id !== ownerId) {
        sessionValid.current = false;
        setGrant(null);
        setState(null);
        setSelectedId(null);
        setOpen(false);
        setStatus('denied');
      }
    });
    const app = AppState.addEventListener('change', next => {
      generation.current++;
      if (next !== 'active') {
        setState(null);
        setSelectedId(null);
        setStatus(previous => previous === 'denied' ? previous : 'loading');
      } else setRevision(value => value + 1);
    });
    return () => { sessionValid.current = false; auth.data.subscription.unsubscribe(); app.remove(); };
  }, [client, ownerId, supported]);

  useEffect(() => {
    let active = true;
    const started = generation.current;
    const current = () => active && sessionValid.current && generation.current === started;
    if (!supported || !current() || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
    setStatus(previous => previous === 'denied' ? previous : 'loading');
    void loadStrategyReportMonth({ client, config, ownerId, current }, month)
      .then(result => {
        if (!current()) return;
        setGrant({ client, config, ownerId });
        setState({ month, ...result });
        setStatus('ready');
      })
      .catch(error => {
        if (!current()) return;
        setState(null);
        setSelectedId(null);
        if (error instanceof StrategyReportDenied) {
          setGrant(null);
          setOpen(false);
          setStatus('denied');
        } else setStatus('failed');
      });
    return () => { active = false; };
  }, [client, config, ownerId, month, revision, supported]);

  if (!supported || status === 'denied' || grant?.ownerId !== ownerId || grant.client !== client || grant.config !== config) return null;
  const loading = status === 'loading';
  const failed = status === 'failed';
  const reports = state?.month === month ? state.reports : [];
  const selectedReport = reports.find(item => item.id === selectedId);
  function changeMonth(next: string) {
    setSelectedId(null);
    setMonth(next);
  }
  function goBack() {
    if (selectedReport) setSelectedId(null);
    else setOpen(false);
  }

  return <>
    <Pressable accessibilityRole="button" accessibilityLabel="경영보고"
      style={[workspaceStyles.card, workspaceStyles.heading]} onPress={() => setOpen(true)}>
      <Text style={workspaceStyles.title}>경영보고</Text>
      <Text style={workspaceStyles.link} accessibilityElementsHidden importantForAccessibility="no">›</Text>
    </Pressable>
    {open ? <Modal animationType="slide" presentationStyle="fullScreen" onRequestClose={goBack}>
      <View style={[reportStyles.screen, { paddingTop: insets.top }]}>
        <View style={[workspaceStyles.heading, reportStyles.header]}>
          <Text accessibilityRole="header" style={workspaceStyles.title}>경영보고</Text>
          <Pressable accessibilityRole="button" style={workspaceStyles.refresh} onPress={goBack}>
            <Text style={workspaceStyles.link}>{selectedReport ? '목록' : '닫기'}</Text>
          </Pressable>
        </View>
        <ScrollView key={selectedReport?.id ?? 'list'}
          contentContainerStyle={[reportStyles.content, { paddingBottom: insets.bottom + mobileTheme.spacing.section }]}>
          {selectedReport ? <View style={workspaceStyles.card}>
            <Text style={workspaceStyles.empty}>{selectedReport.date} · {selectedReport.slot === 'morning' ? '오전' : '오후'}</Text>
            <Text accessibilityRole="header" style={workspaceStyles.title}>{selectedReport.title}</Text>
            <StrategyReportBody content={selectedReport.content} />
          </View> : <>
            <Text accessibilityRole="header" style={workspaceStyles.title}>{month}</Text>
            <View style={reportStyles.controls}>
              <Pressable accessibilityRole="button" style={workspaceStyles.refresh}
                onPress={() => changeMonth(previousMonth(month))}><Text style={workspaceStyles.link}>이전 달</Text></Pressable>
              {month !== latestMonth ? <Pressable accessibilityRole="button" style={workspaceStyles.refresh}
                onPress={() => changeMonth(latestMonth)}><Text style={workspaceStyles.link}>이번 달</Text></Pressable> : null}
              <Pressable accessibilityRole="button" style={workspaceStyles.refresh}
                disabled={loading} onPress={() => setRevision(value => value + 1)}><Text style={workspaceStyles.link}>새로고침</Text></Pressable>
            </View>
            {loading ? <Text accessibilityLiveRegion="polite">경영보고를 불러오는 중입니다.</Text> : null}
            {failed ? <Text accessibilityLiveRegion="polite">불러오지 못했습니다. 새로고침해 주세요.</Text> : null}
            {!loading && !failed && state?.month === month && !reports.length ? <Text>저장된 경영보고가 없습니다.</Text> : null}
            {state?.month === month && state.limited ? <Text>일부 기록만 표시됩니다.</Text> : null}
            {reports.map(item => <Pressable accessibilityRole="button" key={item.id} style={workspaceStyles.card}
              onPress={() => setSelectedId(item.id)}>
              <Text style={workspaceStyles.empty}>{item.date} · {item.slot === 'morning' ? '오전' : '오후'}</Text>
              <Text style={workspaceStyles.title}>{item.title}</Text>
            </Pressable>)}
          </>}
        </ScrollView>
      </View>
    </Modal> : null}
  </>;
}
