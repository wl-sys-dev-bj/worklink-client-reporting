import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { BOOTSTRAP_ADMIN_EMAIL, type UserRole } from '../lib/domain';
import {
  activateEmployeeAccount,
  ApiRequestError,
  fetchAuthBootstrapStatus,
  loginAccount,
  logoutAccount,
  setAccessToken,
  setupAdminAccount,
  type EmployeeRecord,
  type SessionUser,
} from '../lib/portalApi';

export type AccessStatus =
  | 'loading'
  | 'unauthenticated'
  | 'authorized'
  | 'deactivated'
  | 'unauthorized';

interface AuthContextValue {
  user: SessionUser | null;
  authReady: boolean;
  accessStatus: AccessStatus;
  role: UserRole | null;
  employeeProfile: EmployeeRecord | null;
  authError: string | null;
  needsAdminSetup: boolean;
  backendUnavailable: boolean;
  adminEmail: string;
  setupInitialAdmin: (email: string, password: string) => Promise<void>;
  activateProvisionedEmployee: (email: string, password: string) => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refreshBootstrapStatus: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('loading');
  const [role, setRole] = useState<UserRole | null>(null);
  const [employeeProfile, setEmployeeProfile] = useState<EmployeeRecord | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [needsAdminSetup, setNeedsAdminSetup] = useState(false);
  const [backendUnavailable, setBackendUnavailable] = useState(false);
  const [adminEmail, setAdminEmail] = useState<string>(BOOTSTRAP_ADMIN_EMAIL);

  const refreshBootstrapStatus = useCallback(async () => {
    try {
      const status = await fetchAuthBootstrapStatus();
      setBackendUnavailable(false);
      setNeedsAdminSetup(status.needsAdminSetup);
      setAdminEmail(status.adminEmail || BOOTSTRAP_ADMIN_EMAIL);
    } catch {
      setBackendUnavailable(true);
      setNeedsAdminSetup(false);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    refreshBootstrapStatus().finally(() => {
      if (!mounted) return;
      setAccessStatus('unauthenticated');
      setAuthReady(true);
    });
    return () => {
      mounted = false;
    };
  }, [refreshBootstrapStatus]);

  const applyAuthenticatedSession = (token: string, sessionUser: SessionUser) => {
    setAccessToken(token);
    setUser(sessionUser);
    setRole(sessionUser.role);
    setEmployeeProfile(sessionUser.employeeProfile);
    setAccessStatus('authorized');
    setNeedsAdminSetup(false);
    setAuthError(null);
    setAuthReady(true);
  };

  const setupInitialAdmin = async (email: string, password: string) => {
    setAuthError(null);
    try {
      const res = await setupAdminAccount(email, password);
      applyAuthenticatedSession(res.token, res.user);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to complete administrator setup.');
    }
  };

  const activateProvisionedEmployee = async (email: string, password: string) => {
    setAuthError(null);
    try {
      const res = await activateEmployeeAccount(email, password);
      applyAuthenticatedSession(res.token, res.user);
    } catch (err) {
      if (err instanceof ApiRequestError && err.deactivated) {
        setAccessToken(null);
        setUser(null);
        setRole(null);
        setEmployeeProfile(null);
        setAccessStatus('deactivated');
        return;
      }
      setAuthError(
        err instanceof Error ? err.message : 'Unable to activate provisioned staff account.',
      );
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setAuthError(null);
    try {
      const res = await loginAccount(email, password);
      applyAuthenticatedSession(res.token, res.user);
    } catch (err) {
      if (err instanceof ApiRequestError && err.deactivated) {
        setAccessToken(null);
        setUser(null);
        setRole(null);
        setEmployeeProfile(null);
        setAccessStatus('deactivated');
        return;
      }
      setAuthError(err instanceof Error ? err.message : 'Invalid email or password.');
    }
  };

  const logout = async () => {
    await logoutAccount();
    setAccessToken(null);
    setUser(null);
    setRole(null);
    setEmployeeProfile(null);
    setAuthError(null);
    setAccessStatus('unauthenticated');
    await refreshBootstrapStatus();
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
        needsAdminSetup,
        backendUnavailable,
        adminEmail,
        setupInitialAdmin,
        activateProvisionedEmployee,
        signInWithEmail,
        logout,
        refreshBootstrapStatus,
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
