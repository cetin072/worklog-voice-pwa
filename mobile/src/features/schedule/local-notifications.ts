import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import * as IntentLauncher from 'expo-intent-launcher';
import * as Notifications from 'expo-notifications';
import * as Crypto from 'expo-crypto';

import { secureSessionStorage } from '@/src/platform/secure-storage';
import { assertReminderSyncCurrent, type ReminderSyncGuard } from './schedule-reminder-snapshot';
import { createScheduleReminderService, REMINDER_OWNER, type ScheduleReminder } from './schedule-reminder-service';
export { reminderTriggerAt, type ReminderOffsetMinutes, type ScheduleReminder } from './schedule-reminder-service';

const CHANNEL_ID = 'worklog-schedule-reminders';
const EXACT_ALARM_GUIDANCE_KEY = 'worklog.mobile.exact-alarm-guidance.v1';
export const REMINDER_PRESETS = [
  { offsetMinutes: 0, label: '시작 시' },
  { offsetMinutes: 5, label: '5분 전' },
  { offsetMinutes: 10, label: '10분 전' },
  { offsetMinutes: 30, label: '30분 전' },
  { offsetMinutes: 60, label: '1시간 전' },
  { offsetMinutes: 1440, label: '1일 전' },
] as const;
export const PRIMARY_REMINDER_PRESETS = REMINDER_PRESETS.filter((preset) => preset.offsetMinutes === 30 || preset.offsetMinutes === 1440);

/** Installed explicitly by the application owner, never as an import side effect. */
export function configureScheduleNotificationHandler() {
  Notifications.setNotificationHandler({ handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }) });
}

export async function shouldGuideExactAlarmPermission() {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 31) return false;
  return (await secureSessionStorage.getItem(EXACT_ALARM_GUIDANCE_KEY)) !== 'shown';
}

export async function markExactAlarmPermissionGuided() {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 31) return;
  await secureSessionStorage.setItem(EXACT_ALARM_GUIDANCE_KEY, 'shown');
}

export async function openExactAlarmPermissionSettings() {
  if (Platform.OS !== 'android' || Number(Platform.Version) < 31) {
    await Linking.openSettings();
    return;
  }

  const packageName = Constants.expoConfig?.android?.package?.trim();
  try {
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.REQUEST_SCHEDULE_EXACT_ALARM,
      packageName ? { data: `package:${packageName}` } : {},
    );
    return;
  } catch {
    try {
      await Linking.sendIntent('android.settings.REQUEST_SCHEDULE_EXACT_ALARM');
      return;
    } catch {
      await Linking.openSettings();
    }
  }
}

async function configureScheduleChannel() {
  if (Platform.OS === 'android') {
    return Notifications.setNotificationChannelAsync(CHANNEL_ID, {
      name: '일정 알림', importance: Notifications.AndroidImportance.HIGH,
      sound: 'default', vibrationPattern: [0, 180, 120, 180],
    });
  }
}

export async function prepareBackgroundScheduleChannel(current: ReminderSyncGuard) {
  if (!(await Notifications.getPermissionsAsync()).granted) throw new Error('REMINDER_PERMISSION_REQUIRED');
  if (Platform.OS !== 'android' || Number(Platform.Version) < 26) return;
  let channel = await Notifications.getNotificationChannelAsync(CHANNEL_ID);
  assertReminderSyncCurrent(current);
  if (!channel) channel = await configureScheduleChannel() ?? null;
  if (!channel || channel.importance === Notifications.AndroidImportance.NONE) throw new Error('REMINDER_CHANNEL_UNAVAILABLE');
}

export async function requestScheduleNotificationPermission() {
  await configureScheduleChannel();
  const current = await Notifications.getPermissionsAsync();
  return current.granted ? current : Notifications.requestPermissionsAsync();
}

function notificationRequest(reminder: ScheduleReminder, scheduleId: string) {
  const label = REMINDER_PRESETS.find((p) => p.offsetMinutes === reminder.offsetMinutes)?.label || `${reminder.offsetMinutes}분 전`;
  return {
    identifier: reminder.identifier,
    content: {
      title: `업무수첩 · ${label}`, body: reminder.title, sound: 'default' as const,
      data: { scheduleId, target: 'schedule', offsetMinutes: reminder.offsetMinutes, triggerAt: reminder.triggerAt, owner: REMINDER_OWNER },
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(reminder.triggerAt), channelId: CHANNEL_ID },
  };
}

// Both UI mutations and startup recovery share this one service/operation queue.
const service = createScheduleReminderService({
  storage: secureSessionStorage,
  newId: () => Crypto.randomUUID(),
  driver: {
    list: () => Notifications.getAllScheduledNotificationsAsync(),
    schedule: (reminder, scheduleId) => Notifications.scheduleNotificationAsync(notificationRequest(reminder, scheduleId)),
    cancel: (identifier) => Notifications.cancelScheduledNotificationAsync(identifier),
    permission: async (request) => (await (request ? requestScheduleNotificationPermission() : Notifications.getPermissionsAsync())).granted,
  },
});
export const { matchesReminderAccount, clearUnverifiedAccount, legacyOffsetCandidates, restoreLegacyOffsets, prepareAccount, confirmAccount, clearForAccountExit, scheduleReminder, hasPendingScheduleReminder, listScheduleReminders, listTrackedReminderScheduleIds, getScheduleReminderStatus, cancelScheduleReminder,
  cancelAllScheduleReminders, synchronizeScheduleReminders, reconcileScheduleReminders } = service;

/** Read-only native evidence for the home screen. No permission prompt or registration. */
export async function readScheduleReminderEvidence(scheduleId: string) {
  if (Platform.OS === 'web') return null;
  const [permission, stored, scheduled, pending] = await Promise.all([
    Notifications.getPermissionsAsync(), listScheduleReminders(scheduleId), Notifications.getAllScheduledNotificationsAsync(), hasPendingScheduleReminder(scheduleId),
  ]);
  return { permission: permission.granted ? 'granted' as const : permission.status === 'denied' ? 'denied' as const : 'undetermined' as const, stored, scheduled, pending };
}

/** One native/secure-storage snapshot per visible list, never one request per row. */
export async function readScheduleReminderEvidenceBatch(ids: string[]) {
  if (Platform.OS === 'web') return null;
  const [permission, local, scheduled] = await Promise.all([
    Notifications.getPermissionsAsync(), service.readReminderSnapshot(ids), Notifications.getAllScheduledNotificationsAsync(),
  ]);
  return Object.fromEntries(ids.map(id => [id, { ...local[id], scheduled,
    permission: permission.granted ? 'granted' as const : permission.status === 'denied' ? 'denied' as const : 'undetermined' as const,
  }]));
}
