import {
  ScrollView,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';

// Doc page.
export function DocScreen(props: Pick<YoloDayApp, 'page' | 'setPage' | 'settings' | 't' | 'styles'>) {
  const {
    page,
    t,
    styles,
  } = props;
  return (
    <ScrollView contentContainerStyle={styles.content}>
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
