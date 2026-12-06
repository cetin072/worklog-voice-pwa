import { formatYmd, parseKoreanDateExpression, seoulDateParts, ymdDate } from './korean-date-core.mjs';

const VEHICLE_NOTICE = /자동차(?:정기|종합)?검사안내/;
const INSPECTION_FIELD = /검사(?:유효기간만료일|가능기간|허용기간)/;
const CALENDAR_DAY = String.raw`(20\d{2})[./-](\d{1,2})[./-](\d{1,2})(?!\d)`;
const INSPECTION_PERIOD = new RegExp(String.raw`검사(?:가능|허용)기간:?${CALENDAR_DAY}[~–-]${CALENDAR_DAY}`, 'g');
const INSPECTION_EXPIRY = new RegExp(String.raw`검사유효기간만료일:?${CALENDAR_DAY}`, 'g');
const DATE_HEADER = /^(?:(20\d{2})\s*년\s*)?(\d{1,2})(?:\s*월\s*|[0-9A-Za-z!?|]{0,2}\s+)(\d{1,2})\s*일\s*(?:\(([월화수목금토일])(?:요일)?\)|([월화수목금토일])요일)$/;
const DOCUMENT_CHECK = /(지급결정통지서)(?:는|은|가|을)?(다음주[월화수목금토일]요일)(?:부터|이후(?:에|부터)?)(?:확인|조회|열람)(?:가능|할수)/g;
const NOTICE_CHANGE = /취소|정정|연기|변경|재안내/;
const compact = value => value.replace(/\s+/g, '');

export function keepCaptureNoticeLine(line, previous) {
  const text = compact(line);
  return VEHICLE_NOTICE.test(text) || INSPECTION_FIELD.test(text) || /보험가입증명서|장려금|지급결정통지서|이후에?(?:확인|조회|열람)|정정|재안내/.test(text)
    || DATE_HEADER.test(line)
    || (/^\d{1,2}$/.test(text) && INSPECTION_FIELD.test(compact(previous)) && /[.\/-]\s*$/.test(previous));
}

function key(year, month, day, weekday) {
  const date = ymdDate(+year, +month, +day);
  return date && (!weekday || '일월화수목금토일'[date.getUTCDay()] === weekday) ? formatYmd(date) : '';
}

function task(title, date, description, reason) {
  return { kind: 'task', title, date, time: '', description, reason, transcript: title, status: '진행중', followUp: description };
}

export function captureNoticeInput(lines, now, review) {
  const text = compact(lines.join(' '));
  const inspection = VEHICLE_NOTICE.test(text) && INSPECTION_FIELD.test(text);
  const check = text.includes('지급결정통지서');
  if (!inspection && !check) return null;
  if (inspection && check) return review('ambiguous_notice');
  const title = inspection ? '자동차 검사 받기' : `${text.includes('장려금') ? '장려금 ' : ''}지급결정통지서 확인`;
  const todayParts = seoulDateParts(now);
  if (!todayParts || NOTICE_CHANGE.test(text)) return review('ambiguous_notice', { title });
  const today = key(todayParts.year, todayParts.month, todayParts.day);

  if (inspection) {
    const periods = [...text.matchAll(INSPECTION_PERIOD)];
    const expiries = [...text.matchAll(INSPECTION_EXPIRY)];
    if (periods.length !== 1 || expiries.length > 1) return review('ambiguous_inspection_period', { title });
    const firstDay = key(...periods[0].slice(1, 4));
    const lastDay = key(...periods[0].slice(4, 7));
    const expiry = expiries.length ? key(...expiries[0].slice(1, 4)) : '';
    if (!firstDay || !lastDay || firstDay > lastDay || lastDay < today || (expiries.length && (!expiry || expiry < firstDay || expiry > lastDay))) {
      return review('ambiguous_inspection_period', { title });
    }
    const description = [`검사 가능 기간 ${firstDay}~${lastDay}`, expiry && `유효기간 만료 ${expiry}`,
      /보험가입증명서/.test(text) && '전산 조회 불가 시 보험 가입증명서 준비'].filter(Boolean).join(' · ');
    return task(title, lastDay, description, 'inspection_deadline');
  }

  const checks = [...text.matchAll(DOCUMENT_CHECK)];
  const headers = lines.map(line => DATE_HEADER.exec(line)).filter(Boolean);
  if (checks.length !== 1 || headers.length !== 1) return review('ambiguous_notice', { title });
  const [, year, month, day, shortWeekday, fullWeekday] = headers[0];
  const anchor = (year ? [+year] : [todayParts.year, todayParts.year - 1])
    .map(candidate => key(candidate, month, day, shortWeekday || fullWeekday))
    .find(date => date && date <= today && Date.parse(today) - Date.parse(date) <= 30 * 86400000);
  const date = anchor && parseKoreanDateExpression(checks[0][2], `${anchor}T12:00:00+09:00`, { policy: 'journal' })?.key;
  if (!date) return review('ambiguous_notice', { title });
  const forecast = /(\d{1,2}월(?:초순|중순|하순))에?지급(?:될|할|예정)/.exec(text)?.[1];
  const description = `통지서 ${date}부터 확인 가능${forecast ? ` · 실제 지급은 ${forecast.replace('월', '월 ')} 예정` : ''}`;
  return task(title, date, description, 'notice_check_available');
}
