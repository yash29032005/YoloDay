import { Pressable, Text, View } from 'react-native';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import type { IntegrationState } from '../types';
import { localeFor } from '../utils/date';
import { IntegrationBrandIcon } from './IntegrationBrandIcon';

const SYNCABLE = new Set([
  'google-calendar', 'jira', 'notion', 'confluence', 'github', 'gitlab', 'outlook',
]);

// One integration row: status, last sync / error, clear primary action.
// Tapping the row opens detail (options, disconnect).
export function IntegrationCard(
  props: Pick<
    YoloDayApp,
    | 'styles' | 't' | 'lang' | 'openIntegrationDetail' | 'integrationStatusOf'
    | 'connectIntegration' | 'syncIntegration' | 'integrationsBusy'
  > & { item: IntegrationState; index?: number },
) {
  const {
    styles, t, lang, openIntegrationDetail, integrationStatusOf,
    connectIntegration, syncIntegration, integrationsBusy, item, index,
  } = props;
  const status = integrationStatusOf(item);
  const busy = integrationsBusy !== null;
  const isBusy = integrationsBusy === item.key || integrationsBusy === item.providerId;

  const lastSync = item.lastSyncAt
    ? t.lastSynced.replace(
        '{date}',
        new Date(item.lastSyncAt).toLocaleString(localeFor(lang), {
          day: 'numeric',
          month: 'short',
          hour: 'numeric',
          minute: '2-digit',
        }),
      )
    : item.connected
      ? t.neverSynced
      : null;

  const action = status.comingSoon
    ? { label: t.comingSoon, onPress: undefined, disabled: true }
    : item.needsReconnect
      ? { label: t.reconnect, onPress: () => void connectIntegration(item), disabled: busy }
      : item.connected && SYNCABLE.has(item.key)
        ? { label: t.syncNow, onPress: () => void syncIntegration(item), disabled: busy }
        : !item.connected && !status.notConfigured
          ? { label: t.connect, onPress: () => void connectIntegration(item), disabled: busy }
          : null;

  return (
    <Pressable
      onPress={() => openIntegrationDetail(item)}
      accessibilityRole="button"
      accessibilityLabel={`${item.label}, ${status.label}${lastSync ? `, ${lastSync}` : ''}`}
      style={({ pressed }) => [
        styles.integrationRow,
        (index ?? 0) > 0 && styles.taskDivider,
        pressed && styles.rowPressed,
      ]}
    >
      <IntegrationBrandIcon providerKey={item.key} size={36} />
      <View style={styles.integrationRowBody}>
        <Text style={styles.integrationRowTitle} numberOfLines={1}>
          {item.label}
        </Text>
        <View style={styles.integrationStatusRow}>
          <View style={[styles.statusDot, status.dotStyle]} />
          <Text style={styles.integrationRowSub} numberOfLines={1}>
            {status.label}
            {item.account && (item.connected || item.needsReconnect)
              ? ` · ${item.account}`
              : ''}
          </Text>
        </View>
        {item.lastError ? (
          <Text style={styles.integrationRowError} numberOfLines={2}>
            {t.syncError}: {item.lastError}
          </Text>
        ) : lastSync ? (
          <Text style={styles.integrationRowSub} numberOfLines={1}>
            {lastSync}
          </Text>
        ) : null}
      </View>
      {action ? (
        <Pressable
          onPress={action.onPress}
          disabled={action.disabled}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`${action.label}: ${item.label}`}
          accessibilityState={{ disabled: action.disabled, busy: isBusy }}
          style={({ pressed }) => [
            styles.smallBtn,
            !action.disabled && styles.smallBtnPrimary,
            (pressed || action.disabled) && styles.pressed,
          ]}
        >
          <Text style={action.disabled ? styles.smallBtnText : styles.smallBtnPrimaryText}>
            {isBusy ? '…' : action.label}
          </Text>
        </Pressable>
      ) : null}
      <Text style={styles.chevron}>›</Text>
    </Pressable>
  );
}
