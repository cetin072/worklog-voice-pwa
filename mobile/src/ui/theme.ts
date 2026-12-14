/** The original Home palettes are the source for all mobile screens. */
export type AppearanceMode = 'dark' | 'light';
export const defaultAppearanceMode: AppearanceMode = 'dark';
export const captureBlue = '#2454d6';
export const homeControl = 48;

const homeLight = {
  background: '#f5f2ea',
  surface: '#fffdf8',
  text: '#16263c',
  muted: '#555f6c',
  line: '#d9d5cb',
  accent: '#2454d6',
  selected: '#e2ebff',
  overview: '#142844',
  overviewText: '#ffffff',
  overviewMuted: '#c9d8ed',
  overviewDivider: '#536681',
  late: '#ffda91',
  sunday: '#a84635',
  saturday: '#234fae',
} as const;

const homeDark: Record<keyof typeof homeLight, string> = {
  background: '#101721',
  surface: '#192331',
  text: '#eef3fb',
  muted: '#bac7d9',
  line: '#3a4a60',
  accent: '#9cb9ff',
  selected: '#263d63',
  overview: '#203555',
  overviewText: '#ffffff',
  overviewMuted: '#d7e2f2',
  overviewDivider: '#647893',
  late: '#ffda91',
  sunday: '#ffac9c',
  saturday: '#a2bdff',
};

export type HomePalette = Record<keyof typeof homeLight, string>;
export function homePalette(dark: boolean): HomePalette {
  return dark ? homeDark : homeLight;
}

export function folderColor(name: string, theme: HomePalette) {
  const light = theme.surface === homeLight.surface;
  if (name === '미분류') return light ? '#68778f' : '#afbed3';
  if (name === '반복 업무') return light ? '#2369be' : '#8db9ff';
  const palette = light
    ? ['#ae5708', '#b03f77', '#16758d', '#946c00', '#5453bd', '#087f62', '#8551bc']
    : ['#ffb66d', '#ff96bd', '#69cfed', '#ffda91', '#999eff', '#6bdcb0', '#c8a2ff'];
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return palette[hash % palette.length];
}

const layout = {
  radius: { card: 14, control: 12, compact: 10, pill: 999 },
  spacing: { page: 16, card: 16, section: 16, control: 12, compact: 8 },
  size: { touchTarget: homeControl, input: homeControl },
} as const;

function makeTheme(mode: AppearanceMode) {
  const dark = mode === 'dark';
  const palette = homePalette(dark);
  return {
    ...layout,
    mode,
    palette,
    colors: {
      background: palette.background,
      surface: palette.surface,
      text: palette.text,
      textSecondary: palette.muted,
      textMuted: palette.muted,
      border: palette.line,
      borderSubtle: dark ? '#2a384c' : '#e7e2d8',
      primary: captureBlue,
      primaryText: '#ffffff',
      link: palette.accent,
      selectionBackground: palette.selected,
      danger: dark ? '#ffada5' : '#a32122',
      dangerBackground: dark ? '#3c222b' : '#fff1f1',
      dangerBorder: dark ? '#805157' : '#ebafb0',
      success: dark ? '#92dfac' : '#246133',
      successBackground: dark ? '#1b362c' : '#eff8f0',
      successBorder: dark ? '#3e6a53' : '#b7dbc1',
      warning: dark ? palette.late : '#855114',
      overdueBackground: dark ? '#382b21' : '#fff5e9',
      overdueBorder: dark ? '#72573e' : '#f0caa6',
      todayBackground: dark ? '#353125' : '#fff8e6',
      todayBorder: dark ? '#665738' : '#ebd8a2',
      upcomingBackground: dark ? '#212f49' : '#eef3ff',
      upcomingBorder: dark ? '#435c82' : '#c8d7f2',
      neutralBackground: dark ? '#1e2a3b' : '#eeeae1',
      neutralBorder: palette.line,
      scrim: dark ? 'rgba(5,10,18,0.74)' : 'rgba(16,25,43,0.5)',
      recording: '#b52429',
      recordingText: '#ffffff',
    },
  };
}

export type MobileTheme = ReturnType<typeof makeTheme>;
export type ThemeVariants<T> = Readonly<Record<AppearanceMode, T>>;

const themes = { dark: makeTheme('dark'), light: makeTheme('light') };
export function mobileThemeForMode(mode: AppearanceMode): MobileTheme {
  return themes[mode];
}

export function createThemedStyles<T>(factory: (theme: MobileTheme) => T): ThemeVariants<T> {
  return { dark: factory(themes.dark), light: factory(themes.light) };
}

export const quickCaptureControl = {
  minHeight: 52, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center',
  alignContent: 'center', justifyContent: 'center', columnGap: 4, rowGap: 2,
  paddingHorizontal: 3, paddingVertical: 6,
} as const;
