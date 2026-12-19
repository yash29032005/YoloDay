import { useCallback, useEffect, useRef, useState } from 'react';
import duckPeek from './assets/duck-peek3.png';
import {
  ApiError,
  Provider,
  Task,
  User,
  WEB_URL,
  api,
  isLifetime,
  storage,
  type Box,
} from './api';
import { openExternal } from './external';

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
  const [authTab, setAuthTab] = useState<'signin' | 'create'>('signin');
  const [emailStep, setEmailStep] = useState<'form' | 'signup-code' | 'forgot' | 'reset-code'>(
    'form',
  );
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  // Browser sign-in: provider whose session we're polling, + its URL (reopen).
  const [waitingProvider, setWaitingProvider] = useState<Provider | null>(null);
  const [waitingUrl, setWaitingUrl] = useState('');
  const pollGeneration = useRef(0);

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
    pollGeneration.current += 1;
    setWaitingProvider(null);
    setWaitingUrl('');
    setPassword('');
    setCode('');
    setEmailStep('form');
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
      setAuthNotice('');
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
  const providerLabel = (provider: Provider) => (provider === 'google' ? 'Google' : 'GitHub');

  const cancelBrowserSignIn = () => {
    pollGeneration.current += 1;
    setWaitingProvider(null);
    setWaitingUrl('');
    setBusy(false);
  };

  // Google/GitHub: backend auth session -> system browser (opener plugin) ->
  // poll the session until the browser callback completes it.
  const startBrowserSignIn = async (provider: Provider) => {
    setAuthError('');
    setAuthNotice('');
    setBusy(true);
    const generation = ++pollGeneration.current;
    try {
      const session = await api.createAuthSession();
      const url = provider === 'google' ? session.googleUrl : session.githubUrl;
      await openExternal(url);
      if (pollGeneration.current !== generation) return;
      setWaitingProvider(provider);
      setWaitingUrl(url);
      setBusy(false);

      const deadline = Date.now() + 5 * 60 * 1000;
      while (pollGeneration.current === generation) {
        if (Date.now() > deadline) {
          cancelBrowserSignIn();
          setAuthError(
            `${providerLabel(provider)} sign-in timed out. Please try again.`,
          );
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
        if (pollGeneration.current !== generation) return;
        try {
          const result = await api.pollAuthSession(session.sessionId);
          if (result.status === 'error') {
            cancelBrowserSignIn();
            setAuthError(
              result.error === 'ACCESS_DENIED'
                ? 'Sign-in was cancelled in the browser. Please try again.'
                : 'Browser sign-in failed. Please try again.',
            );
            return;
          }
          if (result.status === 'complete') {
            pollGeneration.current += 1;
            setWaitingProvider(null);
            setWaitingUrl('');
            await handleAuthResult({ token: result.token, user: result.user });
            return;
          }
        } catch (err) {
          // Session gone/expired: stop. Anything else (network blip): keep
          // polling until the deadline.
          if (err instanceof ApiError && [400, 404, 410].includes(err.status)) {
            cancelBrowserSignIn();
            setAuthError('That sign-in session expired. Please try again.');
            return;
          }
        }
      }
    } catch (err) {
      if (pollGeneration.current !== generation) return;
      setWaitingProvider(null);
      setWaitingUrl('');
      setBusy(false);
      setAuthError(
        err instanceof Error ? err.message : `Could not start ${providerLabel(provider)} sign-in.`,
      );
    }
  };

  const reopenBrowser = async () => {
    if (!waitingUrl) return;
    setAuthError('');
    try {
      await openExternal(waitingUrl);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not open your browser.');
    }
  };

  const validEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

  const switchTab = (tab: 'signin' | 'create') => {
    setAuthTab(tab);
    setEmailStep('form');
    setCode('');
    setAuthError('');
    setAuthNotice('');
  };

  const submitSignin = async () => {
    const value = email.trim();
    if (!validEmail(value)) return setAuthError('Enter a valid email address.');
    if (!password) return setAuthError('Enter your password.');
    setBusy(true);
    setAuthError('');
    try {
      await handleAuthResult(await api.signin(value, password));
      setPassword('');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const submitSignup = async () => {
    const value = email.trim();
    if (!name.trim()) return setAuthError('Enter your name.');
    if (!validEmail(value)) return setAuthError('Enter a valid email address.');
    if (password.length < 8) return setAuthError('Password must be at least 8 characters.');
    setBusy(true);
    setAuthError('');
    try {
      await api.signup(name.trim(), value, password);
      setCode('');
      setEmailStep('signup-code');
      setAuthNotice(`We sent a 6-digit code to ${value}.`);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not create your account.');
    } finally {
      setBusy(false);
    }
  };

  const submitSignupVerify = async () => {
    if (code.length !== 6) return setAuthError('Enter the 6-digit code from your email.');
    setBusy(true);
    setAuthError('');
    try {
      await handleAuthResult(await api.verifySignup(email.trim(), code));
      setCode('');
      setPassword('');
      setEmailStep('form');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'That code did not work.');
    } finally {
      setBusy(false);
    }
  };

  const submitForgot = async () => {
    const value = email.trim();
    if (!validEmail(value)) return setAuthError('Enter a valid email address.');
    setBusy(true);
    setAuthError('');
    try {
      await api.forgotPassword(value);
      setCode('');
      setPassword('');
      setEmailStep('reset-code');
      setAuthNotice(`We sent a 6-digit code to ${value}.`);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not send the code.');
    } finally {
      setBusy(false);
    }
  };

  const submitReset = async () => {
    if (code.length !== 6) return setAuthError('Enter the 6-digit code from your email.');
    if (password.length < 8) return setAuthError('Password must be at least 8 characters.');
    setBusy(true);
    setAuthError('');
    try {
      await handleAuthResult(await api.resetPassword(email.trim(), code, password));
      setCode('');
      setPassword('');
      setEmailStep('form');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not reset your password.');
    } finally {
      setBusy(false);
    }
  };

  const resendCode = async () => {
    setBusy(true);
    setAuthError('');
    try {
      if (emailStep === 'signup-code') await api.signup(name.trim(), email.trim(), password);
      else await api.forgotPassword(email.trim());
      setAuthNotice(`New code sent to ${email.trim()}.`);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not resend the code.');
    } finally {
      setBusy(false);
    }
  };

  const openPricing = async () => {
    setAuthError('');
    try {
      await openExternal(`${WEB_URL}/pricing`);
      setAuthNotice('Finish payment in your browser, then come back and refresh.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Could not open your browser.');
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
          <p className="muted small">Your day, on every screen.</p>

          {waitingProvider ? (
            <div className="waiting">
              <span className="spinner" aria-hidden="true" />
              <p className="waiting-title">
                Waiting for {providerLabel(waitingProvider)} sign-in…
              </p>
              <p className="muted small">
                Finish in your browser, then come back here. This updates
                automatically — you can close the browser tab when it says so.
              </p>
              <button className="gate-btn" onClick={reopenBrowser}>
                Open browser again
              </button>
              <button className="gate-link" onClick={cancelBrowserSignIn}>
                Cancel
              </button>
            </div>
          ) : (
            <>
              <button
                className="gate-btn gate-btn-provider"
                onClick={() => startBrowserSignIn('google')}
                disabled={busy}
              >
                <span className="provider-badge">G</span> Continue with Google
              </button>
              <button
                className="gate-btn gate-btn-provider"
                onClick={() => startBrowserSignIn('github')}
                disabled={busy}
              >
                <span className="provider-badge">GH</span> Continue with GitHub
              </button>

              <div className="gate-divider">or with email</div>

              <div className="auth-tabs" role="tablist">
                <button
                  role="tab"
                  aria-selected={authTab === 'signin'}
                  className={authTab === 'signin' ? 'auth-tab auth-tab-on' : 'auth-tab'}
                  onClick={() => switchTab('signin')}
                  disabled={busy}
                >
                  Sign in
                </button>
                <button
                  role="tab"
                  aria-selected={authTab === 'create'}
                  className={authTab === 'create' ? 'auth-tab auth-tab-on' : 'auth-tab'}
                  onClick={() => switchTab('create')}
                  disabled={busy}
                >
                  Create account
                </button>
              </div>

              {emailStep === 'form' && authTab === 'signin' && (
                <>
                  <input
                    className="gate-input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitSignin()}
                    placeholder="Email"
                  />
                  <input
                    className="gate-input"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitSignin()}
                    placeholder="Password"
                  />
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitSignin}
                    disabled={busy}
                  >
                    {busy ? 'Signing in…' : 'Sign in'}
                  </button>
                  <button
                    className="gate-link"
                    onClick={() => {
                      setEmailStep('forgot');
                      setAuthError('');
                      setAuthNotice('');
                    }}
                    disabled={busy}
                  >
                    Forgot password?
                  </button>
                </>
              )}

              {emailStep === 'form' && authTab === 'create' && (
                <>
                  <input
                    className="gate-input"
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Name"
                  />
                  <input
                    className="gate-input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email"
                  />
                  <input
                    className="gate-input"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitSignup()}
                    placeholder="Password (8+ characters)"
                  />
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitSignup}
                    disabled={busy}
                  >
                    {busy ? 'Creating account…' : 'Create account'}
                  </button>
                  <p className="muted small">We'll email you a 6-digit code to verify.</p>
                </>
              )}

              {emailStep === 'signup-code' && (
                <>
                  <p className="muted small">Enter the 6-digit code sent to {email.trim()}.</p>
                  <input
                    className="gate-input gate-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    onKeyDown={(e) => e.key === 'Enter' && submitSignupVerify()}
                    placeholder="123456"
                  />
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitSignupVerify}
                    disabled={busy}
                  >
                    {busy ? 'Verifying…' : 'Verify & continue'}
                  </button>
                  <button className="gate-link" onClick={resendCode} disabled={busy}>
                    Resend code
                  </button>
                  <button
                    className="gate-link"
                    onClick={() => switchTab('create')}
                    disabled={busy}
                  >
                    Back
                  </button>
                </>
              )}

              {emailStep === 'forgot' && (
                <>
                  <p className="muted small">
                    Enter your account email and we'll send a reset code.
                  </p>
                  <input
                    className="gate-input"
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitForgot()}
                    placeholder="Email"
                  />
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitForgot}
                    disabled={busy}
                  >
                    {busy ? 'Sending…' : 'Email me a reset code'}
                  </button>
                  <button
                    className="gate-link"
                    onClick={() => switchTab('signin')}
                    disabled={busy}
                  >
                    Back to sign in
                  </button>
                </>
              )}

              {emailStep === 'reset-code' && (
                <>
                  <p className="muted small">Enter the 6-digit code sent to {email.trim()}.</p>
                  <input
                    className="gate-input gate-code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456"
                  />
                  <input
                    className="gate-input"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && submitReset()}
                    placeholder="New password (8+ characters)"
                  />
                  <button
                    className="gate-btn gate-btn-primary"
                    onClick={submitReset}
                    disabled={busy}
                  >
                    {busy ? 'Resetting…' : 'Reset password & sign in'}
                  </button>
                  <button className="gate-link" onClick={resendCode} disabled={busy}>
                    Resend code
                  </button>
                  <button
                    className="gate-link"
                    onClick={() => switchTab('signin')}
                    disabled={busy}
                  >
                    Back to sign in
                  </button>
                </>
              )}
            </>
          )}

          {authNotice && <p className="muted small">{authNotice}</p>}
          {authError && <p className="gate-error">{authError}</p>}
          <p className="muted small">{PRICE} once, lifetime. 1 mobile + 1 laptop.</p>
        </div>
      </div>
    );
  }

  if (phase === 'paywall') {
    const benefits = [
      'Your day on your lock screen',
      'Home-screen widget & charging screensaver',
      'Tasks synced across your devices',
      '1 mobile + 1 laptop, one account',
    ];
    return (
      <div className="gate">
        <div className="gate-card paywall-card">
          <img src={duckPeek} alt="" className="gate-duck" />
          <p className="paywall-eyebrow">YOLODAY LIFETIME</p>
          <h1>
            {PRICE} once. <span className="paywall-accent">Yours for life.</span>
          </h1>
          <p className="muted small">
            No trial, no subscription — one payment unlocks YoloDay on your
            phone and this laptop.
          </p>

          <ul className="paywall-benefits">
            {benefits.map((benefit) => (
              <li key={benefit}>
                <span className="paywall-check" aria-hidden="true">
                  ✓
                </span>
                {benefit}
              </li>
            ))}
          </ul>

          <div className="paywall-price">
            <span className="paywall-amount">{PRICE}</span>
            <span className="muted small">one-time · lifetime</span>
          </div>

          <button className="gate-btn gate-btn-primary paywall-cta" onClick={openPricing}>
            Get lifetime — {PRICE}
          </button>
          <button className="gate-btn" onClick={refreshEntitlement} disabled={busy}>
            {busy ? 'Checking…' : "I've paid — refresh"}
          </button>
          {user?.email && <p className="muted small">Logged in as {user.email}</p>}
          <button className="gate-link" onClick={logout}>
            Log out
          </button>
          {authNotice && <p className="muted small">{authNotice}</p>}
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
          <img src={duckPeek} alt="" className="wordmark-duck" /> YoloDay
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
