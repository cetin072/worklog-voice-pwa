import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { loadBriefingFolders, personalBriefingTasks, buildPersonalBriefing } =
  await import('../mobile/src/features/home/personal-briefing.ts');
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const task = n => ({ pageId: id(n), title: '업무 ' + n });
const now = Date.parse('2026-12-14T09:00:00+09:00');

function fixture(folders = [], assignments = []) {
  const batches = [];
  const client = {
    rpc(name) {
      assert.equal(name, 'list_my_work_folders');
      return { abortSignal: async () => ({ data: folders }) };
    },
    from(table) {
      assert.equal(table, 'work_organization');
      return {
        select(columns) { assert.equal(columns, 'user_id,work_record_id,folder_id'); return this; },
        eq(field, owner) { assert.equal(field, 'user_id'); assert.equal(owner, 'owner'); return this; },
        in(field, ids) {
          assert.equal(field, 'work_record_id');
          batches.push(ids);
          return { abortSignal: async signal => {
            assert.ok(signal instanceof AbortSignal);
            const data = assignments.filter(row => ids.includes(row.work_record_id));
            return { data, error: client.error };
          } };
        },
      };
    },
  };
  return { client, batches };
}

test('folder reads use unique UUIDs in owner-scoped batches, excluding synthetic tasks', async () => {
  const { client, batches } = fixture();
  const tasks = Array.from({ length: 205 }, (_, i) => task(i));
  const repeat = { pageId: 'repeat:' + id(1) + ':2026-12-14' };
  const { labels } = await loadBriefingFolders(client, 'owner', [...tasks, task(1), repeat, {}, { pageId: 'bad' }]);
  assert.deepEqual(batches.map(batch => batch.length), [100, 100, 5]);
  assert.deepEqual(batches.flat(), tasks.map(t => t.pageId));
  assert.equal(labels.size, 205);
  assert.equal(labels.get(id(1)), '미분류');
  assert.equal((await loadBriefingFolders({}, 'owner', [repeat])).labels.size, 0);
  const result = buildPersonalBriefing({ structure: { today: [repeat, task(2)] } }, new Map(), now);
  assert.deepEqual(result.groups.map(g => g.name), ['반복 업무', '폴더 확인 필요']);
});

test('nested tasks share their root while missing, cyclic, same-name and unassigned roots stay distinct', async () => {
  const folders = [['a', '사업', null], ['b', '판매', 'a'], ['c', '발송', 'b'], ['d', '사업', null],
    ['e', '누락', 'missing'], ['f', '순환', 'g'], ['g', '순환', 'f'], ['h', '미분류', null]]
    .map(([id, name, parent_id]) => ({ id, name, parent_id }));
  const rows = ['a', 'c', 'd', 'e', 'f', 'h', null].map((folder_id, i) =>
    ({ work_record_id: id(i), folder_id, user_id: 'owner' }));
  const { client } = fixture(folders, rows);
  const tasks = Array.from({ length: 8 }, (_, i) => task(i));
  const { labels } = await loadBriefingFolders(client, 'owner', tasks);
  const { groups, priorities } = buildPersonalBriefing({ structure: { undated: tasks } }, labels, now);
  assert.deepEqual(groups.map(g => [g.name, g.tasks.length]), [
    ['사업', 2], ['사업 (2)', 1], ['폴더 누락', 1], ['폴더 순환', 1], ['미분류 (2)', 1], ['미분류', 2],
  ]);
  assert.deepEqual(priorities, []);
});

test('failed or mismatched organization reads cannot masquerade as unassigned', async () => {
  const { client } = fixture([], [{ work_record_id: id(1), user_id: 'other', folder_id: null }]);
  await assert.rejects(loadBriefingFolders(client, 'owner', [task(1)]), /폴더 확인 필요/);
  client.error = { code: 'PGRST205' };
  await assert.rejects(loadBriefingFolders(client, 'owner', [task(2)]), /폴더 확인 필요/);
});

test('a backlog leaves room for today, duplicate attention rows are not counted twice', () => {
  const briefing = {
    structure: { overdue: [task(1), task(2), task(3)], today: [task(4)], upcoming: [task(5)] },
    resurface: [task(1), task(6)],
  };
  assert.deepEqual(personalBriefingTasks(briefing), [1,2,3,4,5,6].map(task));
  const { priorities, groups } = buildPersonalBriefing(briefing, new Map(), now);
  assert.deepEqual(priorities, [1,4,2].map(task));
  assert.equal(groups[0].tasks.length, 6);
  assert.deepEqual(briefing.structure.overdue, [1,2,3].map(task));
  assert.deepEqual(buildPersonalBriefing({ structure: { upcoming: [task(5)] } }, new Map(), now).priorities, [task(5)]);
});

test('next appointment requires a future time and respects absolute time across dates', () => {
  const next = { startsAt: '2026-12-14T01:30:00Z', title: '다음 일정' };
  const today = ['2026-12-14T08:00:00+09:00','2026-12-14T00:00:00Z','2026-12-15','invalid']
    .map(startsAt => ({ startsAt }));
  today.push({ startsAt: '2026-12-14T01:00:00Z', status: '취소' },
    { startsAt: '2026-12-14T01:00:00Z', status: 'completed' },
    { startsAt: '2026-12-14T01:00:00Z', allDay: true });
  assert.equal(buildPersonalBriefing({ schedules: { today } }, new Map(), now).nextSchedule, null);
  const later = { startsAt: '2026-12-15T00:00:00+09:00', title: '내일 일정' };
  const briefing = { schedules: { today: [...today, next], upcoming: [later] } };
  assert.equal(buildPersonalBriefing(briefing, new Map(), now).nextSchedule, next);
  assert.equal(buildPersonalBriefing(briefing, new Map(), Date.parse(next.startsAt)).nextSchedule, later);
});
