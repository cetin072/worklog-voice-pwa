import type { Config } from '@netlify/functions';
import { createSupabaseWorkspaceContextResolver } from '../shared/platform/supabase-workspace-context.mjs';
import { suggestLunaTitle } from '../shared/luna-title.mjs';

function reply(status: number, body: Record<string, string>) {
  return Response.json(body, { status, headers: { 'cache-control': 'no-store' } });
}

export default async (request: Request) => {
  if (request.method !== 'POST') return reply(405, { error: 'METHOD_NOT_ALLOWED' });
  const token = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) return reply(401, { error: 'LOGIN_REQUIRED' });

  const supabaseUrl = Netlify.env.get('SUPABASE_URL');
  const publishableKey = Netlify.env.get('SUPABASE_PUBLISHABLE_KEY');
  const allowedUser = Netlify.env.get('LUNA_ALLOWED_USER_ID')?.trim();
  const apiKey = Netlify.env.get('OPENAI_API_KEY')?.trim();
  if (!apiKey || !allowedUser || !supabaseUrl || !publishableKey) {
    return reply(503, { error: 'TITLE_UNAVAILABLE' });
  }

  let title: string;
  try {
    if (Number(request.headers.get('content-length')) > 4096) return reply(413, { error: 'TITLE_TOO_LARGE' });
    const body = await request.text();
    if (Buffer.byteLength(body) > 4096) return reply(413, { error: 'TITLE_TOO_LARGE' });
    const data = JSON.parse(body);
    if (typeof data?.title !== 'string' || Object.keys(data).length !== 1 || data.title.length > 300) {
      return reply(400, { error: 'INVALID_TITLE' });
    }
    title = data.title.trim();
    if (!title) return reply(400, { error: 'INVALID_TITLE' });
  } catch {
    return reply(400, { error: 'INVALID_TITLE' });
  }

  try {
    const auth = createSupabaseWorkspaceContextResolver({ supabaseUrl, publishableKey });
    const user = await auth.verifyUser(token, { signal: AbortSignal.timeout(1600), redirect: 'error' });
    if (user !== allowedUser) return reply(403, { error: 'TITLE_FORBIDDEN' });
  } catch (error) {
    const rejected = ['SUPABASE_WORKSPACE_AUTH_FAILED', 'SUPABASE_WORKSPACE_USER_INVALID'].includes(error?.code);
    return rejected ? reply(401, { error: 'LOGIN_REQUIRED' }) : reply(503, { error: 'TITLE_UNAVAILABLE' });
  }

  try {
    return reply(200, { title: await suggestLunaTitle(title, apiKey) });
  } catch {
    return reply(502, { error: 'TITLE_SUGGESTION_FAILED' });
  }
};

export const config: Config = { path: '/api/voice-title', method: ['POST'] };
