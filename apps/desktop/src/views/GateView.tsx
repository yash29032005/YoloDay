import type { Dispatch, SetStateAction } from 'react';
import type { Provider, User } from '../api';
import duckPeek from '../assets/duck-peek3.png';
import { PRICE } from '../constants';
import type { AuthScreen, Phase } from '../types';

// Loading / login / paywall gates (phase !== 'ready').
export function GateView({ phase, busy, user, authScreen, name, email, password, code,
  authError, authNotice, waitingProvider, setName, setEmail, setPassword, setCode,
  providerLabel, startBrowserSignIn, cancelBrowserSignIn, reopenBrowser, switchScreen,
  submitSignin, submitSignup, submitSignupVerify, submitForgot, resendCode,
  openPricing, refreshEntitlement, logout }: {
  phase: Phase;
  busy: boolean;
  user: User | null;
  authScreen: AuthScreen;
  name: string;
  email: string;
  password: string;
  code: string;
  authError: string;
  authNotice: string;
  waitingProvider: Provider | null;
  setName: Dispatch<SetStateAction<string>>;
  setEmail: Dispatch<SetStateAction<string>>;
  setPassword: Dispatch<SetStateAction<string>>;
  setCode: Dispatch<SetStateAction<string>>;
  providerLabel: (provider: Provider) => string;
  startBrowserSignIn: (provider: Provider) => Promise<void>;
  cancelBrowserSignIn: () => void;
  reopenBrowser: () => Promise<void>;
  switchScreen: (screen: 'signin' | 'create' | 'forgot') => void;
  submitSignin: () => Promise<void>;
  submitSignup: () => Promise<void>;
  submitSignupVerify: () => Promise<void>;
  submitForgot: () => Promise<void>;
  resendCode: () => Promise<void>;
  openPricing: () => Promise<void>;
  refreshEntitlement: () => Promise<void>;
  logout: () => void;
}) {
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
  // Shared by the sign-in and create-account screens, below the divider.
  // Text-only provider buttons — no letter badges/icons.
  const dividerAndProviders = (
    <>
      <div className="gate-divider">or</div>
      <button
        className="gate-btn"
        onClick={() => startBrowserSignIn('google')}
        disabled={busy}
      >
        Continue with Google
      </button>
      <button
        className="gate-btn"
        onClick={() => startBrowserSignIn('github')}
        disabled={busy}
      >
        Continue with GitHub
      </button>
    </>
  );

  return (
    <div className="gate">
      <div className="gate-card">
        <img src={duckPeek} alt="" className="gate-duck" />
        <h1>YoloDay</h1>

        {waitingProvider ? (
          <div className="waiting">
            <span className="spinner" aria-hidden="true" />
            <p className="waiting-title">
              Waiting for {providerLabel(waitingProvider)} sign-in…
            </p>
            <p className="muted small">Finish in your browser.</p>
            <button className="gate-btn" onClick={reopenBrowser}>
              Reopen browser
            </button>
            <button className="gate-link" onClick={cancelBrowserSignIn}>
              Cancel
            </button>
          </div>
        ) : (
          <>
            {authScreen === 'signin' && (
              <>
                <h2>Sign in</h2>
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
                  onClick={() => switchScreen('forgot')}
                  disabled={busy}
                >
                  Forgot password?
                </button>
                {dividerAndProviders}
                <button
                  className="gate-link"
                  onClick={() => switchScreen('create')}
                  disabled={busy}
                >
                  Create account
                </button>
              </>
            )}

            {authScreen === 'create' && (
              <>
                <h2>Create account</h2>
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
                  placeholder="Password"
                />
                <p className="muted small gate-hint">8+ characters</p>
                <button
                  className="gate-btn gate-btn-primary"
                  onClick={submitSignup}
                  disabled={busy}
                >
                  {busy ? 'Creating account…' : 'Create account'}
                </button>
                {dividerAndProviders}
                <button
                  className="gate-link"
                  onClick={() => switchScreen('signin')}
                  disabled={busy}
                >
                  Sign in
                </button>
              </>
            )}

            {authScreen === 'signup-code' && (
              <>
                <h2>Check your email</h2>
                <p className="muted small">Code sent to {email.trim()}</p>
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
                  {busy ? 'Verifying…' : 'Verify'}
                </button>
                <button className="gate-link" onClick={resendCode} disabled={busy}>
                  Resend code
                </button>
                <button
                  className="gate-link"
                  onClick={() => switchScreen('create')}
                  disabled={busy}
                >
                  Back
                </button>
              </>
            )}

            {authScreen === 'forgot' && (
              <>
                <h2>Forgot password</h2>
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
                  {busy ? 'Sending…' : 'Send reset link'}
                </button>
                <button
                  className="gate-link"
                  onClick={() => switchScreen('signin')}
                  disabled={busy}
                >
                  Back to sign in
                </button>
              </>
            )}

            {authScreen === 'forgot-sent' && (
              <>
                <h2>Check your email</h2>
                <p className="muted small">Reset link sent.</p>
                <button
                  className="gate-link"
                  onClick={() => switchScreen('signin')}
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
        <p className="muted small" title="1 mobile + 1 laptop">{PRICE} once · lifetime</p>
      </div>
    </div>
  );
}

if (phase === 'paywall') {
  const benefits = [
    'Lock screen',
    'Widget & screensaver',
    'Synced tasks, notes & countdowns',
    '1 mobile + 1 laptop',
  ];
  return (
    <div className="gate">
      <div className="gate-card paywall-card">
        <img src={duckPeek} alt="" className="gate-duck" />
        <p className="paywall-eyebrow">YOLODAY LIFETIME</p>
        <h1>
          {PRICE} once. <span className="paywall-accent">Yours for life.</span>
        </h1>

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
        </div>

        <button className="gate-btn gate-btn-primary paywall-cta" onClick={openPricing}>
          Get lifetime
        </button>
        <button className="gate-btn" onClick={refreshEntitlement} disabled={busy}>
          {busy ? 'Checking…' : "Paid — refresh"}
        </button>
        {user?.email && <p className="muted small">{user.email}</p>}
        <button className="gate-link" onClick={logout}>
          Log out
        </button>
        {authNotice && <p className="muted small">{authNotice}</p>}
        {authError && <p className="gate-error">{authError}</p>}
      </div>
    </div>
  );
}

  return null;
}
