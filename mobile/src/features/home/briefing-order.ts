// Each list keeps its own order. Dates and the selection of urgent tasks stay automatic.
export type BriefingOrder = Record<string, string[]>;

export function parseBriefingOrder(raw: string | null): BriefingOrder {
  if (!raw) return {};
  const value = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || !Object.values(value).every(ids => Array.isArray(ids) && ids.every(id => typeof id === 'string'))) {
    throw new Error('순서 확인 필요');
  }
  return value;
}

export function orderedRows<T>(rows: T[], ids: string[] | undefined, key: (row: T) => string) {
  if (!ids?.length) return rows;
  const rank = new Map(ids.map((id, index) => [id, index]));
  const position = (row: T) => rank.get(key(row)) ?? ids.length;
  return [...rows].sort((a, b) => position(a) - position(b));
}

export function moveRow(ids: string[], index: number, direction: 1 | -1) {
  const next = index + direction;
  if (!ids[index] || !ids[next]) return ids;
  const result = [...ids];
  result[index] = ids[next];
  result[next] = ids[index];
  return result;
}
