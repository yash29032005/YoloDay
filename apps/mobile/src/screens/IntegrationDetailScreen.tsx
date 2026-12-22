import {
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { IntegrationBrandIcon } from '../components/IntegrationBrandIcon';
import { Button, Chip, InfoButton, Section, Toggle } from '../components/primitives';
import type { YoloDayApp } from '../hooks/useYoloDayApp';
import type { IntegrationOptions, IntegrationState } from '../types';
import { localeFor } from '../utils/date';
import { SYNCABLE_INTEGRATIONS, defaultIntegrationOptions } from '../utils/integrations';
import { normalizeTagName } from '../utils/tasks';

function IntegrationOptionsSection(props: Pick<YoloDayApp, 'showInfo' | 'optionsBusy' | 'jiraProjectFilterDraft' | 'setJiraProjectFilterDraft' | 'slackDefaultTagDraft' | 'setSlackDefaultTagDraft' | 'c' | 't' | 'styles' | 'saveIntegrationOptions' | 'done' | 'today'> & { item: IntegrationState }) {
  const {
    showInfo,
    optionsBusy,
    jiraProjectFilterDraft,
    setJiraProjectFilterDraft,
    slackDefaultTagDraft,
    setSlackDefaultTagDraft,
    c,
    t,
    styles,
    saveIntegrationOptions,
  } = props;
  const { item } = props;
  const renderOptionToggle = (
    label: string,
    on: boolean,
    onToggle: () => void,
    last?: boolean,
  ) => (
    <View style={[styles.integrationOptionRow, !last && styles.rowDivider]}>
      <Text style={styles.rowTitle}>{label}</Text>
      <Toggle
        styles={styles}
        on={on}
        disabled={optionsBusy !== null}
        onPress={onToggle}
      />
    </View>
  );

  const renderOptionChip = (
    key: string,
    label: string,
    selected: boolean,
    onPress: () => void,
  ) => (
    <Chip key={key} label={label} selected={selected} disabled={optionsBusy !== null} onPress={onPress} styles={styles} />
  );

    const o: IntegrationOptions = {
      ...defaultIntegrationOptions(item.key),
      ...item.options,
    };
    const save = (partial: IntegrationOptions) =>
      void saveIntegrationOptions(item, partial);
    // Default-on toggles (GitHub/GitLab/Confluence/Outlook), one shared row.
    const toggle = (
      label: string,
      field:
        | 'includeReviews' | 'includeChangesRequested' | 'includeCi'
        | 'includeAssigned' | 'includeMentions' | 'includeAssignedTasks'
        | 'includeWatchedUpdates' | 'includeCalendar' | 'includeFlaggedEmails'
        | 'includeAllDay',
      last?: boolean,
    ) => renderOptionToggle(label, o[field] ?? true, () =>
      save({ [field]: !(o[field] ?? true) }), last);
    if (item.key === 'jira') {
      const saveProjectFilter = () => {
        const normalized = [
          ...new Set(
            jiraProjectFilterDraft
              .split(',')
              .map((value) => value.trim().toUpperCase())
              .filter(Boolean),
          ),
        ].join(', ');
        setJiraProjectFilterDraft(normalized);
        save({ projectFilter: normalized });
      };
      return (
        <Section label={t.integrationOptions} styles={styles}>
          {renderOptionToggle(t.jiraAssignedToMeOnly, !!o.assignedToMeOnly, () =>
            save({ assignedToMeOnly: !o.assignedToMeOnly }),
          )}
          <View style={[styles.integrationOptionBlock, styles.rowDivider]}>
            <Text style={styles.integrationOptionLabel}>{t.jiraOrderBy}</Text>
            <View style={styles.chips}>
              {renderOptionChip('sla', t.jiraOrderSla, o.orderBy === 'sla', () =>
                save({ orderBy: 'sla' }),
              )}
              {renderOptionChip('due', t.jiraOrderDue, o.orderBy === 'due', () =>
                save({ orderBy: 'due' }),
              )}
              {renderOptionChip('updated', t.jiraOrderUpdated, o.orderBy === 'updated', () =>
                save({ orderBy: 'updated' }),
              )}
            </View>
          </View>
          {renderOptionToggle(t.includeDone, !!o.includeDone, () =>
            save({ includeDone: !o.includeDone }),
          )}
          <View style={styles.integrationOptionBlock}>
            <View style={styles.labelRow}>
              <Text style={styles.integrationOptionLabel}>{t.jiraProjectFilter}</Text>
              <InfoButton
                styles={styles}
                label={t.moreInfo}
                onPress={() => showInfo(t.jiraProjectFilter, t.jiraProjectFilterHint)}
              />
            </View>
            <TextInput
              keyboardAppearance="dark"
              selectionColor={c.yellow}
              cursorColor={c.yellow}
              value={jiraProjectFilterDraft}
              onChangeText={setJiraProjectFilterDraft}
              onBlur={saveProjectFilter}
              onSubmitEditing={saveProjectFilter}
              placeholder={t.jiraProjectFilterPlaceholder}
              placeholderTextColor={c.faint}
              autoCapitalize="characters"
              autoCorrect={false}
              returnKeyType="done"
              editable={optionsBusy === null}
              style={[styles.input, styles.integrationOptionInput]}
            />
          </View>
        </Section>
      );
    }
    if (item.key === 'notion') {
      return (
        <Section label={t.integrationOptions} styles={styles}>
          {renderOptionToggle(t.notionIncludeUndated, !!o.includeUndated, () =>
            save({ includeUndated: !o.includeUndated }),
          )}
          {renderOptionToggle(
            t.includeDone,
            !!o.includeDone,
            () => save({ includeDone: !o.includeDone }),
            true,
          )}
        </Section>
      );
    }
    if (item.key === 'google-calendar') {
      return (
        <Section label={t.integrationOptions} styles={styles}>
          <View style={[styles.integrationOptionBlock, styles.rowDivider]}>
            <Text style={styles.integrationOptionLabel}>{t.calendarRange}</Text>
            <View style={styles.chips}>
              {renderOptionChip('1', t.calendarTodayOnly, o.rangeDays === 1, () =>
                save({ rangeDays: 1 }),
              )}
              {renderOptionChip('7', t.calendarNext7Days, o.rangeDays === 7, () =>
                save({ rangeDays: 7 }),
              )}
            </View>
          </View>
          {renderOptionToggle(
            t.calendarIncludeAllDay,
            !!o.includeAllDay,
            () => save({ includeAllDay: !o.includeAllDay }),
            true,
          )}
        </Section>
      );
    }
    if (item.key === 'github' || item.key === 'gitlab') {
      return (
        <Section label={t.integrationOptions} styles={styles}>
          {toggle(t.reviews, 'includeReviews')}
          {toggle(t.changesRequested, 'includeChangesRequested')}
          {toggle(t.ciPipelines, 'includeCi')}
          {toggle(t.assigned, 'includeAssigned')}
          {toggle(t.mentions, 'includeMentions', true)}
        </Section>
      );
    }
    if (item.key === 'confluence') {
      return (
        <Section label={t.integrationOptions} styles={styles}>
          {toggle(t.assignedTasks, 'includeAssignedTasks')}
          {toggle(t.mentions, 'includeMentions')}
          {toggle(t.watchedUpdates, 'includeWatchedUpdates', true)}
        </Section>
      );
    }
    if (item.key === 'outlook') {
      // Coming soon until configured: no options to set yet.
      if (item.configured === false && !item.connected) return null;
      return (
        <Section label={t.integrationOptions} styles={styles}>
          {toggle(t.calendar, 'includeCalendar')}
          {toggle(t.flaggedEmails, 'includeFlaggedEmails')}
          {toggle(t.calendarIncludeAllDay, 'includeAllDay', true)}
        </Section>
      );
    }
    if (item.key === 'slack') {
      const saveDefaultTag = () => {
        const normalized = normalizeTagName(slackDefaultTagDraft) || 'slack';
        setSlackDefaultTagDraft(normalized);
        save({ defaultTag: normalized });
      };
      return (
        <Section label={t.integrationOptions} styles={styles}>
          <View style={[styles.integrationOptionBlock, styles.rowDivider]}>
            <Text style={styles.integrationOptionLabel}>{t.slackDefaultTag}</Text>
            <TextInput
              keyboardAppearance="dark"
              selectionColor={c.yellow}
              cursorColor={c.yellow}
              value={slackDefaultTagDraft}
              onChangeText={setSlackDefaultTagDraft}
              onBlur={saveDefaultTag}
              onSubmitEditing={saveDefaultTag}
              placeholder={t.slackDefaultTagPlaceholder}
              placeholderTextColor={c.faint}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              editable={optionsBusy === null}
              style={[styles.input, styles.integrationOptionInput]}
            />
          </View>
          <View style={styles.integrationOptionBlock}>
            <Text style={styles.integrationOptionLabel}>{t.slackDefaultDate}</Text>
            <View style={styles.chips}>
              {renderOptionChip('today', t.today, o.defaultDate === 'today', () =>
                save({ defaultDate: 'today' }),
              )}
              {renderOptionChip('tomorrow', t.tomorrow, o.defaultDate === 'tomorrow', () =>
                save({ defaultDate: 'tomorrow' }),
              )}
            </View>
          </View>
        </Section>
      );
    }
    return null;
}

// Integration detail: status, connect/sync, options.
export function IntegrationDetailScreen(props: Pick<YoloDayApp, 'lang' | 'integrationsBusy' | 'integrationsError' | 'slackLinkCode' | 'setSlackLinkCode' | 'notionDatabases' | 'setIntegrationDetailKey' | 'c' | 't' | 'styles' | 'connectIntegration' | 'linkSlack' | 'selectNotionDatabase' | 'disconnectIntegration' | 'syncIntegration' | 'integrationStatusOf' | 'showInfo' | 'optionsBusy' | 'jiraProjectFilterDraft' | 'setJiraProjectFilterDraft' | 'slackDefaultTagDraft' | 'setSlackDefaultTagDraft' | 'saveIntegrationOptions' | 'done' | 'today'> & { item: IntegrationState }) {
  const {
    lang,
    integrationsBusy,
    integrationsError,
    slackLinkCode,
    setSlackLinkCode,
    notionDatabases,
    setIntegrationDetailKey,
    c,
    t,
    styles,
    connectIntegration,
    linkSlack,
    selectNotionDatabase,
    disconnectIntegration,
    syncIntegration,
    integrationStatusOf,
  } = props;
  const { item } = props;
    const status = integrationStatusOf(item);
    const busy = integrationsBusy === item.key;
    const anyBusy = integrationsBusy !== null;
    const showConnect = !item.connected || item.needsReconnect;
    const showSync =
      item.connected && !item.needsReconnect && SYNCABLE_INTEGRATIONS.has(item.key);
    const showDisconnect = item.connected || item.needsReconnect;
    const statusLines: string[] = [];
    if ((item.connected || item.needsReconnect) && item.lastSyncAt) {
      statusLines.push(
        t.lastSynced.replace(
          '{date}',
          new Date(item.lastSyncAt).toLocaleDateString(localeFor(lang), {
            day: 'numeric',
            month: 'short',
          }),
        ),
      );
    }
    if (item.lastError) {
      statusLines.push(t.lastSyncError.replace('{error}', item.lastError));
    }
    if (status.comingSoon) {
      statusLines.push(t.outlookComingSoon);
    } else if (status.notConfigured) {
      statusLines.push(
        item.missingEnv.length > 0
          ? t.missingEnv.replace('{vars}', item.missingEnv.join(', '))
          : t.notConfigured,
      );
    }
    if (item.key === 'slack') statusLines.push(t.slackDetailNote);
    return (
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.settingsHeader}>
          <Pressable
            onPress={() => setIntegrationDetailKey(null)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t.back}
            style={({ pressed }) => [styles.backRow, pressed && styles.pressed]}
          >
            <Text style={styles.backArrow}>←</Text>
            <Text style={styles.integrationDetailBack}>{t.back}</Text>
          </Pressable>
        </View>

        <View style={styles.integrationHero}>
          <IntegrationBrandIcon providerKey={item.key} size={48} />
          <View style={styles.integrationText}>
            <Text style={styles.integrationHeroName}>{item.label}</Text>
            <View style={styles.integrationStatusRow}>
              <View style={[styles.statusDot, status.dotStyle]} />
              <Text style={[styles.integrationStatus, styles.integrationHeroStatus]} numberOfLines={1}>
                {status.label}
                {(item.connected || item.needsReconnect) && item.account
                  ? ` · ${item.account}`
                  : ''}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.integrationActions}>
          {showConnect ? (
            <Button
              onPress={() => void connectIntegration(item)}
              disabled={status.notConfigured || anyBusy}
              style={styles.primaryBtn}
              pressedStyle={styles.pressed}
              textStyle={styles.primaryBtnText}
              label={busy ? '…' : status.comingSoon ? t.comingSoon : item.needsReconnect ? t.reconnect : t.connect}
            />
          ) : null}
          {showSync ? (
            <Button
              onPress={() => void syncIntegration(item)}
              disabled={anyBusy}
              style={styles.primaryBtn}
              pressedStyle={styles.pressed}
              textStyle={styles.primaryBtnText}
              label={busy ? '…' : t.syncNow}
            />
          ) : null}
          {showDisconnect ? (
            <Button
              onPress={() => void disconnectIntegration(item)}
              disabled={anyBusy}
              style={styles.secondaryBtn}
              pressedStyle={styles.pressed}
              textStyle={styles.secondaryBtnText}
              label={t.disconnect}
            />
          ) : null}
        </View>

        {statusLines.length > 0 ? (
          <View style={styles.sectionCard}>
            <View style={styles.integrationStatusBox}>
              {statusLines.map((line, i) => (
                <Text key={i} style={styles.integrationStatusLine}>
                  {line}
                </Text>
              ))}
            </View>
          </View>
        ) : null}
        {integrationsError ? (
          <Text style={styles.integrationsError}>{integrationsError}</Text>
        ) : null}

        {item.key === 'notion' && item.connected && !item.needsReconnect ? (
          <Section label={t.notionChooseDatabase} styles={styles}>
            <View style={styles.webhookBox}>
              <Text style={styles.integrationStatus}>{t.notionChooseHint}</Text>
              {notionDatabases === null ? (
                <Text style={styles.integrationStatus}>…</Text>
              ) : notionDatabases.length === 0 ? (
                <Text style={styles.integrationStatus}>{t.notionNoDatabases}</Text>
              ) : (
                notionDatabases.map((db) => {
                  const selected = item.notionDatabaseId === db.id;
                  return (
                    <Pressable
                      key={db.id}
                      onPress={() => void selectNotionDatabase(db)}
                      disabled={anyBusy}
                      style={({ pressed }) => [
                        styles.smallBtn,
                        selected && styles.smallBtnPrimary,
                        (pressed || anyBusy) && styles.pressed,
                      ]}
                    >
                      <Text
                        style={
                          selected ? styles.smallBtnPrimaryText : styles.smallBtnText
                        }
                      >
                        {selected ? `✓ ${db.name}` : db.name}
                      </Text>
                    </Pressable>
                  );
                })
              )}
            </View>
          </Section>
        ) : null}

        {item.key === 'slack' ? (
          <View style={styles.sectionCard}>
            <View style={styles.integrationSlackLinkRow}>
              <TextInput
                keyboardAppearance="dark"
                selectionColor={c.yellow}
                cursorColor={c.yellow}
                value={slackLinkCode}
                onChangeText={(v) => setSlackLinkCode(v.toUpperCase())}
                placeholder={t.slackLinkPlaceholder}
                placeholderTextColor={c.faint}
                autoCapitalize="characters"
                style={[styles.input, styles.slackLinkInput]}
              />
              <Pressable
                onPress={() => void linkSlack()}
                disabled={!slackLinkCode.trim() || anyBusy}
                style={({ pressed }) => [
                  styles.smallBtn,
                  styles.smallBtnPrimary,
                  (pressed || !slackLinkCode.trim() || anyBusy) && styles.pressed,
                ]}
              >
                <Text style={styles.smallBtnPrimaryText}>
                  {busy ? '…' : t.slackLink}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : null}

        <IntegrationOptionsSection {...props} item={item} />
      </ScrollView>
    );
}
