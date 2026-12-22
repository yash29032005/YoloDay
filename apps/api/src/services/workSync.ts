import { createHash } from 'crypto';
import {
  Task,
  isDateKey,
  timeInTimezone,
  todayInTimezone,
  zonedDayRange,
} from '../models/tasks';
import {
  ConfluenceIntegrationOptions,
  OutlookIntegrationOptions,
  normalizeIntegrationOptions,
} from './integrationOptions';
import {
  IntegrationError,
  ProviderCallOptions,
  providerDataRequest,
  resolveProvider,
} from './integrations';

/**
 * Confluence + Outlook sync. Imported sets are authoritative
 * (integrationSync prunes the source), so resolved items disappear on
 * the next sync. Any fetch failure throws before merge — a partial
 * list never prunes real tasks.
 */

type WorkProviderId = 'confluence' | 'outlook';

function workTask(input: {
  provider: WorkProviderId;
  kind: string;
  externalId: string;
  title: string;
  date: string;
  time?: string | null;
  url?: string;
  needsYou?: boolean;
}): Task {
  const tags = input.needsYou
    ? [input.provider, 'needs-you', input.kind]
    : [input.provider, input.kind];
  return {
    id: `${input.provider}:${input.externalId}`,
    title: input.title.slice(0, 500),
    done: false,
    date: input.date,
    time: input.time ?? null,
    tags,
    createdAt: Date.now(),
    source: input.provider,
    externalId: input.externalId,
    ...(input.needsYou ? { priority: 'needs-you' as const } : {}),
    ...(input.url ? { url: input.url } : {}),
  };
}

async function getJson(
  provider: WorkProviderId,
  url: string,
  accessToken: string,
  opts: ProviderCallOptions,
  extraHeaders: Record<string, string> = {},
): Promise<any> {
  const def = resolveProvider(provider)!;
  const { status, data } = await providerDataRequest(
    def,
    url,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
        ...extraHeaders,
      },
    },
    opts,
  );
  if (status === 401) {
    throw new IntegrationError(
      401,
      'INTEGRATION_EXPIRED',
      `${def.name} access expired.`,
    );
  }
  if (status === 403) {
    throw new IntegrationError(
      502,
      'PROVIDER_ERROR',
      `${def.name} sync was denied (403). Disconnect and reconnect ${def.name}, ` +
        'approving all permissions — the app scopes may have changed since you connected.',
    );
  }
  if (status < 200 || status >= 300) {
    throw new IntegrationError(
      502,
      'PROVIDER_ERROR',
      `${def.name} sync failed (${status}).`,
    );
  }
  return data;
}

/** Date part of an ISO date/datetime, clamped to not precede today. */
function dueDate(raw: unknown, today: string): string {
  const date =
    typeof raw === 'string' && isDateKey(raw.slice(0, 10))
      ? raw.slice(0, 10)
      : today;
  return date < today ? today : date;
}

// --- Confluence ---

function confluenceBase(cloudId: string): string {
  return `https://api.atlassian.com/ex/confluence/${encodeURIComponent(cloudId)}/wiki`;
}

/** Plain text from a task body in storage format (XML-ish markup). */
export function confluenceTaskText(body: any): string {
  const value =
    typeof body?.storage?.value === 'string' ? body.storage.value : '';
  return value
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function confluencePageUrl(
  siteUrl: string | null | undefined,
  content: any,
): string | undefined {
  const base = siteUrl?.trim().replace(/\/+$/, '');
  if (!base || !/^https:\/\//.test(base)) return undefined;
  const webui = content?._links?.webui;
  if (typeof webui === 'string' && webui.startsWith('/')) {
    return `${base}/wiki${webui}`;
  }
  if (content?.blogPostId && !content?.pageId) {
    return `${base}/wiki/pages/viewblogpost.action?pageId=${encodeURIComponent(String(content.blogPostId))}`;
  }
  const pageId = content?.pageId ?? content?.id;
  return pageId
    ? `${base}/wiki/pages/viewpage.action?pageId=${encodeURIComponent(String(pageId))}`
    : undefined;
}

/** Cursor from a Confluence `_links.next` relative URL, else null. */
function confluenceCursor(data: any): string | null {
  const next = data?._links?.next;
  if (typeof next !== 'string') return null;
  try {
    return new URL(next, 'https://api.atlassian.com').searchParams.get('cursor');
  } catch {
    return null;
  }
}

async function confluenceAssignedTasks(
  accessToken: string,
  cloudId: string,
  today: string,
  siteUrl: string | null | undefined,
  opts: ProviderCallOptions,
): Promise<Task[]> {
  const me = await getJson(
    'confluence',
    `${confluenceBase(cloudId)}/rest/api/user/current`,
    accessToken,
    opts,
  );
  const accountId = typeof me?.accountId === 'string' ? me.accountId : '';
  if (!accountId) {
    throw new IntegrationError(
      502,
      'PROVIDER_ERROR',
      'Confluence sync failed (no current user).',
    );
  }
  const tasks: Task[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 3; page++) {
    const params = new URLSearchParams({
      status: 'incomplete',
      'assigned-to': accountId,
      'body-format': 'storage',
      limit: '100',
      ...(cursor ? { cursor } : {}),
    });
    const data = await getJson(
      'confluence',
      `${confluenceBase(cloudId)}/api/v2/tasks?${params}`,
      accessToken,
      opts,
    );
    for (const item of Array.isArray(data?.results) ? data.results : []) {
      if (!item?.id || item.status === 'complete') continue;
      // The v2 API can return a null body; fall back to a label the
      // user can still open via the page link.
      const text = confluenceTaskText(item.body);
      tasks.push(
        workTask({
          provider: 'confluence',
          kind: 'assigned',
          externalId: `task:${String(item.id)}`,
          title: text || 'Assigned Confluence task',
          date: dueDate(item.dueAt, today),
          url: confluencePageUrl(siteUrl, item),
          needsYou: true,
        }),
      );
    }
    cursor = confluenceCursor(data);
    if (!cursor) break;
  }
  return tasks;
}

async function confluenceCqlTasks(
  accessToken: string,
  cloudId: string,
  today: string,
  siteUrl: string | null | undefined,
  kind: 'mention' | 'watched',
  opts: ProviderCallOptions,
): Promise<Task[]> {
  // Recency windows keep the authoritative set bounded: old mentions
  // and stale watched pages prune themselves out.
  const cql =
    kind === 'mention'
      ? 'mention = currentUser() AND type IN (page, blogpost) ' +
        'AND lastmodified >= now("-30d") ORDER BY lastmodified DESC'
      : 'watcher = currentUser() AND type IN (page, blogpost) ' +
        'AND lastmodified >= now("-7d") ORDER BY lastmodified DESC';
  const tasks: Task[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 2; page++) {
    const params = new URLSearchParams({
      cql,
      limit: '50',
      ...(cursor ? { cursor } : {}),
    });
    const data = await getJson(
      'confluence',
      `${confluenceBase(cloudId)}/rest/api/content/search?${params}`,
      accessToken,
      opts,
    );
    for (const item of Array.isArray(data?.results) ? data.results : []) {
      if (!item?.id) continue;
      const title =
        typeof item.title === 'string' && item.title.trim()
          ? item.title.trim()
          : '(Untitled page)';
      tasks.push(
        workTask({
          provider: 'confluence',
          kind,
          externalId: `${kind}:${String(item.id)}`,
          title: kind === 'mention' ? `Mention: ${title}` : `Updated: ${title}`,
          date: today,
          url: confluencePageUrl(siteUrl, item),
          needsYou: kind === 'mention',
        }),
      );
    }
    cursor = confluenceCursor(data);
    if (!cursor) break;
  }
  return tasks;
}

/**
 * Assigned inline tasks + pages mentioning you (30d) + watched pages
 * updated in the last 7d, as today tasks (assigned tasks keep a future
 * due date). A page both mentioned and watched appears once, as the
 * mention.
 */
export async function fetchConfluenceTasks(
  accessToken: string,
  cloudId: string | null | undefined,
  today: string,
  opts: ProviderCallOptions & {
    options?: Partial<ConfluenceIntegrationOptions> | null;
    siteUrl?: string | null;
  } = {},
): Promise<Task[]> {
  if (!cloudId) {
    throw new IntegrationError(
      409,
      'INTEGRATION_INCOMPLETE',
      'Confluence connection has no site recorded. Disconnect and reconnect Confluence.',
    );
  }
  const options = normalizeIntegrationOptions(
    'confluence',
    opts.options,
  ) as ConfluenceIntegrationOptions;
  const tasks: Task[] = [];
  const seen = new Set<string>();
  const pushAll = (batch: Task[]) => {
    for (const task of batch) {
      if (!seen.has(task.externalId!)) {
        seen.add(task.externalId!);
        tasks.push(task);
      }
    }
  };
  if (options.includeAssignedTasks) {
    pushAll(
      await confluenceAssignedTasks(accessToken, cloudId, today, opts.siteUrl, opts),
    );
  }
  const mentionedPages = new Set<string>();
  if (options.includeMentions) {
    const mentions = await confluenceCqlTasks(
      accessToken, cloudId, today, opts.siteUrl, 'mention', opts,
    );
    for (const task of mentions) {
      mentionedPages.add(task.externalId!.slice('mention:'.length));
    }
    pushAll(mentions);
  }
  if (options.includeWatchedUpdates) {
    const watched = await confluenceCqlTasks(
      accessToken, cloudId, today, opts.siteUrl, 'watched', opts,
    );
    pushAll(
      watched.filter(
        (task) => !mentionedPages.has(task.externalId!.slice('watched:'.length)),
      ),
    );
  }
  return tasks;
}

// --- Outlook (Microsoft Graph) ---

/**
 * Graph ids are long and share prefixes; a stable hash keeps
 * (source, externalId) inside the task model's length caps.
 */
export function outlookExternalId(kind: 'event' | 'flagged', id: string): string {
  const hash = createHash('sha256').update(id).digest('hex').slice(0, 40);
  return `${kind}:${hash}`;
}

/** Next page URL, only when it stays on Microsoft Graph. */
function graphNextLink(data: any): string | null {
  const next = data?.['@odata.nextLink'];
  if (typeof next !== 'string') return null;
  try {
    const url = new URL(next);
    return url.protocol === 'https:' && url.hostname === 'graph.microsoft.com'
      ? next
      : null;
  } catch {
    return null;
  }
}

/**
 * One Graph event as a task. Start times are requested in UTC
 * (Prefer header) and converted to the user's timezone; all-day
 * events keep their calendar date.
 */
export function outlookEventToTask(
  event: any,
  today: string,
  timezone: string,
  opts: { includeAllDay?: boolean } = {},
): Task | null {
  if (!event?.id || event.isCancelled === true) return null;
  if (event.responseStatus?.response === 'declined') return null;
  const allDay = event.isAllDay === true;
  if (allDay && opts.includeAllDay === false) return null;
  const startRaw =
    typeof event.start?.dateTime === 'string' ? event.start.dateTime : '';
  let date = today;
  let time: string | null = null;
  if (allDay) {
    date = dueDate(startRaw, today);
  } else if (startRaw) {
    // Naive Graph dateTime + Prefer: outlook.timezone="UTC" is UTC.
    const instant = new Date(
      /(Z|[+-]\d{2}:?\d{2})$/.test(startRaw) ? startRaw : `${startRaw}Z`,
    );
    if (!Number.isNaN(instant.getTime())) {
      date = todayInTimezone(timezone, instant);
      time = timeInTimezone(timezone, instant);
      if (date < today) {
        date = today; // still-running multi-day event
        time = null;
      }
    }
  }
  const title =
    typeof event.subject === 'string' && event.subject.trim()
      ? event.subject.trim()
      : '(No title)';
  return workTask({
    provider: 'outlook',
    kind: 'calendar',
    externalId: outlookExternalId('event', String(event.id)),
    title,
    date,
    time,
    url: typeof event.webLink === 'string' ? event.webLink : undefined,
  });
}

async function outlookCalendarTasks(
  accessToken: string,
  timezone: string,
  options: OutlookIntegrationOptions,
  opts: ProviderCallOptions,
): Promise<Task[]> {
  const today = todayInTimezone(timezone);
  const { start, end } = zonedDayRange(today, timezone);
  const params = new URLSearchParams({
    startDateTime: start.toISOString(),
    endDateTime: end.toISOString(),
    $top: '100',
    $select: 'id,subject,start,end,isAllDay,isCancelled,webLink,responseStatus',
    $orderby: 'start/dateTime',
  });
  let url: string | null =
    `https://graph.microsoft.com/v1.0/me/calendarView?${params}`;
  const tasks: Task[] = [];
  for (let page = 0; page < 4 && url; page++) {
    const data = await getJson('outlook', url, accessToken, opts, {
      Prefer: 'outlook.timezone="UTC"',
    });
    for (const event of Array.isArray(data?.value) ? data.value : []) {
      const task = outlookEventToTask(event, today, timezone, {
        includeAllDay: options.includeAllDay,
      });
      if (task) tasks.push(task);
    }
    url = graphNextLink(data);
  }
  return tasks;
}

/** Flag due date: UTC instants convert to the user's day, else date part. */
function flagDueDate(due: any, today: string, timezone: string): string {
  const raw = typeof due?.dateTime === 'string' ? due.dateTime : '';
  if (raw && (due?.timeZone === 'UTC' || /(Z|[+-]\d{2}:?\d{2})$/.test(raw))) {
    const instant = new Date(/(Z|[+-]\d{2}:?\d{2})$/.test(raw) ? raw : `${raw}Z`);
    if (!Number.isNaN(instant.getTime())) {
      const date = todayInTimezone(timezone, instant);
      return date < today ? today : date;
    }
  }
  return dueDate(raw, today);
}

async function outlookFlaggedTasks(
  accessToken: string,
  today: string,
  timezone: string,
  opts: ProviderCallOptions,
): Promise<Task[]> {
  // No $orderby: Exchange rejects a flag filter combined with a sort.
  const params = new URLSearchParams({
    $filter: "flag/flagStatus eq 'flagged'",
    $select: 'id,subject,webLink,flag,isDraft',
    $top: '50',
  });
  let url: string | null =
    `https://graph.microsoft.com/v1.0/me/messages?${params}`;
  const tasks: Task[] = [];
  for (let page = 0; page < 2 && url; page++) {
    const data = await getJson('outlook', url, accessToken, opts);
    for (const message of Array.isArray(data?.value) ? data.value : []) {
      if (!message?.id || message.isDraft === true) continue;
      if (message.flag?.flagStatus !== 'flagged') continue;
      const subject =
        typeof message.subject === 'string' && message.subject.trim()
          ? message.subject.trim()
          : '(No subject)';
      tasks.push(
        workTask({
          provider: 'outlook',
          kind: 'flagged',
          externalId: outlookExternalId('flagged', String(message.id)),
          title: `Flagged: ${subject}`,
          // A flag due date in the future dates the task; otherwise
          // it stays on today until unflagged.
          date: flagDueDate(message.flag?.dueDateTime, today, timezone),
          url: typeof message.webLink === 'string' ? message.webLink : undefined,
          needsYou: true,
        }),
      );
    }
    url = graphNextLink(data);
  }
  return tasks;
}

/** Today's calendar events + flagged follow-up emails as tasks. */
export async function fetchOutlookTasks(
  accessToken: string,
  timezone: string,
  opts: ProviderCallOptions & {
    options?: Partial<OutlookIntegrationOptions> | null;
  } = {},
): Promise<Task[]> {
  const options = normalizeIntegrationOptions(
    'outlook',
    opts.options,
  ) as OutlookIntegrationOptions;
  const today = todayInTimezone(timezone);
  const tasks: Task[] = [];
  const seen = new Set<string>();
  const pushAll = (batch: Task[]) => {
    for (const task of batch) {
      if (!seen.has(task.externalId!)) {
        seen.add(task.externalId!);
        tasks.push(task);
      }
    }
  };
  if (options.includeCalendar) {
    pushAll(await outlookCalendarTasks(accessToken, timezone, options, opts));
  }
  if (options.includeFlaggedEmails) {
    pushAll(await outlookFlaggedTasks(accessToken, today, timezone, opts));
  }
  return tasks;
}
