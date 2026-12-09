import React, { createContext, useContext, useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { BOOTSTRAP_ADMIN_EMAIL, type UserRole } from '../lib/domain';
import {
  mapEmployeeRow,
  writeAuditLog,
  type EmployeeRecord,
  type EmployeeRow,
} from '../lib/supabaseApi';

export type AccessStatus =
  | 'loading'
  | 'unauthenticated'
  | 'authorized'
  | 'deactivated'
  | 'unauthorized';

interface AuthContextValue {
  user: User | null;
  authReady: boolean;
  accessStatus: AccessStatus;
  role: UserRole | null;
  employeeProfile: EmployeeRecord | null;
  authError: string | null;
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('loading');
  const [role, setRole] = useState<UserRole | null>(null);
  const [employeeProfile, setEmployeeProfile] = useState<EmployeeRecord | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function resolveSessionUser(authUser: User | null) {
      if (!active) return;

      // Close OAuth popup automatically once Supabase has persisted the session
      if (
        authUser &&
        typeof window !== 'undefined' &&
        window.opener &&
        window.opener !== window &&
        (window.location.hash.includes('access_token=') ||
          window.location.search.includes('code='))
      ) {
        setTimeout(() => {
          try {
            window.close();
          } catch {
            // Ignore browser close restrictions
          }
        }, 250);
      }

      setUser(authUser);
      if (!authUser) {
        setRole(null);
        setEmployeeProfile(null);
        setAccessStatus('unauthenticated');
        setAuthReady(true);
        return;
      }

      setAccessStatus('loading');
      try {
        const rawEmail = authUser.email || '';
        const emailLower = rawEmail.trim().toLowerCase();
        const isVerified = Boolean(authUser.email_confirmed_at || authUser.confirmed_at);

        // 1. Check Admin access (bootstrapped company admin or explicit public.admins row)
        let isAdminUser = isVerified && emailLower === BOOTSTRAP_ADMIN_EMAIL;
        if (!isAdminUser && isVerified) {
          try {
            const { data: adminRow } = await supabase
              .from('admins')
              .select('uid')
              .eq('uid', authUser.id)
              .maybeSingle();
            if (adminRow?.uid) {
              isAdminUser = true;
            }
          } catch {
            // Non-admin read is expected to fail silently
          }
        }

        if (!active) return;
        if (isAdminUser) {
          setRole('admin');
          setEmployeeProfile(null);
          setAccessStatus('authorized');
          setAuthReady(true);
          return;
        }

        if (!isVerified || !emailLower) {
          setRole(null);
          setEmployeeProfile(null);
          setAccessStatus('unauthorized');
          setAuthReady(true);
          return;
        }

        // 2. Check existing employee profile
        const { data: empData, error: empErr } = await supabase
          .from('employees')
          .select('*')
          .eq('uid', authUser.id)
          .maybeSingle();

        if (!active) return;
        if (!empErr && empData) {
          const mapped = mapEmployeeRow(empData as EmployeeRow);
          if (!mapped.active) {
            setRole(null);
            setEmployeeProfile(null);
            setAccessStatus('deactivated');
            setAuthReady(true);
            return;
          }
          setRole('employee');
          setEmployeeProfile(mapped);
          setAccessStatus('authorized');
          setAuthReady(true);
          return;
        }

        // 3. Claim admin-provisioned employee invite atomically via PostgreSQL RPC
        const { data: claimedEmp, error: claimErr } = await supabase.rpc('claim_employee_invite');
        if (!active) return;

        if (claimErr) {
          const msg = (claimErr.message || '').toUpperCase();
          if (msg.includes('INVITE_DEACTIVATED')) {
            setRole(null);
            setEmployeeProfile(null);
            setAccessStatus('deactivated');
            setAuthReady(true);
            return;
          }
          setRole(null);
          setEmployeeProfile(null);
          setAccessStatus('unauthorized');
          setAuthReady(true);
          return;
        }

        if (claimedEmp) {
          const mapped = mapEmployeeRow(claimedEmp as EmployeeRow);
          if (!mapped.active) {
            setRole(null);
            setEmployeeProfile(null);
            setAccessStatus('deactivated');
            setAuthReady(true);
            return;
          }
          setRole('employee');
          setEmployeeProfile(mapped);
          setAccessStatus('authorized');
          setAuthReady(true);
          return;
        }

        setRole(null);
        setEmployeeProfile(null);
        setAccessStatus('unauthorized');
        setAuthReady(true);
      } catch (err) {
        console.error('Supabase auth resolution failed:', err);
        if (!active) return;
        setRole(null);
        setEmployeeProfile(null);
        setAccessStatus('unauthorized');
        setAuthReady(true);
      }
    }

    supabase.auth.getSession().then(({ data }) => {
      void resolveSessionUser(data.session?.user ?? null);
    });

    const { data: subscription } = supabase.auth.onAuthStateChange((_event, session) => {
      void resolveSessionUser(session?.user ?? null);
    });

    return () => {
      active = false;
      subscription.subscription.unsubscribe();
    };
  }, []);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      const inIframe = typeof window !== 'undefined' && window.self !== window.top;
      const redirectTo = window.location.origin;

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          skipBrowserRedirect: true,
          queryParams: {
            prompt: 'select_account',
          },
        },
      });

      if (error || !data?.url) {
        const msg = error?.message || '';
        if (msg.toLowerCase().includes('provider') || msg.toLowerCase().includes('not enabled')) {
          setAuthError(
            'Google sign-in provider is not enabled in Supabase yet. Enable Google under Supabase Dashboard → Authentication → Providers.',
          );
        } else {
          setAuthError(msg || 'Unable to start Google sign-in. Please try again.');
        }
        return;
      }

      if (!inIframe) {
        window.location.assign(data.url);
        return;
      }

      // Inside an iframe (such as AI Studio preview): open Google OAuth in a popup
      const width = 520;
      const height = 640;
      const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - width) / 2));
      const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - height) / 2));
      const popup = window.open(
        data.url,
        'worklink-supabase-google-auth',
        `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
      );

      if (!popup) {
        setAuthError(
          'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.',
        );
        return;
      }

      await new Promise<void>((resolve) => {
        let finished = false;
        const cleanup = () => {
          window.removeEventListener('storage', onStorage);
          clearInterval(timer);
        };
        const finish = () => {
          if (finished) return;
          finished = true;
          cleanup();
          resolve();
        };

        const checkSession = async () => {
          const { data: sessionData } = await supabase.auth.getSession();
          if (sessionData.session?.user) {
            try {
              if (!popup.closed) popup.close();
            } catch {
              // Ignore
            }
            finish();
            return true;
          }
          return false;
        };

        const onStorage = () => {
          void checkSession();
        };
        window.addEventListener('storage', onStorage);

        const timer = setInterval(() => {
          void (async () => {
            const signedIn = await checkSession();
            if (!signedIn && popup.closed) {
              setTimeout(() => {
                void checkSession().then((ok) => {
                  if (!ok) {
                    setAuthError('Sign-in was cancelled or could not be completed. Please try again.');
                  }
                  finish();
                });
              }, 350);
            }
          })();
        }, 500);
      });
    } catch {
      setAuthError('Google sign-in could not be completed. Please try again.');
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setAuthError(null);
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    if (error || !data.user) {
      setAuthError(
        'Invalid credentials or sign-in method not enabled. Please verify your details or contact your administrator.',
      );
      return;
    }

    if (data.user.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) {
      await writeAuditLog({
        actorRole: 'admin',
        action: 'ADMIN_SIGN_IN',
        targetType: 'auth',
        targetId: data.user.id,
        summary: 'Administrator signed in',
      }).catch(() => undefined);
    }
  };

  const requestPasswordReset = async (email: string) => {
    setAuthError(null);
    const trimmed = email.trim();
    if (!trimmed) {
      setAuthError('Enter your company email address to request password recovery.');
      return;
    }
    try {
      await supabase.auth.resetPasswordForEmail(trimmed, {
        redirectTo: window.location.origin,
      });
    } catch {
      // Intentionally swallow specific lookup errors to avoid account enumeration
    }
  };

  const logout = async () => {
    if (user && role) {
      await writeAuditLog({
        actorRole: role,
        action: 'USER_SIGN_OUT',
        targetType: 'auth',
        targetId: user.id,
        summary: 'User signed out',
      }).catch(() => undefined);
    }
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        authReady,
        accessStatus,
        role,
        employeeProfile,
        authError,
        signInWithGoogle,
        signInWithEmail,
        requestPasswordReset,
        logout,
        clearAuthError: () => setAuthError(null),
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider.');
  return ctx;
}
