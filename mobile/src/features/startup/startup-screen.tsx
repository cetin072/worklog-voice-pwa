import { ThemedIndicator as ActivityIndicator, ThemedButton as Button, ThemedText as Text } from '@/src/ui/themed-controls';
import { createThemedStyles } from '@/src/ui/theme';
import { useThemeStyles } from '@/src/ui/appearance-provider';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
export function StartupScreen({ error = '', stage = 'briefing', onRetry, onSignOut }: { error?: string; stage?: 'account' | 'briefing'; onRetry?(): void; onSignOut?(): void }) {
  const styles = useThemeStyles(themedStyles);
  const [slow, setSlow] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => { setSlow(false); const timer = setTimeout(() => setSlow(true), 20000); return () => clearTimeout(timer); }, [attempt, error]);
  const displayedError = error || (slow ? '연결이 지연되고 있어요. 네트워크를 확인하고 다시 시도해주세요.' : '');
  return <View style={styles.page}><View style={styles.card}>
    <View style={styles.mark}><Text style={styles.markText}>🎙</Text></View>
    <Text style={styles.brand}>업무수첩</Text>
    <Text style={styles.eyebrow}>나의 개인 업무공간</Text>
    <Text style={styles.title}>말하면 기록되고,{`\n`}일정까지 한눈에</Text>
    <Text style={styles.tagline}>기록 · 업무 · 일정</Text>
    {displayedError ? <><Text accessibilityLiveRegion="polite" style={styles.copy}>{displayedError}</Text><Button title="다시 시도" onPress={() => { setSlow(false); setAttempt(value => value + 1); onRetry?.(); }} />{onSignOut ? <Button title="로그아웃" onPress={onSignOut} /> : null}</> : <View style={styles.progress}><ActivityIndicator /><Text accessibilityLiveRegion="polite" style={styles.copy}>{stage === 'account' ? '내 업무공간에 연결하고 있어요' : '오늘의 업무와 일정을 준비하고 있어요'}</Text></View>}
  </View><Text style={styles.footer}>당신의 하루를 놓치지 않도록.</Text></View>;
}
const themedStyles = createThemedStyles(mobileTheme => StyleSheet.create({page:{flex:1,backgroundColor:mobileTheme.colors.background,justifyContent:'center',padding:28},card:{gap:18,alignItems:'flex-start'},mark:{width:76,height:76,borderRadius:24,backgroundColor:mobileTheme.colors.surface,borderWidth:1,borderColor:mobileTheme.colors.border,alignItems:'center',justifyContent:'center'},markText:{fontSize:40},brand:{color:mobileTheme.colors.text,fontSize:38,fontWeight:'800'},eyebrow:{color:mobileTheme.colors.link,fontSize:15,fontWeight:'700'},title:{color:mobileTheme.colors.text,fontSize:28,lineHeight:40,fontWeight:'700'},tagline:{color:mobileTheme.colors.textMuted,fontSize:16},progress:{flexDirection:'row',alignItems:'center',gap:12,marginTop:20,flexWrap:'wrap'},copy:{color:mobileTheme.colors.textSecondary,fontSize:15,lineHeight:24,flexShrink:1},footer:{color:mobileTheme.colors.textMuted,fontSize:14,marginTop:48}}));
