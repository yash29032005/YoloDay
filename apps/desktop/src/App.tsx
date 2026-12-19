import { useCallback, useEffect, useRef, useState } from 'react';
import duckPeek from './assets/duck-peek3.png';
import {
  ApiError,
  Provider,
  Task,
  User,
  WEB_URL,
  api,
  buildAuthorizeUrl,
  clearOAuthParamsFromUrl,
  isLifetime,
  oauthConfigured,
  parseOAuthCallback,
  storage,
  type Box,
} from './api';

type View = 'today' | 'sync' | 'settings';
type Phase = 'loading' | 'login' | 'paywall' | 'ready';

const BOXES: { id: Box; label: string }[] = [
  { id: 'now', label: 'Now' },
  { id: 'important', label: 'Important' },
  { id: 'later', label: 'Later' },
  { id: 'someday', label: 'Someday' },
];

const INTEGRATIONS = [
  { name: 'Google Calendar', group: 'Calendar', hint: 'Events into Today' },
  { name: 'Outlook Calendar', group: 'Calendar', hint: 'Events into Today' },
  { name: 'Slack', group: 'Work', hint: 'Saved messages, reminders' },
  { name: 'Microsoft Teams', group: 'Work', hint: 'Meetings, mentions' },
  { name: 'Confluence', group: 'Work', hint: 'Pages you follow' },
  { name: 'Notion', group: 'Work', hint: 'Tasks and notes' },
  { name: 'Jira', group: 'Dev', hint: 'Tickets assigned to you' },
  { name: 'GitHub', group: 'Dev', hint: 'PRs and reviews' },
];

const PRICE = '₹99';

export default function App() {
  const [phase, setPhase] = useState<Phase>('loading');
  const [user, setUser] = useState<User | null>(() => storage.getUser());
  const [token, setToken] = useState<string | null>(() => storage.getToken());
  const [view, setView] = useState<View>('today');
  const [tasks, setTasks] = useState<Task[]>(() => storage.getTasks());
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  const [box, setBox] = useState<Box>('now');
  const [syncStatus, setSyncStatus] = useState('');
  const [deviceConflict, setDeviceConflict] = useState(false);
  const [busy, setBusy] = useState(false);

  // Login form state
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [authError, setAuthError] = useState('');

  const today = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  });

  const bootstrapped = useRef(false);
  const sessionStartedFor = useRef<string | null>(null);
  const hydrated = useRef(false);
  const suppressPush = useRef(false);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;

  const logout = useCallback(() => {
    storage.clearSession();
    setToken(null);
    setUser(null);
    setDeviceConflict(false);
    hydrated.current = false;
    sessionStartedFor.current = null;
    setSyncStatus('');
    setPhase('login');
  }, []);

  const enterWithUser = useCallback((nextUser: User | null) => {
    setUser(nextUser);
    if (nextUser) storage.setUser(nextUser);
    setPhase(isLifetime(nextUser) ? 'ready' : 'paywall');
  }, []);

  const handleAuthResult = useCallback(
    async (result: { token: string; user: User | null }) => {
      storage.setSession(result.token, result.user);
      setToken(result.token);
      setNotice('');
      setAuthError('');
      let nextUser = result.user;
      // Always confirm entitlement from the server when we can.
      try {
        nextUser = (await api.me(result.token)) ?? nextUser;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          logout();
          setAuthError('Your session expired. Please log in again.');
          return;
        }
        // Offline: fall back to whatever the auth response carried.
      }
      enterWithUser(nextUser);
    },
    [enterWithUser, logout],
  );

  // --- Bootstrap: OAuth callback, then session restore ----------------------
  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;

    (async () => {
      const callback = parseOAuthCallback();
      if (callback) {
        clearOAuthParamsFromUrl();
        setBusy(true);
        try {
          await handleAuthResult(await api.exchangeOAuthCode(callback.provider, callback.code));
        } catch (err) {
          setPhase('login');
          setAuthError(
            err instanceof Error ? err.message : 'Sign-in failed. Please try again.',
          );
        } finally {
          setBusy(false);
        }
        return;
      }

      const savedToken = storage.getToken();
      if (!savedToken) {
        setPhase('login');
        return;
      }
      try {
        const me = await api.me(savedToken);
        enterWithUser(me ?? storage.getUser());
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          logout();
          return;
        }
        // Offline / server unreachable: keep the cached session usable.
        const cached = storage.getUser();
        if (cached) {
          setSyncStatus('Offline — saved on this device');
          enterWithUser(cached);
        } else {
          setPhase('login');
          setAuthError('Could not reach the server. Check your connection and log in again.');
        }
      }
    })();
  }, [enterWithUser, handleAuthResult, logout]);

  // --- Device registration + initial task pull (once per session) -----------
  useEffect(() => {
    if (phase !== 'ready' || !token) return;
    if (sessionStartedFor.current === token) return;
    sessionStartedFor.current = token;

    (async () => {
      try {
        await api.registerDevice(token);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          setDeviceConflict(true);
        } else if (err instanceof ApiError && err.status === 401) {
          logout();
          return;
        }
        // Network/other errors: don't block the app; tasks stay local.
      }

      try {
        const remote = await api.pullTasks(token);
        if (remote.length > 0) {
          suppressPush.current = true;
          setTasks(remote);
          storage.setTasks(remote);
        } else if (tasksRef.current.length > 0) {
          // First sync from this device: seed the server with local tasks.
          await api.pushTasks(token, tasksRef.current);
        }
        setSyncStatus('Synced');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          logout();
          return;
        }
        setSyncStatus('Offline — saved on this device');
      } finally {
        hydrated.current = true;
      }
    })();
  }, [phase, token, logout]);

  // --- Persist locally + debounced push -------------------------------------
  useEffect(() => {
    storage.setTasks(tasks);
    if (phase !== 'ready' || !token || !hydrated.current) return;
    if (suppressPush.current) {
      suppressPush.current = false;
      return;
    }
    if (pushTimer.current) clearTimeout(pushTimer.current);
    setSyncStatus('Saving…');
    pushTimer.current = setTimeout(async () => {
      try {
        await api.pushTasks(token, tasksRef.current);
        setSyncStatus('Synced');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          logout();
          return;
        }
        setSyncStatus('Offline — saved on this device');
      }
    }, 800);
    return () => {
      if (pushTimer.current) clearTimeout(pushTimer.current);
    };
  }, [tasks, phase, token, logout]);

  // --- Auth actions ----------------------------------------------------------
  const startOAuth = (provider: Provider) => {
    setAuthError('');
    if (!oauthConfigured(provider)) {
      setAuthError(
        `${provider === 'google' ? 'Google' : 'GitHub'} sign-in isn't configured yet ` +
          `(missing VITE_${provider.toUpperCase()}_CLIENT_ID). Use email code instead.`,
      );
      return;
    }
    window.open(buildAuthorizeUrl(provider), '_blank');
    setNotice('Finish sign-in in your browser, then come back here.');
  };

  const sendCode = async () => {
    const value = email.trim();
    if (!value) return;
    setBusy(true);
    setAuthError('');
    try {
      await api.requestEmailCode(value);
      setCodeSent(true);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not send the code.');
    } finally {
      setBusy(false);
    }
  };

  const verifyCode = async () => {
    if (!code.trim()) return;
    setBusy(true);
    setAuthError('');
    try {
      await handleAuthResult(await api.verifyEmailCode(email.trim(), code.trim()));
      setCode('');
      setCodeSent(false);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'That code did not work.');
    } finally {
      setBusy(false);
    }
  };

  const refreshEntitlement = async () => {
    if (!token) return;
    setBusy(true);
    setAuthError('');
    try {
      const me = await api.me(token);
      if (me && isLifetime(me)) {
        sessionStartedFor.current = null; // allow device + sync to start
        enterWithUser(me);
      } else {
        if (me) {
          setUser(me);
          storage.setUser(me);
        }
        setAuthError(`No ${PRICE} lifetime plan on this account yet. If you just paid, wait a moment and refresh again.`);
      }
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else setAuthError(err instanceof Error ? err.message : 'Could not refresh. Try again.');
    } finally {
      setBusy(false);
    }
  };

  const replaceDevice = async () => {
    if (!token) return;
    setBusy(true);
    try {
      await api.registerDevice(token, true);
      setDeviceConflict(false);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) logout();
      else setNotice(err instanceof Error ? err.message : 'Could not replace the device.');
    } finally {
      setBusy(false);
    }
  };

  // --- Tasks -----------------------------------------------------------------
  const done = tasks.filter((t) => t.done).length;

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    setTasks((prev) => [
      ...prev,
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
        title,
        box,
        done: false,
      },
    ]);
    setDraft('');
  };

  const toggle = (id: string) =>
    setTasks((prev) => prev.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));

  // --- Gate screens ------------------------------------------------------------
  if (phase === 'loading') {
    return (
      <div className="gate">
        <div className="gate-card">
          <img src={duckPeek} alt="" className="gate-duck" />
          <h1>YoloDay</h1>
          <p className="muted">Loading…</p>
        </div>
      </div>
    );
  }

  if (phase === 'login') {
    return (
      <div className="gate">
        <div className="gate-card">
          <img src={duckPeek} alt="" className="gate-duck" />
          <h1>YoloDay</h1>
          <p className="muted small">Log in to your day.</p>

          <button className="gate-btn" onClick={() => startOAuth('google')} disabled={busy}>
            Continue with Google
          </button>
          <button className="gate-btn" onClick={() => startOAuth('github')} disabled={busy}>
            Continue with GitHub
          </button>

          <div className="gate-divider">or</div>

          {!codeSent ? (
            <>
              <input
                className="gate-input"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && sendCode()}
                placeholder="Email"
              />
              <button className="gate-btn gate-btn-primary" onClick={sendCode} disabled={busy}>
                {busy ? 'Sending…' : 'Email me a code'}
              </button>
            </>
          ) : (
            <>
              <p className="muted small">Enter the 6-digit code sent to {email.trim()}.</p>
              <input
                className="gate-input gate-code"
                inputMode="numeric"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                onKeyDown={(e) => e.key === 'Enter' && verifyCode()}
                placeholder="123456"
              />
              <button className="gate-btn gate-btn-primary" onClick={verifyCode} disabled={busy}>
                {busy ? 'Checking…' : 'Log in'}
              </button>
              <button
                className="gate-link"
                onClick={() => {
                  setCodeSent(false);
                  setCode('');
                }}
              >
                Use a different email
              </button>
            </>
          )}

          {notice && <p className="muted small">{notice}</p>}
          {authError && <p className="gate-error">{authError}</p>}
          <p className="muted small">
            {PRICE} once, lifetime. 1 phone + 1 laptop.
          </p>
        </div>
      </div>
    );
  }

  if (phase === 'paywall') {
    return (
      <div className="gate">
        <div className="gate-card">
          <img src={duckPeek} alt="" className="gate-duck" />
          <h1>{PRICE} once. Yours for life.</h1>
          <p className="muted small">
            {user?.email ? `Logged in as ${user.email}. ` : ''}
            YoloDay is pay-first — no trial, no subscription. One payment covers
            1 phone + 1 laptop.
          </p>
          <button
            className="gate-btn gate-btn-primary"
            onClick={() => window.open(`${WEB_URL}/pricing`, '_blank')}
          >
            Get lifetime — {PRICE}
          </button>
          <button className="gate-btn" onClick={refreshEntitlement} disabled={busy}>
            {busy ? 'Checking…' : "I've paid — refresh"}
          </button>
          <button className="gate-link" onClick={logout}>
            Log out
          </button>
          {authError && <p className="gate-error">{authError}</p>}
        </div>
      </div>
    );
  }

  // --- Main app ---------------------------------------------------------------
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="wordmark">
          <span className="dot" /> YoloDay
        </div>
        <nav>
          {(
            [
              ['today', 'Today'],
              ['sync', 'Sync'],
              ['settings', 'Settings'],
            ] as [View, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              className={view === id ? 'nav active' : 'nav'}
              onClick={() => setView(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        {syncStatus && <p className="side-sync">{syncStatus}</p>}
        <p className="side-date">{today}</p>
      </aside>

      <main className="main">
        {deviceConflict && (
          <div className="notice device-conflict">
            <p>
              This account already has a laptop connected. YoloDay covers 1 phone + 1
              laptop — replace the other laptop with this one?
            </p>
            <div className="conflict-actions">
              <button className="add-btn" onClick={replaceDevice} disabled={busy}>
                {busy ? 'Replacing…' : 'Replace other laptop'}
              </button>
              <button className="connect" onClick={logout}>
                Log out
              </button>
            </div>
          </div>
        )}

        {view === 'today' && (
          <>
            <header className="head">
              <div>
                <h1>Today</h1>
                <p className="muted small">{today}</p>
              </div>
              <span className="muted">
                {done}/{tasks.length} done
              </span>
            </header>
            <div className="add-row">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && add()}
                placeholder="Add a task…"
              />
              <span className="add-btn-wrap">
                <img src={duckPeek} alt="" className="duck-peek" />
                <button className="add-btn" onClick={add}>
                  Add
                </button>
              </span>
            </div>
            <div className="chips">
              {BOXES.map((b) => (
                <button
                  key={b.id}
                  className={box === b.id ? 'chip chip-on' : 'chip'}
                  onClick={() => setBox(b.id)}
                >
                  {b.label}
                </button>
              ))}
            </div>
            <div className="boxes">
              {BOXES.map((b) => {
                const items = tasks.filter((t) => t.box === b.id);
                return (
                  <section key={b.id} className="card">
                    <h2>{b.label}</h2>
                    {items.length === 0 && <p className="muted small">Nothing here.</p>}
                    {items.map((t) => (
                      <label key={t.id} className="task">
                        <input type="checkbox" checked={t.done} onChange={() => toggle(t.id)} />
                        <span className={t.done ? 'done' : ''}>{t.title}</span>
                      </label>
                    ))}
                  </section>
                );
              })}
            </div>
          </>
        )}

        {view === 'sync' && (
          <>
            <header className="head">
              <h1>Sync</h1>
              <span className="muted">Connect your work apps.</span>
            </header>
            {notice && <div className="notice">{notice}</div>}
            <div className="grid">
              {INTEGRATIONS.map((i) => (
                <section key={i.name} className="card integration">
                  <div>
                    <h2>{i.name}</h2>
                    <p className="muted small">
                      {i.group} · {i.hint}
                    </p>
                  </div>
                  <button
                    className="connect"
                    onClick={() =>
                      setNotice(
                        `Coming soon — secure OAuth connect for ${i.name} is in development. No account is linked yet.`,
                      )
                    }
                  >
                    Connect
                  </button>
                </section>
              ))}
            </div>
            <p className="muted small foot">Official OAuth only. YoloDay never sees your password.</p>
          </>
        )}

        {view === 'settings' && (
          <>
            <header className="head">
              <h1>Settings</h1>
            </header>
            <section className="card settings-card">
              <h2>Account</h2>
              {user?.email && <p className="small">{user.email}</p>}
              <p className="muted small">
                Lifetime plan · {PRICE} once · 1 phone + 1 laptop
              </p>
              {syncStatus && <p className="muted small">{syncStatus}</p>}
              <button className="connect" onClick={logout}>
                Log out
              </button>
            </section>
            <section className="card">
              <h2>YoloDay Desktop</h2>
              <p className="muted small">Version 0.1.0 · Sync hub for your phone.</p>
            </section>
          </>
        )}
      </main>
    </div>
  );
}
