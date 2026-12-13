// Only native modules and encrypted storage are replaced; the production service owns the queue.
export { randomUUID } from 'node:crypto';
export default {};
export const Linking = {};
export const Platform = { OS: 'android', Version: 34 };
export const AndroidImportance = { HIGH: 4, NONE: 0 };
export const SchedulableTriggerInputTypes = { DATE: 'date' };
export const disk = new Map();
export const pending = new Map();
export const calls = [];
export const state = {};
export function reset() {
  disk.clear();
  pending.clear();
  calls.length = 0;
  Object.assign(state, { granted: true, channel: null, fail: null, beforeList: null, onChannel: null });
}
export const secureSessionStorage = {
  async getItem(key) { return disk.get(key) ?? null; },
  async updateItem(key, fn) {
    const value = fn(disk.get(key) ?? null);
    disk.set(key, value);
    return value;
  },
};
export async function getPermissionsAsync() { return { granted: state.granted }; }
export async function requestPermissionsAsync() { calls.push('prompt'); throw new Error('unexpected prompt'); }
export async function getNotificationChannelAsync() { state.onChannel?.(); return state.channel; }
export async function setNotificationChannelAsync(id, settings) {
  calls.push('channel');
  state.channel = { id, ...settings };
  return state.channel;
}
export async function getAllScheduledNotificationsAsync() {
  state.beforeList?.();
  return [...pending.values()];
}
export async function scheduleNotificationAsync(request) {
  calls.push('schedule');
  if (state.fail === request.content.data.scheduleId) throw new Error('native failure');
  if (state.channel?.id !== request.trigger.channelId) throw new Error('missing channel');
  pending.set(request.identifier, request);
  return request.identifier;
}
export async function cancelScheduledNotificationAsync(identifier) {
  calls.push('cancel');
  pending.delete(identifier);
}
