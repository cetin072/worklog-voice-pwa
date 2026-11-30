import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdateSession, openUpdateStore } from '../mobile/src/features/startup/app-update-policy.ts';

test('concurrent checks share a request and dismissal lasts until a fresh runtime', async () => {
  let calls = 0;
  const session = createUpdateSession(async () => { calls++; return true; });
  assert.deepEqual(await Promise.all([session.check(), session.check()]), [true, true]);
  session.dismiss();
  assert.equal(session.isDismissed(), true);
  assert.equal(await session.check(), false);
  assert.equal(calls, 1);
  const relaunched = createUpdateSession(async () => true);
  assert.equal(relaunched.isDismissed(), false);
  assert.equal(await relaunched.check(), true);
});

test('no update, offline/rejection, synchronous failure and malformed result stay silent', async () => {
  for (const check of [async () => false, async () => { throw Error('offline'); }, () => { throw Error('missing module'); }, async () => 'true']) {
    assert.equal(await createUpdateSession(check).check(), false);
  }
});

test('hung check times out and late success cannot affect a new foreground check', async () => {
  let resolve;
  let calls = 0;
  const session = createUpdateSession(() => ++calls === 1 ? new Promise(r => { resolve = r; }) : Promise.resolve(false), 5);
  assert.equal(await session.check(), false);
  const nextCheck = session.check();
  resolve(true);
  assert.equal(await nextCheck, false);
  assert.equal(calls, 2);
});

test('store app opens directly; unavailable handler falls back to web; both failures surface', async () => {
  const calls = [];
  await openUpdateStore(async url => calls.push(url));
  assert.deepEqual(calls, ['market://details?id=com.cetin072.worklog']);
  calls.length = 0;
  await openUpdateStore(async url => { calls.push(url); if (url.startsWith('market:')) throw Error('no handler'); });
  assert.deepEqual(calls, ['market://details?id=com.cetin072.worklog', 'https://play.google.com/store/apps/details?id=com.cetin072.worklog']);
  await assert.rejects(openUpdateStore(async () => { throw Error('offline'); }), /offline/);
});
