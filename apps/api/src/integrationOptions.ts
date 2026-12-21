import { normalizeTagName } from './tags';

/**
 * Per-user integration options (Settings toggles), persisted
 * server-side per user+provider in their own collection
 * (store.ts `integrationOptions` / integration-options.json) —
 * separate from the connection record, so options can be set
 * before connecting (Slack link-code members have no integration
 * record at all) and they survive disconnect: they are a user
 * preference, not connection state.
 *
 * Contract (clients are built against this):
 *   jira:            { assignedToMeOnly: true, orderBy: 'sla'|'due'|'updated' = 'sla',
 *                      includeDone: false, projectFilter: '' }
 *   notion:          { includeUndated: false, includeDone: false }
 *   google-calendar: { rangeDays: 1|7 = 1, includeAllDay: true }
 *   slack:           { defaultTag: 'slack', defaultDate: 'today'|'tomorrow' = 'today' }
 *   confluence/github/outlook: {} (connect-only; PUT is a no-op)
 *
 * Every integration status object carries `options` fully
 * defaulted. PUT /api/integrations/:provider/options takes a
 * partial `{ options: {...} }` merged over the stored value:
 * unknown keys are dropped, a known key with a bad boolean/enum/
 * type is a 400 (never silently stored), strings are trimmed and
 * length-capped, and the Slack tag is normalized like any task
 * tag (lowercase, spaces -> '-', leading '#' stripped, max 40).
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
 * Lenient normalization for stored data and sync paths: unknown
 * keys dropped, missing/bad values fall back to `base` (itself
 * normalized over the defaults), so a record written by an older
 * or newer client can never break a sync. The PUT route uses
 * validateIntegrationOptions instead, which 400s on bad input.
 * Exported for smoke tests.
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
  switch (`${provider}.${key}`) {
    case 'jira.assignedToMeOnly':
    case 'jira.includeDone':
    case 'notion.includeUndated':
    case 'notion.includeDone':
    case 'google-calendar.includeAllDay':
      return boolOr(value, fallback as boolean);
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
};

/**
 * Strict validation for PUT: `partial` is merged over `current`
 * (the stored, already-normalized options). Unknown keys are
 * dropped; a known key with a wrong type / bad enum returns an
 * error naming the field. Enum values are case-insensitive and
 * rangeDays accepts "1"/"7" as well as numbers — sensible
 * coercion — but booleans must be real booleans and strings real
 * strings. Connect-only providers accept anything as a {} no-op.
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
