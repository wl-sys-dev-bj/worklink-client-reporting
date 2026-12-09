import React, { createContext, useContext, useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { BOOTSTRAP_ADMIN_EMAIL, type UserRole } from '../lib/domain';
import { writeAuditLog, type EmployeeRecord } from '../lib/firestoreApi';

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
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      setUser(firebaseUser);
      if (!firebaseUser) {
        setRole(null);
        setEmployeeProfile(null);
        setAccessStatus('unauthenticated');
        setAuthReady(true);
        return;
      }

      setAccessStatus('loading');
      try {
        const rawEmail = firebaseUser.email || firebaseUser.providerData?.[0]?.email || '';
        const emailLower = rawEmail.trim().toLowerCase();
        const isVerified = firebaseUser.emailVerified;

        // 1. Check Admin access (bootstrapped company admin or explicit /admins/{uid} doc)
        let isAdminUser = isVerified && emailLower === BOOTSTRAP_ADMIN_EMAIL;
        if (!isAdminUser && isVerified) {
          try {
            const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
            if (adminSnap.exists()) {
              isAdminUser = true;
            }
          } catch {
            // Non-admin or unverified read is expected to fail silently
          }
        }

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
        const empPath = `employees/${firebaseUser.uid}`;
        let empSnap;
        try {
          empSnap = await getDoc(doc(db, 'employees', firebaseUser.uid));
        } catch (err) {
          handleFirestoreError(err, OperationType.GET, empPath);
        }

        if (empSnap.exists()) {
          const empData = empSnap.data() as Omit<EmployeeRecord, 'uid'>;
          if (!empData.active) {
            setRole(null);
            setEmployeeProfile(null);
            setAccessStatus('deactivated');
            setAuthReady(true);
            return;
          }
          setRole('employee');
          setEmployeeProfile({ uid: empSnap.id, ...empData });
          setAccessStatus('authorized');
          setAuthReady(true);
          return;
        }

        // 3. Check if admin pre-provisioned an invite for this verified email
        const inviteQ = query(
          collection(db, 'employeeInvites'),
          where('email', '==', emailLower),
          limit(1),
        );
        let inviteSnap;
        try {
          inviteSnap = await getDocs(inviteQ);
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, 'employeeInvites');
        }

        if (inviteSnap.empty) {
          setRole(null);
          setEmployeeProfile(null);
          setAccessStatus('unauthorized');
          setAuthReady(true);
          return;
        }

        const inviteDoc = inviteSnap.docs[0];
        const inviteData = inviteDoc.data() as {
          employeeId: string;
          employeeName: string;
          email: string;
          active: boolean;
          claimedUid: string | null;
        };

        if (!inviteData.active) {
          setRole(null);
          setEmployeeProfile(null);
          setAccessStatus('deactivated');
          setAuthReady(true);
          return;
        }

        if (inviteData.claimedUid && inviteData.claimedUid !== firebaseUser.uid) {
          setRole(null);
          setEmployeeProfile(null);
          setAccessStatus('unauthorized');
          setAuthReady(true);
          return;
        }

        // Atomically bind authenticated UID to admin-provisioned employee identity
        const batch = writeBatch(db);
        batch.set(doc(db, 'employees', firebaseUser.uid), {
          employeeId: inviteData.employeeId,
          employeeName: inviteData.employeeName,
          email: inviteData.email,
          authUid: firebaseUser.uid,
          inviteId: inviteDoc.id,
          role: 'employee',
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'employeeInvites', inviteDoc.id), {
          claimedUid: firebaseUser.uid,
          updatedAt: serverTimestamp(),
        });
        await batch.commit();

        const createdEmp = await getDoc(doc(db, 'employees', firebaseUser.uid));
        if (createdEmp.exists()) {
          setRole('employee');
          setEmployeeProfile({
            uid: createdEmp.id,
            ...(createdEmp.data() as Omit<EmployeeRecord, 'uid'>),
          });
          setAccessStatus('authorized');
          await writeAuditLog({
            actorRole: 'employee',
            action: 'EMPLOYEE_ACCOUNT_LINKED',
            targetType: 'auth',
            targetId: firebaseUser.uid,
            summary: `Linked provisioned employee ${inviteData.employeeId} on first sign-in`,
          }).catch(() => undefined);
        } else {
          setAccessStatus('unauthorized');
        }
        setAuthReady(true);
      } catch (err) {
        console.error('Auth resolution failed:', err);
        setRole(null);
        setEmployeeProfile(null);
        setAccessStatus('unauthorized');
        setAuthReady(true);
      }
    });

    return () => unsubscribe();
  }, []);

  const signInWithGoogle = async () => {
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user?.email?.toLowerCase() === BOOTSTRAP_ADMIN_EMAIL) {
        await writeAuditLog({
          actorRole: 'admin',
          action: 'ADMIN_SIGN_IN',
          targetType: 'auth',
          targetId: cred.user.uid,
          summary: 'Administrator signed in',
        }).catch(() => undefined);
      }
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-blocked') {
        setAuthError(
          'Your browser blocked the Google sign-in popup. Please allow popups for this site and try again.',
        );
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setAuthError('Google sign-in popup was closed before completing. Please try again.');
      } else if (code === 'auth/unauthorized-domain') {
        setAuthError(
          `This domain (${window.location.hostname}) is not authorized in Firebase Authentication. Add it under Authentication → Settings → Authorized domains in Firebase Console.`,
        );
      } else if (code === 'auth/operation-not-allowed') {
        setAuthError(
          'Google Sign-In is disabled in Firebase Authentication. Enable Google under Authentication → Sign-in method.',
        );
      } else {
        setAuthError(
          `Google sign-in could not be completed${code ? ` (${code})` : ''}. Please try again.`,
        );
      }
    }
  };

  const signInWithEmail = async (email: string, password: string) => {
    setAuthError(null);
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch {
      // Generic message that never reveals whether an account exists
      setAuthError(
        'Invalid credentials or sign-in method not enabled. Please verify your details or contact your administrator.',
      );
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
      await sendPasswordResetEmail(auth, trimmed);
    } catch {
      // Intentionally swallow specific lookup errors to avoid account enumeration
    }
  };

  const logout = async () => {
    if (auth.currentUser && role) {
      await writeAuditLog({
        actorRole: role,
        action: 'USER_SIGN_OUT',
        targetType: 'auth',
        targetId: auth.currentUser.uid,
        summary: 'User signed out',
      }).catch(() => undefined);
    }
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
