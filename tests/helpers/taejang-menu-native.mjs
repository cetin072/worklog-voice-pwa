import { mobileUiMock } from './mobile-ui-mock.mjs';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../../mobile/src/ui/taejang-menu.tsx', import.meta.url), 'utf8');

export function loadTaejangMenu(ts, React, native, mobileTheme) {
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  const modules = { 'react-native': native, './theme': { mobileTheme } };
  const exports = {};
  new Function('React', 'require', 'exports', code)(React, name => mobileUiMock(name, native) ?? modules[name], exports);
  return exports;
}
