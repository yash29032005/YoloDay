import type { IntegrationDef, IntegrationOptions, IntegrationState } from '../types';

export const INTEGRATION_DEFS: IntegrationDef[] = [
  { key: 'google-calendar', label: 'Google Calendar', aliases: ['googlecalendar', 'google', 'gcal'] },
  { key: 'jira', label: 'Jira', aliases: ['jira', 'atlassianjira'] },
  { key: 'slack', label: 'Slack', aliases: ['slack'] },
  { key: 'confluence', label: 'Confluence', aliases: ['confluence', 'atlassianconfluence'] },
  { key: 'notion', label: 'Notion', aliases: ['notion'] },
  { key: 'github', label: 'GitHub', aliases: ['github'] },
  { key: 'gitlab', label: 'GitLab', aliases: ['gitlab'] },
  { key: 'outlook', label: 'Outlook', aliases: ['outlook', 'microsoftoutlook', 'microsoft'] },
];


/** Providers whose items sync; Slack adds tasks via /yoloday instead. */
export const SYNCABLE_INTEGRATIONS = new Set([
  'google-calendar', 'jira', 'notion', 'confluence', 'github', 'gitlab', 'outlook',
]);

export function defaultIntegrationOptions(key: string): IntegrationOptions {
  switch (key) {
    case 'jira':
      return { assignedToMeOnly: true, orderBy: 'sla', includeDone: false, projectFilter: '' };
    case 'notion':
      return { includeUndated: false, includeDone: false };
    case 'google-calendar':
      return { rangeDays: 1, includeAllDay: true };
    case 'slack':
      return { defaultTag: 'slack', defaultDate: 'today' };
    case 'github':
    case 'gitlab':
      return {
        includeReviews: true,
        includeChangesRequested: true,
        includeCi: true,
        includeAssigned: true,
        includeMentions: true,
      };
    case 'confluence':
      return {
        includeAssignedTasks: true,
        includeMentions: true,
        includeWatchedUpdates: true,
      };
    case 'outlook':
      return {
        includeCalendar: true,
        includeFlaggedEmails: true,
        includeAllDay: true,
      };
    default:
      return {};
  }
}

/** Validate a server options object over the defaults; junk is dropped. */
export function normalizeIntegrationOptions(key: string, raw: unknown): IntegrationOptions {
  const options = defaultIntegrationOptions(key);
  if (!raw || typeof raw !== 'object') return options;
  const obj = raw as Record<string, unknown>;
  if (key === 'jira') {
    if (typeof obj.assignedToMeOnly === 'boolean') options.assignedToMeOnly = obj.assignedToMeOnly;
    if (obj.orderBy === 'sla' || obj.orderBy === 'due' || obj.orderBy === 'updated') {
      options.orderBy = obj.orderBy;
    }
    if (typeof obj.includeDone === 'boolean') options.includeDone = obj.includeDone;
    if (typeof obj.projectFilter === 'string') options.projectFilter = obj.projectFilter;
  } else if (key === 'notion') {
    if (typeof obj.includeUndated === 'boolean') options.includeUndated = obj.includeUndated;
    if (typeof obj.includeDone === 'boolean') options.includeDone = obj.includeDone;
  } else if (key === 'google-calendar') {
    if (obj.rangeDays === 1 || obj.rangeDays === 7) options.rangeDays = obj.rangeDays;
    if (typeof obj.includeAllDay === 'boolean') options.includeAllDay = obj.includeAllDay;
  } else if (key === 'slack') {
    if (typeof obj.defaultTag === 'string') options.defaultTag = obj.defaultTag;
    if (obj.defaultDate === 'today' || obj.defaultDate === 'tomorrow') {
      options.defaultDate = obj.defaultDate;
    }
  } else if (key === 'github' || key === 'gitlab') {
    if (typeof obj.includeReviews === 'boolean') options.includeReviews = obj.includeReviews;
    if (typeof obj.includeChangesRequested === 'boolean') {
      options.includeChangesRequested = obj.includeChangesRequested;
    }
    if (typeof obj.includeCi === 'boolean') options.includeCi = obj.includeCi;
    if (typeof obj.includeAssigned === 'boolean') options.includeAssigned = obj.includeAssigned;
    if (typeof obj.includeMentions === 'boolean') options.includeMentions = obj.includeMentions;
  } else if (key === 'confluence') {
    if (typeof obj.includeAssignedTasks === 'boolean') {
      options.includeAssignedTasks = obj.includeAssignedTasks;
    }
    if (typeof obj.includeMentions === 'boolean') options.includeMentions = obj.includeMentions;
    if (typeof obj.includeWatchedUpdates === 'boolean') {
      options.includeWatchedUpdates = obj.includeWatchedUpdates;
    }
  } else if (key === 'outlook') {
    if (typeof obj.includeCalendar === 'boolean') options.includeCalendar = obj.includeCalendar;
    if (typeof obj.includeFlaggedEmails === 'boolean') {
      options.includeFlaggedEmails = obj.includeFlaggedEmails;
    }
    if (typeof obj.includeAllDay === 'boolean') options.includeAllDay = obj.includeAllDay;
  }
  return options;
}

export function defaultIntegrations(): IntegrationState[] {
  return INTEGRATION_DEFS.map((def) => ({
    key: def.key,
    label: def.label,
    providerId: def.key,
    connected: false,
    needsReconnect: false,
    configured: null,
    missingEnv: [],
    options: defaultIntegrationOptions(def.key),
  }));
}

export function providerKeyFor(rawId: string): string | null {
  const normalized = rawId.toLowerCase().replace(/[^a-z0-9]/g, '');
  const def = INTEGRATION_DEFS.find(
    (d) => d.key.replace(/[^a-z0-9]/g, '') === normalized || d.aliases.includes(normalized),
  );
  return def ? def.key : null;
}

/** Merge a GET /api/integrations payload into the known provider list. */
export function mergeIntegrations(
  current: IntegrationState[],
  data: unknown,
): IntegrationState[] {
  let entries: unknown[] = [];
  if (Array.isArray(data)) entries = data;
  else if (data && typeof data === 'object') {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj.integrations)) entries = obj.integrations;
    else if (Array.isArray(obj.providers)) entries = obj.providers;
    else if (obj.integration && typeof obj.integration === 'object') {
      entries = [obj.integration];
    }
    else {
      entries = Object.entries(obj)
        .filter(([, value]) => value && typeof value === 'object')
        .map(([key, value]) => ({ provider: key, ...(value as Record<string, unknown>) }));
    }
  }
  const byKey = new Map(current.map((item) => [item.key, { ...item }]));
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const rawId = [obj.provider, obj.id, obj.key, obj.name, obj.type].find(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    if (!rawId) continue;
    const key = providerKeyFor(rawId);
    if (!key) continue;
    const item = byKey.get(key);
    if (!item) continue;
    item.providerId = rawId;
    const status = typeof obj.status === 'string' ? obj.status.toLowerCase() : '';
    if (typeof obj.connected === 'boolean') item.connected = obj.connected;
    else if (status) item.connected = status === 'connected' || status === 'active';
    item.needsReconnect =
      obj.needsReconnect === true ||
      obj.needs_reconnect === true ||
      status === 'needs_reconnect' ||
      status === 'needs-reconnect' ||
      status === 'reconnect_required' ||
      status === 'expired';
    // Missing-env names, however the server spells the field.
    const missingRaw = [obj.missingEnv, obj.missingEnvVars, obj.missing, obj.missing_env].find(
      (value) => Array.isArray(value) || typeof value === 'string',
    );
    item.missingEnv = (Array.isArray(missingRaw)
      ? missingRaw.filter((value): value is string => typeof value === 'string' && value.length > 0)
      : typeof missingRaw === 'string'
        ? missingRaw.split(',').map((value) => value.trim()).filter(Boolean)
        : []
    ).slice(0, 8);
    if (typeof obj.configured === 'boolean') item.configured = obj.configured;
    else if (
      status === 'not_configured' ||
      status === 'not-configured' ||
      status === 'unconfigured' ||
      item.missingEnv.length > 0
    ) {
      item.configured = false;
    } else {
      // The server listed this provider with no not-configured signal.
      item.configured = true;
    }
    const lastSync = [obj.lastSyncAt, obj.lastSyncedAt, obj.last_sync_at].find(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    if (lastSync) item.lastSyncAt = lastSync;
    const lastError = [obj.lastError, obj.lastSyncError, obj.syncError, obj.errorMessage].find(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    item.lastError = lastError;
    const account = [obj.accountLabel, obj.accountEmail, obj.email, obj.account, obj.accountName].find(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    if (account) item.account = account;
    if (typeof obj.notionDatabaseId === 'string') item.notionDatabaseId = obj.notionDatabaseId;
    if (typeof obj.notionDatabaseName === 'string') item.notionDatabaseName = obj.notionDatabaseName;
    // Options are server-defaulted; an older server omits them, in which
    // case the current (default or last-saved) values stand.
    if (obj.options && typeof obj.options === 'object') {
      item.options = normalizeIntegrationOptions(key, obj.options);
    }
  }
  return INTEGRATION_DEFS.map((def) => byKey.get(def.key) ?? current.find((i) => i.key === def.key)!);
}
