import { countKoreanDateSignals, countKoreanTimeSignals } from './korean-date-core.mjs';

export const CHAT_DATE = /^20\d{2}\s*[년.\/-]\s*\d{1,2}\s*[월.\/-]\s*\d{1,2}\s*일?\.?(?:\s*[월화수목금토일]요일)?(?:\s*[>›»❯〉])?$/;
export const CHAT_CLOCK = /(?:^|\s)(?:오전|오후)\s*\d{1,2}:\d{2}$/;
const AGREEMENT = /뵙|뵐|봬|뵈|만나|만날|(?:회의|미팅)\s*합니다|약속\s*(?:확정|입니다)|(?:가|오)겠|(?:갈|올)게/;
const ADDRESS = /^(?:주소\s*:\s*)?((?:(?:서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|[가-힣]{2,7}도)\s+)?[가-힣]{1,12}[시군구]\s+(?:[가-힣\d]+[군구읍면동]\s+){0,3}[\p{L}\d·.-]{1,36}(?:로|길)\s*\d{1,5}(?:-\d{1,5})?)(?:\s*·\s*장소\s*:\s*(.*))?$/u;
const PLACE_LABEL = /^(?:장소|위치|매장|장소명)\s*:\s*/;
const PLACE_CHANGE = /^(?:(?:약속|모임)\s*)?(?:장소|위치|주소|만나는\s*곳)(?:[은는이가을를])?(?:\s*만)?\s*[^?!]{0,40}(?:정정|수정|변경|바꿀|바꿉|바뀌)/;
const OTHER_CHANGE_CONTEXT = /날짜|시간|일정|(?:이번|다음)\s*주|취소|연기|미(?:룰|루|뤄|룹)|못\s|[?？]/;
const VENUE_SUFFIX = String.raw`(?:[\p{L}\p{N}·.&'-]+\s+){0,4}[\p{L}\p{N}·.&'-]*(?:카페|커피|식당|음식점|역|정류장|센터|회관|호텔|병원|공원|도서관|미술관|주차장|학교|점|빌딩|플레이스)`;
const VENUE_PREFIX = String.raw`(?:카페|커피|식당|cafe)\s+[\p{L}\p{N}·.&'-]+(?:\s+[\p{L}\p{N}·.&'-]+){0,2}?`;
const VENUE = '(?:' + VENUE_SUFFIX + '|' + VENUE_PREFIX + String.raw`)(?:\s+(?:앞|옆|입구))?`;
const VENUE_LINE = new RegExp('^(' + VENUE + String.raw`)(?:\s*(?:에서|으로|로|에))?[.!]?$`, 'iu');
const INLINE_VENUE = new RegExp('^(' + VENUE + String.raw`)\s*에서\s+`, 'iu');
const VENUE_CHANGE = new RegExp('^' + VENUE + String.raw`(?:에서|은|는)?\s*(?:말고|대신|아니고|→)\s*`
  + VENUE + String.raw`(?:으로|로)?[.!]?$`, 'iu');

function hasTemporalSignal(text) {
  return countKoreanDateSignals(text, { policy: 'journal' }) || countKoreanTimeSignals(text)
    || /(?:\d{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*시(?![간적])/.test(text);
}

function placeName(row) {
  if (!row || row.length > 55 || OTHER_CHANGE_CONTEXT.test(row) || /정정|변경|수정|아니고|말고|없(?:어|습|음)/.test(row) || hasTemporalSignal(row)) return '';
  const label = PLACE_LABEL.exec(row);
  if (label) {
    const value = row.slice(label[0].length);
    return /^[\p{L}\p{N}·.&' -]{2,45}$/u.test(value) ? value : '';
  }
  return row.match(VENUE_LINE)?.[1] || '';
}

/** Collect location evidence without treating a short sender line as a venue. */
export function readChatPlaces(lines) {
  const header = lines.findIndex(line => CHAT_DATE.test(line));
  if (header < 0 || lines.slice(header + 1).some(line => CHAT_DATE.test(line)) || !lines.some(line => CHAT_CLOCK.test(line))) return null;
  const rows = lines.map(line => line.replace(CHAT_CLOCK, '').trim());
  const confirmation = rows.findLastIndex(line => AGREEMENT.test(line));
  if (confirmation <= header) return null;
  const evidence = new Map();
  const names = new Map();
  const addresses = new Set();
  let hasPairedAddress = false;
  let corrected = false;
  const retain = (index, value) => {
    const clock = lines[index].match(CHAT_CLOCK)?.[0].trim();
    evidence.set(index, [value, clock].filter(Boolean).join(' '));
  };
  const rememberName = name => names.set(name.replace(/\s+/g, '').toLowerCase(), name);
  for (let i = header + 1; i < rows.length; i++) {
    const row = rows[i];
    if (row.length > 160) continue;
    const changeContext = row.replace(/^(?:약속|모임)\s*/, '');
    if ((PLACE_CHANGE.test(row) || VENUE_CHANGE.test(row)) && !OTHER_CHANGE_CONTEXT.test(changeContext)
      && !/약속|모임/.test(changeContext) && !hasTemporalSignal(row)) {
      corrected = true;
      retain(i, '장소 정정');
      continue;
    }
    const address = ADDRESS.exec(row);
    if (address) {
      const [, value, paired] = address;
      const name = paired === undefined ? placeName(rows[i + 1]) : placeName('장소: ' + paired);
      addresses.add(value);
      if (name) {
        rememberName(name);
        hasPairedAddress = true;
      }
      // Keep the original association when the server receives only selected rows.
      retain(i, '주소: ' + value + ' · 장소: ' + name);
      if (name && paired === undefined) retain(++i, '');
      continue;
    }
    const name = (PLACE_LABEL.test(row) || i < confirmation) && placeName(row);
    if (name) {
      rememberName(name);
      retain(i, '장소: ' + name);
      continue;
    }
    const inline = row.match(INLINE_VENUE);
    if (inline && AGREEMENT.test(row.slice(inline[0].length)) && !hasTemporalSignal(inline[1])) rememberName(inline[1]);
  }
  if (!names.size && !addresses.size && !corrected) return null;
  return {
    evidence,
    names: [...names.values()],
    address: addresses.size === 1 ? [...addresses][0] : '',
    corrected,
    needsReview: corrected || names.size > 1 || addresses.size > 1 || Boolean(names.size && addresses.size && !hasPairedAddress),
  };
}
