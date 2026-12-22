import type { TagColorKey } from './theme';

export type ViewMode = 'day' | 'week';
export type Page = 'today' | 'calendar' | 'notes' | 'tags' | 'settings' | 'profile' | 'lock' | 'privacy' | 'help' | 'language';

export interface Task {
  id: string;
  title: string;
  done: boolean;
  /** Local calendar day the task belongs to, 'YYYY-MM-DD'. */
  date: string;
  /** Local time of day 'HH:mm' (24h), or null = all-day. */
  time: string | null;
  tags: string[];
  createdAt: number;
  source?: string;
  externalId?: string;
  /** 'needs-you' (GitHub/GitLab) sorts first in day lists. */
  priority?: 'needs-you';
  /** Source link (e.g. the PR/MR), when the integration provides one. */
  url?: string;
  /** Epoch ms of last edit; 0 = untouched local seed (never pushed). */
  updatedAt: number;
}


export type AuthState = 'loading' | 'login' | 'paywall' | 'device-limit' | 'ready';

export interface User {
  id?: string;
  email?: string;
  name?: string;
  avatarUrl?: string;
  entitlement?: { lifetime?: boolean };
  lifetime?: boolean;
}

export interface ConnectedDevice {
  id: string;
  platform: string;
  name: string;
  lastSeenAt?: string;
  current?: boolean;
}


export type AuthView = 'signin' | 'create' | 'signup-code' | 'forgot' | 'forgot-sent';

export interface Note {
  id: string;
  title: string;
  body: string;
  date: string | null;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface TagDef {
  id: string;
  name: string;
  color: TagColorKey;
  createdAt: number;
  updatedAt: number;
}


export interface IntegrationDef {
  key: string;
  label: string;
  aliases: string[];
}


export interface IntegrationOptions {
  // jira
  assignedToMeOnly?: boolean;
  orderBy?: 'sla' | 'due' | 'updated';
  projectFilter?: string;
  // jira + notion
  includeDone?: boolean;
  // notion
  includeUndated?: boolean;
  // google-calendar
  rangeDays?: 1 | 7;
  // google-calendar + outlook
  includeAllDay?: boolean;
  // slack
  defaultTag?: string;
  defaultDate?: 'today' | 'tomorrow';
  // github + gitlab
  includeReviews?: boolean;
  includeChangesRequested?: boolean;
  includeCi?: boolean;
  includeAssigned?: boolean;
  // github + gitlab + confluence
  includeMentions?: boolean;
  // confluence
  includeAssignedTasks?: boolean;
  includeWatchedUpdates?: boolean;
  // outlook
  includeCalendar?: boolean;
  includeFlaggedEmails?: boolean;
}


export interface IntegrationState {
  key: string;
  label: string;
  /** Id used in API paths; the server's own id when it reports one. */
  providerId: string;
  connected: boolean;
  /** Server says the stored connection expired / must be redone. */
  needsReconnect: boolean;
  /** false = server says this provider is not configured; null = unknown. */
  configured: boolean | null;
  /** Env var names the server reports missing (not-configured providers). */
  missingEnv: string[];
  lastSyncAt?: string;
  lastError?: string;
  account?: string;
  notionDatabaseId?: string;
  notionDatabaseName?: string;
  options: IntegrationOptions;
}

export interface NotionDatabaseOption {
  id: string;
  name: string;
}


export interface SettingsState {
  wallpaper: boolean;
  widget: boolean;
  screensaver: boolean;
  morningSummary: boolean;
  reminders: boolean;
}
