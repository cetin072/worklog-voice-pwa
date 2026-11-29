import { createContext, useCallback, useContext, useEffect, useRef, useState, type PropsWithChildren } from 'react';
import { Appearance, Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { defaultAppearanceMode, mobileThemeForMode, type AppearanceMode, type ThemeVariants } from './theme';

const preferenceKey = 'worklog.mobile.appearance.v1';

async function readMode(): Promise<AppearanceMode> {
  const value = Platform.OS === 'web'
    ? globalThis.localStorage?.getItem(preferenceKey)
    : await SecureStore.getItemAsync(preferenceKey);
  return value === 'light' ? 'light' : defaultAppearanceMode;
}

async function writeMode(mode: AppearanceMode) {
  if (Platform.OS === 'web') globalThis.localStorage?.setItem(preferenceKey, mode);
  else await SecureStore.setItemAsync(preferenceKey, mode);
}

type AppearancePreference = {
  mode: AppearanceMode;
  setMode(mode: AppearanceMode): void;
  saveFailed: boolean;
};

const AppearanceContext = createContext<AppearancePreference>({
  mode: defaultAppearanceMode, setMode() {}, saveFailed: false,
});

export function AppAppearanceProvider({ children }: PropsWithChildren) {
  const [mode, setCurrent] = useState<AppearanceMode>(defaultAppearanceMode);
  const [saveFailed, setSaveFailed] = useState(false);
  const change = useRef(0);
  const pendingWrite = useRef(Promise.resolve());

  useEffect(() => {
    let active = true;
    void readMode().then(value => {
      if (active && change.current === 0) setCurrent(value);
    }).catch(() => {});
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web') Appearance.setColorScheme(mode);
  }, [mode]);

  const setMode = useCallback((value: AppearanceMode) => {
    const current = ++change.current;
    setCurrent(value);
    setSaveFailed(false);
    pendingWrite.current = pendingWrite.current.then(() => writeMode(value)).catch(() => {
      if (current === change.current) setSaveFailed(true);
    });
  }, []);

  return <AppearanceContext.Provider value={{ mode, setMode, saveFailed }}>{children}</AppearanceContext.Provider>;
}

export function useAppAppearance(): AppearancePreference {
  return useContext(AppearanceContext);
}

export function useMobileTheme() {
  return mobileThemeForMode(useAppAppearance().mode);
}

export function useThemeStyles<T>(variants: ThemeVariants<T>): T {
  return variants[useAppAppearance().mode];
}
