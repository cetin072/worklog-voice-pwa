import { useEffect, useRef, useState } from 'react';
import { usePlatform } from '@/src/providers/platform-provider';
import type { BriefingSchedule } from '@/src/platform/worklog-api';
import { mergeCalendarEvents } from '../calendar/calendar-read';
import { personalCalendarMessage, readHomeCalendarMonth, type PersonalCalendarEvent } from '../calendar/personal-calendar-api';
import { useExternalCalendar } from '../calendar/use-external-calendar';
import { recurringCalendarEvents } from '../recurring/recurrence-calendar';
import type { RepeatingWork } from '../recurring/recurrence-model';
import { measureStartup } from '../startup/startup-timing';

type CalendarResult =
  | { key: string; events: PersonalCalendarEvent[]; limited: boolean; personalOnly: boolean }
  | { key: string; error: string };

export function useHomeCalendarData(monthKey: string, revision: number, fallback: BriefingSchedule[], repeatingWorks: RepeatingWork[]) {
  const { client, config, session } = usePlatform();
  const owner = session?.user.id;
  const integrated = config?.dataSchema === 'worklog';
  const [reload, setReload] = useState(0);
  const [result, setResult] = useState<CalendarResult | null>(null);
  const key = `${owner}:${monthKey}:${revision}:${reload}`;
  const latest = useRef({ client, config, key });
  latest.current = { client, config, key };
  const external = useExternalCalendar(monthKey, revision, Boolean(monthKey));
  const reloadLocal = () => setReload(value => value + 1);

  useEffect(() => {
    if (!integrated || !client || !config || !owner || !monthKey) return;
    let alive = true;
    const current = () => alive && latest.current.client === client && latest.current.config === config && latest.current.key === key;
    const access = { client, config, ownerId: owner, current };
    void measureStartup('calendar', () => Promise.all(monthKey.split(',').map(month => readHomeCalendarMonth(access, month))))
      .then(values => {
        if (current()) setResult({
          key, events: values.flatMap(value => value.events), limited: values.some(value => value.limited),
          personalOnly: values.some(value => value.personalOnly),
        });
      })
      .catch(error => {
        if (!current()) return;
        const message = personalCalendarMessage(error);
        setResult({ key, error: message.includes('입력은 유지') ? '일정을 불러오지 못했습니다. 다시 시도해주세요.' : message });
      });
    return () => { alive = false; };
  }, [client, config, owner, key, integrated, monthKey]);

  const matching = result?.key === key ? result : null;
  const snapshot = matching && 'events' in matching ? matching : null;
  const error = matching && 'error' in matching ? matching.error : '';
  // A briefing list can show known events during loading or failure, but it does not verify an empty week.
  const local: PersonalCalendarEvent[] = integrated && snapshot ? snapshot.events : fallback.map((schedule, index) => ({
    id: schedule.scheduleId || `legacy-${index}`, source: 'personal', title: schedule.title || '제목 없는 일정',
    starts_at: schedule.startsAt || `${schedule.dateKey}T00:00:00+09:00`, ends_at: null,
    all_day: !!schedule.allDay, location: schedule.location || null, description: '',
    status: schedule.status || 'confirmed', updated_at: '', editable: false,
  }));
  const sourceIds = new Set(repeatingWorks.flatMap(work => work.state.revisions.flatMap(rule => rule.sourceScheduleIds || [rule.sourceScheduleId]).filter(Boolean)));
  const projected = repeatingWorks.length && monthKey
    ? monthKey.split(',').flatMap(month => recurringCalendarEvents(repeatingWorks, month)) : [];
  const events = mergeCalendarEvents([...local.filter(event => !sourceIds.has(event.id)), ...projected], external.events);

  return {
    events, integrated, loaded: Boolean(snapshot), limited: Boolean(snapshot?.limited), personalOnly: Boolean(snapshot?.personalOnly),
    busy: integrated && Boolean(monthKey) && !snapshot && !error, error, external, reloadLocal,
  };
}

export type HomeCalendarData = ReturnType<typeof useHomeCalendarData>;
