import { withRequestDeadline } from '@/src/platform/request-deadline';
import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import type { BriefingSchedule, BriefingTask, MobileBriefing } from '@/src/platform/worklog-api';
import { loadFolders, type WorkFolder } from '../work/work-folders-store';
import { homeOverview } from './home-overview';

const uuid = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i;
const unknownFolder = '폴더 확인 필요';
const repeating = '반복 업무';

export function personalBriefingTasks(briefing: MobileBriefing): BriefingTask[] {
  const { overdue, today, upcoming, undated } = homeOverview(briefing).structure;
  return [...overdue, ...today, ...upcoming, ...undated];
}

function rootName(id: string, folders: Map<string, WorkFolder>, names: Map<string, string>) {
  const seen = new Set<string>();
  while (!seen.has(id)) {
    seen.add(id);
    const folder = folders.get(id);
    if (!folder) return '폴더 누락';
    if (folder.parent_id === null) return names.get(id) || unknownFolder;
    id = folder.parent_id;
  }
  return '폴더 순환';
}

export async function loadBriefingFolders(client: PlatformSupabaseClient, ownerId: string, tasks: readonly BriefingTask[]) {
  const ids = [...new Set(tasks.flatMap(({ pageId }) => pageId && uuid.test(pageId) ? [pageId] : []))];
  const labels = new Map<string, string>();
  const rootIds = new Map<string, string>();
  if (!ids.length) return { labels, rootIds };

  const batches: string[][] = [];
  for (let i = 0; i < ids.length; i += 100) batches.push(ids.slice(i, i + 100));
  const [folders, rows] = await Promise.all([
    loadFolders(client),
    withRequestDeadline(signal => Promise.all(batches.map(async batch => {
      const { data, error } = await client.from('work_organization')
        .select('user_id,work_record_id,folder_id').eq('user_id', ownerId)
        .in('work_record_id', batch).abortSignal(signal);
      if (error || !Array.isArray(data) || data.some(row => row.user_id !== ownerId || !batch.includes(row.work_record_id))) {
        throw new Error(unknownFolder);
      }
      return data;
    }))),
  ]);
  const byId = new Map(folders.map(folder => [folder.id, folder]));
  // Separate same-named roots and real folders named like a system group.
  const used = new Set(['미분류', unknownFolder, repeating, '폴더 누락', '폴더 순환']);
  const names = new Map<string, string>();
  for (const folder of folders) {
    if (folder.parent_id !== null) continue;
    let name = folder.name;
    for (let i = 2; used.has(name); i++) name = `${folder.name} (${i})`;
    used.add(name);
    names.set(folder.id, name);
    rootIds.set(name, folder.id);
  }
  for (const id of ids) labels.set(id, '미분류');
  for (const row of rows.flat()) {
    if (row.folder_id !== null) labels.set(row.work_record_id, rootName(row.folder_id, byId, names));
  }
  return { labels, rootIds };
}

export function buildPersonalBriefing(briefing: MobileBriefing, folders: ReadonlyMap<string, string>, now: number,
  structure: NonNullable<MobileBriefing['structure']> = homeOverview(briefing).structure) {
  const { schedules } = briefing;
  const { overdue = [], today = [], upcoming = [], undated = [] } = structure;
  // Keep a place for today's work even when there is a long backlog.
  const dated = [...overdue.slice(0, 1), ...today.slice(0, 1), ...overdue.slice(1), ...today.slice(1), ...upcoming];
  const byName = new Map<string, BriefingTask[]>();
  for (const task of [...dated, ...undated]) {
    const id = task.pageId || '';
    const name = id.startsWith('repeat:') ? repeating : folders.get(id) || unknownFolder;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name)!.push(task);
  }
  let nextSchedule: BriefingSchedule | null = null;
  let soonest = Infinity;
  for (const event of [...(schedules?.today || []), ...(schedules?.upcoming || [])]) {
    if (event.allDay || !event.startsAt?.includes('T') || ['취소', '완료', 'cancelled', 'completed'].includes(event.status || '')) continue;
    const start = Date.parse(event.startsAt);
    if (start > now && start < soonest) {
      nextSchedule = event;
      soonest = start;
    }
  }
  const groups = Array.from(byName, ([name, tasks]) => ({ name, tasks }));
  return { groups, priorities: dated.slice(0, 3), nextSchedule };
}
