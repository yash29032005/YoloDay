import type { Dispatch, SetStateAction } from 'react';
import type { Integration, User, WebhookStatus } from '../api';
import { InfoTip } from '../components/InfoTip';
import { INTEGRATION_DEFS, IntegrationMark } from '../components/IntegrationMark';
import { Toggle } from '../components/Toggle';
import { ChevronIcon } from '../components/icons';
import { PRICE } from '../constants';
import {
  SCREENSAVER_DELAY_OPTIONS, type ScreensaverDelayMinutes,
  type loadScreensaverOverlayPrefs,
} from '../screensaver';
import type { IntegrationState } from '../types';

type OverlayPrefs = ReturnType<typeof loadScreensaverOverlayPrefs>;

export function SettingsView({ user, initials, syncStatus, integrations,
  integrationsError, webhook, webhookUrl, webhookBusy, webhookOpen,
  webhookDetailsOpen, webhookSummary, webhookLastUsed, webhookCurl,
  wallpaperOn, wallpaperBusy, overlayPrefs, idleSource, lockSettingsBusy,
  openProfile, loadIntegrations, integrationState, integrationStatusText,
  setSelectedIntegration, setWebhookOpen, setWebhookDetailsOpen, setWebhookConfirm,
  copyText, createWebhook, toggleWallpaper, applyWallpaper, updateOverlayPrefs,
  previewOverlay, openSystemLockSettings }: {
  user: User | null;
  initials: string;
  syncStatus: string;
  integrations: Integration[] | null;
  integrationsError: string;
  webhook: WebhookStatus | null;
  webhookUrl: string;
  webhookBusy: string;
  webhookOpen: boolean;
  webhookDetailsOpen: boolean;
  webhookSummary: string;
  webhookLastUsed: string | null;
  webhookCurl: string;
  wallpaperOn: boolean;
  wallpaperBusy: boolean;
  overlayPrefs: OverlayPrefs;
  idleSource: 'system' | 'app' | null;
  lockSettingsBusy: boolean;
  openProfile: () => void;
  loadIntegrations: () => Promise<void>;
  integrationState: (provider: string, entry?: Integration) => IntegrationState;
  integrationStatusText: (state: IntegrationState, entry?: Integration) => string;
  setSelectedIntegration: Dispatch<SetStateAction<string | null>>;
  setWebhookOpen: Dispatch<SetStateAction<boolean>>;
  setWebhookDetailsOpen: Dispatch<SetStateAction<boolean>>;
  setWebhookConfirm: Dispatch<SetStateAction<'rotate' | 'revoke' | null>>;
  copyText: (text: string, label: string) => Promise<void>;
  createWebhook: () => Promise<void>;
  toggleWallpaper: (on: boolean) => void;
  applyWallpaper: (manual?: boolean) => Promise<void>;
  updateOverlayPrefs: (prefs: OverlayPrefs) => void;
  previewOverlay: () => void;
  openSystemLockSettings: () => Promise<void>;
}) {
  return (
    <>
      <header className="head"><h1>Settings</h1></header>

      <button type="button" className="card settings-card profile-card"
        onClick={openProfile}
        aria-label={`Profile: ${user?.name || 'Your profile'}`}>
        <span className="profile-head">
          {user?.avatarUrl
            ? <img className="avatar" src={user.avatarUrl} alt="" />
            : <span className="avatar avatar-fallback" aria-hidden="true">{initials}</span>}
          <span className="profile-meta">
            <span className="profile-card-name">{user?.name || 'Your profile'}</span>
            {user?.email && <span className="muted small">{user.email}</span>}
            <span className="muted small" title="1 phone + 1 laptop">Lifetime · {PRICE}</span>
            {syncStatus && syncStatus !== 'Synced' && (
              <span className="muted small">{syncStatus}</span>
            )}
          </span>
          <span className="integration-card-chevron" aria-hidden="true">
            <ChevronIcon />
          </span>
        </span>
      </button>

      <section className="card settings-card">
        <div className="section-head">
          <h2>Integrations</h2>
          <InfoTip text="Official OAuth only — YoloDay never sees your password." />
        </div>
        {integrationsError && (
          <p className="gate-error">
            {integrationsError}{' '}
            <button type="button" className="gate-link" onClick={() => void loadIntegrations()}>Retry</button>
          </p>
        )}
        <div className="integration-grid">
          {INTEGRATION_DEFS.map((def) => {
            const entry = integrations?.find((i) => i.provider === def.provider);
            const state = integrationState(def.provider, entry);
            const notionNeedsDatabase = def.provider === 'notion'
              && state === 'connected' && !entry?.notionDatabaseId;
            const cardStatus = notionNeedsDatabase
              ? 'Choose a database'
              : integrationStatusText(state, entry);
            const comingSoon = def.provider === 'outlook'
              && state === 'not_configured' && !entry?.connected;
            return (
              <button key={def.provider} type="button"
                className={`integration-card${comingSoon ? ' integration-card-coming-soon' : ''}`}
                onClick={() => setSelectedIntegration(def.provider)}
                aria-label={`${def.name}: ${cardStatus}`}>
                <IntegrationMark def={def} />
                <span className="integration-card-meta">
                  <span className="integration-card-name">{def.name}</span>
                  <span className="integration-card-status">
                    <span className={`status-dot-lg dot-${notionNeedsDatabase ? 'needs_reconnect' : state}`} aria-hidden="true" />
                    <span className="integration-card-status-text">
                      {cardStatus}
                    </span>
                  </span>
                </span>
                <span className="integration-card-chevron" aria-hidden="true">
                  <ChevronIcon />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="card settings-card advanced-card">
        <div className="section-head">
          <h2>Advanced</h2>
          <InfoTip text="Add tasks from other apps with one personal URL." />
        </div>
        <button type="button" className="advanced-row"
          aria-expanded={webhookOpen} aria-controls="webhook-panel"
          onClick={() => setWebhookOpen((open) => !open)}>
          <span className="advanced-row-meta">
            <span className="advanced-row-title">Webhook &amp; API</span>
            <span className="muted small">{webhookSummary}</span>
          </span>
          <span className={webhook?.enabled ? 'status-pill status-pill-on' : 'status-pill'}>
            <span className="status-dot" aria-hidden="true" />
            {webhook === null ? 'Checking' : webhook.enabled ? 'Active' : 'Off'}
          </span>
          <span className={webhookOpen ? 'chevron chevron-open' : 'chevron'}
            aria-hidden="true">
            <ChevronIcon />
          </span>
        </button>

        {webhookOpen && (
          <div className="advanced-panel" id="webhook-panel">
            {webhook?.enabled && (
              <p className="muted small">
                Token …{webhook.tokenHint ?? ''}
                {webhookLastUsed ? ` · Used ${webhookLastUsed}` : ' · Not used'}
              </p>
            )}

            {webhookUrl && (
              <div className="webhook-secret">
                <div className="webhook-secret-head">
                  <span>Webhook URL</span>
                  <button type="button" className="connect"
                    onClick={() => void copyText(webhookUrl, 'Webhook URL')}>
                    Copy URL
                  </button>
                </div>
                <code className="webhook-code">{webhookUrl}</code>
                <p className="muted small">
                  Copy now — shown once. Anyone with this URL can add tasks.
                </p>
              </div>
            )}

            <div className="webhook-actions">
              {webhook?.enabled ? (
                <>
                  <button type="button" className="connect"
                    disabled={Boolean(webhookBusy)}
                    onClick={() => setWebhookConfirm('rotate')}>
                    {webhookBusy === 'create' ? 'Rotating…' : 'Rotate token'}
                  </button>
                  <button type="button" className="btn-danger webhook-revoke"
                    disabled={Boolean(webhookBusy)}
                    onClick={() => setWebhookConfirm('revoke')}>
                    {webhookBusy === 'revoke' ? 'Revoking…' : 'Revoke'}
                  </button>
                </>
              ) : (
                <button type="button" className="add-btn webhook-create"
                  disabled={Boolean(webhookBusy) || webhook === null}
                  onClick={() => void createWebhook()}>
                  {webhookBusy === 'create' ? 'Creating…' : 'Create'}
                </button>
              )}
            </div>

            <button type="button" className="developer-toggle"
              aria-expanded={webhookDetailsOpen}
              aria-controls="webhook-developer-details"
              onClick={() => setWebhookDetailsOpen((open) => !open)}>
              Developer
              <span className={webhookDetailsOpen ? 'chevron chevron-open' : 'chevron'}
                aria-hidden="true">
                <ChevronIcon />
              </span>
            </button>

            {webhookDetailsOpen && (
              <div className="developer-details" id="webhook-developer-details">
                {webhookUrl ? (
                  <>
                    <div className="webhook-secret-head">
                      <span>Example request</span>
                      <button type="button" className="connect"
                        onClick={() => void copyText(webhookCurl, 'curl example')}>
                        Copy curl
                      </button>
                    </div>
                    <code className="webhook-code">{webhookCurl}</code>
                  </>
                ) : (
                  <p className="muted small">
                    {webhook?.enabled
                      ? 'Rotate token for a new URL + example.'
                      : 'Create webhook for URL + example.'}
                  </p>
                )}
                <dl className="webhook-presets">
                  <div>
                    <dt>Request</dt>
                    <dd>
                      POST JSON:{' '}
                      <code className="webhook-inline-code">title</code>{' '}
                      <code className="webhook-inline-code">date</code>{' '}
                      <code className="webhook-inline-code">tags</code>{' '}
                      <code className="webhook-inline-code">source</code>
                      {' '}— or plain text.
                    </dd>
                  </div>
                  <div>
                    <dt>Slack</dt>
                    <dd>
                      <code className="webhook-inline-code">/yoloday buy milk tomorrow</code>
                    </dd>
                  </div>
                  <div>
                    <dt>GitHub</dt>
                    <dd>Actions + curl example.</dd>
                  </div>
                  <div>
                    <dt>Shortcuts</dt>
                    <dd>POST plain text.</dd>
                  </div>
                </dl>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="card settings-card">
        <div className="section-head">
          <h2>Wallpaper</h2>
          <InfoTip text="Today's tasks and pinned note. Updates on change, including from your phone." />
        </div>
        <div className="toggle-row">
          <span>Auto-update</span>
          <Toggle label="Wallpaper auto-update" value={wallpaperOn}
            onChange={toggleWallpaper} />
        </div>
        <button className="connect" onClick={() => void applyWallpaper(true)} disabled={wallpaperBusy}>
          {wallpaperBusy ? 'Setting…' : 'Set now'}
        </button>
      </section>

      <section className="card settings-card">
        <div className="section-head">
          <h2>Screensaver</h2>
          <InfoTip text="Fullscreen tasks and pinned note when idle. Move mouse or press a key to dismiss." />
        </div>
        <div className="toggle-row">
          <span>Show when idle</span>
          <Toggle label="Show screensaver when idle" value={overlayPrefs.on}
            onChange={(on) => updateOverlayPrefs({ ...overlayPrefs, on })} />
        </div>
        <label className="screensaver-delay">
          <span>Idle delay</span>
          <select value={overlayPrefs.minutes}
            onChange={(e) => updateOverlayPrefs({
              ...overlayPrefs,
              minutes: Number(e.target.value) as ScreensaverDelayMinutes,
            })}>
            {SCREENSAVER_DELAY_OPTIONS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes} minute{minutes === 1 ? '' : 's'}
              </option>
            ))}
          </select>
        </label>
        <div className="screensaver-actions">
          <button className="connect" onClick={previewOverlay}>Preview</button>
          <button className="connect" onClick={() => void openSystemLockSettings()}
            disabled={lockSettingsBusy}>
            {lockSettingsBusy ? 'Opening…' : 'GNOME Screen Lock…'}
          </button>
        </div>
        <p className="muted small">{'Settings > Privacy & Security > Screen Lock > Blank Screen Delay to Never'}</p>
        {idleSource === 'app' && overlayPrefs.on && (
          <p className="muted small">
            Auto-show unavailable here. Preview works.
          </p>
        )}
      </section>

      <section className="card">
        <h2>About</h2>
        <p className="muted small">YoloDay Desktop 0.1.0</p>
      </section>
    </>
  );
}
