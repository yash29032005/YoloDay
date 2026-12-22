import { Task } from '../models/tasks';
import {
  DevIntegrationOptions,
  normalizeIntegrationOptions,
} from './integrationOptions';
import {
  IntegrationError,
  ProviderCallOptions,
  gitlabBaseUrl,
  needsReconnectError,
  providerDataRequest,
  resolveProvider,
} from './integrations';

/**
 * GitHub + GitLab "needs you" sync: PR/MR reviews requested, changes
 * requested on my PRs/MRs, CI/pipeline failed, assigned issues, mentions.
 * Each becomes a today task tagged [github|gitlab, needs-you, <kind>],
 * priority 'needs-you', url back to the item. The imported set is
 * authoritative (integrationSync prunes the source), so resolved items
 * disappear on the next sync. Any fetch failure throws before merge —
 * a partial list never prunes real tasks.
 */

type DevProviderId = 'github' | 'gitlab';

function devTask(
  provider: DevProviderId,
  kind: string,
  externalId: string,
  title: string,
  url: string | undefined,
  today: string,
): Task {
  return {
    id: `${provider}:${externalId}`,
    title: title.slice(0, 500),
    done: false,
    date: today,
    time: null,
    tags: [provider, 'needs-you', kind],
    createdAt: Date.now(),
    source: provider,
    externalId,
    priority: 'needs-you',
    ...(url ? { url } : {}),
  };
}

function optionsFor(
  provider: DevProviderId,
  raw?: Partial<DevIntegrationOptions> | null,
): DevIntegrationOptions {
  return normalizeIntegrationOptions(provider, raw) as DevIntegrationOptions;
}

async function getJson(
  provider: DevProviderId,
  url: string,
  accessToken: string,
  opts: ProviderCallOptions,
  extraHeaders: Record<string, string> = {},
): Promise<{ status: number; data: any }> {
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
    // GitLab has a refresh token (sync retries once); GitHub OAuth App
    // tokens never expire, so a 401 means revoked -> reconnect.
    if (provider === 'github') throw needsReconnectError(def);
    throw new IntegrationError(401, 'INTEGRATION_EXPIRED', 'GitLab access expired.');
  }
  if (status < 200 || status >= 300) {
    throw new IntegrationError(
      502,
      'PROVIDER_ERROR',
      `${def.name} sync failed (${status}).`,
    );
  }
  return { status, data };
}

// --- GitHub ---

const GH_HEADERS = {
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
};

function ghRepo(item: any): string {
  const url = typeof item?.repository_url === 'string' ? item.repository_url : '';
  const match = url.match(/\/repos\/(.+)$/);
  return match ? match[1] : 'repo';
}

async function ghSearch(
  accessToken: string,
  query: string,
  opts: ProviderCallOptions,
): Promise<any[]> {
  const items: any[] = [];
  for (let page = 1; page <= 3; page++) {
    const params = new URLSearchParams({
      q: query,
      per_page: '100',
      page: String(page),
      sort: 'updated',
      order: 'desc',
    });
    const { data } = await getJson(
      'github',
      `https://api.github.com/search/issues?${params}`,
      accessToken,
      opts,
      GH_HEADERS,
    );
    const batch = Array.isArray(data.items) ? data.items : [];
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

/** Latest review state per reviewer; true when someone's latest is changes-requested. */
export function githubChangesRequested(reviews: any[]): boolean {
  const latest = new Map<string, string>();
  for (const review of reviews) {
    const user = review?.user?.login;
    const state = review?.state;
    if (typeof user === 'string' && typeof state === 'string' && state !== 'COMMENTED') {
      latest.set(user, state);
    }
  }
  return [...latest.values()].includes('CHANGES_REQUESTED');
}

export async function fetchGitHubTasks(
  accessToken: string,
  today: string,
  opts: ProviderCallOptions & {
    options?: Partial<DevIntegrationOptions> | null;
  } = {},
): Promise<Task[]> {
  const options = optionsFor('github', opts.options);
  const { data: me } = await getJson(
    'github',
    'https://api.github.com/user',
    accessToken,
    opts,
    GH_HEADERS,
  );
  const login = typeof me.login === 'string' ? me.login : '';
  if (!login) {
    throw new IntegrationError(502, 'PROVIDER_ERROR', 'GitHub sync failed (no user).');
  }
  const tasks: Task[] = [];
  const seen = new Set<string>();
  const push = (task: Task) => {
    if (!seen.has(task.externalId!)) {
      seen.add(task.externalId!);
      tasks.push(task);
    }
  };

  if (options.includeReviews) {
    for (const pr of await ghSearch(accessToken, `is:pr is:open review-requested:${login}`, opts)) {
      const ref = `${ghRepo(pr)}#${pr.number}`;
      push(devTask('github', 'review', `review:${ref}`,
        `Review PR ${ref}: ${pr.title ?? ''}`, pr.html_url, today));
    }
  }
  if (options.includeAssigned) {
    for (const issue of await ghSearch(accessToken, `is:issue is:open assignee:${login}`, opts)) {
      const ref = `${ghRepo(issue)}#${issue.number}`;
      push(devTask('github', 'assigned', `assigned:${ref}`,
        `Issue ${ref}: ${issue.title ?? ''}`, issue.html_url, today));
    }
  }
  if (options.includeMentions) {
    for (const item of await ghSearch(accessToken, `is:open mentions:${login}`, opts)) {
      const ref = `${ghRepo(item)}#${item.number}`;
      // Skip items already surfaced as review/assigned.
      if (seen.has(`review:${ref}`) || seen.has(`assigned:${ref}`)) continue;
      push(devTask('github', 'mention', `mention:${ref}`,
        `Mention ${ref}: ${item.title ?? ''}`, item.html_url, today));
    }
  }
  if (options.includeChangesRequested || options.includeCi) {
    const mine = (await ghSearch(accessToken, `is:pr is:open author:${login}`, opts)).slice(0, 30);
    for (const pr of mine) {
      const repo = ghRepo(pr);
      const ref = `${repo}#${pr.number}`;
      if (options.includeChangesRequested) {
        const { data: reviews } = await getJson(
          'github',
          `https://api.github.com/repos/${repo}/pulls/${pr.number}/reviews?per_page=100`,
          accessToken, opts, GH_HEADERS,
        );
        if (Array.isArray(reviews) && githubChangesRequested(reviews)) {
          push(devTask('github', 'changes-requested', `changes:${ref}`,
            `Changes requested ${ref}: ${pr.title ?? ''}`, pr.html_url, today));
        }
      }
      if (options.includeCi) {
        const { data: detail } = await getJson(
          'github',
          `https://api.github.com/repos/${repo}/pulls/${pr.number}`,
          accessToken, opts, GH_HEADERS,
        );
        const sha = detail?.head?.sha;
        if (typeof sha === 'string' && sha) {
          const { data: checks } = await getJson(
            'github',
            `https://api.github.com/repos/${repo}/commits/${sha}/check-runs?per_page=100`,
            accessToken, opts, GH_HEADERS,
          );
          const failed = (Array.isArray(checks.check_runs) ? checks.check_runs : [])
            .some((c: any) => c?.conclusion === 'failure' || c?.conclusion === 'timed_out');
          if (failed) {
            push(devTask('github', 'ci-failed', `ci:${ref}`,
              `CI failed ${ref}: ${pr.title ?? ''}`, pr.html_url, today));
          }
        }
      }
    }
  }
  return tasks;
}

// --- GitLab ---

async function glList(
  accessToken: string,
  path: string,
  opts: ProviderCallOptions,
): Promise<any[]> {
  const items: any[] = [];
  for (let page = 1; page <= 3; page++) {
    const sep = path.includes('?') ? '&' : '?';
    const { data } = await getJson(
      'gitlab',
      `${gitlabBaseUrl()}/api/v4${path}${sep}per_page=100&page=${page}`,
      accessToken,
      opts,
    );
    const batch = Array.isArray(data) ? data : [];
    items.push(...batch);
    if (batch.length < 100) break;
  }
  return items;
}

function glRef(item: any): string {
  const project =
    typeof item?.references?.full === 'string'
      ? item.references.full.replace(/[!#]\d+$/, '')
      : `project-${item?.project_id ?? '?'}`;
  return `${project}!${item?.iid ?? '?'}`;
}

export async function fetchGitLabTasks(
  accessToken: string,
  today: string,
  opts: ProviderCallOptions & {
    options?: Partial<DevIntegrationOptions> | null;
  } = {},
): Promise<Task[]> {
  const options = optionsFor('gitlab', opts.options);
  const { data: me } = await getJson(
    'gitlab',
    `${gitlabBaseUrl()}/api/v4/user`,
    accessToken,
    opts,
  );
  const username = typeof me.username === 'string' ? me.username : '';
  if (!username) {
    throw new IntegrationError(502, 'PROVIDER_ERROR', 'GitLab sync failed (no user).');
  }
  const tasks: Task[] = [];
  const seen = new Set<string>();
  const push = (task: Task) => {
    if (!seen.has(task.externalId!)) {
      seen.add(task.externalId!);
      tasks.push(task);
    }
  };

  if (options.includeReviews) {
    const mrs = await glList(
      accessToken,
      `/merge_requests?scope=all&state=opened&reviewer_username=${encodeURIComponent(username)}`,
      opts,
    );
    for (const mr of mrs) {
      const ref = glRef(mr);
      push(devTask('gitlab', 'review', `review:${ref}`,
        `Review MR ${ref}: ${mr.title ?? ''}`, mr.web_url, today));
    }
  }
  if (options.includeAssigned) {
    const issues = await glList(
      accessToken,
      '/issues?scope=assigned_to_me&state=opened',
      opts,
    );
    for (const issue of issues) {
      const ref = glRef(issue).replace('!', '#');
      push(devTask('gitlab', 'assigned', `assigned:${ref}`,
        `Issue ${ref}: ${issue.title ?? ''}`, issue.web_url, today));
    }
  }
  if (options.includeMentions) {
    const todos = await glList(
      accessToken,
      '/todos?state=pending&action=mentioned',
      opts,
    );
    for (const todo of todos) {
      const target = todo?.target ?? {};
      const ref = glRef({ ...target, project_id: todo?.project?.id });
      if (seen.has(`review:${ref}`)) continue;
      push(devTask('gitlab', 'mention', `mention:${todo.id}`,
        `Mention ${ref}: ${target.title ?? todo?.body ?? ''}`,
        todo?.target_url, today));
    }
  }
  if (options.includeChangesRequested || options.includeCi) {
    const mine = (
      await glList(accessToken, '/merge_requests?scope=created_by_me&state=opened', opts)
    ).slice(0, 30);
    for (const mr of mine) {
      const ref = glRef(mr);
      const base = `/projects/${mr.project_id}/merge_requests/${mr.iid}`;
      if (options.includeChangesRequested) {
        // Reviewer states endpoint (GitLab 15+); older instances 404 —
        // treat as "unknown", never fail the whole sync for it.
        try {
          const reviewers = await glList(accessToken, `${base}/reviewers`, opts);
          if (reviewers.some((r: any) => r?.state === 'changes_requested')) {
            push(devTask('gitlab', 'changes-requested', `changes:${ref}`,
              `Changes requested ${ref}: ${mr.title ?? ''}`, mr.web_url, today));
          }
        } catch (err) {
          if (err instanceof IntegrationError && err.needsReconnect) throw err;
          if (err instanceof IntegrationError && err.code === 'INTEGRATION_EXPIRED') throw err;
        }
      }
      if (options.includeCi) {
        const pipelines = await glList(accessToken, `${base}/pipelines`, opts);
        if (pipelines[0]?.status === 'failed') {
          push(devTask('gitlab', 'ci-failed', `ci:${ref}`,
            `Pipeline failed ${ref}: ${mr.title ?? ''}`, mr.web_url, today));
        }
      }
    }
  }
  return tasks;
}
