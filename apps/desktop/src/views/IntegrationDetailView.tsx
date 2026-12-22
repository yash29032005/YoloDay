import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { Integration, NotionDatabase } from '../api';
import { InfoTip } from '../components/InfoTip';
import { IntegrationMark, type IntegrationDef } from '../components/IntegrationMark';
import { ChevronIcon } from '../components/icons';
import type { IntegrationState } from '../types';

export function IntegrationDetailView({ def, integrations, integrationsError,
  integrationBusy, slackLinkCode, notionDatabases, notionDbError,
  integrationState, integrationStatusText, formatSyncTime, loadIntegrations,
  connectIntegration, syncIntegration, linkSlack, selectNotionDatabase,
  setSelectedIntegration, setDisconnectTarget, setSlackLinkCode, options }: {
  def: IntegrationDef;
  integrations: Integration[] | null;
  integrationsError: string;
  integrationBusy: string;
  slackLinkCode: string;
  notionDatabases: NotionDatabase[] | null;
  notionDbError: string;
  integrationState: (provider: string, entry?: Integration) => IntegrationState;
  integrationStatusText: (state: IntegrationState, entry?: Integration) => string;
  formatSyncTime: (iso?: string) => string | null;
  loadIntegrations: () => Promise<void>;
  connectIntegration: (provider: string) => Promise<void>;
  syncIntegration: (provider: string) => Promise<void>;
  linkSlack: () => Promise<void>;
  selectNotionDatabase: (databaseId: string) => Promise<void>;
  setSelectedIntegration: Dispatch<SetStateAction<string | null>>;
  setDisconnectTarget: Dispatch<SetStateAction<string | null>>;
  setSlackLinkCode: Dispatch<SetStateAction<string>>;
  options: ReactNode;
}) {
  const entry = integrations?.find((i) => i.provider === def.provider);
  const state = integrationState(def.provider, entry);
  const connected = state === 'connected';
  const needsReconnect = state === 'needs_reconnect';
  const notConfigured = state === 'not_configured';
  // Outlook: coming soon until the server env is configured.
  const comingSoon = def.provider === 'outlook' && notConfigured && !entry?.connected;
  const pending = state === 'pending';
  const busyHere = integrationBusy.startsWith(`${def.provider}:`);
  const lastSync = formatSyncTime(entry?.lastSyncAt);
  const lastError = entry?.lastError
    ?? (needsReconnect ? entry?.message : undefined);
  const connectLabel = comingSoon
    ? 'Coming soon'
    : pending
      ? 'Waiting for browser…'
      : integrationBusy === `${def.provider}:connect`
        ? 'Connecting…'
        : needsReconnect ? 'Reconnect' : 'Connect';
  return (
    <div className="integration-detail">
      <button type="button" className="back-btn"
        onClick={() => setSelectedIntegration(null)}>
        <span className="back-chevron" aria-hidden="true"><ChevronIcon /></span>
        Integrations
      </button>
      <header className="integration-detail-head">
        <IntegrationMark def={def} size={56} />
        <div className="integration-detail-meta">
          <h1>{def.name} <InfoTip text={def.hint} /></h1>
        </div>
      </header>

      {integrationsError && (
        <p className="gate-error">
          {integrationsError}{' '}
          <button type="button" className="gate-link" onClick={() => void loadIntegrations()}>Retry</button>
        </p>
      )}

      <section className="card settings-card">
        <dl className="integration-facts">
          <div>
            <dt>Status</dt>
            <dd>{integrationStatusText(state, entry)}</dd>
          </div>
          {entry?.account && (
            <div>
              <dt>Account</dt>
              <dd>{entry.account}</dd>
            </div>
          )}
          {def.sync && (
            <div>
              <dt>Synced</dt>
              <dd>{lastSync ?? 'Never'}</dd>
            </div>
          )}
          {def.provider === 'notion' && connected && (
            <div>
              <dt>Database</dt>
              <dd>{entry?.notionDatabaseName ?? 'Not chosen'}</dd>
            </div>
          )}
          {lastError && !notConfigured && (
            <div>
              <dt>Error</dt>
              <dd className="integration-error-text">{lastError}</dd>
            </div>
          )}
        </dl>

        {notConfigured && (
          <div className="integration-note">
            <p>{comingSoon
              ? 'Outlook is coming soon — not available to connect yet.'
              : 'Not configured on server.'}</p>
            {!comingSoon && entry?.missingEnv && entry.missingEnv.length > 0 && (
              <p className="integration-env-list">
                Missing:{' '}
                {entry.missingEnv.map((name) => (
                  <code key={name} className="webhook-inline-code">{name}</code>
                ))}
              </p>
            )}
            {!comingSoon && !entry?.missingEnv && entry?.message && <p className="muted">{entry.message}</p>}
          </div>
        )}

        {pending && (
          <p className="muted small">Finish in your browser.</p>
        )}

        <div className="integration-detail-actions">
          {!connected && (
            <button type="button" className="add-btn integration-primary"
              disabled={busyHere || pending || notConfigured || integrations === null}
              onClick={() => void connectIntegration(def.provider)}>
              {connectLabel}
            </button>
          )}
          {connected && def.sync && (
            <button type="button" className="connect" disabled={busyHere}
              onClick={() => void syncIntegration(def.provider)}>
              {integrationBusy === `${def.provider}:sync` ? 'Syncing…' : 'Sync now'}
            </button>
          )}
          {(connected || needsReconnect) && (
            <button type="button" className="btn-danger" disabled={busyHere}
              onClick={() => setDisconnectTarget(def.provider)}>
              {integrationBusy === `${def.provider}:disconnect` ? 'Disconnecting…' : 'Disconnect'}
            </button>
          )}
        </div>
      </section>

      {def.provider === 'slack' && (
        <section className="card settings-card">
          <div className="section-head">
            <h2>Slack</h2>
            <InfoTip text="Connect installs YoloDay in your workspace. Teammates get a one-time link code from /yoloday." />
          </div>
          <p className="muted small">
            <code className="webhook-inline-code">/yoloday buy milk tomorrow</code>
          </p>
          {!connected && !notConfigured && (
            <div className="integration-actions integration-link-row">
              <input
                className="gate-input slack-link-input"
                value={slackLinkCode}
                onChange={(e) => setSlackLinkCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => { if (e.key === 'Enter') void linkSlack(); }}
                placeholder="Link code"
                aria-label="Slack link code"
              />
              <button type="button" className="connect"
                disabled={busyHere || !slackLinkCode.trim()}
                onClick={() => void linkSlack()}>
                {integrationBusy === 'slack:link' ? 'Linking…' : 'Link'}
              </button>
            </div>
          )}
        </section>
      )}

      {def.provider === 'notion' && connected && (
        <section className="card settings-card">
          <div className="section-head">
            <h2>Database</h2>
            <InfoTip text="Dated pages become tasks. Choosing syncs immediately." />
          </div>
          {notionDatabases === null ? (
            <p className="muted small">Loading…</p>
          ) : notionDatabases.length === 0 ? (
            <p className="muted small">
              {notionDbError || 'No databases shared. Reconnect and select one.'}
            </p>
          ) : (
            <select
              className="gate-input notion-db-select"
              aria-label="Notion database"
              value={entry?.notionDatabaseId ?? ''}
              disabled={busyHere}
              onChange={(e) => void selectNotionDatabase(e.target.value)}
            >
              <option value="" disabled>Choose a database</option>
              {notionDatabases.map((db) => (
                <option key={db.id} value={db.id}>{db.name}</option>
              ))}
            </select>
          )}
        </section>
      )}

      {!comingSoon && options}
    </div>
  );
}
