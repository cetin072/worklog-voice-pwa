import { captureScheduleInput, type CaptureDecision } from '../../../../netlify/shared/capture-schedule-input.mjs';
import { selectCaptureEvidence, sortCaptureLines, type CaptureLine } from '../../../../netlify/shared/capture-evidence.mjs';
import { getApiBaseUrl } from '@/src/platform/config';
import { withRequestDeadline } from '@/src/platform/request-deadline';

function isDecision(value: unknown): value is CaptureDecision {
  const result = value as Partial<CaptureDecision> | null;
  if (!result || !['schedule', 'task', 'note', 'review'].includes(result.kind || '')) return false;
  if (![result.title, result.transcript].every(text => typeof text === 'string' && text.trim() && text.length <= 200)
    || ![result.description, result.followUp, result.reason].every(text => typeof text === 'string' && text.length <= 200)
    || !['진행중', '확인필요'].includes(result.status || '')) return false;
  const date = /^\d{4}-\d{2}-\d{2}$/;
  const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
  if (result.reviewDates && (!Array.isArray(result.reviewDates) || result.reviewDates.length > 4
    || !result.reviewDates.every(day => typeof day === 'string' && date.test(day)))) return false;
  if (result.kind === 'schedule') return date.test(result.date || '') && time.test(result.time || '');
  if (result.kind === 'task') return date.test(result.date || '') && result.time === '';
  return result.date === '' && result.time === '';
}

export async function interpretCapture(lines: CaptureLine[], token: string): Promise<CaptureDecision> {
  const evidence = selectCaptureEvidence(lines);
  if (evidence.length) {
    try {
      const decision = await withRequestDeadline(async signal => {
        const response = await fetch(`${getApiBaseUrl()}/api/capture-interpret`, {
          method: 'POST', signal,
          headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ lines: evidence }),
        });
        return response.ok ? (await response.json())?.decision : null;
      }, 2500);
      if (isDecision(decision)) return decision;
    } catch { /* The installed rules still handle the capture while the service is unavailable. */ }
  }
  return captureScheduleInput(sortCaptureLines(lines).map(line => line.text).join('\n'));
}
