import { shiftDay } from '../home/home-calendar-model.ts';

/** Dates are Seoul calendar days, never local/UTC instants. Weekdays: Monday=1, Sunday=7. */
export type RepeatRule = { kind: 'daily' | 'weekly' | 'monthly' | 'monthly-weekday' | 'yearly' | 'after-completion'; anchor: string; interval: number; weekdays: number[]; unit: 'day' | 'week'; ordinal?: number };
export type RepeatRevision = { version: number; from: string; title: string; time: string; sourceScheduleId?: string; sourceScheduleIds?: string[]; rule: RepeatRule };
export type OccurrenceState = { key: string; originalDate: string; dueDate: string; title?: string; time?: string; status: 'pending' | 'completed' | 'skipped'; completedOn: string | null; nextDate?: string | null };
export type RepeatState = { revisions: RepeatRevision[]; pauses: { from: string; to: string | null }[]; endedOn: string | null; occurrences: Record<string, OccurrenceState> };
export type RepeatingWork = { workRecordId: string; version: number; state: RepeatState };
export type RepeatOccurrence = OccurrenceState & { workRecordId: string; title: string; time: string; ruleVersion: number };
export const REPEAT_LABEL = { daily: '매일', weekly: '매주', monthly: '매월', 'monthly-weekday': '매월', yearly: '매년', 'after-completion': '완료 후' } as const;
export const REPEAT_WEEKDAYS = ['월','화','수','목','금','토','일'] as const;
export const REPEAT_ORDINALS = ['첫째','둘째','셋째','넷째','다섯째'] as const;

export function repeatRuleLabel(rule: RepeatRule) {
  if (rule.kind !== 'monthly-weekday') return REPEAT_LABEL[rule.kind];
  const cadence = rule.interval > 1 ? `${rule.interval}개월마다` : '매월';
  return `${cadence} ${REPEAT_ORDINALS[(rule.ordinal ?? 0) - 1]} ${REPEAT_WEEKDAYS[rule.weekdays[0] - 1]}요일`;
}

export function validDay(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number(day.slice(0,4)) >= 1900 && Number(day.slice(0,4)) <= 2199 && Number.isFinite(Date.parse(day + 'T12:00:00Z')) && new Date(day + 'T12:00:00Z').toISOString().slice(0,10) === day;
}
const dayNumber = (day: string) => Date.parse(day + 'T12:00:00Z') / 86400000;
export const repeatWeekday = (day: string) => (new Date(day + 'T12:00:00Z').getUTCDay() + 6) % 7 + 1;
export const repeatWeekdayOrdinal = (day: string) => Math.ceil(Number(day.slice(8)) / 7);
const month = (day: string) => Number(day.slice(0,4)) * 12 + Number(day.slice(5,7));
const lastDay = (day: string) => new Date(Date.UTC(Number(day.slice(0,4)),Number(day.slice(5,7)),0)).getUTCDate();
export function validateRule(rule: RepeatRule) {
  if (!Object.hasOwn(REPEAT_LABEL, rule.kind) || !validDay(rule.anchor) || !Number.isInteger(rule.interval) || rule.interval < 1 || rule.interval > 365) throw new Error('반복 주기와 시작일을 확인해주세요.');
  if (!Array.isArray(rule.weekdays) || rule.weekdays.some(d => !Number.isInteger(d) || d < 1 || d > 7) || (rule.kind === 'weekly' && !rule.weekdays.length)) throw new Error('반복 요일을 선택해주세요.');
  if (rule.kind === 'monthly-weekday' && (rule.weekdays.length !== 1 || rule.ordinal == null || !Number.isInteger(rule.ordinal) || rule.ordinal < 1 || rule.ordinal > 5)) throw new Error('매월 반복할 순서와 요일을 선택해주세요.');
  if (!['day','week'].includes(rule.unit)) throw new Error('반복 단위를 확인해주세요.');
  return rule;
}
export function matchesRule(rule: RepeatRule, date: string) {
  if (date < rule.anchor) return false;
  const days = dayNumber(date) - dayNumber(rule.anchor);
  if (rule.kind === 'daily') return days % rule.interval === 0;
  if (rule.kind === 'weekly') {
    const monday = dayNumber(rule.anchor) - repeatWeekday(rule.anchor) + 1;
    return Math.floor((dayNumber(date) - monday) / 7) % rule.interval === 0 && rule.weekdays.includes(repeatWeekday(date));
  }
  if (rule.kind === 'monthly-weekday') return (month(date) - month(rule.anchor)) % rule.interval === 0
    && repeatWeekdayOrdinal(date) === rule.ordinal && repeatWeekday(date) === rule.weekdays[0];
  if (rule.kind === 'monthly') return (month(date) - month(rule.anchor)) % rule.interval === 0 && Number(date.slice(8)) === Math.min(Number(rule.anchor.slice(8)),lastDay(date));
  if (rule.kind === 'yearly') return (Number(date.slice(0,4)) - Number(rule.anchor.slice(0,4))) % rule.interval === 0 && date.slice(5,7) === rule.anchor.slice(5,7) && Number(date.slice(8)) === Math.min(Number(rule.anchor.slice(8)),lastDay(date));
  return false;
}
function activeOn(state: RepeatState, date: string) {
  return (!state.endedOn || date < state.endedOn) && !state.pauses.some(p => date >= p.from && (!p.to || date < p.to));
}
function occurrence(work: RepeatingWork, revision: RepeatRevision, key: string, date: string): RepeatOccurrence {
  const saved = work.state.occurrences[key];
  return { ...(saved || { key, originalDate: date, dueDate: date, status: 'pending' as const, completedOn: null }), workRecordId: work.workRecordId, title: saved?.title || revision.title, time: saved?.time ?? revision.time, ruleVersion: revision.version };
}
/** Computed projection. No future rows are written. Call per-month or page for old history. */
export function repeatOccurrences(work: RepeatingWork, from: string, through: string): RepeatOccurrence[] {
  if (!validDay(from) || !validDay(through) || from > through || dayNumber(through) - dayNumber(from) > 366) throw new Error('조회 기간은 1년 이내로 선택해주세요.');
  const out = new Map<string, RepeatOccurrence>();
  for (let i = 0; i < work.state.revisions.length; i++) {
    const revision = work.state.revisions[i];
    const end = work.state.revisions[i + 1]?.from;
    const eligible = (day: string) => day >= revision.from && (!end || day < end) && activeOn(work.state, day);
    if (revision.rule.kind === 'after-completion') {
      let seq = 0, date: string | null = revision.rule.anchor;
      // Iterate actual history only, not imagined future completions.
      while (date) {
        for (const pause of work.state.pauses) if (pause.to && date >= pause.from && date < pause.to) date = pause.to;
        const key = `v${revision.version}:i${seq}`;
        const row = occurrence(work, revision, key, date);
        if (eligible(date) && row.dueDate >= from && row.dueDate <= through) out.set(key, row);
        const saved = work.state.occurrences[key];
        if (!saved || saved.status === 'pending') break;
        date = saved.status === 'completed' && saved.completedOn ? shiftDay(saved.completedOn, revision.rule.interval * (revision.rule.unit === 'week' ? 7 : 1)) : saved.nextDate || null;
        seq++;
      }
    } else {
      let date = from > revision.from ? from : revision.from;
      for (; date <= through && (!end || date < end); date = shiftDay(date, 1)) {
        if (eligible(date) && matchesRule(revision.rule, date)) {
          const row = occurrence(work, revision, `v${revision.version}:${date}`, date);
          if (row.dueDate >= from && row.dueDate <= through) out.set(row.key,row);
        }
      }
    }
    // Moved instances must remain discoverable when the logical date is outside the requested month.
    for (const saved of Object.values(work.state.occurrences)) {
      if (!saved.key.startsWith(`v${revision.version}:`) || saved.dueDate < from || saved.dueDate > through) continue;
      if (eligible(saved.originalDate) || saved.status !== 'pending') out.set(saved.key,occurrence(work,revision,saved.key,saved.originalDate));
    }
  }
  return [...out.values()].sort((a,b) => a.dueDate.localeCompare(b.dueDate) || a.key.localeCompare(b.key));
}
/**
 * A weekly rule starts on its selected date, so an earlier pending occurrence
 * in that calendar week may still belong to the old revision. Preview both
 * choices without editing history or silently dropping an explicit exception.
 */
export function weeklyRevisionOverlap(work: RepeatingWork, next: RepeatRevision, today: string) {
  const current = work.state.revisions.at(-1);
  if (!current || current.rule.kind !== 'weekly' || next.rule.kind !== 'weekly'
      || next.from <= today || next.from <= current.from
      || current.rule.weekdays.every(day => next.rule.weekdays.includes(day))) return null;

  // Match the home calendar's Sunday–Saturday week, not a rolling seven days.
  const weekStart = shiftDay(next.from, -(repeatWeekday(next.from) % 7));
  const last = shiftDay(weekStart, 6);
  const weekEnd = last > '2199-12-31' ? '2199-12-31' : last;
  const start = weekStart < today ? today : weekStart;
  const previousEnd = shiftDay(next.from, -1);
  if (start > previousEnd) return null;

  const prior = repeatOccurrences(work, start, previousEnd)
    .filter(row => row.status === 'pending'
      && !next.rule.weekdays.includes(repeatWeekday(row.originalDate)));
  if (!prior.length) return null;

  const revised: RepeatingWork = {
    ...work,
    state: { ...work.state, revisions: [...work.state.revisions, { ...next, version: current.version + 1 }] },
  };
  const upcoming = repeatOccurrences(revised, next.from, weekEnd)
    .filter(row => row.status === 'pending' && row.ruleVersion === current.version + 1);
  if (!upcoming.length) return null;

  const first = prior.map(row => row.originalDate).sort()[0];
  // Earlier cutoff must not remove a retained weekday or a separately edited
  // pending occurrence (including one moved to another week/month).
  const affected = first >= start && first > current.from
    ? repeatOccurrences(work, first, previousEnd).filter(row => row.status === 'pending') : [];
  const priorKeys = new Set(prior.map(row => row.key));
  const hasException = Object.values(work.state.occurrences).some(row =>
    row.status === 'pending' && row.originalDate >= first && row.originalDate < next.from);
  const replaceFrom = affected.length && affected.every(row => row.ruleVersion === current.version && priorKeys.has(row.key))
    && !hasException && prior.every(row => row.originalDate === row.dueDate)
    ? first : null;
  return { oldDates: prior.map(row => row.dueDate), newDates: upcoming.map(row => row.dueDate), replaceFrom };
}

export function repeatSummary(rows: RepeatOccurrence[], today: string) {
  const completed = rows.filter(r => r.status === 'completed');
  return { completed: completed.length, skipped: rows.filter(r => r.status === 'skipped').length,
    missed: rows.filter(r => r.status === 'pending' && r.dueDate < today).length,
    lastCompleted: completed.map(r => r.completedOn!).sort().at(-1) || null,
    nextDate: rows.filter(r => r.status === 'pending' && r.dueDate >= today).map(r => r.dueDate).sort()[0] || null };
}
export function newRepeatState(title: string, rule: RepeatRule, time = ''): RepeatState {
  validateRule(rule);
  if (!title.trim() || title.trim().length > 300 || (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))) throw new Error('업무 이름과 시간을 확인해주세요.');
  return { revisions: [{ version: 1, from: rule.anchor, title: title.trim(), time, rule }], pauses: [], endedOn: null, occurrences: {} };
}

/** Paginate computation internally by year, without throwing away old missed instances. */
export function repeatHistory(work: RepeatingWork, through: string): RepeatOccurrence[] {
  const start = work.state.revisions[0]?.from;
  if (!start || start > through) return [];
  const rows: RepeatOccurrence[] = [];
  for (let year = Number(start.slice(0,4)); year <= Number(through.slice(0,4)); year++) {
    const from = `${year}-01-01` < start ? start : `${year}-01-01`;
    const to = `${year}-12-31` > through ? through : `${year}-12-31`;
    rows.push(...repeatOccurrences(work,from,to));
  }
  return rows;
}

/** A fifth weekday can be more than 90 days away. Home still shows one upcoming row. */
export function repeatOverviewRows(work: RepeatingWork, today: string): RepeatOccurrence[] {
  const rule = work.state.revisions.at(-1)?.rule;
  const days = rule?.kind === 'monthly-weekday' ? 366 : 90;
  const through = shiftDay(today, days);
  return repeatHistory(work, through > '2199-12-31' ? '2199-12-31' : through);
}
