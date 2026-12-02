import type { Config } from '@netlify/functions';
import { readCaptureEvidence } from '../shared/capture-evidence.mjs';
import { captureScheduleInput } from '../shared/capture-schedule-input.mjs';
import { createSupabaseWorkspaceContextResolver } from '../shared/platform/supabase-workspace-context.mjs';

function json(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: {
    'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
  } });
}

export default async (request: Request) => {
  if (request.method !== 'POST') return json(405, { error: 'METHOD_NOT_ALLOWED' });
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) return json(401, { error: 'CAPTURE_LOGIN_REQUIRED' });
  const supabaseUrl = Netlify.env.get('SUPABASE_URL');
  const publishableKey = Netlify.env.get('SUPABASE_PUBLISHABLE_KEY');
  if (!supabaseUrl || !publishableKey) return json(503, { error: 'CAPTURE_SERVICE_UNAVAILABLE' });

  let text: string;
  try {
    if (Number(request.headers.get('content-length')) > 32768) return json(413, { error: 'CAPTURE_TOO_LARGE' });
    const body = await request.text();
    if (Buffer.byteLength(body, 'utf8') > 32768) return json(413, { error: 'CAPTURE_TOO_LARGE' });
    text = readCaptureEvidence(JSON.parse(body)?.lines);
  } catch { return json(400, { error: 'CAPTURE_INVALID_EVIDENCE' }); }
  if (!text) return json(400, { error: 'CAPTURE_INVALID_EVIDENCE' });

  try {
    const auth = createSupabaseWorkspaceContextResolver({ supabaseUrl, publishableKey });
    await auth.verifyUser(token, { signal: AbortSignal.timeout(1600) });
  } catch (error) {
    const rejected = ['SUPABASE_WORKSPACE_AUTH_FAILED', 'SUPABASE_WORKSPACE_USER_INVALID'].includes(error?.code);
    return json(rejected ? 401 : 503, { error: rejected ? 'CAPTURE_LOGIN_REQUIRED' : 'CAPTURE_SERVICE_UNAVAILABLE' });
  }
  // This endpoint interprets evidence only. The existing save endpoint owns persistence and idempotency.
  return json(200, { decision: captureScheduleInput(text) });
};

export const config: Config = { path: '/api/capture-interpret', method: ['POST'] };
