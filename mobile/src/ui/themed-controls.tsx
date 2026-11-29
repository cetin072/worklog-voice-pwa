import { forwardRef } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, type ActivityIndicatorProps, type ButtonProps, type TextInputProps, type TextProps } from 'react-native';
import { useMobileTheme } from './appearance-provider';
import { homeControl } from './theme';

export function ThemedText({ style, ...props }: TextProps) {
  const { colors } = useMobileTheme();
  return <Text {...props} style={[{ color: colors.text }, style]} />;
}

export type ThemedTextInput = TextInput;
export const ThemedTextInput = forwardRef<TextInput, TextInputProps>(function ThemedTextInput({ style, ...props }, ref) {
  const { colors } = useMobileTheme();
  return <TextInput ref={ref} placeholderTextColor={colors.textMuted} selectionColor={colors.link}
    {...props} style={[{ color: colors.text }, style]} />;
});

export function ThemedIndicator({ color, ...props }: ActivityIndicatorProps) {
  const { colors } = useMobileTheme();
  return <ActivityIndicator color={color ?? colors.link} {...props} />;
}

export function ThemedButton({ title, color, disabled, onPress, ...props }: ButtonProps) {
  const { colors } = useMobileTheme();
  return <Pressable {...props} accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [styles.button, { backgroundColor: color ?? colors.primary },
      (disabled || pressed) && styles.dimmed]}>
    <Text style={[styles.label, { color: colors.primaryText }]}>{title}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  button: { minHeight: homeControl, paddingHorizontal: 12, paddingVertical: 9, justifyContent: 'center', alignItems: 'center', borderRadius: 12 },
  label: { fontSize: 14, fontWeight: '700', textAlign: 'center' },
  dimmed: { opacity: 0.55 },
});
