import React, { useState } from 'react';
import { Building2, Eye, EyeOff, KeyRound, Lock, Mail, ShieldCheck, UserPlus } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';

export function LoginPage() {
  const {
    needsAdminSetup,
    backendUnavailable,
    adminEmail,
    setupInitialAdmin,
    activateProvisionedEmployee,
    signInWithEmail,
    authError,
    clearAuthError,
  } = useAuth();

  const [mode, setMode] = useState<'login' | 'activate'>('login');
  const [email, setEmail] = useState(needsAdminSetup ? adminEmail : '');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const handleAdminSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setValidationError(null);

    if (password.length < 8) {
      setValidationError('Administrator password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setValidationError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      await setupInitialAdmin(adminEmail, password);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    clearAuthError();
    setValidationError(null);

    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setValidationError('Enter a valid company email address.');
      return;
    }

    if (!password || password.length < 6) {
      setValidationError('Enter a password of at least 6 characters.');
      return;
    }

    if (mode === 'activate') {
      if (email.trim().toLowerCase() === adminEmail.toLowerCase()) {
        setValidationError(
          `${adminEmail} is the Primary Administrator account. Switch to "Staff / Admin Sign In" above.`,
        );
        return;
      }
      if (password !== confirmPassword) {
        setValidationError('Passwords do not match.');
        return;
      }
      setSubmitting(true);
      try {
        await activateProvisionedEmployee(email, password);
      } finally {
        setSubmitting(false);
      }
      return;
    }

    setSubmitting(true);
    try {
      await signInWithEmail(email, password);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-center py-12 px-4 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-slate-900 text-white">
            <Building2 className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            WORK LINK INTERNATIONAL PVT. LTD.
          </h1>
          <p className="text-sm text-slate-600">
            Employee Collection &amp; Document Management Portal
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
          {backendUnavailable && (
            <div
              role="alert"
              className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 text-xs text-amber-900 space-y-1 leading-relaxed"
            >
              <div className="font-semibold">Node.js + Internal SQLite Backend Not Running (404)</div>
              <p>
                This domain is serving static files without the Express + SQLite server. Static-only
                hosts like Vercel cannot execute <code className="font-mono">server.ts</code> or persist{' '}
                <code className="font-mono">node:sqlite</code>. Run{' '}
                <code className="font-mono">npm run build &amp;&amp; npm start</code> on a Node.js v22+
                host with persistent disk storage (or open the AI Studio Development/Shared App URL).
              </p>
            </div>
          )}

          {needsAdminSetup ? (
            <>
              <div className="space-y-1">
                <div className="inline-flex items-center gap-2 text-xs font-semibold text-blue-700">
                  <ShieldCheck className="w-4 h-4" />
                  First-Run Administrator Setup
                </div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Set Primary Administrator Password
                </h2>
                <p className="text-sm text-slate-600">
                  Initialize the local database by creating the password for{' '}
                  <span className="font-medium text-slate-900">{adminEmail}</span>. This one-time
                  setup locks immediately after completion.
                </p>
              </div>

              {(authError || validationError) && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
                >
                  {validationError || authError}
                </div>
              )}

              <form onSubmit={handleAdminSetupSubmit} className="space-y-4" noValidate>
                <div>
                  <label htmlFor="setup-admin-email" className="block text-sm font-medium text-slate-700 mb-1">
                    Administrator Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="setup-admin-email"
                      type="email"
                      value={adminEmail}
                      disabled
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-lg bg-slate-100 text-slate-600"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="setup-admin-pass" className="block text-sm font-medium text-slate-700 mb-1">
                    Administrator Password (min 8 chars)
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="setup-admin-pass"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Create strong administrator password"
                      className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label htmlFor="setup-admin-confirm" className="block text-sm font-medium text-slate-700 mb-1">
                    Confirm Password
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="setup-admin-confirm"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter administrator password"
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                      required
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-60"
                >
                  {submitting ? 'Initializing Portal...' : 'Claim Administrator Account & Sign In'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="inline-flex w-full p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    clearAuthError();
                    setValidationError(null);
                    setMode('login');
                  }}
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                    mode === 'login'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Staff / Admin Sign In
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearAuthError();
                    setValidationError(null);
                    setMode('activate');
                  }}
                  className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                    mode === 'activate'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Activate Staff Account
                </button>
              </div>

              <div className="space-y-1">
                <h2 className="text-lg font-semibold text-slate-900">
                  {mode === 'login' ? 'Sign in to your account' : 'Activate provisioned account'}
                </h2>
                <p className="text-sm text-slate-600">
                  {mode === 'login'
                    ? 'Enter your company email and password assigned to your staff portal account.'
                    : 'For newly provisioned staff without an initial password: enter your assigned company email and choose your password.'}
                </p>
              </div>

              {(authError || validationError) && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-50 border border-red-200 text-sm text-red-800"
                >
                  {validationError || authError}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <div>
                  <label htmlFor="login-email" className="block text-sm font-medium text-slate-700 mb-1">
                    Company Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@worklink.com.np"
                      className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      required
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-sm font-medium text-slate-700 mb-1">
                    {mode === 'login' ? 'Password' : 'Create Password (min 6 chars)'}
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={mode === 'login' ? 'Enter your password' : 'Create your portal password'}
                      className="w-full pl-9 pr-10 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 p-1"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {mode === 'activate' && (
                  <div>
                    <label htmlFor="activate-confirm" className="block text-sm font-medium text-slate-700 mb-1">
                      Confirm Password
                    </label>
                    <div className="relative">
                      <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="activate-confirm"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirm your password"
                        className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-blue-600"
                        required
                      />
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-60 whitespace-nowrap"
                >
                  {mode === 'activate' && <UserPlus className="w-4 h-4" />}
                  {submitting
                    ? 'Verifying...'
                    : mode === 'login'
                      ? 'Sign In'
                      : 'Activate & Sign In'}
                </button>
              </form>

              <div className="pt-3 border-t border-slate-100 text-xs text-slate-500 leading-relaxed">
                Public self-registration is disabled. Staff accounts and password resets are managed
                by Work Link International administrators in Employee Directory.
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
