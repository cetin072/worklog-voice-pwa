import type { VerifiedRpcAccess } from '../../platform/verified-public-rpc';

const projectUrl = 'https://jgsxpdflgkqroecfjzxq.supabase.co';
const endpoint = 'https://taejang.co.kr/api/strategy-reports';
const monthPattern = /^20\d{2}-(0[1-9]|1[0-2])$/;

export type StrategyReport = {
  id: string;
  title: string;
  content: string;
  date: string;
  slot: 'morning' | 'evening';
};

export class StrategyReportDenied extends Error {}

export function canUseStrategyReportSource(config: VerifiedRpcAccess['config']) {
  return config.dataSchema === 'worklog' && config.supabaseUrl.replace(/\/$/, '') === projectUrl;
}

function isReport(value: unknown, month: string): value is StrategyReport {
  if (!value || typeof value !== 'object') return false;
  const row = value as Partial<StrategyReport>;
  return typeof row.id === 'string' && /^[\da-f-]{36}$/i.test(row.id)
    && typeof row.title === 'string' && typeof row.content === 'string'
    && typeof row.date === 'string' && row.date.startsWith(month + '-') && /^20\d{2}-\d{2}-\d{2}$/.test(row.date)
    && (row.slot === 'morning' || row.slot === 'evening');
}

export async function loadStrategyReportMonth(
  { client, config, ownerId, current }: VerifiedRpcAccess,
  month: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ reports: StrategyReport[]; limited: boolean }> {
  if (!monthPattern.test(month)) throw Error('STRATEGY_INVALID_MONTH');
  if (!canUseStrategyReportSource(config) || !current()) throw new StrategyReportDenied();
  const { data: { session }, error } = await client.auth.getSession();
  if (!current()) throw new StrategyReportDenied();
  if (error) throw Error('STRATEGY_SESSION_UNAVAILABLE');
  const token = session?.access_token.trim();
  if (!token || session?.user.id !== ownerId) throw new StrategyReportDenied();
  // ERP validates the token and authorizes its subject before returning report data.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetchImpl(endpoint + '?month=' + month, {
      method: 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
      headers: { accept: 'application/json', authorization: 'Bearer ' + token },
    });
    if (!current() || response.status === 401 || response.status === 403) throw new StrategyReportDenied();
    if (!response.ok || response.redirected) throw Error('STRATEGY_UNAVAILABLE');
    const data = await response.json();
    if (!current()) throw new StrategyReportDenied();
    if (data?.personalAccess !== true) throw new StrategyReportDenied();
    if (data?.month !== month || !Array.isArray(data.reports) || data.reports.length > 70
      || !data.reports.every((row: unknown) => isReport(row, month))) throw Error('STRATEGY_INVALID_RESPONSE');
    const reports: StrategyReport[] = data.reports.map(({ id, title, content, date, slot }: StrategyReport) =>
      ({ id, title, content, date, slot }));
    reports.sort((a, b) => b.date.localeCompare(a.date) || Number(b.slot === 'evening') - Number(a.slot === 'evening'));
    return { reports, limited: data.limited === true };
  } finally {
    clearTimeout(timer);
  }
}
