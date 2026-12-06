import { repeatOccurrences } from '../../../mobile/src/features/recurring/recurrence-model.ts';
import { seoulDate, shiftDay } from '../../../mobile/src/features/home/home-calendar-model.ts';

const headers = {
  'Cache-Control': 'private, no-store',
  'Netlify-CDN-Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
};
const escapeText = (value) => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
  .replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/([;,])/g, '\\$1');
const utc = (time) => new Date(time).toISOString().replace(/[-:]/g,'').replace(/\.\d{3}/,'');
const date = (day) => day.replaceAll('-', '');
const kst = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Seoul', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const stamp = (value, allDay) => allDay ? ';VALUE=DATE:' + date(seoulDate(value))
  : ';TZID=Asia/Seoul:' + date(seoulDate(value)) + 'T' + kst.format(new Date(value)).replaceAll(':', '');
const weekdays = ['MO','TU','WE','TH','FR','SA','SU'];
function fold(line) {
  let output = '', width = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (width + size > 75) { output += '\r\n '; width = 1; }
    output += char;
    width += size;
  }
  return output;
}

// Plain fixed series map to RFC rules. Exceptions and completion-based rules
// keep the exact occurrence dates computed by the app.
function compactRule(state, rows) {
  if (rows.length < 2 || state.revisions.length !== 1 || state.pauses.length ||
    state.endedOn || Object.keys(state.occurrences).length) return null;
  const rule = state.revisions[0].rule;
  const base = 'INTERVAL=' + rule.interval + ';COUNT=' + rows.length;
  switch (rule.kind) {
    case 'daily': return 'FREQ=DAILY;' + base;
    case 'weekly': return 'FREQ=WEEKLY;' + base + ';WKST=MO;BYDAY=' + rule.weekdays.map(day => weekdays[day - 1]).join(',');
    case 'monthly-weekday': return 'FREQ=MONTHLY;' + base + ';BYDAY=' + rule.ordinal + weekdays[rule.weekdays[0] - 1];
    case 'monthly': {
      const day = Number(rule.anchor.slice(8));
      return 'FREQ=MONTHLY;' + base + ';BYMONTHDAY=' + (day > 28 ? day + ',-1;BYSETPOS=1' : day);
    }
    case 'yearly': {
      const day = Number(rule.anchor.slice(8));
      return 'FREQ=YEARLY;' + base + ';BYMONTH=' + Number(rule.anchor.slice(5,7)) +
        ';BYMONTHDAY=' + (day > 28 ? day + ',-1;BYSETPOS=1' : day);
    }
    default: return null;
  }
}

export function renderCalendar({ from, through, schedules, repeats }) {
  if (schedules.length > 5000 || repeats.length > 500) throw Error('Calendar exceeds feed limit');
  const sourceIds = new Set(repeats.flatMap(work => work.state.revisions.flatMap(
    revision => revision.sourceScheduleIds || [revision.sourceScheduleId],
  )));
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Worklog//Personal Calendar//KO',
    'CALSCALE:GREGORIAN', 'X-WR-CALNAME:업무수첩', 'X-WR-TIMEZONE:Asia/Seoul',
    'BEGIN:VTIMEZONE', 'TZID:Asia/Seoul', 'BEGIN:STANDARD', 'DTSTART:19881009T030000',
    'TZOFFSETFROM:+1000', 'TZOFFSETTO:+0900', 'TZNAME:KST', 'END:STANDARD', 'END:VTIMEZONE'];
  const append = (event, rule, uid = event.id) => {
    const start = Date.parse(event.starts_at);
    let end = Date.parse(event.ends_at);
    if (!Number.isFinite(start)) throw Error('Invalid calendar date');
    if (!(end > start)) end = event.all_day ? Date.parse(shiftDay(seoulDate(start), 1) + 'T00:00:00+09:00') : start;
    lines.push('BEGIN:VEVENT', 'UID:' + escapeText(uid) + '@worklog',
      'DTSTAMP:' + utc(Number.isFinite(Date.parse(event.updated_at)) ? Date.parse(event.updated_at) : start),
      'SUMMARY:' + escapeText(event.title), 'DTSTART' + stamp(start, event.all_day),
      ...(end > start ? ['DTEND' + stamp(end, event.all_day)] : []), 'DESCRIPTION:' + escapeText(event.description));
    if (event.location) lines.push('LOCATION:' + escapeText(event.location));
    if (event.status === 'tentative') lines.push('STATUS:TENTATIVE');
    if (rule) lines.push('RRULE:' + rule);
    lines.push('END:VEVENT');
  };
  schedules.filter(row => !sourceIds.has(row.id)).forEach(row => append(row));
  let count = schedules.length;
  for (const work of repeats) {
    const rows = repeatOccurrences(work, from, through).filter(row => row.status === 'pending');
    const rule = compactRule(work.state, rows);
    count += rule ? 1 : rows.length;
    if (count > 10000) throw Error('Calendar exceeds feed limit');
    for (const row of rule ? rows.slice(0, 1) : rows) {
      const id = 'repeat:' + work.workRecordId + ':' + (rule ? 'series' : row.key);
      append({ id, title: row.title, starts_at: row.dueDate + 'T' + (row.time || '00:00') + ':00+09:00',
        all_day: !row.time, description: '반복 업무' }, rule);
    }
  }
  return [...lines, 'END:VCALENDAR'].map(fold).join('\r\n') + '\r\n';
}

export function createCalendarFeedHandler({ env, fetchImpl = fetch }) {
  return async (request) => {
    if (request.method !== 'GET') return new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } });
    const tokens = new URL(request.url).searchParams.getAll('token');
    if (tokens.length !== 1 || !/^[a-f0-9]{64}$/.test(tokens[0])) return new Response(null, { status: 401, headers });
    const url = env('SUPABASE_URL'), key = env('SUPABASE_PUBLISHABLE_KEY');
    if (!url || !key) return new Response(null, { status: 503, headers });
    try {
      const reply = await fetchImpl(url.replace(/\/$/, '') + '/rest/v1/rpc/read_worklog_calendar_feed', {
        method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: tokens[0] }), redirect: 'error', signal: AbortSignal.timeout(12000),
      });
      if (!reply.ok) return new Response(null, { status: 502, headers });
      const data = await reply.json();
      if (data === null) return new Response(null, { status: 401, headers });
      return new Response(renderCalendar(data), { headers: { ...headers,
        'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'inline; filename="worklog.ics"' } });
    } catch {
      return new Response(null, { status: 502, headers });
    }
  };
}
