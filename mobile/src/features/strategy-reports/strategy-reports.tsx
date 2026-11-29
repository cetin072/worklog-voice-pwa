import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import type { VerifiedRpcAccess } from '../../platform/verified-public-rpc';
import { workspaceStyles } from '../../ui/workspace-styles';
import { seoulDate } from '../home/home-calendar-model';
import { loadStrategyReportMonth, StrategyReportDenied, type StrategyReport } from './strategy-report-api';

function previousMonth(month: string) {
  const [year, value] = month.split('-').map(Number);
  return new Date(Date.UTC(year, value - 2, 1)).toISOString().slice(0, 7);
}

export function TaejangStrategyReports({ client, config, ownerId }: Omit<VerifiedRpcAccess, 'current'>) {
  const latestMonth = seoulDate().slice(0, 7);
  const [month, setMonth] = useState(latestMonth);
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [state, setState] = useState<{ month: string; reports: StrategyReport[]; limited: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const sessionValid = useRef(true);
  const generation = useRef(0);

  useEffect(() => {
    sessionValid.current = true;
    const auth = client.auth.onAuthStateChange((event, session) => {
      if (event !== 'INITIAL_SESSION' && session?.user.id !== ownerId) {
        sessionValid.current = false;
        setState(null);
        setSelectedId(null);
        setOpen(false);
        setFailed(false);
        setLoading(false);
      }
    });
    const app = AppState.addEventListener('change', next => {
      generation.current++;
      if (next !== 'active') {
        setState(null);
        setSelectedId(null);
        setRevision(value => value + 1);
      } else setRevision(value => value + 1);
    });
    return () => { sessionValid.current = false; auth.data.subscription.unsubscribe(); app.remove(); };
  }, [client, ownerId]);

  useEffect(() => {
    let active = true;
    const started = generation.current;
    const current = () => active && sessionValid.current && generation.current === started;
    if (!current() || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
    setLoading(true);
    setFailed(false);
    void loadStrategyReportMonth({ client, config, ownerId, current }, month)
      .then(result => { if (current()) setState({ month, ...result }); })
      .catch(error => {
        if (!current()) return;
        setState(null);
        setSelectedId(null);
        if (error instanceof StrategyReportDenied) setOpen(false);
        else setFailed(true);
      })
      .finally(() => { if (current()) setLoading(false); });
    return () => { active = false; };
  }, [client, config, ownerId, month, revision]);

  if (!state && !failed && !open) return null;
  const reports = state?.month === month ? state.reports : [];
  function changeMonth(next: string) {
    setSelectedId(null);
    setMonth(next);
  }

  return <View style={workspaceStyles.card}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} style={workspaceStyles.heading}
      onPress={() => setOpen(value => !value)}>
      <Text style={workspaceStyles.title}>경영보고</Text>
      <Text style={workspaceStyles.link}>{open ? '접기' : '보기'}</Text>
    </Pressable>
    {open ? <>
      <Text style={workspaceStyles.title}>{month}</Text>
      <View style={workspaceStyles.heading}>
        <Pressable accessibilityRole="button" onPress={() => changeMonth(previousMonth(month))}><Text style={workspaceStyles.link}>이전 달</Text></Pressable>
        {month !== latestMonth ? <Pressable accessibilityRole="button" onPress={() => changeMonth(latestMonth)}><Text style={workspaceStyles.link}>이번 달</Text></Pressable> : null}
        <Pressable accessibilityRole="button" disabled={loading} onPress={() => setRevision(value => value + 1)}><Text style={workspaceStyles.link}>새로고침</Text></Pressable>
      </View>
      {loading ? <Text accessibilityLiveRegion="polite">경영보고를 불러오는 중입니다.</Text> : null}
      {failed ? <Text accessibilityLiveRegion="polite">불러오지 못했습니다. 새로고침해 주세요.</Text> : null}
      {!loading && !failed && state?.month === month && !reports.length ? <Text>저장된 경영보고가 없습니다.</Text> : null}
      {state?.month === month && state.limited ? <Text>일부 기록만 표시됩니다.</Text> : null}
      {reports.map(item => <View key={item.id} style={workspaceStyles.card}>
        <Pressable accessibilityRole="button" accessibilityState={{ expanded: selectedId === item.id }}
          onPress={() => setSelectedId(id => id === item.id ? null : item.id)}>
          <Text style={workspaceStyles.link}>{item.date} · {item.slot === 'morning' ? '오전' : '오후'}</Text>
          <Text style={workspaceStyles.title}>{item.title}</Text>
        </Pressable>
        {selectedId === item.id ? <Text selectable>{item.content}</Text> : null}
      </View>)}
    </> : null}
  </View>;
}
