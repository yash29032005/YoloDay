import {
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import type { Lang } from '../i18n';

// Language page.
export function LanguageScreen(props: Pick<YoloDayApp, 'setPage' | 'lang' | 'setLang' | 'settings' | 't' | 'styles'>) {
  const {
    setPage,
    lang,
    setLang,
    t,
    styles,
  } = props;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.settingsHeader}>
        <Pressable onPress={() => setPage('settings')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.settingsTitle}>{t.language}</Text>
        </Pressable>
      </View>
      <View style={styles.sectionCard}>
        {(['en', 'hi'] as Lang[]).map((id, i) => (
          <Pressable
            key={id}
            onPress={() => setLang(id)}
            style={({ pressed }) => [
              styles.optionRow,
              i === 0 && styles.rowDivider,
              pressed && styles.rowPressed,
            ]}
            accessibilityRole="radio"
            accessibilityState={{ selected: lang === id }}
          >
            <Text style={styles.rowTitle}>{id === 'en' ? t.english : t.hindi}</Text>
            <View style={[styles.radio, lang === id && styles.radioOn]}>
              {lang === id ? <Text style={styles.radioTick}>✓</Text> : null}
            </View>
          </Pressable>
        ))}
      </View>
    </ScrollView>
  );
}
