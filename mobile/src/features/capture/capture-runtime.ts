import * as Crypto from 'expo-crypto';
import { secureSessionStorage } from '@/src/platform/secure-storage';
import { saveWorklog, readWorklogDetails, updateWorklogDetails, deleteWorklog } from '@/src/platform/worklog-api';
import { getFreshAccessToken } from '@/src/platform/authenticated-access';
import type { PlatformSupabaseClient } from '@/src/platform/supabase';
import { synchronizeSavedScheduleReminders, synchronizeEditedWorklogReminder, cancelSavedScheduleReminders } from '@/src/features/schedule/schedule-reminder-post-save';
import { reminderSessionEpoch } from '@/src/features/schedule/schedule-reminder-snapshot';
import { readOwnedReminderSnapshots } from '@/src/features/schedule/schedule-reminder-snapshot';
import { findWorklogReminder } from '@/src/features/schedule/worklog-reminder-adapter';
import { recognizeCaptureLines } from './capture-ocr';
import { interpretCapture } from './capture-interpretation';
import { captureImageExists, removeCaptureImage } from './capture-files';
import { createCaptureInbox, isUndatedCaptureReview, type CaptureEntry } from './capture-inbox';

export const captureInbox = createCaptureInbox(secureSessionStorage, () => Crypto.randomUUID(), captureImageExists);
export const captureImportState = { galleryActive: false };
type CaptureChange = { owner: string; recordId: string; dueDate: string; cancelled?: boolean };
const captureListeners = new Map<(change: CaptureChange) => void, string | undefined>();
const pendingCaptureChanges = new Map<string, CaptureChange>();
/** Invalidate the existing Home read model; never inject a synthetic saved row. */
export const captureChanges = {
  subscribe(listener: (change: CaptureChange) => void, owner?: string) {
    captureListeners.set(listener, owner);
    const pending = owner ? pendingCaptureChanges.get(owner) : null;
    if (pending) { pendingCaptureChanges.delete(owner!); listener(pending); }
    return () => { captureListeners.delete(listener); };
  },
  publish(change: CaptureChange) {
    let delivered = false;
    for (const [listener, owner] of captureListeners) {
      if (owner && owner !== change.owner) continue;
      try { listener(change); if (owner === change.owner) delivered = true; } catch { /* UI refresh cannot turn a committed save into failure. */ }
    }
    if (!delivered) pendingCaptureChanges.set(change.owner, change);
  },
};
let tail: Promise<unknown> = Promise.resolve();
async function captureToken(client: PlatformSupabaseClient, owner: string | null) {
  if (!owner) throw new Error('CAPTURE_ACCOUNT_CHANGED');
  const token = await getFreshAccessToken(client);
  const user = await client.auth.getUser(token);
  if (user.error || user.data.user?.id !== owner) throw new Error('CAPTURE_ACCOUNT_CHANGED');
  return token;
}
async function readCaptureImage(uri: string, client: PlatformSupabaseClient, owner: string) {
  const lines = await recognizeCaptureLines(uri);
  if (!lines.some(line => line.text.trim())) throw new Error('CAPTURE_NO_TEXT');
  return interpretCapture(lines, await captureToken(client, owner));
}
function readCaptureRecord(client: PlatformSupabaseClient, recordId: string, owner: string) {
  return client.from('work_records').select('id,created_by_user_id,status')
    .eq('id', recordId).eq('created_by_user_id', owner).single();
}
async function releaseCaptureImage(entry: CaptureEntry) {
  if (!entry.uri && !entry.refreshReview) return entry;
  const updated = { ...entry, uri: undefined, refreshReview: undefined };
  await captureInbox.put(updated);
  if (entry.uri) await removeCaptureImage(entry.uri).catch(() => undefined);
  return updated;
}
export function processCapture(entry: CaptureEntry, client: PlatformSupabaseClient, owner: string) {
  const run = tail.then(async () => {
    const guard = reminderSessionEpoch.capture();
    const current = async () => { const auth = await client.auth.getUser(); if (!guard() || auth.error || auth.data.user?.id !== owner) throw new Error('CAPTURE_ACCOUNT_CHANGED'); };
    await current();
    // Re-read under the queue: double effect / rapid re-share cannot save twice.
    let latest = await captureInbox.get(entry.hash, owner);
    if (latest?.hash !== entry.hash) throw new Error('CAPTURE_NEWER_SHARE_PENDING');
    entry = latest;
    if (entry.undone) return entry;
    const reviewImage = entry.saved && entry.refreshReview && isUndatedCaptureReview(entry) ? entry.uri : undefined;
    if (!entry.decision) {
      if (!entry.uri) throw new Error('CAPTURE_IMAGE_MISSING');
      entry = { ...entry, decision: await readCaptureImage(entry.uri, client, owner) };
      await current(); await captureInbox.put(entry);
    }
    if (!entry.saved) {
      const decision = entry.decision!;
      await current();
      const result = await saveWorklog(await captureToken(client, owner), decision.transcript, {
        sourceType: 'capture', clientRequestId: entry.requestId, recordedAt: entry.recordedAt, status: decision.status, followUp: decision.followUp,
        ...(decision.kind === 'task' && !entry.restartDetails
          ? { type: '할 일', dueDate: decision.date, dueTime: '' }
          : decision.kind === 'note' && !entry.restartDetails ? { type: '아이디어' }
          : decision.reason === 'labeled_event' ? { type: '회의·통화', dueDate: decision.date, dueTime: decision.time } : {}),
      });
      const id = result.dataCoreWorkRecordId || result.pageId;
      if (!id) throw new Error('CAPTURE_SAVE_UNCONFIRMED');
      // Persist the receipt even if the account changed during the request.
      entry = { ...entry, saved: result }; await captureInbox.put(entry);
    }
    await current();
    // QA and production have separate local inboxes but share server receipts.
    // A replayed save can point at an already-cancelled record from the other
    // installation. Read its owned status before claiming another success.
    const savedId = entry.saved!.dataCoreWorkRecordId || entry.saved!.pageId!;
    const state = await readCaptureRecord(client, savedId, owner);
    await current();
    if (state.error || state.data?.id !== savedId || state.data?.created_by_user_id !== owner) throw new Error('CAPTURE_RECORD_UNCONFIRMED');
    if (state.data.status === 'cancelled') {
      const details = await readWorklogDetails(await captureToken(client, owner), savedId);
      await current();
      entry = { ...entry, details, undone: true, refreshReview: undefined, suggestion: undefined }; await captureInbox.put(entry);
      return isUndatedCaptureReview(entry) ? entry : releaseCaptureImage(entry);
    }
    if (entry.restartDetails) {
      // A new idempotent save creates a new record; the cancelled record stays
      // cancelled. Apply the last confirmed edit through the existing edit API
      // rather than parsing old relative dates or running OCR again.
      const edited = await editCapture(client, entry, entry.restartDetails);
      entry = { ...edited.entry, restartDetails: undefined, reviewContentApplied: true };
      await current(); await captureInbox.put(entry);
      return releaseCaptureImage(entry);
    }
    // New review imports preserve their scanned appointment text. Keep the
    // existing date-neutral save contract, then use the owned edit API once.
    // The saved receipt survives failures; retry cannot insert a second record.
    if (entry.decision?.kind === 'review' && !entry.reviewContentApplied) {
      const token = await captureToken(client, owner);
      const recordId = entry.saved!.dataCoreWorkRecordId || entry.saved!.pageId!;
      const existing = await readWorklogDetails(token, recordId);
      await current();
      const scannedTitle = entry.decision.reviewContentTitle ? entry.decision.title : entry.decision.description.slice(0, 140);
      if (existing.title === '캡처 일정 확인 필요' && scannedTitle.trim()) {
        await updateWorklogDetails(token, { pageId: recordId, title: scannedTitle, dueDate: existing.dueDate, dueTime: existing.dueTime });
        entry = { ...entry, details: { title: scannedTitle, dueDate: existing.dueDate, dueTime: existing.dueTime } };
      } else entry = { ...entry, details: existing }; // Preserve any intervening user edit.
      entry = { ...entry, reviewContentApplied: true };
      await captureInbox.put(entry);
    }
    if (reviewImage && state.data.status === 'needs_review') {
      const details = await readWorklogDetails(await captureToken(client, owner), savedId);
      if (!details.dueDate && !details.dueTime) {
        const decision = await readCaptureImage(reviewImage, client, owner);
        const suggestion = decision.kind === 'schedule' || decision.kind === 'task' ? { ...decision, kind: decision.kind } : undefined;
        entry = { ...entry, details, suggestion };
      } else entry = { ...entry, details, suggestion: undefined };
      entry = { ...entry, refreshReview: undefined };
      await current(); await captureInbox.put(entry);
    }
    captureChanges.publish({ owner, recordId: entry.saved!.dataCoreWorkRecordId || entry.saved!.pageId!, dueDate: entry.details?.dueDate || entry.decision?.date || '' });
    // Storage success and reminder success are deliberately separate.
    const ids = entry.saved?.scheduleIds || (entry.saved?.scheduleId ? [entry.saved.scheduleId] : []);
    if (ids.length) {
      try {
        const canonical = await readOwnedReminderSnapshots(client, ids, guard);
        await synchronizeSavedScheduleReminders({ schedules: canonical.rows }, guard);
        entry = { ...entry, reminderWarning: undefined };
      } catch { entry = { ...entry, reminderWarning: '기록은 저장됐지만 알림 예약은 확인이 필요합니다.' }; }
      await captureInbox.put(entry);
    }
    try {
      const details = await readWorklogDetails(await captureToken(client, owner), entry.saved!.dataCoreWorkRecordId || entry.saved!.pageId!);
      entry = { ...entry, details }; await captureInbox.put(entry);
    } catch { /* A committed save remains successful if a detail refresh is offline. */ }
    await current();
    return state.data.status === 'needs_review' && isUndatedCaptureReview(entry) ? entry : releaseCaptureImage(entry);
  });
  tail = run.catch(() => undefined); return run;
}
export async function editCapture(client: PlatformSupabaseClient, entry: CaptureEntry, input: { title: string; dueDate: string; dueTime: string; actionKind?: 'task' }) {
  const guard = reminderSessionEpoch.capture();
  const recordId = entry.saved?.dataCoreWorkRecordId || entry.saved?.pageId;
  if (!recordId) throw new Error('CAPTURE_SAVE_UNCONFIRMED');
  const result = await updateWorklogDetails(await captureToken(client, entry.owner), { pageId: recordId, ...input });
  let schedule = result.schedule || null;
  let reminderWarning: string | undefined;
  const remember = async () => {
    entry = { ...entry, suggestion: undefined, saved: { ...entry.saved, scheduleCreated: schedule?.status === 'confirmed', scheduleId: schedule?.id, scheduleIds: schedule ? [schedule.id] : [], schedule: schedule || undefined },
      details: { title: result.title ?? input.title, dueDate: result.dueDate ?? input.dueDate, dueTime: result.dueTime ?? input.dueTime },
      decision: entry.decision ? { ...entry.decision, title: result.title ?? input.title, date: result.dueDate ?? input.dueDate, time: result.dueTime ?? input.dueTime } : undefined, reminderWarning };
    try { await captureInbox.put(entry); }
    catch { reminderWarning = '수정은 저장됐습니다. 기기 표시를 갱신하지 못해 홈에서 다시 확인해주세요.'; entry = { ...entry, reminderWarning }; }
  };
  // A committed edit is a success even when a later device operation fails.
  // Persist its receipt before reserving alarms, so reopening cannot restore
  // the old date/title or encourage another server write.
  await remember();
  captureChanges.publish({ owner: entry.owner!, recordId, dueDate: entry.details!.dueDate });
  try {
    const outcome = await synchronizeEditedWorklogReminder(client, { recordId, schedule: result.schedule, dueDate: input.dueDate, dueTime: input.dueTime }, guard);
    schedule = result.schedule || (outcome === 'created' ? await findWorklogReminder(client, { recordId, title: input.title }, guard) : null);
  } catch {
    reminderWarning = '수정은 저장됐지만 알림 예약은 확인이 필요합니다.';
    // Confirmation may already have committed a Schedule before Android failed.
    // Re-read only; do not repeat the write or claim a reservation succeeded.
    if (!schedule && guard()) {
      try {
        const candidate = await findWorklogReminder(client, { recordId, title: input.title }, guard);
        const expected = Date.parse(`${input.dueDate}T${input.dueTime}:00+09:00`);
        if (candidate?.status === 'confirmed' && candidate.title === input.title && Number.isFinite(expected)
          && !candidate.allDay && Date.parse(candidate.startsAt || '') === expected) schedule = candidate;
      }
      catch { /* Unknown schedule state stays unconfirmed. */ }
    }
  }
  await remember();
  if (!isUndatedCaptureReview(entry)) {
    try { entry = await releaseCaptureImage(entry); } catch { /* Keep the saved edit even if the device cannot clean up yet. */ }
  }
  return { ...result, schedule, scheduleCreated: schedule?.status === 'confirmed', reminderWarning, entry };
}
export async function applyCaptureSuggestion(client: PlatformSupabaseClient, entry: CaptureEntry) {
  const suggestion = entry.suggestion;
  const recordId = entry.saved?.dataCoreWorkRecordId || entry.saved?.pageId;
  const owner = entry.owner;
  if (!suggestion || !recordId || !owner) throw new Error('CAPTURE_SUGGESTION_MISSING');
  if (suggestion.kind === 'schedule' && !(Date.parse(`${suggestion.date}T${suggestion.time}:00+09:00`) > Date.now())) {
    throw new Error('이미 지난 일정입니다. 날짜를 다시 확인해주세요.');
  }
  const token = await captureToken(client, owner);
  const { data, error } = await readCaptureRecord(client, recordId, owner);
  if (error || data?.id !== recordId || data?.created_by_user_id !== owner || data?.status !== 'needs_review') {
    throw new Error('기록 상태가 바뀌었습니다. 업무 목록에서 최신 내용을 확인해주세요.');
  }
  const details = await readWorklogDetails(token, recordId);
  const title = details.title === entry.decision?.title ? suggestion.title : details.title;
  if ((details.dueDate || details.dueTime) && (details.dueDate !== suggestion.date || details.dueTime !== suggestion.time)) {
    throw new Error('이미 다른 날짜가 저장되어 있습니다. 업무 목록에서 확인해주세요.');
  }
  return editCapture(client, { ...entry, decision: suggestion }, {
    title, dueDate: suggestion.date, dueTime: suggestion.time,
    ...(suggestion.kind === 'task' ? { actionKind: 'task' as const } : {}),
  });
}
export async function undoCapture(client: PlatformSupabaseClient, entry: CaptureEntry) {
  const guard = reminderSessionEpoch.capture();
  const recordId = entry.saved?.dataCoreWorkRecordId || entry.saved?.pageId;
  if (!recordId) throw new Error('CAPTURE_SAVE_UNCONFIRMED');
  await captureToken(client, entry.owner);
  const result = await deleteWorklog(client, recordId);
  // The server cancellation is already committed. Persist that truth before
  // attempting OS alarm cleanup, which may fail due to device permissions.
  const undone: CaptureEntry = { ...entry, undone: true, reminderWarning: undefined };
  let warning = '';
  try { await captureInbox.put(undone); }
  catch { warning = '기록은 취소됐지만 기기 표시 저장을 확인하지 못했습니다. 홈에서 확인해주세요.'; }
  captureChanges.publish({ owner: entry.owner!, recordId, dueDate: '', cancelled: true });
  try { await cancelSavedScheduleReminders(result.cancelledScheduleIds, guard); }
  catch {
    warning = [warning, '기록은 취소됐지만 기기 알림 정리는 확인이 필요합니다. 알림 설정에서 확인해주세요.']
      .filter(Boolean).join(' ');
  }
  if (!warning) return undone;
  const outcome: CaptureEntry = { ...undone, reminderWarning: warning };
  try { await captureInbox.put(outcome); } catch { /* Server cancellation still wins. */ }
  return outcome;
}
export async function restartCapture(client: PlatformSupabaseClient, entry: CaptureEntry) {
  await captureToken(client, entry.owner);
  return captureInbox.restart(entry.hash, entry.owner!, entry.requestId);
}
export { readWorklogDetails };
