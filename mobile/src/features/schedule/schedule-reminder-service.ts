import type { ConfirmedSchedule } from './schedule-reminder-coordinator';
import { assertReminderSyncCurrent, type ReminderSyncGuard } from './schedule-reminder-snapshot';
/** Durable notification state machine. One owner per device-state namespace/JS runtime.
 * OS side effects are journalled BEFORE execution; SecureStore and the OS are not
 * a transaction. Recovery converges an interrupted operation, never infers success.
 */
export const REMINDER_STATE_KEY = 'worklog.mobile.schedule-notifications.v3';
const V2 = 'worklog.mobile.schedule-notifications.v2';
const V1 = 'worklog.mobile.schedule-notifications.v1';
const CLEANUP_V1 = 'worklog.mobile.pending-notification-cleanup.v1';
export const REMINDER_OWNER = 'worklog.schedule-reminder.v3';
export const REMINDER_OFFSETS = [0, 5, 10, 30, 60, 1440] as const;
export type ReminderOffsetMinutes = (typeof REMINDER_OFFSETS)[number];
export type ScheduleReminder = { identifier: string; triggerAt: string; title: string; offsetMinutes: number };
type Mappings = Record<string, Record<string, ScheduleReminder>>;
type Intent = { scheduleId: string; offsetMinutes: number; desired: ScheduleReminder | null; obsolete: string[] };
type LegacyOffsets = { scope: string; offsets: Record<string, ReminderOffsetMinutes[]> };
const SCHEDULE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type State = { legacyOffsets?: LegacyOffsets; accountScope?: string; version: 3; reminders: Mappings; intents: Record<string, Intent>; legacyCleanup: Record<string, string[]> };
export type ScheduledReminderRequest = {
  identifier: string;
  content: { data?: Record<string, unknown> | null; body?: string | null };
};
export type ReminderInput = { scheduleId: string; title: string; scheduleStartsAt: string | Date; offsetMinutes: ReminderOffsetMinutes };
type Storage = {
  getItem(key: string): Promise<string | null>;
  updateItem(key: string, update: (raw: string | null) => string | null): Promise<string | null>;
};
export type ReminderDriver = {
  list(): Promise<ScheduledReminderRequest[]>;
  schedule(reminder: ScheduleReminder, scheduleId: string): Promise<string>;
  cancel(identifier: string): Promise<void>;
  permission(request: boolean): Promise<boolean>;
};
export class ReminderStateError extends Error {
  constructor(code: string) { super(`알림 기록을 확인하지 못했습니다. 추가 변경을 중단했습니다. (${code})`); }
}
function record(value: unknown): value is Record<string, unknown> { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 300 && !['__proto__', 'prototype', 'constructor'].includes(value);
}
function offset(value: unknown): value is ReminderOffsetMinutes { return REMINDER_OFFSETS.includes(value as ReminderOffsetMinutes); }
function json(raw: string): unknown { try { return JSON.parse(raw); } catch { throw new ReminderStateError('INVALID_JSON'); } }
function reminder(value: unknown): ScheduleReminder {
  if (!record(value) || !id(value.identifier) || typeof value.title !== 'string' || !offset(value.offsetMinutes)
    || typeof value.triggerAt !== 'string' || !Number.isFinite(new Date(value.triggerAt).getTime())) throw new ReminderStateError('INVALID_REMINDER');
  return { identifier: value.identifier, title: value.title, offsetMinutes: value.offsetMinutes, triggerAt: value.triggerAt };
}
function mappings(value: unknown): Mappings {
  if (!record(value)) throw new ReminderStateError('INVALID_MAPPING');
  return Object.fromEntries(Object.entries(value).map(([sid, entries]) => {
    if (!id(sid) || !record(entries)) throw new ReminderStateError('INVALID_SCHEDULE');
    return [sid, Object.fromEntries(Object.entries(entries).map(([key, item]) => {
      const parsed = reminder(item);
      if (key !== String(parsed.offsetMinutes)) throw new ReminderStateError('INVALID_OFFSET');
      return [key, parsed];
    }))];
  }));
}
function cleanup(value: unknown): Record<string, string[]> {
  if (!record(value)) throw new ReminderStateError('INVALID_CLEANUP');
  return Object.fromEntries(Object.entries(value).map(([sid, ids]) => {
    if (!id(sid) || !Array.isArray(ids) || !ids.every(id)) throw new ReminderStateError('INVALID_CLEANUP');
    return [sid, [...new Set(ids)]];
  }));
}
const slot = (sid: string, minutes: number) => JSON.stringify([sid, minutes]);
function parseState(raw: string): State {
  const value = json(raw);
  if (!record(value) || value.version !== 3 || !record(value.intents)) throw new ReminderStateError('INVALID_STATE');
  const intents: Record<string, Intent> = Object.fromEntries(Object.entries(value.intents).map(([key, item]) => {
    if (!record(item) || !id(item.scheduleId) || !offset(item.offsetMinutes) || !Array.isArray(item.obsolete) || !item.obsolete.every(id)
      || key !== slot(item.scheduleId, item.offsetMinutes)) throw new ReminderStateError('INVALID_INTENT');
    const desired = item.desired === null ? null : reminder(item.desired);
    if (desired && (desired.offsetMinutes !== item.offsetMinutes || item.obsolete.includes(desired.identifier))) throw new ReminderStateError('UNSAFE_INTENT');
    return [key, { scheduleId: item.scheduleId, offsetMinutes: item.offsetMinutes, desired, obsolete: [...new Set(item.obsolete)] }];
  }));
  if (value.accountScope !== undefined && (typeof value.accountScope !== 'string' || !value.accountScope)) throw new ReminderStateError('INVALID_ACCOUNT_SCOPE');
  let legacyOffsets: LegacyOffsets | undefined;
  if (value.legacyOffsets !== undefined) {
    const candidate = value.legacyOffsets;
    if (!record(candidate) || typeof candidate.scope !== 'string' || !candidate.scope || !record(candidate.offsets)) throw new ReminderStateError('INVALID_LEGACY_OFFSETS');
    const offsets = Object.fromEntries(Object.entries(candidate.offsets).map(([sid, values]) => {
      if (!SCHEDULE_UUID.test(sid) || !Array.isArray(values) || !values.every(offset)) throw new ReminderStateError('INVALID_LEGACY_OFFSETS');
      return [sid, [...new Set(values)] as ReminderOffsetMinutes[]];
    }));
    legacyOffsets = { scope: candidate.scope, offsets };
  }
  const state: State = { legacyOffsets, accountScope: value.accountScope as string | undefined, version: 3, reminders: mappings(value.reminders), intents, legacyCleanup: cleanup(value.legacyCleanup) };
  const owned = Object.values(state.reminders).flatMap(Object.values).map((r) => r.identifier);
  if (new Set(owned).size !== owned.length) throw new ReminderStateError('DUPLICATE_MAPPING_ID');
  return state;
}
function dropLegacyOffset(state: State, sid: string, minutes: number) {
  if (!state.legacyOffsets?.offsets[sid]) return;
  state.legacyOffsets.offsets[sid] = state.legacyOffsets.offsets[sid].filter(value => value !== minutes);
  if (!state.legacyOffsets.offsets[sid].length) delete state.legacyOffsets.offsets[sid];
  if (!Object.keys(state.legacyOffsets.offsets).length) delete state.legacyOffsets;
}
export function reminderTriggerAt(startsAt: string | Date, minutes: number) {
  return new Date(new Date(startsAt).getTime() - minutes * 60_000);
}

export function createScheduleReminderService(deps: { storage: Storage; driver: ReminderDriver; newId(): string; now?(): number }) {
  const now = deps.now || Date.now;
  // Serializes the WHOLE OS + read/modify/write operation, not only the final write.
  let tail: Promise<unknown> = Promise.resolve();
  let operationIsCurrent: ReminderSyncGuard = () => true;
  let nativeIssued = false;
  async function guarded<T>(isCurrent: ReminderSyncGuard, run: () => Promise<T>): Promise<T> {
    const original = await read();
    assertReminderSyncCurrent(isCurrent);
    operationIsCurrent = isCurrent;
    nativeIssued = false;
    try { return await run(); }
    catch (error) {
      // No native operation was issued: discard the stale intent as well, so a
      // later recovery cannot execute a mutation that never passed its guard.
      if (!isCurrent() && !nativeIssued) await deps.storage.updateItem(REMINDER_STATE_KEY, () => JSON.stringify(original));
      throw error;
    } finally { operationIsCurrent = () => true; nativeIssued = false; }
  }
  function serial<T>(run: () => Promise<T>): Promise<T> {
    const task = tail.then(run); tail = task.catch(() => undefined); return task;
  }
  async function read(): Promise<State> {
    const raw = await deps.storage.getItem(REMINDER_STATE_KEY);
    if (raw !== null) return parseState(raw); // Corruption must never become an empty mapping.
    const v2 = await deps.storage.getItem(V2);
    let reminders: Mappings;
    if (v2 !== null) reminders = mappings(json(v2));
    else {
      const v1 = await deps.storage.getItem(V1);
      const legacy = v1 === null ? {} : json(v1);
      if (!record(legacy)) throw new ReminderStateError('INVALID_LEGACY');
      reminders = mappings(Object.fromEntries(Object.entries(legacy).map(([sid, item]) => {
        if (!record(item)) throw new ReminderStateError('INVALID_LEGACY');
        return [sid, { '0': { ...item, offsetMinutes: 0 } }];
      })));
    }
    const rawCleanup = await deps.storage.getItem(CLEANUP_V1);
    const initial: State = { version: 3, reminders, intents: {}, legacyCleanup: rawCleanup === null ? {} : cleanup(json(rawCleanup)) };
    // Commit migration before using it; retain legacy keys, never fall back after v3 exists.
    const committed = await deps.storage.updateItem(REMINDER_STATE_KEY, (current) => current ?? JSON.stringify(initial));
    if (committed === null) throw new ReminderStateError('MIGRATION_FAILED');
    return parseState(committed);
  }
  async function change(update: (state: State) => void) {
    await read();
    await deps.storage.updateItem(REMINDER_STATE_KEY, (raw) => {
      assertReminderSyncCurrent(operationIsCurrent);
      if (raw === null) throw new ReminderStateError('STATE_DISAPPEARED');
      const state = parseState(raw); update(state); return JSON.stringify(state);
    });
  }
  function isOwned(request: ScheduledReminderRequest) {
    return request.identifier.startsWith('worklog.reminder.v3.') && request.content.data?.owner === REMINDER_OWNER;
  }
  function matches(request: ScheduledReminderRequest, sid: string, item: ScheduleReminder) {
    const data = request.content.data;
    return request.identifier === item.identifier && data?.target === 'schedule' && data.scheduleId === sid
      && data.offsetMinutes === item.offsetMinutes && request.content.body === item.title
      && (!isOwned(request) || data.triggerAt === item.triggerAt);
  }
  async function cancelKnown(identifier: string, sid: string) {
    const requests = await deps.driver.list();
    const found = requests.find((r) => r.identifier === identifier);
    if (!found) return;
    if (found.content.data?.target !== 'schedule' || found.content.data.scheduleId !== sid) throw new ReminderStateError('OWNERSHIP_MISMATCH');
    assertReminderSyncCurrent(operationIsCurrent);
    nativeIssued = true;
    await deps.driver.cancel(identifier);
    if ((await deps.driver.list()).some((r) => r.identifier === identifier)) throw new Error('알림 취소를 확인하지 못했습니다. 다시 시도해주세요.');
  }
  async function settle(key: string) {
    const intent = (await read()).intents[key];
    if (!intent) return;
    const { scheduleId, desired } = intent;
    let next = desired;
    if (next && new Date(next.triggerAt).getTime() <= now()) {
      // An interrupted operation that is now past due must not fire immediately.
      await change((s) => { s.intents[key] = { ...intent, desired: null, obsolete: [...new Set([...intent.obsolete, next!.identifier])] }; });
      return settle(key);
    }
    if (next) {
      if (!await deps.driver.permission(false)) throw new Error('알림 권한이 없어 예약을 확인하지 못했습니다. 휴대폰 설정을 확인해주세요.');
      let requests = await deps.driver.list();
      const found = requests.find((r) => r.identifier === next!.identifier);
      if (found && !matches(found, scheduleId, next)) throw new ReminderStateError('RESERVATION_MISMATCH');
      if (!found) {
        // Requested ID is durable BEFORE scheduling; lost native acknowledgements are recoverable.
        assertReminderSyncCurrent(operationIsCurrent);
        nativeIssued = true;
        const actualId = await deps.driver.schedule(next, scheduleId);
        if (actualId !== next.identifier) throw new ReminderStateError('UNEXPECTED_NATIVE_ID');
        requests = await deps.driver.list();
        if (!requests.some((r) => matches(r, scheduleId, next!))) throw new Error('휴대폰의 알림 예약을 확인하지 못했습니다. 다시 시도해주세요.');
      }
    }
    for (const identifier of intent.obsolete) await cancelKnown(identifier, scheduleId);
    await change((s) => {
      const entries = s.reminders[scheduleId] || {};
      if (next) entries[String(intent.offsetMinutes)] = next; else delete entries[String(intent.offsetMinutes)];
      if (Object.keys(entries).length) s.reminders[scheduleId] = entries; else delete s.reminders[scheduleId];
      delete s.intents[key];
    });
  }
  async function schedule(input: ReminderInput, requestPermission: boolean) {
    if (!id(input.scheduleId) || !offset(input.offsetMinutes) || !input.title.trim()) throw new ReminderStateError('INVALID_INPUT');
    const triggerAt = reminderTriggerAt(input.scheduleStartsAt, input.offsetMinutes);
    if (!Number.isFinite(triggerAt.getTime()) || triggerAt.getTime() <= now()) throw new Error('알림 시각이 이미 지났습니다.');
    if (!await deps.driver.permission(requestPermission)) throw new Error('알림 권한이 필요합니다. 휴대폰 설정에서 업무수첩 알림을 허용해주세요.');
    const key = slot(input.scheduleId, input.offsetMinutes);
    await settle(key);
    const state = await read(); const previous = state.reminders[input.scheduleId]?.[String(input.offsetMinutes)];
    const requests = await deps.driver.list();
    const triggerIso = triggerAt.toISOString();
    if (previous?.triggerAt === triggerIso && previous.title === input.title
      && requests.some((r) => matches(r, input.scheduleId, previous))) return previous;
    const identifier = `worklog.reminder.v3.${deps.newId()}`;
    if (!id(identifier) || requests.some((r) => r.identifier === identifier)
      || Object.values(state.reminders).flatMap(Object.values).some((r) => r.identifier === identifier)
      || Object.values(state.intents).some((i) => i.desired?.identifier === identifier || i.obsolete.includes(identifier))) throw new ReminderStateError('DUPLICATE_ID');
    const desired: ScheduleReminder = { identifier, triggerAt: triggerIso, title: input.title, offsetMinutes: input.offsetMinutes };
    await change((s) => { s.intents[key] = { scheduleId: input.scheduleId, offsetMinutes: input.offsetMinutes, desired, obsolete: previous ? [previous.identifier] : [] }; });
    await settle(key);
    const confirmed = (await read()).reminders[input.scheduleId]?.[String(input.offsetMinutes)];
    if (confirmed?.identifier !== desired.identifier) throw new Error('알림 시각이 지나 예약이 유지되지 않았습니다.');
    return confirmed;
  }
  async function cancel(sid: string, minutes: number) {
    if (!id(sid) || !offset(minutes)) throw new ReminderStateError('INVALID_INPUT');
    const state = await read(); const key = slot(sid, minutes); const intent = state.intents[key];
    const previous = state.reminders[sid]?.[String(minutes)];
    const system = await deps.driver.list();
    const ownedIds = system.filter((r) => isOwned(r) && r.content.data?.scheduleId === sid && r.content.data.offsetMinutes === minutes).map((r) => r.identifier);
    const obsolete = [...new Set([...(intent?.obsolete || []), ...ownedIds, ...(intent?.desired ? [intent.desired.identifier] : []), ...(previous ? [previous.identifier] : [])])];
    if (!obsolete.length && !intent && !previous) {
      if (state.legacyOffsets?.offsets[sid]?.includes(minutes as ReminderOffsetMinutes)) {
        await change(next => dropLegacyOffset(next, sid, minutes)); return true;
      }
      return false;
    }
    // Supersede an incomplete replacement before touching the OS. It must never be restored.
    await change((s) => { dropLegacyOffset(s, sid, minutes); s.intents[key] = { scheduleId: sid, offsetMinutes: minutes, desired: null, obsolete }; });
    await settle(key); return true;
  }
  async function list(sid: string) {
    const state = await read();
    return Object.values(state.reminders[sid] || {}).sort((a, b) => a.offsetMinutes - b.offsetMinutes);
  }
  /**
   * Explicit account exit: remove only reservations that this app can prove it
   * owns. The full operation stays in the existing native/storage queue.
   * A failure must block logout, leaving durable retry evidence untouched.
   * Server Schedule and WorkRecord rows are never modified.
   */
  async function clearForAccountExit(recoveryScope?: string | null) {
    const state = await read();
    const requests = await deps.driver.list();
    const targets = new Map<string, string>();
    const add = (identifier: string, sid: string) => {
      if (targets.has(identifier) && targets.get(identifier) !== sid) throw new ReminderStateError('OWNERSHIP_MISMATCH');
      targets.set(identifier, sid);
    };
    for (const [sid, entries] of Object.entries(state.reminders)) for (const item of Object.values(entries)) add(item.identifier, sid);
    for (const intent of Object.values(state.intents)) {
      for (const identifier of intent.obsolete) add(identifier, intent.scheduleId);
      if (intent.desired) add(intent.desired.identifier, intent.scheduleId);
    }
    for (const [sid, ids] of Object.entries(state.legacyCleanup)) for (const identifier of ids) add(identifier, sid);
    for (const request of requests) {
      if (isOwned(request)) {
        const data = request.content.data;
        if (!id(data?.scheduleId) || data?.target !== 'schedule' || !offset(data?.offsetMinutes)) throw new ReminderStateError('UNKNOWN_ACCOUNT_REMINDER');
        add(request.identifier, data.scheduleId);
      }
      const sid = targets.get(request.identifier);
      if (sid && (request.content.data?.target !== 'schedule' || request.content.data.scheduleId !== sid)) throw new ReminderStateError('OWNERSHIP_MISMATCH');
    }
    // One durable cancellation journal BEFORE any OS mutation. A crash/rejection
    // retains every ID; no interrupted replacement can be resurrected on retry.
    await change(next => {
      // Quarantine contains no title/time/native ID and is NOT ownership proof.
      // Never transfer known-account preferences to a different account/project.
      const continuing = recoveryScope && next.legacyOffsets?.scope === recoveryScope
        && (!next.accountScope || next.accountScope === recoveryScope);
      const canCollect = recoveryScope && (next.accountScope === recoveryScope
        || (!next.accountScope && !next.legacyOffsets && !Object.keys(next.legacyCleanup).length));
      if (continuing || canCollect) {
        const offsets: Record<string, ReminderOffsetMinutes[]> = continuing ? { ...next.legacyOffsets!.offsets } : {};
        if (canCollect) for (const [sid, entries] of Object.entries(next.reminders)) {
          if (!SCHEDULE_UUID.test(sid)) continue;
          const values = Object.values(entries).filter(item => !next.intents[slot(sid, item.offsetMinutes)]).map(item => item.offsetMinutes as ReminderOffsetMinutes);
          if (values.length) offsets[sid] = [...new Set([...(offsets[sid] || []), ...values])];
        }
        if (Object.keys(offsets).length) next.legacyOffsets = { scope: recoveryScope!, offsets };
        else delete next.legacyOffsets;
      } else delete next.legacyOffsets;
      delete next.accountScope;
      next.reminders = {}; next.intents = {}; next.legacyCleanup = {};
      for (const [identifier, sid] of targets) (next.legacyCleanup[sid] ||= []).push(identifier);
    });
    let removed = 0;
    for (const request of requests) {
      if (!targets.has(request.identifier)) continue;
      await deps.driver.cancel(request.identifier); removed++;
    }
    const remaining = await deps.driver.list();
    if (remaining.some(request => !request.content.data?.owner
      && request.content.data?.target === 'schedule'
      && id(request.content.data?.scheduleId))) throw new ReminderStateError('LEGACY_ACCOUNT_REMINDER_UNVERIFIED');
    if (remaining.some(request => isOwned(request) || targets.has(request.identifier))) throw new ReminderStateError('ACCOUNT_EXIT_CLEANUP_PENDING');
    await change(next => { next.legacyCleanup = {}; });
    return { removed };
  }
  async function prepareAccount(scope: string | null) {
    const state = await read();
    if (scope && state.accountScope === scope && !Object.keys(state.intents).length && !Object.values(state.legacyCleanup).flat().length) {
      const known = new Map(Object.entries(state.reminders).flatMap(([sid, entries]) => Object.values(entries).map(r => [r.identifier, { sid, item: r }] as const)));
      const requests = await deps.driver.list();
      // Unknown or mismatched owned/legacy reservations invalidate provenance.
      if (requests.every(r => {
        const entry = known.get(r.identifier);
        if (entry) return matches(r, entry.sid, entry.item);
        return !isOwned(r) && !(!r.content.data?.owner && r.content.data?.target === 'schedule');
      })) return;
    }
    await clearForAccountExit(scope);
  }
  return Object.freeze({
    // A headless run must not initialize, migrate or take ownership of device state.
    matchesReminderAccount: (scope: string) => serial(async () => {
      const raw = await deps.storage.getItem(REMINDER_STATE_KEY);
      return raw !== null && parseState(raw).accountScope === scope;
    }),
    clearForAccountExit: () => serial(() => clearForAccountExit()),
    clearUnverifiedAccount: (scope: string) => serial(() => clearForAccountExit(scope)),
    prepareAccount: (scope: string | null) => serial(() => prepareAccount(scope)),
    confirmAccount: (scope: string, isCurrent: ReminderSyncGuard) => serial(async () => {
      const state = await read();
      assertReminderSyncCurrent(isCurrent);
      if (state.accountScope === scope) return;
      await change(state => { assertReminderSyncCurrent(isCurrent); state.accountScope = scope; });
    }),
    legacyOffsetCandidates: (scope: string) => serial(async () => {
      const state = await read();
      if (state.accountScope !== scope || state.legacyOffsets?.scope !== scope) return [];
      return Object.keys(state.legacyOffsets.offsets);
    }),
    // Called only after a complete owner-filtered canonical read. Missing rows
    // are discarded, never interpreted as permission to restore old text/time.
    restoreLegacyOffsets: (scope: string, requested: readonly string[], rows: readonly ConfirmedSchedule[], isCurrent: ReminderSyncGuard) => serial(() => guarded(isCurrent, async () => {
      let state = await read();
      if (state.accountScope !== scope) throw new ReminderStateError('LEGACY_SCOPE_CHANGED');
      if (!state.legacyOffsets) return;
      if (state.legacyOffsets.scope !== scope) throw new ReminderStateError('LEGACY_SCOPE_CHANGED');
      for (const sid of requested) {
        assertReminderSyncCurrent(isCurrent);
        state = await read();
        const minutes = state.legacyOffsets?.offsets[sid] || [];
        const row = rows.find(value => value.id === sid);
        for (const value of minutes) {
          if (row?.status === 'confirmed' && !row.allDay && row.title?.trim() && row.startsAt
            && reminderTriggerAt(row.startsAt, value).getTime() > now()) {
            await schedule({ scheduleId: sid, title: row.title, scheduleStartsAt: row.startsAt, offsetMinutes: value }, false);
          }
          // Remove only AFTER the journalled schedule settles. Retry reuses the
          // same live reservation if acknowledgement was lost.
          await change(next => dropLegacyOffset(next, sid, value));
        }
      }
    })),
    scheduleReminder: (input: ReminderInput, isCurrent: ReminderSyncGuard = () => true, requestPermission = true) =>
      serial(() => guarded(isCurrent, () => schedule(input, requestPermission))),
    hasPendingScheduleReminder: (sid: string) => serial(async () => {
      const state = await read();
      return Object.values(state.intents).some(intent => intent.scheduleId === sid) || Boolean(state.legacyCleanup[sid]?.length);
    }),
    readReminderSnapshot: (ids: string[]) => serial(async () => {
      const state = await read();
      return Object.fromEntries(ids.map(id => [id, {
        stored: Object.values(state.reminders[id] || {}).sort((a, b) => a.offsetMinutes - b.offsetMinutes),
        pending: Object.values(state.intents).some(intent => intent.scheduleId === id) || Boolean(state.legacyCleanup[id]?.length),
      }]));
    }),
    listScheduleReminders: (sid: string) => serial(() => list(sid)),
    listTrackedReminderScheduleIds: () => serial(async () => {
      const state = await read();
      return [...new Set([...Object.keys(state.reminders), ...Object.values(state.intents).map((i) => i.scheduleId), ...Object.keys(state.legacyCleanup)])];
    }),
    getScheduleReminderStatus: () => serial(async () => {
      const state = await read();
      // SecureStore mappings are recovery evidence, NOT proof the OS still has
      // a reservation. Compare the native queue without scheduling or cancelling.
      const osRequests = await deps.driver.list();
      let scheduled = 0;
      let unverified = 0;
      for (const [scheduleId, entries] of Object.entries(state.reminders)) {
        for (const item of Object.values(entries)) {
          const found = osRequests.some((request) =>
            matches(request, scheduleId, item)
            && request.content.data?.triggerAt === item.triggerAt
            && new Date(item.triggerAt).getTime() > now());
          if (found) scheduled += 1;
          else unverified += 1;
        }
      }
      const pending = Object.values(state.intents).filter((intent) => intent.desired !== null).length;
      const cleanupPending = Object.values(state.intents).filter((intent) => intent.desired === null).length
        + Object.values(state.legacyCleanup).reduce((total, ids) => total + ids.length, 0);
      return { scheduled, pending, cleanupPending, unverified };
    }),
    cancelScheduleReminder: (sid: string, minutes: number) => serial(() => cancel(sid, minutes)),
    cancelAllScheduleReminders: (sid: string, isCurrent: ReminderSyncGuard = () => true) => serial(() => guarded(isCurrent, async () => {
      assertReminderSyncCurrent(isCurrent);
      const before = await read();
      if (before.legacyOffsets?.offsets[sid]) await change(next => {
        for (const minutes of REMINDER_OFFSETS) dropLegacyOffset(next, sid, minutes);
      });
      let count = 0; let failed = 0;
      for (const minutes of REMINDER_OFFSETS) { assertReminderSyncCurrent(isCurrent); try { if (await cancel(sid, minutes)) count += 1; } catch { failed += 1; } }
      // A server-confirmed cancellation must also clean migrated rollback remnants.
      const state = await read();
      for (const identifier of state.legacyCleanup[sid] || []) {
        try { await cancelKnown(identifier, sid); await change((s) => { s.legacyCleanup[sid] = s.legacyCleanup[sid].filter((v) => v !== identifier); }); }
        catch { failed += 1; }
      }
      if (failed) throw new Error(`알림 ${failed}개를 취소하지 못했습니다. 정리 내역을 보존했으며 다시 시도해야 합니다.`);
      return count;
    })),
    synchronizeScheduleReminders: (input: Omit<ReminderInput, 'offsetMinutes'>, isCurrent: ReminderSyncGuard = () => true) => serial(() => guarded(isCurrent, async () => {
      assertReminderSyncCurrent(isCurrent);
      const state = await read();
      const keys = new Set([...Object.values(state.reminders[input.scheduleId] || {}).map((r) => r.offsetMinutes),
        ...Object.values(state.intents).filter((i) => i.scheduleId === input.scheduleId).map((i) => i.offsetMinutes)]);
      let updated = 0; let removed = 0; let failed = 0;
      for (const minutes of keys) {
        assertReminderSyncCurrent(isCurrent);
        try {
          const pending = (await read()).intents[slot(input.scheduleId, minutes)];
          if (pending?.desired === null) { await settle(slot(input.scheduleId, minutes)); removed += 1; continue; }
          if (reminderTriggerAt(input.scheduleStartsAt, minutes).getTime() <= now()) { await cancel(input.scheduleId, minutes); removed += 1; }
          else { await schedule({ ...input, offsetMinutes: minutes as ReminderOffsetMinutes }, false); updated += 1; }
        } catch { failed += 1; }
      }
      assertReminderSyncCurrent(isCurrent);
      return { updated, removed, failed };
    })),
    reconcileScheduleReminders: () => serial(async () => {
      let state = await read(); // Validate all metadata BEFORE any OS cleanup.
      let restored = 0; let removed = 0; let cleanedPending = 0; let failed = 0; let untracked = 0;
      for (const [sid, ids] of Object.entries(state.legacyCleanup)) for (const identifier of ids) {
        try { await cancelKnown(identifier, sid); await change((s) => { s.legacyCleanup[sid] = s.legacyCleanup[sid].filter((v) => v !== identifier); }); cleanedPending += 1; }
        catch { failed += 1; }
      }
      for (const key of Object.keys(state.intents)) { try { await settle(key); } catch { failed += 1; } }
      state = await read();
      const system = await deps.driver.list();
      for (const [sid, entries] of Object.entries(state.reminders)) for (const item of Object.values(entries)) {
        if (state.intents[slot(sid, item.offsetMinutes)]) continue;
        try {
          if (new Date(item.triggerAt).getTime() <= now()) { await cancel(sid, item.offsetMinutes); removed += 1; }
          else if (!system.some((r) => matches(r, sid, item))) {
            await schedule({ scheduleId: sid, title: item.title, scheduleStartsAt: new Date(new Date(item.triggerAt).getTime() + item.offsetMinutes * 60_000), offsetMinutes: item.offsetMinutes as ReminderOffsetMinutes }, false); restored += 1;
          }
        } catch { failed += 1; }
      }
      state = await read();
      const protectedIds = new Set([...Object.values(state.reminders).flatMap(Object.values).map((r) => r.identifier),
        ...Object.values(state.intents).flatMap((i) => [...i.obsolete, ...(i.desired ? [i.desired.identifier] : [])])]);
      for (const request of await deps.driver.list()) {
        if (protectedIds.has(request.identifier) || request.content.data?.target !== 'schedule') continue;
        const sid = request.content.data.scheduleId;
        if (!isOwned(request) || !id(sid) || !offset(request.content.data.offsetMinutes)) { untracked += 1; continue; }
        try { await cancelKnown(request.identifier, sid); cleanedPending += 1; } catch { failed += 1; }
      }
      state = await read();
      return { restored, removed, cleanedPending, failed, untracked, pending: Object.keys(state.intents).length + Object.values(state.legacyCleanup).flat().length };
    }),
  });
}
