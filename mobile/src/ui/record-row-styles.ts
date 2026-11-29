import { createThemedStyles } from './theme';

// Shared with the existing 메모 · 참고 row.
export const recordRowStyles = createThemedStyles(mobileTheme => ({
  complete: { minHeight: 48, minWidth: 60, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: mobileTheme.colors.primary },
  completeText: { color: mobileTheme.colors.primaryText, fontSize: 12, fontWeight: '800' },
  inlineEdit: { minHeight: 48, minWidth: 48, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: mobileTheme.colors.surface, borderWidth: 1, borderColor: mobileTheme.colors.border },
  inlineEditText: { fontSize: 18 },
  inlineDelete: { minHeight: 48, minWidth: 48, paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: mobileTheme.colors.dangerBackground, borderWidth: 1, borderColor: mobileTheme.colors.dangerBorder },
  inlineDeleteText: { color: mobileTheme.colors.danger, fontSize: 12, fontWeight: '900' },
  taskTitle: { fontSize: 15, fontWeight: '700', color: mobileTheme.colors.text, lineHeight: 21 },
  taskMeta: { fontSize: 13, color: mobileTheme.colors.textMuted, lineHeight: 18 },
} as const));
