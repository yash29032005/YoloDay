import {
  Image,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Button, Section } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { isLifetime } from '../utils/auth';
import { localeFor } from '../utils/date';

// Profile page.
export function ProfileScreen(props: Pick<YoloDayApp, 'setPage' | 'lang' | 'name' | 'settings' | 'nameDraft' | 'setNameDraft' | 'profileBusy' | 'devices' | 'devicesBusy' | 'devicesError' | 'user' | 'c' | 't' | 'styles' | 'logout' | 'saveName' | 'loadDevices' | 'deviceLabel' | 'isCurrentDevice' | 'disconnectDevice' | 'done'>) {
  const {
    setPage,
    lang,
    name,
    nameDraft,
    setNameDraft,
    profileBusy,
    devices,
    devicesBusy,
    devicesError,
    user,
    c,
    t,
    styles,
    logout,
    saveName,
    loadDevices,
    deviceLabel,
    isCurrentDevice,
    disconnectDevice,
  } = props;
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.settingsHeader}>
        <Pressable onPress={() => setPage('settings')} hitSlop={10} style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}>
          <Text style={styles.backArrow}>←</Text>
          <Text style={styles.settingsTitle}>{t.profile}</Text>
        </Pressable>
      </View>

      <View style={styles.integrationHero}>
        <View style={styles.avatar}>
          {user?.avatarUrl ? (
            <Image source={{ uri: user.avatarUrl }} style={styles.avatarImg} resizeMode="cover" />
          ) : (
            <Image source={require('../../assets/duck.png')} style={styles.avatarImg} resizeMode="cover" />
          )}
        </View>
        <View style={styles.profileText}>
          <Text style={styles.integrationHeroName} numberOfLines={1}>
            {name || t.yourName}
          </Text>
          <Text style={styles.integrationStatus} numberOfLines={1}>
            {user?.email ?? t.localProfile}
            {isLifetime(user) ? ` · ${t.lifetime}` : ''}
          </Text>
        </View>
      </View>

      <Section label={t.name} styles={styles}>
        <View style={styles.profileEditBlock}>
          <TextInput
            keyboardAppearance="dark"
            selectionColor={c.yellow}
            cursorColor={c.yellow}
            value={nameDraft}
            onChangeText={setNameDraft}
            placeholder={t.yourName}
            placeholderTextColor={c.faint}
            style={styles.modalInput}
            returnKeyType="done"
            onSubmitEditing={() => void saveName()}
          />
          <Button
            onPress={() => void saveName()}
            disabled={profileBusy || !nameDraft.trim() || nameDraft.trim() === name}
            style={styles.primaryBtn}
            pressedStyle={styles.pressed}
            textStyle={styles.primaryBtnText}
            label={profileBusy ? t.pleaseWait : t.save}
          />
          {user?.email ? (
            <View style={styles.profileEmailRow}>
              <Text style={styles.rowTitle}>{t.email}</Text>
              <Text style={styles.rowValue} numberOfLines={1}>{user.email}</Text>
            </View>
          ) : null}
        </View>
      </Section>

      <Section label={t.connectedDevices} styles={styles}>
        {devices === null && !devicesError ? (
          <View style={styles.row}>
            <Text style={styles.rowValue}>…</Text>
          </View>
        ) : devicesError ? (
          <View style={styles.profileEditBlock}>
            <Text style={styles.integrationStatusLine}>{devicesError}</Text>
            <Button
              onPress={() => void loadDevices()}
              style={styles.secondaryBtn}
              pressedStyle={styles.pressed}
              textStyle={styles.secondaryBtnText}
              label={t.retry}
            />
          </View>
        ) : devices && devices.length === 0 ? (
          <View style={styles.row}>
            <Text style={styles.rowValue}>{t.noDevices}</Text>
          </View>
        ) : (
          (devices ?? []).map((device, i) => {
            const current = isCurrentDevice(device);
            const seen = device.lastSeenAt
              ? new Date(device.lastSeenAt).toLocaleDateString(localeFor(lang), {
                  day: 'numeric',
                  month: 'short',
                })
              : null;
            return (
              <View
                key={device.id}
                style={[
                  styles.deviceRow,
                  i < (devices ?? []).length - 1 && styles.rowDivider,
                ]}
              >
                <View style={styles.profileText}>
                  <View style={styles.deviceNameRow}>
                    <Text style={styles.profileName} numberOfLines={1}>
                      {deviceLabel(device)}
                    </Text>
                    {current ? (
                      <View style={styles.thisDeviceBadge}>
                        <Text style={styles.thisDeviceBadgeText}>{t.thisDevice}</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={styles.profileSub} numberOfLines={1}>
                    {device.platform === 'desktop' ? t.desktopDevice : t.mobileDevice}
                    {seen ? ` · ${t.lastSeen.replace('{date}', seen)}` : ''}
                  </Text>
                </View>
                <Pressable
                  onPress={() => disconnectDevice(device)}
                  disabled={devicesBusy !== null}
                  hitSlop={6}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.disconnectDevice}: ${deviceLabel(device)}`}
                  style={({ pressed }) => [
                    styles.smallBtn,
                    (pressed || devicesBusy !== null) && styles.pressed,
                  ]}
                >
                  <Text style={styles.deleteBtnText}>
                    {devicesBusy === device.id ? '…' : t.disconnectDevice}
                  </Text>
                </Pressable>
              </View>
            );
          })
        )}
      </Section>

      <Button
        onPress={() => void logout()}
        style={styles.secondaryBtn}
        pressedStyle={styles.pressed}
        textStyle={styles.secondaryBtnText}
        label={t.logout}
      />
    </ScrollView>
  );
}
