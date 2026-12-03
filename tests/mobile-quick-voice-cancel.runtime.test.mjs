import assert from 'node:assert/strict';
import test from 'node:test';
import { register } from 'node:module';
import { nativeComponentHarness, nativeNodes, nativeWords } from './helpers/native-component-harness.mjs';

register('./helpers/mobile-ts-loader.mjs', import.meta.url);
const { cancelQuickVoiceCapture } = await import('../mobile/src/features/voice/quick-voice-capture-lifecycle.ts');
const { quickVoiceNeedsAttention } = await import('../mobile/src/features/voice/quick-voice-flow.ts');

test('recording cancellation stops capture, restores audio mode, discards chunks, and returns to an unguarded idle transition', async () => {
  const calls = [];
  await cancelQuickVoiceCapture({
    stopCapture: async () => { calls.push('stop'); },
    disableRecordingMode: async () => { calls.push('audio-mode-off'); },
    discardCapturedAudio: () => { calls.push('discard'); },
  });
  assert.deepEqual(calls, ['stop', 'audio-mode-off', 'discard']);
  assert.equal(quickVoiceNeedsAttention('idle'), false);
});

test('recording cancellation still disables audio mode and discards chunks if stopping capture fails', async () => {
  const calls = [];
  await assert.rejects(() => cancelQuickVoiceCapture({
    stopCapture: async () => { calls.push('stop'); throw new Error('stop failed'); },
    disableRecordingMode: async () => { calls.push('audio-mode-off'); },
    discardCapturedAudio: () => { calls.push('discard'); },
  }), /stop failed/);
  assert.deepEqual(calls, ['stop', 'audio-mode-off', 'discard']);
});

test('the Work input strip shows named actions and leaves the recorder in place while canceling', async () => {
  const { QUICK_VOICE_LAYOUT } = await import('../mobile/src/features/voice/quick-voice-layout.ts');
  const { mobileThemeForMode, homePalette, captureBlue, homeControl } = await import('../mobile/src/ui/theme.ts');  const mobileTheme = mobileThemeForMode('light');
  const calls = [];
  const guard = { current: false };
  const h = nativeComponentHarness('mobile/src/features/voice/voice-recorder-card.tsx', 'VoiceRecorderCard', {
    '@/src/features/voice/quick-voice-draft': {},
    '@/src/features/voice/quick-voice-flow': { createQuickVoiceClientRequestId: () => 'draft', quickVoiceNeedsAttention },
    '@/src/features/voice/meeting-recording-library': {},
    '@/src/features/voice/meeting-recording-provider': { useMeetingRecordingSession: () => ({ active: false }) },
    '@/src/features/voice/quick-voice-pcm': { useQuickVoicePcmCapture: () => ({
      start: async () => calls.push('start'), cancel: async () => calls.push('cancel'),
    }) },
    '@/src/features/voice/transcription-provider': {},
    '@/src/features/voice/speech-recognition-session': {},
    '@/src/platform/secure-storage': {},
    '@/src/ui/theme': { mobileTheme, homePalette, captureBlue, homeControl },
    '@/src/ui/line-icon': { LineIcon: 'LineIcon' },
    '@/src/features/voice/quick-voice-debug': { reportQuickVoiceDebug() {} },
    '@/src/features/voice/quick-voice-layout': { QUICK_VOICE_LAYOUT },
  });
  const props = {
    expanded: false, onExpand: open => { props.expanded = open; }, embedded: true, quickVoice: { draftScope: '' }, navigationGuard: guard, freezeQuickVoiceTimer: true,
    onOpenWorklogInput: () => calls.push('input'),
    renderPhotoAction: disabled => ({ type: 'Photo', props: { disabled } }),
  };
  const render = () => h.render(props);
  const action = label => nativeNodes(render()).find(node => node.props?.accessibilityLabel === label);
  try {
    assert.equal(action('음성 기록 시작'), undefined);
    action('기록 메뉴 열기').props.onPress();
    assert.deepEqual(calls, []);
    assert.equal(nativeWords(action('업무 직접 입력 열기')).trim(), '직접 입력');
    assert.equal(action('회의 녹음 열기'), undefined);
    action('업무 직접 입력 열기').props.onPress();
    action('음성 기록 시작').props.onPress();
    await h.effects();
    assert.equal(guard.current, true);
    assert.match(nativeWords(action('음성 기록 종료 후 바로 저장')), /끝내고 저장/);
    assert.equal(nativeNodes(render()).find(node => node.type === 'Photo'), undefined);
    action('녹음 취소').props.onPress();
    await h.effects();
    assert.equal(guard.current, false);
    assert.deepEqual(calls, ['input', 'start', 'cancel']);
  } finally {
    h.close();
  }
});

test('all three dock controls center wrapped content within the same usable height', async () => {
  const { QUICK_VOICE_LAYOUT } = await import('../mobile/src/features/voice/quick-voice-layout.ts');
  const gallery = nativeComponentHarness('mobile/src/features/capture/capture-import-button.tsx', 'CaptureImportButton', {
    'expo-router': { useRouter: () => ({}) },
    '@/src/providers/platform-provider': { usePlatform: () => ({ session: { user: { id: 'fixture' } } }) },
    './capture-gallery': {},
    '@/src/ui/line-icon': { LineIcon: 'LineIcon' },
  });
  const dock = nativeComponentHarness('mobile/src/features/voice/voice-recorder-card.tsx', 'VoiceRecorderCard', {
    '@/src/features/voice/quick-voice-draft': {},
    '@/src/features/voice/quick-voice-flow': { quickVoiceNeedsAttention },
    '@/src/features/voice/meeting-recording-library': {},
    '@/src/features/voice/meeting-recording-provider': { useMeetingRecordingSession: () => ({ active: false }) },
    '@/src/features/voice/quick-voice-pcm': { useQuickVoicePcmCapture: () => ({}) },
    '@/src/features/voice/transcription-provider': {},
    '@/src/features/voice/speech-recognition-session': {},
    '@/src/platform/secure-storage': {},
    '@/src/ui/line-icon': { LineIcon: 'LineIcon' },
    '@/src/features/voice/quick-voice-debug': { reportQuickVoiceDebug() {} },
    '@/src/features/voice/quick-voice-layout': { QUICK_VOICE_LAYOUT },
  });
  const tree = dock.render({
    embedded: true, onOpenWorklogInput() {},
    renderPhotoAction: disabled => gallery.render({ compact: true, label: '사진 가져오기', disabled }),
  });
  const all = nativeNodes(tree);
  const labels = ['업무 직접 입력 열기', '음성 기록 시작', '사진 · 캡처 가져오기'];
  const buttons = labels.map(label => all.find(node => node.props?.accessibilityLabel === label));
  const styles = buttons.map(button => Object.assign({}, ...[button.props.style].flat().filter(Boolean)));
  assert.ok(styles[0].minHeight >= 48);
  for (const style of styles) {
    assert.equal(style.minHeight, styles[0].minHeight);
    assert.equal(style.alignItems, 'center');
    assert.equal(style.alignContent, 'center');
    assert.equal(style.justifyContent, 'center');
    assert.equal(style.flexWrap, 'wrap');
    assert.equal(style.height, undefined);
  }
  dock.close();
  gallery.close();
});
