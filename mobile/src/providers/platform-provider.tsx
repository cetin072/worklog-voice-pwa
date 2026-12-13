import { measureStartup } from '@/src/features/startup/startup-timing';
import { withRequestDeadline } from '@/src/platform/request-deadline';
import { selectMeetingOwner } from '@/src/features/voice/meeting-owner';
import { createLocalAccountGate } from '@/src/platform/local-account-gate';
import type { Session } from '@supabase/supabase-js';
import { resetCalendarConnection, selectCalendarOwner, suspendCalendarConnection, verifyCalendarNativeCrypto } from '@/src/features/calendar/calendar-service';
import * as Linking from 'expo-linking';
import { AppState, Platform } from 'react-native';
import { clearUnverifiedAccount, prepareAccount, confirmAccount, clearForAccountExit } from '@/src/features/schedule/local-notifications';
import { reminderSessionEpoch, reminderSyncEpoch } from '@/src/features/schedule/schedule-reminder-snapshot';
import { reconcileBackgroundRegistration, selectBackgroundReminders, suspendBackgroundReminders } from '@/src/features/schedule/background-reminder-task';
import { createContext, type PropsWithChildren, useContext, useEffect, useMemo, useState } from 'react';

import { loadRememberedLoginEmail, saveRememberedLoginEmail } from '@/src/platform/auth-preferences';
import { secureSessionStorage } from '@/src/platform/secure-storage';
import { loadPublicPlatformConfig, type PublicPlatformConfig } from '@/src/platform/config';
import {
  beginGoogleOAuth,
  completeGoogleOAuthFromUrl,
  isGoogleAuthCallbackUrl,
  MOBILE_AUTH_CALLBACK_URL,
} from '@/src/platform/google-auth';
import {
  getPlatformSupabaseClient,
  type PlatformSupabaseClient,
} from '@/src/platform/supabase';

type PlatformPhase = 'loading' | 'ready' | 'error';

type PlatformContextValue = {
  phase: PlatformPhase;
  config: PublicPlatformConfig | null;
  client: PlatformSupabaseClient | null;
  session: Session | null;
  error: string;
  authError: string;
  rememberedEmail: string;
  reload: () => void;
  clearAuthError: () => void;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<'signedIn' | 'confirmationRequired'>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
};

const PlatformContext = createContext<PlatformContextValue | null>(null);

const ANDROID_TOUCH_SMOKE_MODE = process.env.EXPO_PUBLIC_ANDROID_TOUCH_SMOKE === '1';
const ANDROID_TOUCH_SMOKE_SESSION_KEY = 'worklog.mobile.qa.android-touch-session.v1';
const ANDROID_TOUCH_SMOKE_CONFIG: PublicPlatformConfig = {
  configured: true,
  supabaseUrl: 'https://android-touch-smoke.invalid',
  publishableKey: 'android-touch-smoke-publishable-key',
  dataCorePrimaryEnabled: true,
};
const ANDROID_TOUCH_SMOKE_SESSION = {
  access_token: 'android-touch-smoke-token',
  refresh_token: 'android-touch-smoke-refresh-token',
  expires_in: 3600,
  expires_at: 4_102_444_800,
  token_type: 'bearer',
  user: {
    id: 'android-touch-smoke-user',
    aud: 'authenticated',
    role: 'authenticated',
    email: 'android-touch-smoke@example.invalid',
    app_metadata: {},
    user_metadata: {},
    created_at: '2026-09-21T00:00:00.000Z',
  },
} as Session;

async function seedAndroidTouchSmokeSession() {
  await secureSessionStorage.setItem(ANDROID_TOUCH_SMOKE_SESSION_KEY, JSON.stringify(ANDROID_TOUCH_SMOKE_SESSION));
}

function createAndroidTouchSmokeClient() {
  let listener: ((event: string, session: Session | null) => void) | null = null;
  return {
    auth: {
      async getSession() {
        const raw = await secureSessionStorage.getItem(ANDROID_TOUCH_SMOKE_SESSION_KEY);
        const session = raw ? JSON.parse(raw) as Session : null;
        console.info('[android-touch-smoke] platform-session-restored', { restored: Boolean(session) });
        return { data: { session }, error: null };
      },
      async getUser() { const { data } = await this.getSession(); return { data: { user: data.session?.user || null }, error: null }; },
      onAuthStateChange(callback: (event: string, session: Session | null) => void) {
        listener = callback;
        return { data: { subscription: { unsubscribe() { listener = null; } } } };
      },
      startAutoRefresh() {
        console.info('[android-touch-smoke] platform-auto-refresh=start');
      },
      stopAutoRefresh() {
        console.info('[android-touch-smoke] platform-auto-refresh=stop');
      },
      async signInWithPassword() { return { data: { session: ANDROID_TOUCH_SMOKE_SESSION }, error: null }; },
      async signUp() { return { data: { session: ANDROID_TOUCH_SMOKE_SESSION }, error: null }; },
      async signOut() {
        await secureSessionStorage.removeItem(ANDROID_TOUCH_SMOKE_SESSION_KEY);
        listener?.('SIGNED_OUT', null);
        return { error: null };
      },
    },
  } as unknown as PlatformSupabaseClient;
}

function authErrorMessage(error: unknown) {
  return error instanceof Error ? error.message : '로그인 처리 중 오류가 발생했습니다.';
}

/** Before leaving the active account, clear only this app's verified native
 * schedule alarms. The canonical server schedules remain untouched.
 * Cleanup failures prevent an explicit logout / next login.
 */
async function clearDeviceRemindersForAccountExit() {
  if (Platform.OS === 'web') return;
  suspendBackgroundReminders();
  reminderSessionEpoch.invalidate();
  reminderSyncEpoch.invalidate();
  try {
    await clearForAccountExit();
  } catch {
    throw new Error('이 기기의 이전 일정 알림 정리를 확인하지 못했습니다. 기존 계정으로 로그인한 상태에서 다시 시도해주세요.');
  }
}

export function PlatformProvider({ children }: PropsWithChildren) {
  const [phase, setPhase] = useState<PlatformPhase>('loading');
  const [config, setConfig] = useState<PublicPlatformConfig | null>(null);
  const [client, setClient] = useState<PlatformSupabaseClient | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const [authError, setAuthError] = useState('');
  const [rememberedEmail, setRememberedEmail] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    let activeClient: PlatformSupabaseClient | null = null;
    let authSubscription: { unsubscribe: () => void } | null = null;
    let appStateSubscription: { remove: () => void } | null = null;
    let localGate: ReturnType<typeof createLocalAccountGate<Session>> | null = null;
    let linkingSubscription: { remove: () => void } | null = null;

    selectMeetingOwner(null);
    suspendBackgroundReminders();
    setPhase('loading');
    setError('');

    void loadRememberedLoginEmail()
      .then((value) => {
        if (alive && value) setRememberedEmail(value);
      })
      .catch(() => undefined);

    void (async () => {
      try {
        if (ANDROID_TOUCH_SMOKE_MODE) {
          console.info('[android-touch-smoke] platform-phase=loading');
          await verifyCalendarNativeCrypto();
          console.info('[android-touch-smoke] calendar-pkce-native=verified');
          await seedAndroidTouchSmokeSession();
        }
        const [nextConfig, initialUrl] = await Promise.all([
          ANDROID_TOUCH_SMOKE_MODE ? Promise.resolve(ANDROID_TOUCH_SMOKE_CONFIG) : measureStartup('config', () => loadPublicPlatformConfig()),
          Linking.getInitialURL(),
        ]);
        const nextClient = ANDROID_TOUCH_SMOKE_MODE ? createAndroidTouchSmokeClient() : getPlatformSupabaseClient(nextConfig);
        activeClient = nextClient;

        if (initialUrl && isGoogleAuthCallbackUrl(initialUrl)) {
          try {
            await completeGoogleOAuthFromUrl(nextClient, initialUrl, clearDeviceRemindersForAccountExit);
            if (alive) setAuthError('');
          } catch (nextError) {
            if (alive) setAuthError(authErrorMessage(nextError));
          }
        }

        const { data, error: sessionError } = await measureStartup('session', () => withRequestDeadline(() => nextClient.auth.getSession()));
        if (sessionError) throw sessionError;
        if (!alive) return;

        setConfig(nextConfig);
        setClient(nextClient);
        localGate = createLocalAccountGate<Session>({
          clear: candidate => measureStartup('notifications', async () => {
            reminderSessionEpoch.invalidate(); reminderSyncEpoch.invalidate();
            if (Platform.OS !== 'web') await prepareAccount(candidate ? JSON.stringify([nextConfig.supabaseUrl, nextConfig.dataSchema || 'public', candidate.user.id]) : null);
          }),
          reject: candidate => Platform.OS === 'web' ? Promise.resolve() : clearUnverifiedAccount(JSON.stringify([nextConfig.supabaseUrl, nextConfig.dataSchema || 'public', candidate.user.id])),
          confirm: (candidate, current) => Platform.OS === 'web' ? Promise.resolve() : confirmAccount(JSON.stringify([nextConfig.supabaseUrl, nextConfig.dataSchema || 'public', candidate.user.id]), current),
          verify: async id => {
            const verified = await measureStartup('identity', () => withRequestDeadline(() => nextClient.auth.getUser()));
            return !verified.error && verified.data.user?.id === id;
          },
          owner: selectMeetingOwner,
          publish: (value, pending) => {
            if (!alive) return;
            if (pending) suspendBackgroundReminders();
            else selectBackgroundReminders(nextConfig, value?.user.id);
            // A temporarily hidden app session is not an explicit disconnect.
            if (pending) suspendCalendarConnection();
            else selectCalendarOwner(value?.user.id || null);
            setSession(value);
            if (value) setAuthError('');
          },
          failed: () => {
            if (!alive) return;
            selectBackgroundReminders(nextConfig);
            setAuthError('계정 확인 또는 이전 기기 알림 정리가 남았습니다. 새로고침으로 다시 확인해주세요.');
          },
        });
        const { data: authData } = nextClient.auth.onAuthStateChange((_event, nextSession) => {
          if (!alive || _event === 'INITIAL_SESSION') return;
          if (_event === 'SIGNED_OUT') resetCalendarConnection();
          if (localGate?.current() === nextSession?.user.id) setSession(nextSession);
          else void localGate?.transition(nextSession);
          if (nextSession?.user.email) {
            setRememberedEmail(nextSession.user.email);
            void saveRememberedLoginEmail(nextSession.user.email).catch(() => undefined);
          }
        });
        authSubscription = authData.subscription;

        await measureStartup('account', () => localGate!.transition(data.session));
        if (!alive) return;
        if (data.session?.user.email && localGate.current() === data.session.user.id) {
          setRememberedEmail(data.session.user.email);
          void saveRememberedLoginEmail(data.session.user.email).catch(() => undefined);
        }
        setPhase('ready');
        if (ANDROID_TOUCH_SMOKE_MODE) console.info('[android-touch-smoke] platform-phase=ready');

        linkingSubscription = Linking.addEventListener('url', ({ url }) => {
          if (!isGoogleAuthCallbackUrl(url)) return;
          void completeGoogleOAuthFromUrl(nextClient, url, clearDeviceRemindersForAccountExit)
            .then(() => {
              if (alive) setAuthError('');
            })
            .catch((nextError) => {
              if (alive) setAuthError(authErrorMessage(nextError));
            });
        });

        if (AppState.currentState === 'active') nextClient.auth.startAutoRefresh();
        appStateSubscription = AppState.addEventListener('change', (state) => {
          if (state === 'active') {
            nextClient.auth.startAutoRefresh();
            reconcileBackgroundRegistration();
          } else nextClient.auth.stopAutoRefresh();
        });
      } catch (nextError) {
        if (!alive) return;
        setError(nextError instanceof Error ? nextError.message : '모바일 Platform 초기화에 실패했습니다.');
        setPhase('error');
      }
    })();

    return () => {
      alive = false;
      suspendBackgroundReminders();
      localGate?.dispose();
      authSubscription?.unsubscribe();
      appStateSubscription?.remove();
      linkingSubscription?.remove();
      activeClient?.auth.stopAutoRefresh();
    };
  }, [reloadKey]);

  const value = useMemo<PlatformContextValue>(
    () => ({
      phase,
      config,
      client,
      session,
      error,
      authError,
      rememberedEmail,
      reload: () => setReloadKey((value) => value + 1),
      clearAuthError: () => setAuthError(''),
      signIn: async (email, password) => {
        if (!client) throw new Error('로그인 모듈이 아직 준비되지 않았습니다.');
        setAuthError('');
        await clearDeviceRemindersForAccountExit();
        const { error: signInError } = await client.auth.signInWithPassword({ email, password });
        if (signInError) throw signInError;
        setRememberedEmail(email);
        void saveRememberedLoginEmail(email).catch(() => undefined);
      },
      signUp: async (email, password) => {
        if (!client) throw new Error('로그인 모듈이 아직 준비되지 않았습니다.');
        setAuthError('');
        await clearDeviceRemindersForAccountExit();
        const { data, error: signUpError } = await client.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: MOBILE_AUTH_CALLBACK_URL },
        });
        if (signUpError) throw signUpError;
        setRememberedEmail(email);
        void saveRememberedLoginEmail(email).catch(() => undefined);
        return data.session ? 'signedIn' : 'confirmationRequired';
      },
      signInWithGoogle: async () => {
        if (!client) throw new Error('로그인 모듈이 아직 준비되지 않았습니다.');
        setAuthError('');
        await clearDeviceRemindersForAccountExit();
        const result = await beginGoogleOAuth(client, clearDeviceRemindersForAccountExit);
        if (result === 'cancelled') setAuthError('Google 로그인을 취소했습니다. 다른 방법으로 로그인할 수 있습니다.');
      },
      signOut: async () => {
        if (!client) return;
        setAuthError('');
        // Refuse to report a successful logout if old personal schedule text
        // can still appear in this device's pending notification queue.
        await clearDeviceRemindersForAccountExit();
        const { error: signOutError } = await client.auth.signOut();
        if (signOutError) throw signOutError;
        resetCalendarConnection();
      },
    }),
    [phase, config, client, session, error, authError, rememberedEmail],
  );

  return <PlatformContext.Provider value={value}>{children}</PlatformContext.Provider>;
}

export function usePlatform() {
  const value = useContext(PlatformContext);
  if (!value) throw new Error('usePlatform must be used inside PlatformProvider.');
  return value;
}

