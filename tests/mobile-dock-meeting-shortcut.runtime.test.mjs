import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const ts = createRequire(new URL('../mobile/package.json', import.meta.url))('typescript');
const source = readFileSync('mobile/app/index.tsx', 'utf8');
const ast = ts.createSourceFile('home.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
let settingsEntry, activeBanner, navigate;
function visit(node) {
  if (ts.isJsxSelfClosingElement(node)) {
    const { properties } = node.attributes;
    if (node.tagName.getText(ast) === 'SettingsMenuItem' && properties.some(p => p.name?.getText(ast) === 'title' && p.initializer?.text === '회의 녹음')) {
      settingsEntry = properties.find(p => p.name?.getText(ast) === 'onPress').initializer.expression.getText(ast);
    }
    if (node.tagName.getText(ast) === 'MeetingRecordingBanner') activeBanner = properties[0].initializer.expression.getText(ast);
  }
  if (ts.isFunctionDeclaration(node) && node.name?.text === 'setScreen') navigate = node.getText(ast);
  ts.forEachChild(node, visit);
}
visit(ast);

function handler(callback, scope) {
  const js = ts.transpileModule(navigate + '; return ' + callback + ';', { compilerOptions: { jsx: ts.JsxEmit.React } }).outputText;
  return new Function('scope', 'with(scope){' + js + '}')(scope);
}

test('settings opens meeting tools and the active recording returns from Home', () => {
  assert.ok(settingsEntry && activeBanner && navigate);
  for (const [origin, callback] of [['settings', settingsEntry], ['home', activeBanner]]) {
    let next, back, warnings = 0;
    const scope = {
      screen: origin, setCaptureExpanded:()=>{}, quickVoiceNavigation: { current: false },
      homeJump: { current: null }, setNotificationScheduleId() {},
      warnPendingVoice: () => warnings++, applyScreen: value => { next = value; },
      setMeetingReturn: value => { back = value; },
    };
    const open = handler(callback, scope);
    open();
    assert.deepEqual([next, back], ['meeting', origin]);
    next = undefined;
    scope.quickVoiceNavigation.current = true;
    open();
    assert.deepEqual([next, warnings], [undefined, 1]);
  }
  const footer = readFileSync('mobile/src/features/voice/voice-recorder-card.tsx', 'utf8');
  assert.doesNotMatch(footer, /onOpenMeetingRecording|회의 녹음 열기/);
});
