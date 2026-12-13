import assert from 'node:assert/strict';
import { register } from 'node:module';
import test from 'node:test';

const native = new URL('./helpers/background-reminder-native.mjs', import.meta.url).href;
const mocks = Object.fromEntries(['expo-notifications', 'expo-constants', 'expo-intent-launcher',
  'expo-crypto', 'react-native', '@/src/platform/secure-storage'].map(name => [name, native]));
register('./helpers/mobile-ts-loader.mjs', import.meta.url, { data: { mocks } });
const { calls, reset, pending, disk, state } = await import(native);
const { syncBackgroundReminders } = await import('../mobile/src/features/schedule/background-reminder-sync.ts');
const { scheduleReminder } = await import('../mobile/src/features/schedule/local-notifications.ts');
const { reminderSessionEpoch, reminderSyncEpoch } = await import('../mobile/src/features/schedule/schedule-reminder-snapshot.ts');
const { REMINDER_STATE_KEY } = await import('../mobile/src/features/schedule/schedule-reminder-service.ts');

const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const owner = id(900);
const scope = JSON.stringify(['https://example.invalid', 'worklog', owner]);
function event(n, hours = 3) {
  return { id: id(n), title: '합성 일정 ' + n, created_by_user_id: owner, status: 'confirmed', all_day: false,
    starts_at: new Date(Date.now() + hours * 3600000).toISOString(), updated_at: new Date().toISOString() };
}

function fixture(rows) {
  reset();
  disk.set(REMINDER_STATE_KEY, JSON.stringify({ version: 3, accountScope: scope, reminders: {}, intents: {}, legacyCleanup: {} }));
  const h = { rows, owner, pages: [], reads: [], active: true };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: h.owner } } }) },
    from(table) {
      assert.equal(table, 'schedules');
      return {
        select(columns, options) {
          assert.equal(options.count, 'exact');
          if (columns === 'id') return this;
          assert.match(columns, /created_by_user_id.*starts_at.*status.*all_day.*updated_at/);
          return { in(field, ids) {
            assert.equal(field, 'id');
            h.reads.push(ids);
            return { async eq(key, user) {
              assert.equal(key, 'created_by_user_id');
              const data = h.rows.filter(r => r.created_by_user_id === user && ids.includes(r.id));
              h.afterRead?.();
              return { data, count: data.length, error: h.readError };
            } };
          } };
        },
        filters: {}, orderBy: [],
        eq(field, value) { this.filters[field] = value; return this; },
        gt(field, value) { assert.equal(field, 'starts_at'); this.start = value; return this; },
        lt(field, value) { assert.equal(field, 'starts_at'); this.end = value; return this; },
        order(field) { this.orderBy.push(field); return this; },
        async range(from, to) {
          assert.deepEqual(this.orderBy, ['starts_at', 'id']);
          assert.deepEqual(this.filters, { created_by_user_id: owner, status: 'confirmed', all_day: false });
          assert.equal(Date.parse(this.end) - Date.parse(this.start), 15 * 86400000);
          const found = h.rows.filter(r => r.starts_at > this.start && r.starts_at < this.end &&
            Object.entries(this.filters).every(([field, value]) => r[field] === value));
          h.pages.push([from, to]);
          await h.discovered?.();
          return { data: found.slice(from, to + 1).map(r => ({ id: r.id })), count: h.count ?? found.length };
        },
      };
    },
  };
  h.run = () => syncBackgroundReminders(client, owner, scope, () => h.active);
  return h;
}

test('external additions, tracked edits beyond the window and cancellation converge without prompts or duplicates', async () => {
  const first = event(1), second = event(2);
  const h = fixture([first, second, event(3,-1), event(4,500), { ...event(5), all_day: true },
    { ...event(6), created_by_user_id: id(901) }, { ...event(7), status: 'tentative' }]);
  await h.run();
  await h.run();
  assert.deepEqual(calls, ['channel', 'schedule', 'schedule']);
  assert.deepEqual(h.reads, [[id(1), id(2)], [id(1), id(2)]]);
  await scheduleReminder({ scheduleId: first.id, title: first.title, scheduleStartsAt: first.starts_at, offsetMinutes: 30 });
  first.starts_at = event(1,500).starts_at;
  first.title = '수정된 합성 일정';
  second.status = 'cancelled';
  await h.run();
  assert.deepEqual(h.reads.at(-1), [id(1), id(2)]);
  assert.equal(pending.size, 2);
  for (const item of pending.values()) {
    assert.equal(item.content.body, first.title);
    assert.equal(item.trigger.date.getTime(), Date.parse(first.starts_at) - item.content.data.offsetMinutes * 60000);
  }
  first.all_day = true;
  await h.run();
  assert.equal(pending.size, 0);
  assert.ok(!calls.includes('prompt'));
});

test('no persistent initialization or account switching from a background worker', async () => {
  for (const raw of [null, '{}', JSON.stringify({ version: 3, accountScope: 'another', reminders: {}, intents: {}, legacyCleanup: {} })]) {
    const h = fixture([event(10)]);
    if (raw === null) disk.clear(); else disk.set(REMINDER_STATE_KEY, raw);
    const before = [...disk];
    await assert.rejects(h.run());
    assert.deepEqual([...disk], before);
    assert.deepEqual(h.pages, []);
    assert.deepEqual(calls, []);
  }
  const h = fixture([event(11)]);
  h.owner = id(901);
  await assert.rejects(h.run(), /OWNER_UNVERIFIED/);
  assert.deepEqual(h.pages, []);
});

test('session, account, foreground and refresh changes fence late results', async () => {
  for (const invalidate of [
    h => { h.active = false; }, h => { h.owner = id(901); },
    () => reminderSessionEpoch.invalidate(), () => reminderSyncEpoch.begin(),
    () => disk.clear(),
  ]) {
    const h = fixture([event(12)]);
    h.afterRead = () => invalidate(h);
    await assert.rejects(h.run());
    assert.equal(pending.size, 0);
    assert.ok(!calls.includes('schedule'));
  }
  const h = fixture([event(13)]);
  state.beforeList = () => { h.active = false; };
  await assert.rejects(h.run());
  assert.equal(pending.size, 0);
});

test('permission denial never requests permission and cannot block tracked cancellations', async () => {
  const old = event(20);
  const h = fixture([old]);
  await h.run();
  old.status = 'cancelled';
  h.rows.push(event(21));
  state.granted = false;
  await assert.rejects(h.run(), /APPLY_PENDING/);
  assert.equal(pending.size, 0);
  assert.equal(calls.includes('prompt'), false);
});

test('partial, missing and failed reads retain existing reservations', async () => {
  const h = fixture([event(30)]);
  await h.run();
  const original = [...pending];
  h.count = 2;
  await assert.rejects(h.run(), /INCOMPLETE_REMINDER_DISCOVERY/);
  delete h.count;
  h.readError = { message: 'offline' };
  await assert.rejects(h.run(), /UNAVAILABLE/);
  delete h.readError;
  h.rows = [];
  await assert.rejects(h.run(), /INCOMPLETE_REMINDER_SNAPSHOT/);
  assert.deepEqual([...pending], original);
});

test('a disabled channel or permission revoked after checking the channel never causes a prompt', async () => {
  const h = fixture([event(31)]);
  state.channel = { importance: 0 };
  await assert.rejects(h.run(), /APPLY_PENDING/);
  assert.deepEqual(calls, []);
  state.channel = { importance: 4 };
  state.onChannel = () => { state.granted = false; };
  await assert.rejects(h.run(), /APPLY_PENDING/);
  assert.deepEqual(calls, []);
});

test('discovery and canonical reads paginate and a native failure retries only the missing item', async () => {
  const h = fixture(Array.from({ length: 101 }, (_, n) => event(100 + n)));
  state.fail = id(100);
  await assert.rejects(h.run(), /APPLY_PENDING/);
  assert.deepEqual(h.pages, [[0,99], [100,199]]);
  assert.deepEqual(h.reads.map(rows => rows.length), [100,1]);
  assert.equal(pending.size, 100);
  state.fail = null;
  await h.run();
  assert.equal(pending.size, 101);
  assert.equal(calls.filter(action => action === 'schedule').length, 102);
});

test('a second background run cannot supersede the first or invalidate foreground guards', async () => {
  const h = fixture([event(40)]);
  const foreground = reminderSyncEpoch.capture();
  h.discovered = async () => assert.rejects(h.run(), /SYNC_BUSY/);
  await h.run();
  assert.equal(foreground(), true);
  assert.equal(pending.size, 1);
});

test('a timed-out read cannot block a retry or release the newer worker on late completion', async () => {
  const h = fixture([event(41)]);
  const started = Promise.withResolvers(), late = Promise.withResolvers();
  h.discovered = () => { started.resolve(); return late.promise; };
  const initial = h.run();
  await started.promise;
  h.active = false;
  const retry = fixture([event(42)]);
  retry.discovered = async () => {
    late.resolve();
    await assert.rejects(initial, /STALE/);
    await assert.rejects(retry.run(), /SYNC_BUSY/);
  };
  await retry.run();
  assert.deepEqual([...pending.values()].map(item => item.content.data.scheduleId), [id(42)]);
});
