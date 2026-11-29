import { AppAppearanceProvider, useMobileTheme } from '@/src/ui/appearance-provider';
import { StatusBar } from 'expo-status-bar';
import { CaptureShareGate } from '@/src/features/capture/capture-share-gate';
import { useEffect } from 'react';
import { AppUpdatePrompt } from '@/src/features/startup/app-update-prompt';
import { configureScheduleNotificationHandler } from '@/src/features/schedule/local-notifications';
import { Stack } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { PlatformProvider } from '@/src/providers/platform-provider';
import { MeetingRecordingProvider } from '@/src/features/voice/meeting-recording-provider';
import { AppErrorBoundary } from '@/src/ui/app-error-boundary';

export default function RootLayout() {
  return <AppAppearanceProvider><AppLayout /></AppAppearanceProvider>;
}

function AppLayout() {
  const { mode, colors } = useMobileTheme();
  useEffect(() => { configureScheduleNotificationHandler(); }, []);
  return (
    <AppErrorBoundary>
      <SafeAreaProvider>
        <PlatformProvider>
          <MeetingRecordingProvider>
            <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background } }} />
            <AppUpdatePrompt />
            <CaptureShareGate />
          </MeetingRecordingProvider>
        </PlatformProvider>
      </SafeAreaProvider>
    </AppErrorBoundary>
  );
}
