/**
 * Product tokens shared by the native Home, voice dock, and schedule settings.
 * Values intentionally preserve the current 업무수첩 visual language instead of
 * creating a separate mobile palette.
 */
export const mobileTheme = {
  colors: {
    background: '#f4f5f7',
    surface: '#ffffff',
    text: '#17191d',
    textSecondary: '#4b515c',
    textMuted: '#596273',
    border: '#d7dae0',
    borderSubtle: '#eceef1',
    primary: '#111827',
    primaryText: '#ffffff',
    link: '#275daf',
    selectionBackground: '#dbeafe',
    danger: '#b42318',
    success: '#245c2a',
    warning: '#9a6700',
    overdueBackground: '#fff7ed',
    overdueBorder: '#fed7aa',
    todayBackground: '#fffbeb',
    todayBorder: '#fde68a',
    upcomingBackground: '#eff6ff',
    upcomingBorder: '#bfdbfe',
    neutralBackground: '#f9fafb',
    neutralBorder: '#d1d5db',
  },
  radius: {
    card: 20,
    control: 12,
    compact: 10,
    pill: 999,
  },
  spacing: {
    page: 20,
    card: 20,
    section: 16,
    control: 12,
    compact: 8,
  },
  size: {
    touchTarget: 46,
    input: 48,
  },
} as const;

const homeLight = {
  background: '#f6f5f1',
  surface: '#ffffff',
  text: '#14243d',
  muted: '#515e71',
  line: '#d8dee7',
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

export const captureBlue = '#2454d6';
export const homeControl = 48;
