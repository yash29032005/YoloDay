import { normalizeTagName } from '../models/tags';

/**
 * Per-user integration options (Settings toggles), stored per user+provider
 * separately from the connection record: settable before connecting, kept on
 * disconnect. Defaults/normalization below; status objects carry options
 * fully defaulted.
 */

export interface JiraIntegrationOptions {
  assignedToMeOnly: boolean;
  orderBy: 'sla' | 'due' | 'updated';
  includeDone: boolean;
  /** Comma-separated project keys, e.g. "ABC, DEF". Sanitized to
   * [A-Za-z0-9_-] keys when the JQL is built (integrations.ts). */
  projectFilter: string;
}

export interface NotionIntegrationOptions {
  includeUndated: boolean;
  includeDone: boolean;
}

export interface GoogleCalendarIntegrationOptions {
  /** 1 = today only; 7 = today + the next 6 days (7 days total). */
  rangeDays: 1 | 7;
  includeAllDay: boolean;
}

export interface DevIntegrationOptions {
  includeReviews: boolean;
  includeChangesRequested: boolean;
  includeCi: boolean;
  includeAssigned: boolean;
  includeMentions: boolean;
}

export interface ConfluenceIntegrationOptions {
  includeAssignedTasks: boolean;
  includeMentions: boolean;
  includeWatchedUpdates: boolean;
}

export interface OutlookIntegrationOptions {
  includeCalendar: boolean;
  includeFlaggedEmails: boolean;
  includeAllDay: boolean;
}

export interface SlackIntegrationOptions {
  /** Tag applied to /yoloday tasks (replaces the plain 'slack'
   * tag; explicit #tags in the command are added on top). */
  defaultTag: string;
  /** Date for /yoloday tasks with no explicit today/tomorrow word. */
  defaultDate: 'today' | 'tomorrow';
}

export type IntegrationOptions =
  | JiraIntegrationOptions
  | NotionIntegrationOptions
  | GoogleCalendarIntegrationOptions
  | SlackIntegrationOptions
  | DevIntegrationOptions
  | ConfluenceIntegrationOptions
  | OutlookIntegrationOptions
  | Record<string, never>;

export const PROJECT_FILTER_MAX = 200;

/** Fully-defaulted options for a provider id ({} when it has none). */
export function defaultIntegrationOptions(provider: string): IntegrationOptions {
  switch (provider) {
    case 'jira':
      return {
        assignedToMeOnly: true,
        orderBy: 'sla',
        includeDone: false,
        projectFilter: '',
      };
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

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

/** Trimmed, length-capped project filter; '' when unusable. */
export function normalizeProjectFilter(value: unknown): string {
  return typeof value === 'string'
    ? value.trim().slice(0, PROJECT_FILTER_MAX)
    : '';
}

/** Normalized Slack default tag; empty/unusable falls back to 'slack'. */
export function normalizeDefaultTag(value: unknown): string {
  return normalizeTagName(value) || 'slack';
}

/**
 * Lenient normalization for stored data and sync paths: unknown keys
 * dropped, missing/bad values fall back to `base` (itself normalized over
 * the defaults).
 */
export function normalizeIntegrationOptions(
  provider: string,
  raw: unknown,
  base?: unknown,
): IntegrationOptions {
  const defaults = defaultIntegrationOptions(provider) as Record<string, unknown>;
  const baseObj = isPlainObject(base) ? base : {};
  const rawObj = isPlainObject(raw) ? raw : {};
  // Effective fallback per key: base value when valid, else default.
  const fallback = (key: string) =>
    normalizeValue(provider, key, baseObj[key], defaults[key]);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(defaults)) {
    out[key] = key in rawObj
      ? normalizeValue(provider, key, rawObj[key], fallback(key))
      : fallback(key);
  }
  return out as IntegrationOptions;
}

/** One value, coerced; `fallback` when the value is unusable. */
function normalizeValue(
  provider: string,
  key: string,
  value: unknown,
  fallback: unknown,
): unknown {
  if ((BOOLEAN_KEYS[provider] ?? []).includes(key)) {
    return boolOr(value, fallback as boolean);
  }
  switch (`${provider}.${key}`) {
    case 'jira.orderBy': {
      const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
      return v === 'sla' || v === 'due' || v === 'updated' ? v : fallback;
    }
    case 'jira.projectFilter':
      return typeof value === 'string' ? normalizeProjectFilter(value) : fallback;
    case 'google-calendar.rangeDays': {
      const n = typeof value === 'string' ? Number(value.trim()) : value;
      return n === 1 || n === 7 ? n : fallback;
    }
    case 'slack.defaultTag':
      return typeof value === 'string' ? normalizeDefaultTag(value) : fallback;
    case 'slack.defaultDate': {
      const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
      return v === 'today' || v === 'tomorrow' ? v : fallback;
    }
    default:
      return fallback;
  }
}

const BOOLEAN_KEYS: Record<string, string[]> = {
  jira: ['assignedToMeOnly', 'includeDone'],
  notion: ['includeUndated', 'includeDone'],
  'google-calendar': ['includeAllDay'],
  github: ['includeReviews', 'includeChangesRequested', 'includeCi', 'includeAssigned', 'includeMentions'],
  gitlab: ['includeReviews', 'includeChangesRequested', 'includeCi', 'includeAssigned', 'includeMentions'],
  confluence: ['includeAssignedTasks', 'includeMentions', 'includeWatchedUpdates'],
  outlook: ['includeCalendar', 'includeFlaggedEmails', 'includeAllDay'],
};

/**
 * Strict validation for PUT: `partial` is merged over `current` (the stored,
 * already-normalized options).
 */
export function validateIntegrationOptions(
  provider: string,
  partial: unknown,
  current: unknown,
): { options: IntegrationOptions; error: null } | { options: null; error: string } {
  if (!isPlainObject(partial)) {
    return { options: null, error: 'options must be an object.' };
  }
  const defaults = defaultIntegrationOptions(provider) as Record<string, unknown>;
  for (const [key, value] of Object.entries(partial)) {
    if (!(key in defaults)) continue; // unknown keys dropped
    if ((BOOLEAN_KEYS[provider] ?? []).includes(key)) {
      if (typeof value !== 'boolean') {
        return { options: null, error: `options.${key} must be a boolean.` };
      }
      continue;
    }
    switch (`${provider}.${key}`) {
      case 'jira.orderBy': {
        const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
        if (v !== 'sla' && v !== 'due' && v !== 'updated') {
          return {
            options: null,
            error: "options.orderBy must be one of 'sla', 'due', 'updated'.",
          };
        }
        break;
      }
      case 'jira.projectFilter':
      case 'slack.defaultTag':
        if (typeof value !== 'string') {
          return { options: null, error: `options.${key} must be a string.` };
        }
        break;
      case 'google-calendar.rangeDays': {
        const n = typeof value === 'string' ? Number(value.trim()) : value;
        if (n !== 1 && n !== 7) {
          return { options: null, error: 'options.rangeDays must be 1 or 7.' };
        }
        break;
      }
      case 'slack.defaultDate': {
        const v = typeof value === 'string' ? value.trim().toLowerCase() : '';
        if (v !== 'today' && v !== 'tomorrow') {
          return {
            options: null,
            error: "options.defaultDate must be 'today' or 'tomorrow'.",
          };
        }
        break;
      }
      default:
        break;
    }
  }
  return {
    options: normalizeIntegrationOptions(provider, partial, current),
    error: null,
  };
}

/** Shape of one persisted options record (see store.ts). */
export interface IntegrationOptionsRecordLike {
  userId: string;
  provider: string;
  options: unknown;
}

/** Stored options for user+provider, fully defaulted. Pure. */
export function optionsForUser(
  records: IntegrationOptionsRecordLike[],
  userId: string,
  provider: string,
): IntegrationOptions {
  const record = records.find((r) => r.userId === userId && r.provider === provider);
  return normalizeIntegrationOptions(provider, record?.options);
}
