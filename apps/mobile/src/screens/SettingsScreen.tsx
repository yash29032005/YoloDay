import {
  Image,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { IntegrationCard } from '../components/IntegrationCard';
import { Button, InfoButton, Row, Section, Toggle } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import { isLifetime } from '../utils/auth';
import { localeFor } from '../utils/date';

// Settings page.
export function SettingsScreen(props: Pick<YoloDayApp, 'setPage' | 'lang' | 'name' | 'settings' | 'showInfo' | 'setNameDraft' | 'integrations' | 'integrationsError' | 'webhook' | 'webhookUrl' | 'webhookBusy' | 'webhookExpanded' | 'setWebhookExpanded' | 'webhookDevExpanded' | 'setWebhookDevExpanded' | 'user' | 'nativeBusy' | 't' | 'styles' | 'nativeAvailable' | 'webhookSummary' | 'webhookCurl' | 'webhookCurlExample' | 'flip' | 'toggleScreensaver' | 'applyWallpaper' | 'createWebhook' | 'confirmRotateWebhook' | 'confirmRevokeWebhook' | 'shareWebhookText' | 'today' | 'openIntegrationDetail' | 'integrationStatusOf' | 'connectIntegration' | 'syncIntegration' | 'integrationsBusy'>) {
  const {
    setPage,
    lang,
    name,
    settings,
    showInfo,
    setNameDraft,
    integrations,
    integrationsError,
    webhook,
    webhookUrl,
    webhookBusy,
    webhookExpanded,
    setWebhookExpanded,
    webhookDevExpanded,
    setWebhookDevExpanded,
    user,
    nativeBusy,
    t,
    styles,
    nativeAvailable,
    webhookSummary,
    webhookCurl,
    webhookCurlExample,
    flip,
    toggleScreensaver,
    applyWallpaper,
    createWebhook,
    confirmRotateWebhook,
    confirmRevokeWebhook,
    shareWebhookText,
  } = props;
  return (
    <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <View style={styles.settingsHeader}>
        <Text style={styles.settingsTitle}>{t.settings}</Text>
      </View>

      <Section label={t.profile} styles={styles}>
        <Pressable
          onPress={() => {
            setNameDraft(name);
            setPage('profile');
          }}
          accessibilityRole="button"
          accessibilityLabel={t.profile}
          style={({ pressed }) => [styles.profileRow, pressed && styles.rowPressed]}
        >
          <View style={styles.avatar}>
            {user?.avatarUrl ? (
              <Image source={{ uri: user.avatarUrl }} style={styles.avatarImg} resizeMode="cover" />
            ) : (
              <Image source={require('../../assets/duck.png')} style={styles.avatarImg} resizeMode="cover" />
            )}
          </View>
          <View style={styles.profileText}>
            <Text style={styles.profileName} numberOfLines={1}>
              {name || t.yourName}
            </Text>
            <Text style={styles.profileSub} numberOfLines={1}>
              {user?.email ?? t.localProfile}
              {isLifetime(user) ? ` · ${t.lifetime}` : ''}
            </Text>
          </View>
          <Text style={styles.chevron}>›</Text>
        </Pressable>
      </Section>

      <Section
        label={t.lockScreen}
        styles={styles}
        infoLabel={t.moreInfo}
        onInfo={() =>
          showInfo(t.lockScreen, `${t.lockNoteSettings}\n\n${t.widgetGuide}`)
        }
      >
        <Row styles={styles} title={t.wallpaper} right={<Toggle styles={styles} on={settings.wallpaper} onPress={() => flip('wallpaper')} />} />
        <Row styles={styles} title={t.widget} right={<Toggle styles={styles} on={settings.widget} onPress={() => flip('widget')} />} />
        <Row
          styles={styles}
          title={t.screensaver}
          infoLabel={t.moreInfo}
          onInfo={() => showInfo(t.screensaver, t.screensaverInfo)}
          right={<Toggle styles={styles} on={settings.screensaver} onPress={toggleScreensaver} />}
        />
        <Row styles={styles} title={t.previewLock} chevron onPress={() => setPage('lock')} />
        <View style={styles.nativeActions}>
          <Button
            onPress={() => void applyWallpaper('lock')}
            disabled={!nativeAvailable || nativeBusy !== null}
            style={styles.primaryBtn}
            pressedStyle={styles.pressed}
            textStyle={styles.primaryBtnText}
            label={nativeBusy === 'lock' ? t.pleaseWait : t.setLockNow}
          />
          <Button
            onPress={() => void applyWallpaper('both')}
            disabled={!nativeAvailable || nativeBusy !== null}
            style={styles.secondaryBtn}
            pressedStyle={styles.pressed}
            textStyle={styles.secondaryBtnText}
            label={nativeBusy === 'both' ? t.pleaseWait : t.setHomeLock}
          />
          {!nativeAvailable ? (
            <Text style={styles.nativeStatusError}>{t.nativeUnavailable}</Text>
          ) : null}
        </View>
      </Section>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>{t.integrationsTitle}</Text>
        {integrationsError ? (
          <View style={styles.banner} accessibilityLiveRegion="polite">
            <Text style={styles.bannerText}>{t.syncErrorBanner}</Text>
          </View>
        ) : null}
        <View style={styles.dayCard}>
          {integrations.map((item, index) => (
            <IntegrationCard key={item.key} {...props} item={item} index={index} />
          ))}
        </View>
      </View>

      <Section label={t.advanced} styles={styles}>
        <Pressable
          onPress={() => setWebhookExpanded((v) => !v)}
          accessibilityRole="button"
          accessibilityState={{ expanded: webhookExpanded }}
          accessibilityLabel={`${t.webhook}, ${webhookSummary}`}
          style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
        >
          <View style={styles.integrationText}>
            <Text style={styles.rowTitle}>{t.webhook}</Text>
            <Text style={styles.integrationStatus}>{webhookSummary}</Text>
          </View>
          {webhook?.enabled ? <View style={styles.webhookDot} /> : null}
          <InfoButton
            styles={styles}
            label={t.moreInfo}
            onPress={() => showInfo(t.webhook, t.webhookNote)}
          />
          <Text style={[styles.chevron, webhookExpanded && styles.chevronOpen]}>›</Text>
        </Pressable>
        {webhookExpanded ? (
          <View style={styles.webhookBody}>
            {webhook?.enabled && webhook.lastUsedAt ? (
              <Text style={styles.integrationStatus}>
                {t.webhookLastUsed.replace(
                  '{date}',
                  new Date(webhook.lastUsedAt).toLocaleDateString(localeFor(lang), {
                    day: 'numeric',
                    month: 'short',
                  }),
                )}
              </Text>
            ) : null}
            {webhookUrl ? (
              <>
                <Text style={styles.webhookLabel}>{t.webhookUrlLabel}</Text>
                <Text selectable style={styles.webhookCode}>{webhookUrl}</Text>
                <Text style={styles.webhookHint}>{t.webhookCopyNow}</Text>
                <View style={styles.integrationBtns}>
                  <Pressable
                    onPress={() => void shareWebhookText(webhookUrl)}
                    hitSlop={8}
                    style={({ pressed }) => [
                      styles.smallBtn,
                      styles.smallBtnPrimary,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.smallBtnPrimaryText}>{t.webhookCopyUrl}</Text>
                  </Pressable>
                </View>
              </>
            ) : null}
            <View style={styles.integrationBtns}>
              <Pressable
                hitSlop={8}
                onPress={() =>
                  webhook?.enabled ? confirmRotateWebhook() : void createWebhook()
                }
                disabled={webhookBusy || webhook === null}
                style={({ pressed }) => [
                  styles.smallBtn,
                  !webhookUrl && styles.smallBtnPrimary,
                  (pressed || webhookBusy || webhook === null) && styles.pressed,
                ]}
              >
                <Text
                  style={webhookUrl ? styles.smallBtnText : styles.smallBtnPrimaryText}
                >
                  {webhookBusy ? '…' : webhook?.enabled ? t.webhookRotate : t.webhookCreate}
                </Text>
              </Pressable>
              {webhook?.enabled ? (
                <Pressable
                  onPress={confirmRevokeWebhook}
                  hitSlop={8}
                  disabled={webhookBusy}
                  style={({ pressed }) => [
                    styles.smallBtn,
                    (pressed || webhookBusy) && styles.pressed,
                  ]}
                >
                  <Text style={styles.smallBtnText}>{t.webhookRevoke}</Text>
                </Pressable>
              ) : null}
            </View>
            <Pressable
              onPress={() => setWebhookDevExpanded((v) => !v)}
              accessibilityRole="button"
              accessibilityState={{ expanded: webhookDevExpanded }}
              style={({ pressed }) => [styles.webhookDevRow, pressed && styles.pressed]}
            >
              <Text style={styles.webhookDevText}>{t.webhookDeveloper}</Text>
              <Text style={[styles.chevron, webhookDevExpanded && styles.chevronOpen]}>
                ›
              </Text>
            </Pressable>
            {webhookDevExpanded ? (
              <View style={styles.webhookDevBody}>
                <Text style={[styles.integrationStatus, styles.webhookPresets]}>
                  {t.webhookPresets}
                </Text>
                <Text selectable style={styles.webhookCode}>{webhookCurlExample}</Text>
                {webhookCurl ? (
                  <View style={styles.integrationBtns}>
                    <Pressable
                      onPress={() => void shareWebhookText(webhookCurl)}
                      hitSlop={8}
                      style={({ pressed }) => [styles.smallBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.smallBtnText}>{t.webhookCopyCurl}</Text>
                    </Pressable>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        ) : null}
      </Section>

      <Section label={t.notifications} styles={styles}>
        <Row styles={styles} title={t.morning} right={<Toggle styles={styles} on={settings.morningSummary} onPress={() => flip('morningSummary')} />} />
        <Row styles={styles} title={t.reminders} last right={<Toggle styles={styles} on={settings.reminders} onPress={() => flip('reminders')} />} />
      </Section>

      <Section label={t.appearance} styles={styles}>
        <Row styles={styles} title={t.tags} chevron onPress={() => setPage('tags')} />
        <Row
          styles={styles}
          title={t.language}
          value={lang === 'en' ? t.english : t.hindi}
          chevron
          last
          onPress={() => setPage('language')}
        />
      </Section>

      <Section label={t.about} styles={styles}>
        <Row styles={styles} title={t.version} value="0.1.0" />
        <Row styles={styles} title={t.privacy} chevron onPress={() => setPage('privacy')} />
        <Row styles={styles} title={t.help} chevron last onPress={() => setPage('help')} />
      </Section>
    </ScrollView>
  );
}
