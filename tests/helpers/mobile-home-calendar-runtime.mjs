import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { mobileUiMock } from './mobile-ui-mock.mjs';
import { measureStartup } from '../../mobile/src/features/startup/startup-timing.ts';
import { externalCalendarHook, read } from './external-calendar-hook.mjs';
import * as model from '../../mobile/src/features/home/home-calendar-model.ts';
import * as recurringCalendar from '../../mobile/src/features/recurring/recurrence-calendar.ts';

const ts = createRequire(new URL('../../mobile/package.json', import.meta.url))('typescript');

export function calendarModules(React, native, platform, request, getConnection) {
 const imports = {
  react: React, 'react-native': native, 'react-native-safe-area-context': { SafeAreaView: 'SafeAreaView' },
  './home-calendar-model': model, '../calendar/use-external-calendar': externalCalendarHook(React, native, getConnection),
  '../calendar/calendar-read': read, '../recurring/recurrence-calendar': recurringCalendar,
  '../startup/startup-timing': { measureStartup }, '@/src/providers/platform-provider': { usePlatform: () => platform },
  '../calendar/personal-calendar-api': {
   readHomeCalendarMonth: (access, month) => request(access, 'get_my_calendar_month', { p_month: month + '-01' }),
   personalCalendarMessage: () => '일정 조회 실패',
  },
  '@/src/ui/line-icon': { LineIcon: 'LineIcon' },
  './schedule-reminder-label': { ScheduleReminderWarning: 'ScheduleReminderWarning' },
 };
 function compile(file) {
  const source = readFileSync(`mobile/src/features/home/${file}`, 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.React, module: ts.ModuleKind.CommonJS } });
  const exports = {};
  new Function('React', 'require', 'exports', outputText)(React, name => mobileUiMock(name, native) ?? imports[name], exports);
  return exports;
 }
 imports['./use-home-calendar-data'] = compile('use-home-calendar-data.ts');
 imports['./next-week-agenda'] = compile('next-week-agenda.tsx');
 return compile('home-calendar.tsx');
}

export const calendarNative = {
 ...Object.fromEntries(['ActivityIndicator','Modal','Pressable','ScrollView','Text','View'].map(name => [name, name])),
 StyleSheet: { create: styles => styles, hairlineWidth: 1 }, AppState: { addEventListener: () => ({ remove() {} }) },
};
export const calendarPlatform = () => ({ client: {}, config: { dataSchema: 'worklog' }, session: { user: { id: 'owner' } } });
export const calendarProps = () => ({ today: '2026-11-30', revision: 0, fallback: [], onOpenCalendar() {}, onTodayCount() {}, renderSchedule: schedule => schedule.title });
