import { countKoreanDateSignals, countKoreanTimeSignals } from './korean-date-core.mjs';
import { keepCaptureNoticeLine } from './capture-notice.mjs';
import { readChatPlaces } from './capture-chat-place.mjs';

const sender = /^보낸\s*사람(?=\s|[:：]|$)/;
const recipient = /^받는\s*사람(?=\s|[:：]|$)/;
const mailField = /^(?:[•●▪■※*·-]\s*)?(?:회신|제출|접수|신청|응답|회답)\s*(?:기한|마감|방법)/;
const MAIL_SENT_DATE = /^(20\d{2})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일(?:\s*\(([월화수목금토일])(?:요일)?\))?(?=\s|$)/;
const MAIL_OCR_SENT_DATE = /^(20\d{2})(?:\s*년\s*|[0-9A-Za-z!?|]{0,3}\s+)(\d{1,2})(?:\s*월\s*|[0-9A-Za-z!?|]{0,3}\s+)(\d{1,2})\s*일\s*\(([월화수목금토일])(?:요일)?\)(?=\s|$)/;
const DATE_SHAPE = /\d{1,4}\s*[년월./-]\s*\d{1,2}|[월화수목금토일]요일|\d{1,2}\s*시|\d{1,2}\s*:\s*\d{2}/;
// Keep the same appointment and change cues for evidence selection and classification.
export const CAPTURE_EVENT = /회의|미팅|약속|면담|상담|방문|만나|교육|행사|예약|식사|출발|도착|뵙|뵐|봬|뵈/;
export const CAPTURE_CHANGE = /취소|변경|연기|미뤄|미루|미룰|미룹|안\s*만나|없던\s*일|안\s*하기|하지\s*(?:말|않)|없(?:어|습|음)|안\s*(?:해|하|가|갈|할)|못\s*(?:가|해|하|뵙|뵐|봬|뵈|만나|와|오)|완료|끝났|아니고|대신|어때|어떨|할까|가능|괜찮|까요|[?？]/;
const ACTION_OR_CONTEXT = /포럼|워크숍|강연|세미나|등록|설명회|박람회|공연|장소|주소|받기|수령|전달|제출|회신|기한|마감|확정|메모|참고|갖다\s*드리|찾으러|가지러|가져다|없던|안\s*오|못\s*(?:갈|할)/;
const CAPTURE_MARKER = /^(?:유효\s*기간|용량\s*[:：]|놓치면\s*아까운\s*혜택|광고|AD\b|스폰서|추천 상품|.*\.(?:pdf|hwp[x]?|doc[x]?|xls[x]?|ppt[x]?|zip)$)/i;
const PRIVATE_ID_ROW = /주민\s*등록\s*번호|외국인\s*등록\s*번호|\b\d{6}\s*[-–]\s*\d{7}\b|(?:계좌|카드|여권)\s*번호/;
const PLATE_FIELD = /^[^\p{L}\p{N}]*(?:자동차|차량)\s*(?:등록\s*)?번호/u;
export const CAPTURE_EVIDENCE_MAX_LINES = 48;
const MAX_LINE_LENGTH = 180;

/** Mail date headers keep their digits and weekday even when OCR misreads 년 or 월. */
export function matchCaptureMailSentDate(line) {
  return MAIL_SENT_DATE.exec(line) || MAIL_OCR_SENT_DATE.exec(line);
}

export function sortCaptureLines(lines) {
  if (!lines.every(line => Number.isFinite(line.x) && Number.isFinite(line.y))) return lines;
  return [...lines].sort((a, b) => a.y - b.y || a.x - b.x);
}

function sanitize(text) {
  const clean = text.normalize('NFKC').replace(/\s+/g, ' ').trim();
  if (sender.test(clean)) return '보낸 사람';
  if (recipient.test(clean)) return '받는 사람';
  if (PLATE_FIELD.test(clean)) return '';
  return clean.replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '')
    .replace(/\b\d{2,3}\s*(?!년|월|일|시|분)[가-힣]\s*\d{4}\b/g, '')
    .replace(/(?:\+82\s?[-.]?\s?0?|\b0)(?:1\d|[2-6]\d?)\s*[-.]?\s*\d{3,4}\s*[-.]?\s*\d{4}\b/g, '')
    .trim();
}

function clockOrDate(text) {
  return DATE_SHAPE.test(text) || countKoreanDateSignals(text, { policy: 'journal' }) > 0 || countKoreanTimeSignals(text) > 0;
}

/** Select evidence on the device. Mail bodies and unrelated chat rows stay local. */
export function selectCaptureEvidence(input) {
  const lines = sortCaptureLines(input).filter(line => line.text.trim());
  const text = lines.map(line => line.text.normalize('NFKC').trim());
  if (text.some(line => PRIVATE_ID_ROW.test(line))) return [];
  const from = text.findIndex(line => sender.test(line));
  const mail = from > 0 && text.slice(from + 1, from + 8).some(line => recipient.test(line));
  const chatPlaces = mail ? null : readChatPlaces(text);
  const booking = text.findIndex(line => /^(?:예약|방문|진료|수강|상담)(?:이|가)?\s*(?:확정|완료)/.test(line));
  const mailKeys = text.map((line, index) => mailField.test(line) ? index : -1).filter(index => index >= 0);
  const selected = lines.flatMap((line, index) => {
    const raw = text[index];
    const keep = mail
      ? (index >= from - 4 && index <= from) || recipient.test(raw)
        || (index > from && index < from + 10 && matchCaptureMailSentDate(raw))
        || /원본\s*메일|전달된\s*(?:메일|메시지)/.test(raw) || sender.test(raw)
        || mailKeys.includes(index) || (mailKeys.includes(index - 1) && clockOrDate(raw))
      : clockOrDate(raw) || CAPTURE_EVENT.test(raw) || CAPTURE_CHANGE.test(raw) || ACTION_OR_CONTEXT.test(raw) || CAPTURE_MARKER.test(raw)
        || keepCaptureNoticeLine(raw, text[index - 1] || '')
        || (booking >= 0 && index > booking && index <= booking + 4)
        || (index > 0 && /(?:일시|시간|날짜|주소|장소)\s*[:：]\s*$/.test(text[index - 1]));
    if (!keep && !chatPlaces?.evidence.has(index)) return [];
    const value = sanitize(chatPlaces?.evidence.get(index) ?? raw);
    return value ? [{ text: value, ...(Number.isFinite(line.x) && Number.isFinite(line.y) ? { x: line.x, y: line.y } : {}) }] : [];
  });
  // A partial payload may hide a conflicting time. Use on-device processing for oversized evidence.
  if (selected.length > CAPTURE_EVIDENCE_MAX_LINES || selected.some(line => line.text.length > MAX_LINE_LENGTH)) return [];
  return selected;
}

export function readCaptureEvidence(input) {
  if (!Array.isArray(input) || input.length === 0 || input.length > CAPTURE_EVIDENCE_MAX_LINES) return '';
  if (input.some(line => !line || typeof line.text !== 'string' || !line.text.trim() || line.text.length > MAX_LINE_LENGTH
    || PRIVATE_ID_ROW.test(line.text.normalize('NFKC')) || /[\r\n]/.test(line.text)
    || (line.x !== undefined && (!Number.isFinite(line.x) || line.x < 0 || line.x > 25000000))
    || (line.y !== undefined && (!Number.isFinite(line.y) || line.y < 0 || line.y > 25000000)))) return '';
  return sortCaptureLines(input).map(line => sanitize(line.text)).filter(Boolean).join('\n');
}
