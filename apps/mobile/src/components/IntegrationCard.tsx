import {
  Pressable,
  Text,
  View,
} from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import type { IntegrationState } from '../types';
import { IntegrationBrandIcon } from './IntegrationBrandIcon';

// One integration tile in the Settings grid.
export function IntegrationCard(props: Pick<YoloDayApp, 'styles' | 'openIntegrationDetail' | 'integrationStatusOf'> & { item: IntegrationState }) {
  const {
    styles,
    openIntegrationDetail,
    integrationStatusOf,
  } = props;
  const { item } = props;
    const status = integrationStatusOf(item);
    return (
      <Pressable
        onPress={() => openIntegrationDetail(item)}
        accessibilityRole="button"
        accessibilityLabel={`${item.label}, ${status.label}`}
        style={({ pressed }) => [styles.integrationCard, status.comingSoon && styles.integrationCardComingSoon, pressed && styles.cardPressed]}
      >
        <View style={styles.integrationCardTop}>
          <IntegrationBrandIcon providerKey={item.key} size={36} />
          <Text style={styles.chevron}>›</Text>
        </View>
        <Text style={styles.integrationCardName} numberOfLines={2}>
          {item.label}
        </Text>
        <View style={styles.integrationStatusRow}>
          <View style={[styles.statusDot, status.dotStyle]} />
          <Text style={styles.integrationCardStatus} numberOfLines={1}>
            {status.label}
          </Text>
        </View>
      </Pressable>
    );
}
