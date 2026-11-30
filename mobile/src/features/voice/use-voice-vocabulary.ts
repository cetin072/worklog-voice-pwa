import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { verifiedPublicRpc, type VerifiedRpcAccess } from '@/src/platform/verified-public-rpc';
import { withRequestDeadline } from '@/src/platform/request-deadline';
import { buildVoiceVocabulary } from './voice-vocabulary';

const FRESH_MS = 5 * 60_000;
const EMPTY: readonly string[] = [];

export async function readVoiceHistory({ client, ownerId, current }: VerifiedRpcAccess) {
  return withRequestDeadline(async signal => {
    const { data: workspace, error: workspaceError } = await client.from('workspaces').select('id')
      .eq('kind', 'personal').eq('owner_user_id', ownerId).abortSignal(signal).maybeSingle();
    if (!current() || workspaceError || !workspace?.id) return [];
    const { data, error } = await client.from('work_records').select('title').eq('workspace_id', workspace.id)
      .eq('created_by_user_id', ownerId).neq('status', 'cancelled').order('updated_at', { ascending: false })
      .limit(250).abortSignal(signal);
    if (!current() || error || !Array.isArray(data)) return [];
    return data.flatMap(row => typeof row.title === 'string' ? [row.title] : []);
  });
}

/** Warm hints in the background. Recording startup always uses what's in memory. */
export function useVoiceVocabulary(client: VerifiedRpcAccess['client'] | null, config: VerifiedRpcAccess['config'] | null, ownerId?: string) {
  const snapshot = useRef<{ ownerId: string; client: typeof client; config: typeof config; expires: number; employees: readonly string[]; titles: readonly string[] } | undefined>(undefined);
  const corrected = useRef<{ ownerId: string; titles: string[] } | undefined>(undefined);
  useEffect(() => {
    if (!client || config?.dataSchema !== 'worklog' || !ownerId) return;
    let active = true, pending = false;
    const current = () => active;
    const access = { client, config, ownerId, current };
    function warm() {
      if (!active || pending || AppState.currentState === 'background' || AppState.currentState === 'inactive') return;
      pending = true;
      void Promise.all([
        verifiedPublicRpc<unknown>(access, 'get_my_voice_employee_names', {}, {
          ownerChanged: 'VOICE_OWNER_CHANGED', unavailable: 'VOICE_EMPLOYEE_NAMES_UNAVAILABLE',
        }).then(value => Array.isArray(value) ? value.filter((name): name is string => typeof name === 'string') : []).catch(() => []),
        readVoiceHistory(access).catch(() => []),
      ]).then(([employees, titles]) => {
        if (current() && AppState.currentState !== 'background' && AppState.currentState !== 'inactive') {
          snapshot.current = { ownerId: access.ownerId, client, config, expires: Date.now() + FRESH_MS, employees, titles };
        }
      }).finally(() => { pending = false; });
    }
    warm();
    const app = AppState.addEventListener('change', state => {
      if (state === 'active') warm();
      else if (snapshot.current?.ownerId === ownerId) snapshot.current = undefined;
    });
    const timer = setInterval(warm, FRESH_MS);
    return () => { active = false; app.remove(); clearInterval(timer); };
  }, [client, config, ownerId]);

  return {
    get() {
      const cached = snapshot.current;
      const usable = cached && cached.ownerId === ownerId && cached.client === client && cached.config === config && cached.expires > Date.now();
      return buildVoiceVocabulary(usable ? cached.employees : EMPTY, usable ? cached.titles : EMPTY,
        corrected.current?.ownerId === ownerId ? corrected.current?.titles : EMPTY);
    },
    rememberEdit(title: string) {
      if (!ownerId) return;
      const previous = corrected.current?.ownerId === ownerId ? corrected.current.titles : [];
      corrected.current = { ownerId, titles: [title, ...previous.filter(item => item !== title)].slice(0, 24) };
    },
  };
}
