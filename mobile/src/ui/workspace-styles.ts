import { createThemedStyles } from './theme';

/** Home and Work share these values; change the common styles, not tab copies. */
export const workspaceStyles = createThemedStyles(mobileTheme => ({
  card: { padding: 14, gap: 6, borderRadius: mobileTheme.radius.card, borderWidth: 1, borderColor: mobileTheme.colors.border, backgroundColor: mobileTheme.colors.surface },
  heading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { fontSize: 17, fontWeight: '800', color: mobileTheme.colors.text },
  refresh: { minHeight: mobileTheme.size.touchTarget, justifyContent: 'center', paddingHorizontal: 4 },
  link: { color: mobileTheme.colors.link, fontWeight: '800', padding: 8 },
  filter: { minHeight: mobileTheme.size.touchTarget, justifyContent: 'center', padding: 10, borderWidth: 1, borderColor: mobileTheme.colors.border, borderRadius: 12 },
  filterActive: { backgroundColor: mobileTheme.colors.selectionBackground, borderColor: mobileTheme.colors.link },
  empty: { color: mobileTheme.colors.textMuted, lineHeight: 20, paddingVertical: 4 },
} as const));
