import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import type { UserProfile, UserRole } from '../types/linkqbase';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  loading: boolean;
  authError: string | null;
  isAdmin: boolean;
  isStaff: boolean;
  activeWorkspaceRole: UserRole;
  setActiveWorkspaceRole: (role: UserRole) => void;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [isStaff, setIsStaff] = useState(false);
  const [activeWorkspaceRole, setActiveWorkspaceRole] = useState<UserRole>('customer');

  const syncUserProfile = useCallback(async (fbUser: User) => {
    const email = (fbUser.email ?? '').toLowerCase();
    const isBootstrapped = Boolean(fbUser.emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL);

    let hasAdminDoc = false;
    try {
      const adminSnap = await getDoc(doc(db, 'admins', fbUser.uid));
      hasAdminDoc = adminSnap.exists();
    } catch {
      hasAdminDoc = false;
    }

    const adminPrivileged = isBootstrapped || hasAdminDoc;

    // Check staff directory invites matching verified email or uid
    let staffMatched = false;
    let staffOrgId = '';
    let staffServicePoints: string[] = [];

    if (fbUser.emailVerified && email) {
      try {
        const staffQ = query(collection(db, 'staffDirectory'), where('email', '==', email));
        const staffSnaps = await getDocs(staffQ);
        for (const sDoc of staffSnaps.docs) {
          const data = sDoc.data();
          if (data.status !== 'suspended') {
            staffMatched = true;
            staffOrgId = String(data.orgId ?? '');
            staffServicePoints = Array.isArray(data.assignedServicePointIds)
              ? data.assignedServicePointIds
              : [];
            if (!data.uid || data.status === 'invited') {
              await updateDoc(doc(db, 'staffDirectory', sDoc.id), {
                uid: fbUser.uid,
                status: 'active',
                updatedAt: serverTimestamp(),
              }).catch(() => undefined);
            }
          }
        }
      } catch {
        // Non-staff users won't match any staffDirectory rows
      }
    }

    const userRef = doc(db, 'users', fbUser.uid);
    let userProfile: UserProfile | null = null;

    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        userProfile = snap.data() as UserProfile;
      } else {
        const initialRole: UserRole = adminPrivileged ? 'admin' : 'customer';
        const newProfile = {
          uid: fbUser.uid,
          email: email || 'user@linkqbase.app',
          displayName: (fbUser.displayName || email.split('@')[0] || 'LinkQBase User').slice(0, 120),
          role: initialRole,
          organizationId: staffOrgId,
          assignedServicePointIds: staffServicePoints,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        await setDoc(userRef, newProfile);
        userProfile = {
          ...newProfile,
          role: initialRole,
        };
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${fbUser.uid}`);
    }

    const effectiveAdmin = adminPrivileged || userProfile?.role === 'admin';
    const effectiveStaff =
      effectiveAdmin || staffMatched || userProfile?.role === 'staff';

    setProfile(userProfile);
    setIsAdmin(effectiveAdmin);
    setIsStaff(effectiveStaff);

    if (effectiveAdmin) {
      setActiveWorkspaceRole((prev) => (prev === 'customer' ? 'admin' : prev));
    } else if (effectiveStaff) {
      setActiveWorkspaceRole((prev) => (prev === 'customer' ? 'staff' : prev));
    } else {
      setActiveWorkspaceRole('customer');
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setLoading(true);
      setAuthError(null);
      if (!fbUser) {
        setUser(null);
        setProfile(null);
        setIsAdmin(false);
        setIsStaff(false);
        setActiveWorkspaceRole('customer');
        setLoading(false);
        return;
      }
      setUser(fbUser);
      try {
        await syncUserProfile(fbUser);
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to load user profile.');
      } finally {
        setLoading(false);
      }
    });
    return () => unsub();
  }, [syncUserProfile]);

  const signInWithGoogle = useCallback(async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setAuthError(msg);
      throw err;
    }
  }, []);

  const signOut = useCallback(async () => {
    await firebaseSignOut(auth);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      await syncUserProfile(auth.currentUser);
    }
  }, [syncUserProfile]);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        loading,
        authError,
        isAdmin,
        isStaff,
        activeWorkspaceRole,
        setActiveWorkspaceRole,
        signInWithGoogle,
        signOut,
        refreshProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
