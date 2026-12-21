import type { Dispatch, SetStateAction } from 'react';
import { storage, type Device, type User } from '../api';
import { InfoTip } from '../components/InfoTip';
import { ChevronIcon } from '../components/icons';
import { PRICE } from '../constants';

export function ProfileView({ user, initials, profileName, profileAvatar, profileBusy,
  devices, devicesError, deviceBusy, syncStatus, setProfileName, setProfileAvatar,
  setProfileOpen, setDisconnectDeviceTarget, saveProfile, loadDevices, logout }: {
  user: User | null;
  initials: string;
  profileName: string;
  profileAvatar: string;
  profileBusy: boolean;
  devices: Device[] | null;
  devicesError: string;
  deviceBusy: string;
  syncStatus: string;
  setProfileName: Dispatch<SetStateAction<string>>;
  setProfileAvatar: Dispatch<SetStateAction<string>>;
  setProfileOpen: Dispatch<SetStateAction<boolean>>;
  setDisconnectDeviceTarget: Dispatch<SetStateAction<Device | null>>;
  saveProfile: () => Promise<void>;
  loadDevices: () => Promise<void>;
  logout: () => void;
}) {
  const ownDeviceId = storage.getDeviceId();
  const profileDirty =
    profileName.trim() !== (user?.name ?? '')
    || profileAvatar.trim() !== (user?.avatarUrl ?? '');
  const deviceLabel = (device: Device) =>
    device.platform === 'mobile'
      ? 'Mobile'
      : device.platform === 'desktop'
        ? 'Laptop'
        : device.platform || 'Device';
  const lastSeen = (device: Device) => {
    if (!device.lastSeenAt) return null;
    const at = new Date(device.lastSeenAt);
    return Number.isNaN(at.getTime())
      ? null
      : at.toLocaleString('en-IN', {
        day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
      });
  };
  return (
    <div className="integration-detail">
      <button type="button" className="back-btn"
        onClick={() => setProfileOpen(false)}>
        <span className="back-chevron" aria-hidden="true"><ChevronIcon /></span>
        Settings
      </button>
      <header className="integration-detail-head">
        {user?.avatarUrl
          ? <img className="avatar avatar-lg" src={user.avatarUrl} alt="" />
          : <span className="avatar avatar-lg avatar-fallback" aria-hidden="true">{initials}</span>}
        <div className="integration-detail-meta">
          <h1>{user?.name || 'Your profile'}</h1>
          {user?.email && <p className="muted small">{user.email}</p>}
          <p className="muted small" title="1 phone + 1 laptop">Lifetime · {PRICE}</p>
        </div>
      </header>

      <section className="card settings-card">
        <h2>Profile</h2>
        <div className="profile-form">
          <label>
            <span>Name</span>
            <input value={profileName}
              onChange={(e) => setProfileName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void saveProfile()}
              placeholder="Your name" />
          </label>
          <label>
            <span>Avatar</span>
            <input value={profileAvatar}
              onChange={(e) => setProfileAvatar(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void saveProfile()}
              placeholder="https://…" />
          </label>
          <div className="screensaver-actions">
            <button className="add-btn" onClick={() => void saveProfile()}
              disabled={profileBusy || !profileName.trim() || !profileDirty}>
              {profileBusy ? 'Saving…' : 'Save'}
            </button>
          </div>
        </div>
      </section>

      <section className="card settings-card">
        <div className="section-head">
          <h2>Devices</h2>
          <InfoTip text="Plan covers 1 phone + 1 laptop." />
        </div>
        {devicesError ? (
          <p className="gate-error">
            {devicesError}{' '}
            <button type="button" className="gate-link" onClick={() => void loadDevices()}>Retry</button>
          </p>
        ) : devices === null ? (
          <p className="muted small">Loading…</p>
        ) : devices.length === 0 ? (
          <p className="muted small">No devices.</p>
        ) : (
          <div className="device-list">
            {devices.map((device) => {
              const isOwn = device.id === ownDeviceId;
              const seen = lastSeen(device);
              return (
                <div key={device.id} className="device-row">
                  <span className="device-icon" aria-hidden="true">
                    {device.platform === 'mobile' ? (
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                        <rect x="7" y="2.5" width="10" height="19" rx="2.5" />
                        <path d="M11 18.5h2" />
                      </svg>
                    ) : (
                      <svg width="22" height="22" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
                        strokeLinejoin="round">
                        <rect x="5" y="4.5" width="14" height="10" rx="1.5" />
                        <path d="M2.5 19.5h19l-1.8-3H4.3Z" />
                      </svg>
                    )}
                  </span>
                  <span className="device-meta">
                    <span className="device-name">
                      {device.name}
                      {isOwn && <span className="device-own-pill">This device</span>}
                    </span>
                    <span className="muted small">
                      {deviceLabel(device)}{seen ? ` · Seen ${seen}` : ''}
                    </span>
                  </span>
                  <button type="button" className="btn-danger device-disconnect"
                    disabled={deviceBusy === device.id}
                    onClick={() => setDisconnectDeviceTarget(device)}>
                    {deviceBusy === device.id ? 'Disconnecting…' : 'Disconnect'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className="card settings-card">
        <h2>Account</h2>
        {syncStatus && syncStatus !== 'Synced' && (
          <p className="muted small">{syncStatus}</p>
        )}
        <button className="connect" onClick={logout}>Log out</button>
      </section>
    </div>
  );
}
