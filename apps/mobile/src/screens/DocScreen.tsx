import {
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';

// Doc page.
export function DocScreen(props: Pick<YoloDayApp, 'page' | 'setPage' | 'settings' | 't' | 'styles'>) {
  const {
    page,
    setPage,
    t,
    styles,
  } = props;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.settingsHeader}>
        <Pressable onPress={() => setPage('settings')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.settingsTitle}>{page === 'privacy' ? t.privacy : t.help}</Text>
        </Pressable>
      </View>
      {page === 'privacy' ? <Text style={styles.docUpdated}>{t.lastUpdated}</Text> : null}
      <View style={styles.docCard}>
        {(page === 'privacy' ? t.privacySections : t.helpSections).map((sec, i) => (
          <View key={sec.h} style={[styles.docSection, i > 0 && styles.docDivider]}>
            <Text style={styles.docHeading}>{sec.h}</Text>
            <Text style={styles.docBody}>{sec.b}</Text>
          </View>
        ))}
      </View>
    </ScrollView>
  );
}
