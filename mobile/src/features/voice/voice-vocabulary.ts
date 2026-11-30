const ROLE = '대표|이사|팀장|부장|차장|과장|대리|주임|담당자|원장|실장|선생님|님';
const TITLED_NAME = new RegExp(`(^|[^0-9가-힣])([0-9가-힣]{2,5})(\\s+(?:${ROLE})(?=$|[^가-힣]))`, 'g');
const PLACE_OR_COMPANY = /[가-힣]{2,}(?:병원|학교|공사|시청|구청|은행|재단|센터|연구소|그룹|상사)(?=$|[^가-힣])/gu;
const MAX_HINTS = 96;

function unique(values: readonly string[]) {
  return [...new Set(values.map(value => value.normalize('NFC').trim()).filter(Boolean))];
}

function nameInTitles(titles: readonly string[]) {
  return titles.flatMap(title => [...title.matchAll(TITLED_NAME)].map(match => match[2]))
    .filter(name => /^[가-힣]{2,5}$/u.test(name));
}

export function buildVoiceVocabulary(employees: readonly string[], titles: readonly string[], corrected: readonly string[] = []) {
  const validEmployees = employees.filter(name => /^[\p{L}][\p{L} .'-]{1,47}$/u.test(name));
  const names = unique([...nameInTitles(corrected), ...validEmployees, ...nameInTitles(titles)]);
  const phrases = [...corrected, ...titles].flatMap(title => {
    const shortTitle = title.trim();
    return [
      ...[...shortTitle.matchAll(PLACE_OR_COMPANY)].map(match => match[0]),
      ...(/^[\p{L}]{2,16}(?: [\p{L}]{2,16}){0,2}$/u.test(shortTitle) && shortTitle.length <= 28 ? [shortTitle] : []),
    ];
  });
  return { names, hints: unique([...names.slice(0, 72), ...phrases, ...names.slice(72)]).slice(0, MAX_HINTS) };
}

function sound(value: string) {
  // The recognizer can emit digits embedded in a spoken name.
  return [...value.replace(/[0-9]/g, digit => '영일이삼사오육칠팔구'[Number(digit)]).normalize('NFD')];
}

function distance(left: readonly string[], right: readonly string[]) {
  let row = Array.from({ length: right.length + 1 }, (_, i) => i);
  for (const letter of left) {
    const next = [row[0] + 1];
    for (let i = 0; i < right.length; i++) {
      next.push(Math.min(row[i] + Number(letter !== right[i]), row[i + 1] + 1, next[i] + 1));
    }
    row = next;
  }
  return row[right.length];
}

/** An optional draft correction for a single unambiguous name before a job title. */
export function suggestVoiceName(title: string, names: readonly string[]) {
  const mentions = [...title.matchAll(TITLED_NAME)];
  if (mentions.length !== 1) return;
  const match = mentions[0], original = match[2];
  if (original.length < 3 || names.includes(original)) return;
  const options = names.filter(name => /^[가-힣]{3,5}$/u.test(name) && name.length === original.length)
    .map(name => ({ name, edits: distance(sound(original), sound(name)) }))
    .sort((a, b) => a.edits - b.edits);
  const best = options[0];
  const allowedEdits = /^[0-9][가-힣]+$/u.test(original) ? 3 : 2;
  if (!best || best.edits > allowedEdits || (options[1] && options[1].edits === best.edits)) return;
  const offset = (match.index ?? 0) + match[1].length;
  return { name: best.name, title: title.slice(0, offset) + best.name + title.slice(offset + original.length) };
}
