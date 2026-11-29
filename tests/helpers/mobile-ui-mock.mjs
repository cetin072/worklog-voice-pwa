import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as theme from '../../mobile/src/ui/theme.ts';

const ts = createRequire(new URL('../../mobile/package.json', import.meta.url))('typescript');
const modules = new Map();
function sharedStyle(name) {
  if (!modules.has(name)) {
    const source = readFileSync(new URL(`../../mobile/src/ui/${name}.ts`, import.meta.url), 'utf8');
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } });
    const exports = {};
    new Function('require', 'exports', outputText)(() => theme, exports);
    modules.set(name, exports);
  }
  return modules.get(name);
}

/** Existing behavior tests render host nodes. The appearance integration tests use the real provider and controls. */
export function mobileUiMock(name, native = {}, override, mode = 'light') {
  const module = name.split('/').at(-1);
  const mobileTheme = theme.mobileThemeForMode(mode);
  if (module === 'theme') return { ...theme, mobileTheme, ...override };
  if (module === 'themed-controls') return {
    ThemedText: native.Text ?? 'Text',
    ThemedTextInput: native.TextInput ?? 'TextInput',
    ThemedButton: native.Button ?? 'Button',
    ThemedIndicator: native.ActivityIndicator ?? 'ActivityIndicator',
    ...override,
  };
  if (module === 'appearance-provider') return {
    useMobileTheme: () => mobileTheme,
    useThemeStyles: variants => variants[mode],
    ...override,
  };
  if (module === 'record-row-styles' || module === 'workspace-styles') {
    const expected = sharedStyle(module);
    const key = Object.keys(expected)[0];
    const supplied = override?.[key];
    return supplied && !supplied[mode] ? { [key]: { dark: supplied, light: supplied } } : override ?? expected;
  }
}
