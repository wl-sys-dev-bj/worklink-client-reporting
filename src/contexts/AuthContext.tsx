import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { BOOTSTRAP_ADMIN_EMAIL, type UserRole } from '../lib/domain';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testConnection,
} from '../lib/firebase';
import type { EmployeeRecord, SessionUser } from '../lib/portalApi';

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
  signInWithGoogle: () => Promise<void>;
  signInWithEmail: (email: string, password: string) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function tsToIso(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return typeof val === 'string' ? val : null;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completion.';
    case 'auth/popup-blocked':
      return 'Browser blocked the sign-in popup. Allow popups for this site and try again.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email address or password.';
    case 'auth/too-many-requests':
      return 'Too many failed attempts. Please wait a few minutes and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled in Firebase Console yet. Use "Continue with Google" or enable Email/Password in Firebase Authentication.';
    default:
      return err instanceof Error ? err.message : 'Unable to complete sign-in.';
  }
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [accessStatus, setAccessStatus] = useState<AccessStatus>('loading');
  const [role, setRole] = useState<UserRole | null>(null);
  const [employeeProfile, setEmployeeProfile] = useState<EmployeeRecord | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const resolvePortalUser = useCallback(async (fbUser: FirebaseUser) => {
    const emailLower = (fbUser.email || '').trim().toLowerCase();

    if (!fbUser.emailVerified || !emailLower) {
      setUser(null);
      setRole(null);
      setEmployeeProfile(null);
      setAuthError(
        'Your email address must be verified before accessing the portal. Sign in with Google or verify your email address first.',
      );
      setAccessStatus('unauthenticated');
      await signOut(auth).catch(() => undefined);
      setAuthReady(true);
      return;
    }

    // 1. Check Administrator registry or primary company admin email
    let isAdminUser = emailLower === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
    if (!isAdminUser) {
      try {
        const adminSnap = await getDoc(doc(db, 'admins', fbUser.uid));
        isAdminUser = adminSnap.exists();
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `admins/${fbUser.uid}`);
      }
    }

    if (isAdminUser) {
      setUser({
        uid: fbUser.uid,
        email: emailLower,
        role: 'admin',
        employeeProfile: null,
      });
      setRole('admin');
      setEmployeeProfile(null);
      setAccessStatus('authorized');
      setAuthError(null);
      setAuthReady(true);
      return;
    }

    // 2. Check existing bound employee profile
    try {
      const empSnap = await getDoc(doc(db, 'employees', fbUser.uid));
      if (empSnap.exists()) {
        const data = empSnap.data();
        const profile: EmployeeRecord = {
          uid: empSnap.id,
          employeeId: String(data.employeeId || ''),
          employeeName: String(data.employeeName || ''),
          email: String(data.email || emailLower),
          authUid: String(data.authUid || fbUser.uid),
          inviteId: String(data.inviteId || ''),
          role: 'employee',
          active: Boolean(data.active),
          createdAt: tsToIso(data.createdAt),
          updatedAt: tsToIso(data.updatedAt),
        };

        if (!profile.active) {
          setUser({ uid: fbUser.uid, email: emailLower, role: 'employee', employeeProfile: profile });
          setRole('employee');
          setEmployeeProfile(profile);
          setAccessStatus('deactivated');
          setAuthReady(true);
          return;
        }

        setUser({ uid: fbUser.uid, email: emailLower, role: 'employee', employeeProfile: profile });
        setRole('employee');
        setEmployeeProfile(profile);
        setAccessStatus('authorized');
        setAuthError(null);
        setAuthReady(true);
        return;
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `employees/${fbUser.uid}`);
    }

    // 3. Atomic claim of admin-provisioned employeeInvite matching verified email
    try {
      const q = query(
        collection(db, 'employeeInvites'),
        where('email', '==', emailLower),
        limit(1),
      );
      const inviteSnap = await getDocs(q);
      if (!inviteSnap.empty) {
        const inviteDoc = inviteSnap.docs[0];
        const inv = inviteDoc.data();

        if (!inv.active) {
          setUser({ uid: fbUser.uid, email: emailLower, role: 'employee', employeeProfile: null });
          setRole(null);
          setEmployeeProfile(null);
          setAccessStatus('deactivated');
          setAuthReady(true);
          return;
        }

        if (!inv.claimedUid) {
          const batch = writeBatch(db);
          batch.set(doc(db, 'employees', fbUser.uid), {
            employeeId: String(inv.employeeId),
            employeeName: String(inv.employeeName),
            email: emailLower,
            authUid: fbUser.uid,
            inviteId: inviteDoc.id,
            role: 'employee',
            active: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'employeeInvites', inviteDoc.id), {
            claimedUid: fbUser.uid,
            updatedAt: serverTimestamp(),
          });
          await batch.commit();

          const claimedProfile: EmployeeRecord = {
            uid: fbUser.uid,
            employeeId: String(inv.employeeId),
            employeeName: String(inv.employeeName),
            email: emailLower,
            authUid: fbUser.uid,
            inviteId: inviteDoc.id,
            role: 'employee',
            active: true,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          };
          setUser({
            uid: fbUser.uid,
            email: emailLower,
            role: 'employee',
            employeeProfile: claimedProfile,
          });
          setRole('employee');
          setEmployeeProfile(claimedProfile);
          setAccessStatus('authorized');
          setAuthError(null);
          setAuthReady(true);
          return;
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'employeeInvites');
    }

    // 4. Unprovisioned email
    setUser({ uid: fbUser.uid, email: emailLower, role: 'employee', employeeProfile: null });
    setRole(null);
    setEmployeeProfile(null);
    setAccessStatus('unauthorized');
    setAuthReady(true);
  }, []);

  useEffect(() => {
    void testConnection();
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        setUser(null);
        setRole(null);
        setEmployeeProfile(null);
        setAccessStatus('unauthenticated');
        setAuthReady(true);
        return;
      }
      setAccessStatus('loading');
      void resolvePortalUser(fbUser).catch((err) => {
        setAuthError(err instanceof Error ? err.message : 'Unable to verify portal access.');
        setAccessStatus('unauthorized');
        setAuthReady(true);
      });
    });
    return unsubscribe;
  }, [resolvePortalUser]);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      setAuthError(mapFirebaseAuthError(err));
    }
  };

  const sendPasswordReset = async (email: string) => {
    setAuthError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      throw new Error(mapFirebaseAuthError(err));
    }
  };

  const logout = async () => {
    setAuthError(null);
    await signOut(auth);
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
        sendPasswordReset,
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
