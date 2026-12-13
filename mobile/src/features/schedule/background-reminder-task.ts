import { AppState, Platform } from 'react-native';
import { loadPublicPlatformConfig, type PublicPlatformConfig } from '@/src/platform/config';
import { withRequestDeadline } from '@/src/platform/request-deadline';
import { createSerialTaskQueue } from '@/src/platform/serial-task-queue';
import { getPlatformSupabaseClient } from '@/src/platform/supabase';

const name = 'worklog.schedule-reminders.v1';
const registration = createSerialTaskQueue();
// undefined is a headless start. null blocks work during sign-out and identity checks.
let account: { config: PublicPlatformConfig; ownerId: string } | null | undefined;

function defineWorker() {
  if (Platform.OS !== 'android' || process.env.EXPO_PUBLIC_ANDROID_TOUCH_SMOKE === '1') return;
  try {
    const manager: typeof import('expo-task-manager') = require('expo-task-manager');
    const background: typeof import('expo-background-task') = require('expo-background-task');
    const { Success, Failed } = background.BackgroundTaskResult;
    manager.defineTask(name, async ({ error }) => {
      if (error) return Failed;
      if (AppState.currentState === 'active' || account === null) return Success;
      try {
        if (!await available()) return Success;
        await withRequestDeadline(run, 60_000);
        return Success;
      } catch { return Failed; }
    });
    async function available() {
      return await manager.isAvailableAsync() &&
        await background.getStatusAsync() === background.BackgroundTaskStatus.Available;
    }
    return async (enabled: boolean) => {
      if (!await available() || await manager.isTaskRegisteredAsync(name) === enabled) return;
      if (enabled) await background.registerTaskAsync(name, { minimumInterval: 15 });
      else await background.unregisterTaskAsync(name);
    };
  } catch {
    // Older native clients may lack the modules. Foreground recovery stays available.
    return;
  }
}
const register = defineWorker();

export function suspendBackgroundReminders() {
  account = null;
}

export function selectBackgroundReminders(config: PublicPlatformConfig, ownerId?: string) {
  account = config.dataSchema === 'worklog' && ownerId ? { config, ownerId } : null;
  reconcileBackgroundRegistration();
}

export function reconcileBackgroundRegistration() {
  const selected = account;
  if (register && selected !== undefined) void registration.run(async () => {
    if (selected === account) await register(!!selected);
  }).catch(() => undefined);
}

async function run(signal: AbortSignal) {
  const selected = account;
  if (selected === null) return;
  let valid = true;
  const current = () => valid && !signal.aborted && account === selected && AppState.currentState !== 'active';
  const listener = AppState.addEventListener('change', state => { if (state === 'active') valid = false; });
  try {
    const config = selected?.config || await loadPublicPlatformConfig();
    if (!current() || config.dataSchema !== 'worklog') return;
    const client = getPlatformSupabaseClient(config);
    // SDK initialization may start a timer while restoring SecureStore. Leave the
    // foreground provider in charge if it mounted during this read.
    const { data, error } = await client.auth.getSession().finally(async () => {
      if (account === undefined) await client.auth.stopAutoRefresh();
    });
    if (error) throw error;
    const ownerId = data.session?.user.id;
    if (!current() || !ownerId || (selected && selected.ownerId !== ownerId)) return;
    const { data: { subscription } } = client.auth.onAuthStateChange((_event, session) => {
      if (session?.user.id !== ownerId) valid = false;
    });
    try {
      const { syncBackgroundReminders }: typeof import('./background-reminder-sync') = require('./background-reminder-sync');
      await syncBackgroundReminders(client, ownerId, JSON.stringify([config.supabaseUrl, config.dataSchema, ownerId]), current);
    } finally { subscription.unsubscribe(); }
  } finally {
    valid = false;
    listener.remove();
  }
}
