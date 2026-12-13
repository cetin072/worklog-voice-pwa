import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { withRequestDeadline } from '../mobile/src/platform/request-deadline.ts';
import { createSerialTaskQueue } from '../mobile/src/platform/serial-task-queue.ts';

const ts = createRequire(new URL('../mobile/package.json', import.meta.url))('typescript');
const source = readFileSync('mobile/src/features/schedule/background-reminder-task.ts', 'utf8');
const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
const config = { dataSchema: 'worklog', supabaseUrl: 'https://example.invalid' };
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness({ os = 'android', smoke = false, missing = false } = {}) {
  const h = { registrations: [], calls: [], loads: 0, stopped: 0, available: true, owner: 'A', config };
  const AppState = { currentState: 'background', addEventListener(_, fn) {
    h.change = fn;
    return { remove() { h.change = null; } };
  } };
  const client = { auth: {
    stopAutoRefresh: async () => h.stopped++,
    getSession: async () => ({ data: { session: h.owner ? { user: { id: h.owner } } : null }, error: h.error }),
    onAuthStateChange(fn) {
      h.auth = fn;
      return { data: { subscription: { unsubscribe() { h.auth = null; } } } };
    },
  } };
  const modules = {
    'react-native': { Platform: { OS: os }, AppState },
    'expo-task-manager': {
      defineTask(name, callback) { h.name = name; h.execute = () => callback({}); },
      isAvailableAsync: async () => h.available,
      isTaskRegisteredAsync: async () => !!h.registered,
    },
    'expo-background-task': {
      BackgroundTaskStatus: { Available: 2 }, BackgroundTaskResult: { Success: 1, Failed: 2 },
      getStatusAsync: async () => 2,
      registerTaskAsync: async (...args) => { h.registrations.push(args); await h.pending; h.registered = true; },
      unregisterTaskAsync: async name => { h.registrations.push([name]); h.registered = false; },
    },
    '@/src/platform/serial-task-queue': { createSerialTaskQueue },
    '@/src/platform/request-deadline': { withRequestDeadline },
    '@/src/platform/config': { loadPublicPlatformConfig: async () => { h.loads++; return h.config; } },
    '@/src/platform/supabase': { getPlatformSupabaseClient: () => client },
    './background-reminder-sync': { syncBackgroundReminders: async (...args) => {
      h.calls.push(args); await h.sync?.(args[3]);
    } },
  };
  const api = {};
  new Function('require', 'exports', 'process', js)(key => {
    if (missing && key.startsWith('expo-')) throw Error('unavailable');
    assert.ok(key in modules, key);
    return modules[key];
  }, api, { env: { EXPO_PUBLIC_ANDROID_TOUCH_SMOKE: smoke ? '1' : undefined } });
  return Object.assign(h, api, { AppState, client });
}

test('headless entry restores the project session, passes the canonical scope and removes listeners', async () => {
  const h = harness();
  assert.equal(await h.execute(), 1);
  assert.equal(h.loads, 1); assert.equal(h.stopped, 1);
  assert.deepEqual(h.calls[0].slice(0, 3), [h.client, 'A', JSON.stringify([config.supabaseUrl, 'worklog', 'A'])]);
  assert.equal(h.auth, null); assert.equal(h.change, null);
  assert.equal(h.calls[0][3](), false);
});

test('registration cannot finish after sign-out and leave a worker enabled', async () => {
  const h = harness();
  const pending = Promise.withResolvers();
  h.pending = pending.promise;
  h.selectBackgroundReminders(config, 'A'); await tick();
  assert.deepEqual(h.registrations, [[h.name, { minimumInterval: 15 }]]);
  await h.execute();
  assert.equal(h.loads, 0); assert.equal(h.stopped, 0); assert.equal(h.calls.length, 1);
  h.suspendBackgroundReminders(); h.selectBackgroundReminders(config);
  await h.execute();
  assert.equal(h.calls.length, 1);
  pending.resolve(); await tick();
  assert.deepEqual(h.registrations.at(-1), [h.name]);
});

test('foreground retries a transient registration failure without replacing an existing worker', async () => {
  const h = harness();
  const pending = Promise.withResolvers();
  h.pending = pending.promise;
  h.selectBackgroundReminders(config, 'A'); await tick();
  pending.reject(Error('unavailable')); await tick();
  assert.equal(h.registrations.length, 1);
  h.pending = null;
  h.reconcileBackgroundRegistration(); await tick();
  h.reconcileBackgroundRegistration(); await tick();
  assert.equal(h.registrations.length, 2);
  assert.equal(h.registered, true);
});

test('non-Android, smoke, unsupported, unverified, wrong account and foreground work never sync', async () => {
  for (const options of [{ os: 'ios' }, { os: 'web' }, { smoke: true }, { missing: true }]) {
    const h = harness(options);
    h.selectBackgroundReminders(config, 'A'); await tick();
    assert.equal(h.execute, undefined); assert.deepEqual(h.registrations, []);
  }
  const h = harness();
  h.available = false; await h.execute(); assert.equal(h.loads, 0);
  h.available = true; h.AppState.currentState = 'active'; await h.execute(); assert.equal(h.loads, 0);
  h.AppState.currentState = 'background'; h.config = { dataSchema: 'public' }; await h.execute();
  h.config = config; h.owner = null; assert.equal(await h.execute(), 1);
  h.error = Error('offline'); assert.equal(await h.execute(), 2); h.error = null;
  h.selectBackgroundReminders(config, 'A'); h.owner = 'B'; await h.execute();
  assert.equal(h.calls.length, 0);
});

test('foreground entry, account exit and SDK auth switch invalidate live work even after returning', async () => {
  for (const interrupt of [h => h.change('active'), h => h.suspendBackgroundReminders(), h => h.auth('SIGNED_OUT', null)]) {
    const h = harness();
    h.sync = current => {
      assert.equal(current(), true);
      interrupt(h); h.change('background');
      assert.equal(current(), false);
      throw Error('private schedule detail');
    };
    assert.equal(await h.execute(), 2);
    assert.equal(h.auth, null); assert.equal(h.change, null);
  }
});
