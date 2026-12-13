import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import {
  cancelAllScheduleReminders, matchesReminderAccount, prepareBackgroundScheduleChannel,
  reconcileScheduleReminders, scheduleReminder, synchronizeScheduleReminders,
} from './local-notifications';
import { createScheduleReminderCoordinator } from './schedule-reminder-coordinator';
import { reconcileSnapshot } from './schedule-reminder-post-save';
import { assertReminderSyncCurrent, reminderSessionEpoch, reminderSyncEpoch, type ReminderSyncGuard } from './schedule-reminder-snapshot';

const silent = createScheduleReminderCoordinator({
  reminders: {
    synchronizeScheduleReminders, cancelAllScheduleReminders, reconcileScheduleReminders,
    scheduleReminder: (input, guard) => scheduleReminder(input, guard, false),
  },
});

// Discover IDs only. The canonical reader rechecks time, status, owner and tracked
// reservations outside the discovery window before applying any native changes.
async function discover(client: PlatformSupabaseClient, ownerId: string, current: ReminderSyncGuard) {
  const now = Date.now();
  const start = new Date(now).toISOString();
  const end = new Date(now + 15 * 86400000).toISOString();
  const ids = new Set<string>();
  let total: number | null = null;
  do {
    assertReminderSyncCurrent(current);
    const { data, count, error } = await client.from('schedules').select('id', { count: 'exact' })
      .eq('created_by_user_id', ownerId).eq('status', 'confirmed').eq('all_day', false)
      .gt('starts_at', start).lt('starts_at', end)
      .order('starts_at').order('id').range(ids.size, ids.size + 99);
    if (error || !Array.isArray(data) || count === null || !Number.isInteger(count)
      || (total !== null && total !== count) || data.length !== Math.min(100, count - ids.size)) {
      throw new Error('INCOMPLETE_REMINDER_DISCOVERY');
    }
    total = count;
    for (const row of data) {
      if (typeof row?.id !== 'string' || ids.has(row.id)) throw new Error('INVALID_REMINDER_DISCOVERY');
      ids.add(row.id);
    }
  } while (ids.size < total);
  return [...ids];
}

let running: ReminderSyncGuard | undefined;

export async function syncBackgroundReminders(
  client: PlatformSupabaseClient, ownerId: string, accountScope: string, current: ReminderSyncGuard,
): Promise<void> {
  if (running?.()) throw new Error('REMINDER_SYNC_BUSY');
  // Never invalidate a foreground save or recovery. Newer foreground work wins.
  const session = reminderSessionEpoch.capture();
  const sync = reminderSyncEpoch.capture();
  // A timed-out request may still be awaiting network I/O. It cannot block or
  // release a later worker's slot, even if the older promise finally settles.
  const active: ReminderSyncGuard = () => running === active && current() && session() && sync();
  running = active;
  try {
    assertReminderSyncCurrent(active);
    if (!ownerId || JSON.parse(accountScope)?.[2] !== ownerId || !await matchesReminderAccount(accountScope)) {
      throw new Error('REMINDER_SCOPE_MISMATCH');
    }
    const identity = await client.auth.getUser();
    if (identity.error || identity.data.user?.id !== ownerId) throw new Error('REMINDER_OWNER_UNVERIFIED');
    const ids = await discover(client, ownerId, active);
    assertReminderSyncCurrent(active);
    if (!await matchesReminderAccount(accountScope)) throw new Error('REMINDER_SCOPE_MISMATCH');
    assertReminderSyncCurrent(active);
    let channel: Promise<void> | undefined;
    const result = await reconcileSnapshot(client, ids, active, {
      ownerId,
      async synchronize(schedule, guard) {
        if (!await matchesReminderAccount(accountScope)) throw new Error('REMINDER_SCOPE_MISMATCH');
        assertReminderSyncCurrent(guard);
        if (schedule.status === 'confirmed' && !schedule.allDay) {
          channel ??= prepareBackgroundScheduleChannel(guard);
          await channel;
          assertReminderSyncCurrent(guard);
        }
        return silent.synchronize(schedule, guard);
      },
    });
    assertReminderSyncCurrent(active);
    if (result.unresolved) throw new Error('INCOMPLETE_REMINDER_SNAPSHOT');
  } finally {
    if (running === active) running = undefined;
  }
}
