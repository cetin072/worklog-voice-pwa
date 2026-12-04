import { parseKoreanDateExpression, koreanDateSignals, countKoreanDateSignals, parseKoreanTimeExpression, countKoreanTimeSignals } from './korean-date-core.mjs';
import { extractScheduleFromText } from './schedule-extract.mjs';
import { CAPTURE_EVENT as EVENT, CAPTURE_CHANGE as CHANGE, matchCaptureMailSentDate } from './capture-evidence.mjs';
import { CHAT_DATE, CHAT_CLOCK, readChatPlaces } from './capture-chat-place.mjs';
import { captureNoticeInput } from './capture-notice.mjs';

const DATE = /(20\d{2})\s*[년.\/-]\s*(\d{1,2})\s*[월.\/-]\s*(\d{1,2})일?/;
const normalized = s => s.replace(/(20\d{2})[.\/-]\s*(\d{1,2})[.\/-]\s*(\d{1,2})\.?/g, '$1년 $2월 $3일')
  .replace(/오후\s*(1[3-9]|2[0-3])\s*시/g, '$1시');
const EVENT_FIELD = /^(?:[^\p{L}\p{N}]+\s*|[\p{L}]{1,2}\s+)?((?:행사|교육|공연|세미나|포럼|회의)\s*(?:일시|시작(?:\s*(?:일시|시간))?)|예약\s*(?:일자?|날짜|시간)|방문\s*시간|등록\s*시간|(?:행사\s*)?장소|주소)\s*:\s*(.*)$/u;
const EVENT_HEADING = /^[^:!?？]{2,100}(?:포럼|세미나|설명회|워크숍|컨퍼런스|박람회|회의|교육|공연|행사)(?:\s*20\d{2})?$/;
const RESERVATION_HEADING = /^(?:\[)?([^\[\]:!?？]{2,100}예약\s*(?:안내|확인))(?:\])?$/;
const RESERVATION_CHANGE_GUIDANCE = /^[^\p{L}\p{N}]*(?:예약\s*)?변경\s*(?:[/·]|및)\s*취소\s*(?:요청|문의)(?:은|는)?\s*(?:콜센터|고객센터)(?:로|에)\s*(?:꼭\s*)?(?:연락\s*(?:바랍니다|해주세요|해\s*주세요))?[.!]?$/u;
const SMS_DATE_HEADER = /^(?:(20\d{2})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*([월화수목금토일])요일$/;
const SMS_SENT_CLOCK = /^(?:MMS\s+)?(?:오전|오후)\s*\d{1,2}\s*:\s*\d{2}$/i;
const SMS_FOOTER = /^(?:MMS|SMS|입력할\s*수\s*없는\s*대화방입니다\.?)$/i;
const START_VALUE = /^(20\d{2})년\s*(\d{1,2})월\s*(\d{1,2})일(?:\s*\(([월화수목금토일])(?:요일)?\))?\s+(.+)$/;
const CLOCK = /\b(?:[01]?\d|2[0-3])\s*:\s*[0-5]\d\b/;
const BARE_HOUR = /(?<![\d가-힣])(?:1[0-2]|0?[1-9]|열\s*[한두]|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*시(?!간|적)(?:\s*(?:반|\d+\s*분))?(?:\s*(?:쯤|경|에))?/g;
const EXPIRY_DATE = String.raw`[~～]?\s*20\d{2}\s*[.년/-]\s*\d{1,2}\s*[.월/-]\s*\d{1,2}\s*[.일]?`;
const FILE_EXPIRY = new RegExp(`^유효\\s*기간\\s*[:：]?\\s*(?:${EXPIRY_DATE})?$`);
const FILE_EXPIRY_CONTINUATION = new RegExp(`^${EXPIRY_DATE}$`);
const FILE_METADATA = /^(?:용량\s*[:：]?\s*\d[\d.,]*\s*(?:KB|MB|GB|B)|.+\.(?:pdf|hwp[x]?|doc[x]?|xls[x]?|ppt[x]?|zip))$/i;
const CHAT_UI = /^(?:채팅.*|메시지(?:를)?\s*입력.*|메시지가\s*삭제되었습니다\.?|읽음|사진)$/;
const PICKUP = /찾으러\s*(?:가겠습니다|갈게요|갈\s*겁니다)|가지러\s*(?:가겠습니다|갈게요|갈\s*겁니다)/;
const PICKUP_CLOCK = new RegExp(`^(?:오늘|내일|모레)\\s+(.+?)\\s+(?:제가\\s+)?(?:${PICKUP.source})$`);
const PICKUP_CONFIRMED = /^(?:(?:넵|네|예|좋습니다|알겠습니다)[,!.~\s]*)?(?:내일\s*)?(?:뵙겠습니다|뵐게요|만나요)[.!~]*$/;
const PICKUP_CHANGE = /취소|변경|연기|미뤄|미루|대신|아니고|못\s*(?:가|오)|안\s*(?:가|오)|없던\s*일/;

// Read roles rather than brand names: confirmation, title, date/time, and footer.
const CONFIRMED_BOOKING = /^(?:(?:예약|방문|진료|수강|상담)(?:이|가)?\s*(?:확정|완료)(?:되었습니다|됐습니다)?|(?:확정된|완료된)\s*예약)[.!]?$/;
const BOOKING_DATE = /^(?:(20\d{2})\s*[년.\/-]\s*)?(\d{1,2})\s*[월.\/-]\s*(\d{1,2})(?:\s*[일.])?(?:\s*\(([월화수목금토일])(?:요일)?\))?(?:\s+(.+))?$/;
const BOOKING_CARD_END = /^(?:놓치면\s*아까운\s*혜택[!！]?|(?:광고|AD|스폰서|추천 상품)(?:\s|$).*|.*\s(?:광고|AD))$/i;
const NON_APPOINTMENT_LABEL = /(?:예약|접수|결제|발급|주문)\s*(?:번호|코드|신청일|신청시간|완료일|완료시간)|결제\s*(?:일시|일자|시간)|(?:생성|발급|주문)\s*(?:일시|일자|시간)|금액|가격|전화번호|전화\s*:|등록\s*시간/;
const BOOKING_TITLE = /^\s*(?:(?:장소|매장|업체|서비스|병원)\s*[:：]\s*)?([^:!?？]{2,100})\s*$/;
const BOOKING_UI_ROW = /^(?:(?:예약|방문|진료|수강|상담)\s*(?:상세(?:\s*(?:보기|내역|정보))?|정보|내역|확인)|내\s*예약|바로\s*가기|내\s*예약(?:은|을)\s+.+\s+바로\s*가기|(?:예약\s*)?인원(?:수)?\s*[:：]?\s*\d+\s*(?:명|인)|(?:예약자|방문자|고객명)(?:\s*[:：]|\s+).+)$/i;
const BOOKING_VENUE_LABEL = /^(?:장소|매장|업체|서비스|병원)\s*[:：]/;

function bookingTitleCandidate(rows) {
  const explicit = new Set();
  const unmarked = new Set();
  for (const row of rows) {
    if (BOOKING_UI_ROW.test(row) || NON_APPOINTMENT_LABEL.test(row) || BOOKING_DATE.test(row) || parseCandidateClock(row)) continue;
    const title = row.match(BOOKING_TITLE)?.[1]?.trim();
    if (!title || !/\p{L}/u.test(title) || /^(?:광고|AD|예약)$/i.test(title)) continue;
    (BOOKING_VENUE_LABEL.test(row) ? explicit : unmarked).add(title);
  }
  const choices = explicit.size ? explicit : unmarked;
  return choices.size === 1 ? [...choices][0] : '';
}

function parseCandidateClock(clock = '') {
  const colon = clock.match(/^(?:(오전|오후)\s*)?(\d{1,2})\s*:\s*([0-5]\d)$/);
  if (colon) {
    const [, period, hours, minutes] = colon;
    const h = Number(hours);
    if (period ? h < 1 || h > 12 : h > 23) return null;
    return { hour: period ? h % 12 + (period === '오후' ? 12 : 0) : h, minute: Number(minutes) };
  }
  const parsed = parseKoreanTimeExpression(clock);
  return parsed && parsed.raw === clock ? parsed : null;
}

function conversationClock(expression) {
  const clock = expression.replace(/\s*(?:쯤|경|에)$/, '');
  const parsed = parseCandidateClock(clock);
  if (parsed && (/오전|오후|아침|저녁|밤|정오|자정/.test(clock) || parsed.hour > 12 || parsed.hour === 0)) return parsed;
  const base = parsed || parseCandidateClock(`오전 ${clock}`);
  if (!base) return null;
  const minutes = base.hour % 12 * 60 + base.minute;
  const plausible = [minutes, minutes + 12 * 60].filter(value => value >= 9 * 60 && value <= 18 * 60);
  return plausible.length === 1 ? { hour: Math.floor(plausible[0] / 60), minute: plausible[0] % 60 } : null;
}
const formatClock = ({ hour, minute }) => `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
function checkedDateKey(year, month, day, weekday) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const checked = new Date(date);
  if (!Number.isFinite(+checked) || checked.toISOString().slice(0, 10) !== date
    || (weekday && '일월화수목금토일'[checked.getUTCDay()] !== weekday)) return null;
  return date;
}

function reservationDate(value, sentHeader, reference) {
  const parts = BOOKING_DATE.exec(value);
  if (!parts || parts[5] || !Number.isFinite(reference)) return null;
  const [, year, month, day, weekday] = parts;
  if (year) return checkedDateKey(+year, +month, +day, weekday);

  const today = new Date(reference + 9 * 3600000).toISOString().slice(0, 10);
  const currentYear = Number(today.slice(0, 4));
  let anchor = today;
  if (sentHeader) {
    const [, sentYear, sentMonth, sentDay, sentWeekday] = sentHeader;
    anchor = (sentYear ? [+sentYear] : [currentYear, currentYear - 1])
      .map(candidate => checkedDateKey(candidate, +sentMonth, +sentDay, sentWeekday))
      .find(key => key && key <= today);
    if (!anchor) return null;
  }

  const anchorYear = Number(anchor.slice(0, 4));
  // Infer a near-term year only for an explicit booking field. Rollover needs a message date.
  return (sentHeader ? [anchorYear, anchorYear + 1] : [anchorYear])
    .map(candidate => checkedDateKey(candidate, +month, +day, weekday))
    .find(key => key && key >= anchor && Date.parse(key) - Date.parse(anchor) <= 90 * 86400000) || null;
}

function reservationClock(value) {
  const digital = /^(\d{2})\s*시\s*(\d{2})\s*분$/.exec(value);
  return parseCandidateClock(digital ? `${digital[1]}:${digital[2]}` : value);
}

const MAIL_SENDER = /^보낸\s*사람(?=\s|[:：]|$)/;
const MAIL_RECIPIENT = /^받는\s*사람(?=\s|[:：]|$)/;
const MAIL_DUE_LABEL = /^(?:[•●▪■※*·\-]\s*)?(?:회신|제출|접수|신청|응답|회답)\s*(?:기한|마감)\s*[:：]?\s*/;
const MAIL_DUE_DATE = String.raw`(?:(20\d{2})\s*[년./-]\s*)?(\d{1,2})\s*[월./-]\s*(\d{1,2})\s*(?:일|\.)?\s*(?:\(\s*([월화수목금토일])(?:요일)?\s*\))?`;
const MAIL_SUBJECT_DUE = new RegExp(String.raw`\s*\(\s*${MAIL_DUE_DATE}\s*까지\s*\)\s*$`);
const MAIL_DUE_VALUE = new RegExp(String.raw`^${MAIL_DUE_DATE}\s*(?:까지)?\s*[.!]?$`);

function mailDueDate(match, sentDate) {
  if (!match || !sentDate) return '';
  const [, year, month, day, weekday] = match;
  const sentYear = Number(sentDate.slice(0, 4));
  for (const candidate of year ? [+year] : [sentYear, sentYear + 1]) {
    const date = checkedDateKey(candidate, +month, +day, weekday);
    if (date && date >= sentDate && (year || Date.parse(date) - Date.parse(sentDate) <= 180 * 86400000)) return date;
  }
  return '';
}

function mailDeadline(lines, review) {
  const sender = lines.findIndex(line => MAIL_SENDER.test(line));
  if (sender < 1 || !lines.slice(sender + 1, sender + 8).some(line => MAIL_RECIPIENT.test(line))) return null;
  const subject = lines.slice(0, sender).filter(line => !/^(?:(?:이전|다음|뒤로|이전\s+다음|[<‹〈❮]))$/.test(line)).join(' ');
  const subjectDue = MAIL_SUBJECT_DUE.exec(subject);
  const title = (subjectDue ? subject.slice(0, subjectDue.index) : subject).trim().slice(0, 140);
  if (!title || !/(?:제출|회신|응답|회답|접수|신청)/.test(title)) return null;

  const body = lines.slice(sender + 1);
  const quote = body.findIndex(line => MAIL_SENDER.test(line) || /원본\s*메일|전달된\s*(?:메일|메시지)/.test(line));
  const current = quote < 0 ? body : body.slice(0, quote);
  const deadlines = current.flatMap((line, index) => {
    const label = MAIL_DUE_LABEL.exec(line);
    if (!label) return [];
    const value = line.slice(label[0].length) || current[index + 1] || '';
    return [MAIL_DUE_VALUE.exec(value)];
  });
  if (!subjectDue && !deadlines.length) return null;

  const sent = current.slice(0, 9).map(matchCaptureMailSentDate).find(Boolean);
  const sentDate = sent && checkedDateKey(+sent[1], +sent[2], +sent[3], sent[4]);
  const dates = [...deadlines, ...(subjectDue ? [subjectDue] : [])].map(match => mailDueDate(match, sentDate));
  if (!deadlines.length || dates.some(date => !date || date !== dates[0])) {
    return review('ambiguous_mail_deadline', { title, reviewDates: [...new Set(dates.filter(Boolean))].sort().slice(0, 4) });
  }

  const followUp = current.some(line => /(?:회신|제출)\s*방법\s*:\s*첨부된\s*엑셀\s*파일\s*형식\s*그대로\s*회신/.test(line))
    ? '첨부 엑셀 양식 그대로 회신' : '';
  return { kind: 'task', title, date: dates[0], time: '', description: followUp, reason: 'mail_deadline',
    transcript: title, status: '진행중', followUp };
}

function confirmedBookingCard(lines, now, review) {
  const confirmations = lines.flatMap((line, index) => CONFIRMED_BOOKING.test(line) ? [index] : []);
  if (!confirmations.length) return null;
  if (confirmations.length !== 1) return review('changed_or_multiple_conversations');
  const details = lines.slice(confirmations[0] + 1);
  const end = details.findIndex(line => BOOKING_CARD_END.test(line));
  const card = end < 0 ? details : details.slice(0, end);
  if (CHANGE.test(lines.slice(0, confirmations[0]).concat(card).join(' '))) return review('changed_or_multiple_conversations');
  const matches = [];
  for (let i = 0; i < card.length; i++) {
    const line = card[i].replace(/^(?:예약|방문|진료|수강|상담)\s*(?:일시|날짜|일시 안내)\s*:\s*/, '');
    const date = BOOKING_DATE.exec(line);
    if (!date || NON_APPOINTMENT_LABEL.test(card[i - 1] ?? '')) continue;
    const fromNext = !date[5] && parseCandidateClock(card[i + 1]);
    if (fromNext) date[5] = card[i + 1];
    matches.push({ date, title: bookingTitleCandidate(card.slice(0, i)), index: i, length: fromNext ? 2 : 1 });
    if (fromNext) i++;
  }
  if (matches.length !== 1) return review('ambiguous_date_or_time');
  const [{ date: [, year, month, day, weekday, clock], title, index, length }] = matches;
  const extras = card.filter((_, i) => i < index - 1 || i >= index + length).filter(line => !NON_APPOINTMENT_LABEL.test(line)).join(' ');
  if (CLOCK.test(extras) || DATE.test(extras) || /\d{1,2}\s*[월.\/-]\s*\d{1,2}\s*[일.]?\s*\([월화수목금토일]/.test(extras)
      || countKoreanDateSignals(normalized(extras), { policy: 'journal' }) || countKoreanTimeSignals(extras)) {
    return review('ambiguous_date_or_time');
  }
  const parsed = parseCandidateClock(clock);
  // A compact 12-hour clock without a meridiem can mean morning or evening.
  const time = parsed && (/오전|오후|정오|자정/.test(clock) || parsed.hour > 12 || parsed.hour === 0
    || (year && /^\d\d:/.test(clock))) ? formatClock(parsed) : '';
  const reference = Date.parse(now);
  if (!Number.isFinite(reference)) return review('ambiguous_date_or_time');
  const currentYear = new Date(reference + 9 * 3600000).getUTCFullYear();
  const dates = (year ? [+year] : weekday ? [currentYear, currentYear + 1] : []).flatMap(candidate => {
    const date = checkedDateKey(candidate, +month, +day, weekday);
    if (!date) return [];
    const delta = Date.parse(`${date}T23:59:59+09:00`) - reference;
    return delta > 0 && (year || delta < 91 * 86400000) ? [date] : [];
  });
  if (dates.length !== 1 || !time) {
    return review('ambiguous_date_or_time', { title, date: dates.length === 1 ? dates[0] : '', time });
  }
  const [date] = dates;
  const startsAt = `${date}T${time}:00+09:00`;
  if (Date.parse(startsAt) <= reference) return review('past_event');
  if (!title) return review('ambiguous_booking_title', { date, time });
  return { kind: 'schedule', title, date, startsAt, time, description: '', reason: 'labeled_event',
    transcript: title, status: '진행중', followUp: '' };
}

function structuredEvent(lines, now, review) {
  const fields = [];
  const fieldLines = new Set();
  for (const [index, line] of lines.entries()) {
    const match = line.match(EVENT_FIELD);
    if (!match) continue;
    const next = lines[index + 1];
    const continuation = !match[2] && next && !EVENT_FIELD.test(next);
    const label = match[1].replace(/\s/g, '');
    fields.push({ label, value: match[2] || (continuation ? next : ''), index });
    fieldLines.add(index);
    if (continuation) fieldLines.add(index + 1);
  }
  const starts = fields.filter(({ label }) => /(?:일시|시작|시작시간)$/.test(label));
  const reservationDates = fields.filter(({ label }) => /^(?:예약일자?|예약날짜)$/.test(label));
  const reservationTimes = fields.filter(({ label }) => /^(?:예약시간|방문시간)$/.test(label));
  const reservation = reservationDates.length > 0 || reservationTimes.length > 0;
  if (!reservation && !starts.length) return null;
  if (reservation ? starts.length || reservationDates.length !== 1 || reservationTimes.length !== 1 : starts.length !== 1) {
    return review('ambiguous_date_or_time');
  }
  // Forms append a report prompt unrelated to the event's status.
  const prose = lines.filter(line => !/^양식이\s*의심스러운가요\?\s*보고서$/.test(line)
    && !(reservation && RESERVATION_CHANGE_GUIDANCE.test(line))).join(' ');
  if (CHANGE.test(prose)) return review('changed_or_multiple_conversations');
  const startIndex = reservation ? Math.min(reservationDates[0].index, reservationTimes[0].index) : starts[0].index;
  const smsHeaders = reservation ? lines.filter(line => SMS_DATE_HEADER.test(line)) : [];
  if (smsHeaders.length > 1 || (smsHeaders.length && lines.indexOf(smsHeaders[0]) >= startIndex)) return review('ambiguous_date_or_time');
  const [smsHeader] = smsHeaders;
  let relatedRows = lines.filter((line, index) => !fieldLines.has(index) && line !== smsHeader);
  if (smsHeader) {
    relatedRows = relatedRows.filter(line => !SMS_FOOTER.test(line));
    // The SMS footer clock is message metadata. Other clock/date rows still signal ambiguity.
    if (SMS_SENT_CLOCK.test(relatedRows.at(-1) || '') && lines.lastIndexOf(relatedRows.at(-1)) > Math.max(...fieldLines)) {
      relatedRows.pop();
    }
  }
  const relatedTimes = relatedRows.join(' ');
  const registration = fields.filter(({ label }) => label === '등록시간');
  const clockOnly = /^(?:[01]?\d|2[0-3])\s*:\s*[0-5]\d\s*(?:부터)?$/;
  if (registration.length > 1 || registration.some(({ value }) => !clockOnly.test(value)) ||
    countKoreanDateSignals(normalized(relatedTimes), { policy: 'journal' }) || countKoreanTimeSignals(relatedTimes) || CLOCK.test(relatedTimes)) {
    return review('ambiguous_date_or_time');
  }
  const headings = lines.slice(0, startIndex).filter((_, index) => !fieldLines.has(index));
  const title = reservation
    ? headings.map(line => RESERVATION_HEADING.exec(line)?.[1].trim()).findLast(Boolean) || '방문 예약'
    : headings.findLast(line => EVENT_HEADING.test(line));
  const reference = Date.parse(now);
  const parts = reservation ? null : normalized(starts[0].value).match(START_VALUE);
  if (!title || (!reservation && !parts)) return review('ambiguous_date_or_time');
  const dateKey = reservation
    ? reservationDate(reservationDates[0].value, smsHeader && SMS_DATE_HEADER.exec(smsHeader), reference)
    : checkedDateKey(+parts[1], +parts[2], +parts[3], parts[4]);
  if (!dateKey) return review('invalid_calendar_date');
  const time = reservation ? reservationClock(reservationTimes[0].value) : parseCandidateClock(parts[5]);
  if (!time) return review('ambiguous_time', { title, date: dateKey });
  const hhmm = formatClock(time);
  const startsAt = `${dateKey}T${hhmm}:00+09:00`;
  if (!Number.isFinite(reference) || Date.parse(startsAt) <= reference) return review('past_event');
  const venue = fields.find(({ label }) => label.endsWith('장소'))?.value;
  const address = fields.find(({ label }) => label === '주소')?.value;
  const description = [venue, address && `주소: ${address}`, registration[0] && `등록 ${registration[0].value}`].filter(Boolean).join(' · ').slice(0, 200);
  return { kind: 'schedule', title, date: dateKey, time: hhmm, startsAt, description,
    reason: 'labeled_event', transcript: title, status: '진행중', followUp: description };
}

function confirmedPickup(body, headers, now, review) {
  const rows = [...new Set(body.filter(line => PICKUP.test(line)).map(line => line.replace(/[.!~～]+$/, '')))];
  if (!rows.length) return null;
  const pickup = rows[0];
  const pickupIndex = body.findIndex(line => PICKUP.test(line));
  const item = body.slice(0, pickupIndex)
    .map(line => line.match(/^(?!(?:어디로|어떻게|언제|언제로)\s)([가-힣]{2,12}?)(?:을|를)?\s+(?:가져다|갖다)\s*드리/)?.[1])
    .findLast(Boolean);
  const title = item ? `${item} 전달 약속` : '수령 방문 약속';
  const accepted = body.findLastIndex(line => PICKUP_CONFIRMED.test(line));
  const header = headers.length === 1 ? normalized(headers[0]).match(DATE) : null;
  const other = body.filter(line => !PICKUP.test(line) && !PICKUP_CONFIRMED.test(line)).join(' ');
  if (rows.length !== 1 || !header || !/[월화수목금토일]요일/.test(headers[0])
      || accepted < pickupIndex || PICKUP_CHANGE.test(body.join(' '))
      || countKoreanDateSignals(normalized(other), { policy: 'journal' }) || countKoreanTimeSignals(other)
      || /\d{1,2}\s*시(?:쯤|경|에)?(?=\s|$)|\b\d{1,2}:\d{2}\b/.test(other)
      || CHANGE.test(body.slice(accepted + 1).join(' '))) {
    return review('changed_or_multiple_conversations', { title });
  }
  const weekday = headers[0].match(/([월화수목금토일])요일/)?.[1];
  const headerDate = checkedDateKey(+header[1], +header[2], +header[3], weekday);
  if (!headerDate) return review('invalid_calendar_date', { title });
  const anchor = `${headerDate}T12:00:00+09:00`;
  const date = countKoreanDateSignals(normalized(pickup), { policy: 'journal' }) === 1
    ? parseKoreanDateExpression(normalized(pickup), anchor, { policy: 'journal' })?.key : '';
  if (!date) return review('ambiguous_date_or_time', { title });
  const clock = pickup.match(PICKUP_CLOCK)?.[1];
  const time = clock && conversationClock(clock);
  if (!time) return review('ambiguous_time', { title, date });
  const hhmm = formatClock(time);
  const startsAt = `${date}T${hhmm}:00+09:00`;
  if (!Number.isFinite(Date.parse(now)) || Date.parse(startsAt) <= Date.parse(now)) return review('past_event', { title });
  return { kind: 'schedule', title, date, time: hhmm, startsAt, description: pickup.slice(0, 200),
    reason: 'labeled_event', transcript: title, status: '진행중', followUp: pickup.slice(0, 200) };
}

function hasOneDateExpression(text) {
  const [first, ...rest] = koreanDateSignals(text, { policy: 'journal' });
  return Boolean(first) && rest.every(({ raw }) => raw === first.raw);
}

function applyChatPlace(decision, place, review) {
  if (!place || decision.kind !== 'schedule') return decision;
  if (place.needsReview) {
    const description = !place.corrected && place.names.length > 1
      ? '장소 후보: ' + place.names.join(' / ').slice(0, 170) : '약속 장소를 확인해주세요.';
    return review('ambiguous_chat_place', { title: '장소 확인 필요', date: decision.date, time: decision.time, description });
  }
  const title = place.names.length ? place.names[0] + ' 약속' : decision.title;
  const description = place.address ? '주소: ' + place.address : '';
  return { ...decision, title, transcript: title, description, followUp: description, reason: 'labeled_event' };
}

/** Conservative capture input policy. Reuses date Core; never anchors chat dates to screenshot time. */
export function captureScheduleInput(ocr, now = new Date().toISOString()) {
  const lines = String(ocr || '').split(/\r?\n/).map(x => x.normalize('NFKC').trim()).filter(Boolean);
  if (!lines.length) throw new Error('CAPTURE_NO_TEXT');
  const isContent = (line, index) => !FILE_METADATA.test(line) && !FILE_EXPIRY.test(line) && !CHAT_UI.test(line)
    && !(/^유효\s*기간\s*[:：]?$/.test(lines[index - 1] || '') && FILE_EXPIRY_CONTINUATION.test(line));
  const clean = lines.filter(isContent);
  const chatPlace = readChatPlaces(lines);
  const content = chatPlace ? lines.filter((line, index) => !chatPlace.evidence.has(index) && isContent(line, index)) : clean;
  const headers = content.filter(x => CHAT_DATE.test(x));
  const chatBody = rows => rows.filter(x => !headers.includes(x) && !/^(?:오전|오후)?\s*\d{1,2}:\d{2}(?:\s*[AP]M)?$/.test(x))
    .map(x => x.replace(/\s+(?:오전|오후)\s*\d{1,2}:\d{2}\s*$/, ''));
  const body = chatBody(content);
  const text = normalized(body.join(' '));
  const eventLine = body.find(x => PICKUP.test(x)) || body.find(x => EVENT.test(x));
  const place = body.find(x => /^(?:장소|위치|주소)\s*[:：]/.test(x));
  // A review record still needs one useful sentence when event wording is unfamiliar.
  const reviewLine = eventLine || body.find(x => countKoreanDateSignals(normalized(x), { policy: 'journal' }) || countKoreanTimeSignals(x)) || body.find(x => x.length >= 6);
  const relevant = [reviewLine, place && place !== reviewLine ? place : ''].filter(Boolean).join(' · ');
  const description = (relevant || '날짜와 약속 내용을 확인해주세요.').slice(0, 200);
  const review = (reason, hint) => ({ kind: 'review', title: hint?.title || description.slice(0, 140), date: '', time: '', description: hint?.description || description, reason,
    ...(hint && (hint.date || hint.time) ? { reviewHint: { date: hint.date || '', time: hint.time || '' } } : {}),
    ...(hint?.reviewDates?.length ? { reviewDates: hint.reviewDates } : {}),
    // Dates stay in a non-parsed existing followUp field, never in transcript.
    reviewContentTitle: true, transcript: '캡처 일정 확인 필요', status: '확인필요', followUp: hint?.description || description });
  if (!clean.length) throw new Error('CAPTURE_NO_TEXT');
  const structured = mailDeadline(clean, (reason, hint) => review(reason, { ...hint, description: '메일의 회신·제출 기한을 확인해주세요.' }))
    || captureNoticeInput(clean, now, review) || structuredEvent(clean, now, review) || confirmedBookingCard(clean, now, review);
  if (structured) return structured;
  const memo = clean.length === 1 && clean[0].match(/^(?:메모|참고)\s*[:：]\s*(.{2,140})$/)?.[1];
  if (memo && !countKoreanDateSignals(memo) && !countKoreanTimeSignals(memo)) {
    return { kind: 'note', title: memo, date: '', time: '', description: '', reason: 'explicit_note',
      transcript: memo, status: '진행중', followUp: '' };
  }
  if (lines.some(line => CHAT_CLOCK.test(line))) {
    const conversation = headers.length === 1 ? chatBody(content.slice(content.indexOf(headers[0]) + 1)) : body;
    const pickup = confirmedPickup(conversation, headers, now, review);
    if (pickup) return applyChatPlace(pickup, chatPlace, review);
  }
  if (headers.length > 1 || CHANGE.test(text)) return review('changed_or_multiple_conversations');
  if (!EVENT.test(text)) return review('no_confirmed_event');
  const header = headers[0] && normalized(headers[0]).match(DATE);
  const explicit = text.match(DATE);
  const chatClock = lines.some(x => CHAT_CLOCK.test(x));
  if (!explicit && (!header || !/[월화수목금토일]요일/.test(headers[0]) || !chatClock)) return review('conversation_date_unknown');
  for (const parts of [header, explicit].filter(Boolean)) {
    const checked = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])));
    if (checked.getUTCFullYear() !== Number(parts[1]) || checked.getUTCMonth() + 1 !== Number(parts[2]) || checked.getUTCDate() !== Number(parts[3])) return review('invalid_calendar_date');
  }
  const anchor = header ? `${header[1]}-${header[2].padStart(2,'0')}-${header[3].padStart(2,'0')}T12:00:00+09:00` : now;
  if (!Number.isFinite(Date.parse(anchor))) return review('invalid_conversation_date');
  if (!hasOneDateExpression(text)) return review('ambiguous_date_or_time');
  const timeSignals = countKoreanTimeSignals(text);
  const parsed = parseKoreanTimeExpression(text);
  const datedChat = header && chatClock && /[월화수목금토일]요일/.test(headers[0])
    && checkedDateKey(+header[1], +header[2], +header[3], headers[0].match(/([월화수목금토일])요일/)?.[1]);
  const conversation = datedChat ? normalized(chatBody(content.slice(content.indexOf(headers[0]) + 1)).join(' ')) : '';
  const chatText = hasOneDateExpression(conversation) ? conversation : '';
  const bare = chatText ? [...(parsed ? chatText.replace(parsed.raw, '') : chatText).matchAll(BARE_HOUR)] : [];
  if (timeSignals > 1 || bare.length > 1 || (timeSignals && bare.length)) return review('ambiguous_date_or_time');
  const parsedBare = parsed && parsed.hour <= 12 && timeSignals === 1
    ? [...chatText.matchAll(BARE_HOUR)].find(match => match[0].replace(/\s*(?:쯤|경|에)$/, '') === parsed.raw)?.[0] : '';
  const inferredClock = parsedBare || (!timeSignals && bare.length === 1 ? bare[0][0] : '');
  const time = inferredClock ? conversationClock(inferredClock) : parsed;
  const date = parseKoreanDateExpression(text, anchor, { policy: 'journal' });
  if (!date || !time || (!inferredClock && !/(오전|오후|아침|저녁|밤|정오|자정|\b(?:1[3-9]|2[0-3])시|\b(?:[01]?\d|2[0-3]):[0-5]\d)/.test(text))) return review('ambiguous_time');
  const hhmm = `${String(time.hour).padStart(2,'0')}:${String(time.minute).padStart(2,'0')}`;
  const startsAt = `${date.key}T${hhmm}:00+09:00`;
  if (Date.parse(startsAt) <= Date.parse(now)) return review('past_event');
  // Send one bounded appointment line; neither sender names nor the whole chat.
  const appointment = inferredClock ? relevant.replace(inferredClock, '') : relevant;
  const title = String(extractScheduleFromText(normalized(appointment), anchor).text || description).slice(0, 140);
  const [year,month,day] = date.key.split('-');
  const clock = `${time.hour < 12 ? '오전' : '오후'} ${time.hour % 12 || 12}시 ${time.minute}분`;
  const transcript = `${year}년 ${Number(month)}월 ${Number(day)}일 ${clock} 약속: ${title}`;
  return applyChatPlace({ kind: 'schedule', title, date: date.key, time: hhmm, startsAt, description,
    reason: 'single_explicit_event', transcript, status: '진행중', followUp: '' }, chatPlace, review);
}
