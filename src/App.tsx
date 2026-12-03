import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import {
  LayoutDashboard,
  LogOut,
  Menu,
  Shield,
  Ticket,
  Users,
  X,
} from 'lucide-react';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  db,
  handleFirestoreError,
  OperationType,
} from './lib/firebase';
import { apiRequest } from './lib/apiClient';
import { useAuth } from './context/AuthContext';
import { LandingView } from './components/LandingView';
import { CustomerDashboard } from './components/CustomerDashboard';
import { StaffDashboard } from './components/StaffDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import type {
  AiInsightReport,
  AnalyticsSnapshot,
  Organization,
  QueueNotification,
  QueueTicket,
  ServicePoint,
  StaffDirectoryEntry,
  UserRole,
} from './types/linkqbase';

function sortByCreatedDesc<T extends { createdAt?: unknown }>(items: T[]): T[] {
  const getMs = (v: unknown): number => {
    if (!v) return 0;
    if (typeof v === 'object' && v !== null && 'toMillis' in v && typeof (v as { toMillis: () => number }).toMillis === 'function') {
      return (v as { toMillis: () => number }).toMillis();
    }
    if (typeof v === 'string') return Date.parse(v) || 0;
    return 0;
  };
  return [...items].sort((a, b) => getMs(b.createdAt) - getMs(a.createdAt));
}

export default function App() {
  const {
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
  } = useAuth();

  const [signingIn, setSigningIn] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [selectedOrgId, setSelectedOrgId] = useState<string>('esut');

  const [organizations, setOrganizations] = useState<Organization[]>([]);
  const [orgsLoaded, setOrgsLoaded] = useState(false);
  const [servicePoints, setServicePoints] = useState<ServicePoint[]>([]);
  const [myTickets, setMyTickets] = useState<QueueTicket[]>([]);
  const [opsTickets, setOpsTickets] = useState<QueueTicket[]>([]);
  const [notifications, setNotifications] = useState<QueueNotification[]>([]);
  const [analyticsSnapshots, setAnalyticsSnapshots] = useState<AnalyticsSnapshot[]>([]);
  const [staffDirectory, setStaffDirectory] = useState<StaffDirectoryEntry[]>([]);
  const [aiInsights, setAiInsights] = useState<AiInsightReport[]>([]);

  const autoSeedAttempted = useRef(false);

  const handleSignIn = async () => {
    setSigningIn(true);
    try {
      await signInWithGoogle();
    } catch {
      // AuthContext stores authError
    } finally {
      setSigningIn(false);
    }
  };

  // Real-time Firestore listeners (strictly attached only when user is authenticated)
  useEffect(() => {
    if (!user) {
      setOrganizations([]);
      setServicePoints([]);
      setMyTickets([]);
      setOpsTickets([]);
      setNotifications([]);
      setAnalyticsSnapshots([]);
      setStaffDirectory([]);
      setAiInsights([]);
      setOrgsLoaded(false);
      autoSeedAttempted.current = false;
      return;
    }

    const unsubs: Array<() => void> = [];

    unsubs.push(
      onSnapshot(
        query(collection(db, 'organizations'), where('isActive', '==', true)),
        (snap) => {
          const rows = snap.docs.map((d) => d.data() as Organization);
          setOrganizations(rows);
          setOrgsLoaded(true);
          if (rows.length > 0) {
            setSelectedOrgId((prev) =>
              rows.some((o) => o.id === prev) ? prev : rows[0].id
            );
          }
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'organizations')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'servicePoints'), where('status', 'in', ['open', 'paused', 'closed'])),
        (snap) => {
          setServicePoints(snap.docs.map((d) => d.data() as ServicePoint));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'servicePoints')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'tickets'), where('customerId', '==', user.uid)),
        (snap) => {
          setMyTickets(sortByCreatedDesc(snap.docs.map((d) => d.data() as QueueTicket)));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'tickets')
      )
    );

    unsubs.push(
      onSnapshot(
        query(collection(db, 'notifications'), where('recipientUid', '==', user.uid)),
        (snap) => {
          setNotifications(sortByCreatedDesc(snap.docs.map((d) => d.data() as QueueNotification)));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'notifications')
      )
    );

    const isBootstrapped =
      Boolean(user.emailVerified && user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL);

    if (isAdmin) {
      const ticketsQ = isBootstrapped
        ? collection(db, 'tickets')
        : query(collection(db, 'tickets'), where('adminUids', 'array-contains', user.uid));

      unsubs.push(
        onSnapshot(
          ticketsQ,
          (snap) => {
            setOpsTickets(sortByCreatedDesc(snap.docs.map((d) => d.data() as QueueTicket)));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'tickets')
        )
      );

      unsubs.push(
        onSnapshot(
          query(collection(db, 'analyticsSnapshots'), where('isDemoData', 'in', [true, false])),
          (snap) => {
            setAnalyticsSnapshots(snap.docs.map((d) => d.data() as AnalyticsSnapshot));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'analyticsSnapshots')
        )
      );

      const staffQ = isBootstrapped
        ? collection(db, 'staffDirectory')
        : query(collection(db, 'staffDirectory'), where('orgAdminUids', 'array-contains', user.uid));

      unsubs.push(
        onSnapshot(
          staffQ,
          (snap) => {
            setStaffDirectory(
              sortByCreatedDesc(snap.docs.map((d) => d.data() as StaffDirectoryEntry))
            );
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'staffDirectory')
        )
      );

      const insightsQ = isBootstrapped
        ? collection(db, 'aiInsights')
        : query(collection(db, 'aiInsights'), where('adminUids', 'array-contains', user.uid));

      unsubs.push(
        onSnapshot(
          insightsQ,
          (snap) => {
            setAiInsights(sortByCreatedDesc(snap.docs.map((d) => d.data() as AiInsightReport)));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'aiInsights')
        )
      );
    } else if (isStaff) {
      unsubs.push(
        onSnapshot(
          query(collection(db, 'tickets'), where('staffUids', 'array-contains', user.uid)),
          (snap) => {
            setOpsTickets(sortByCreatedDesc(snap.docs.map((d) => d.data() as QueueTicket)));
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'tickets')
        )
      );
    }

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [user, isAdmin, isStaff]);

  // Auto-seed ESUT demo organization on first Admin boot
  useEffect(() => {
    if (user && isAdmin && orgsLoaded && organizations.length === 0 && !autoSeedAttempted.current) {
      autoSeedAttempted.current = true;
      void apiRequest('/api/demo/seed-esut', { method: 'POST' }).catch(() => undefined);
    }
  }, [user, isAdmin, orgsLoaded, organizations.length]);

  const availableWorkspaces = useMemo(() => {
    const items: Array<{ id: UserRole; label: string; icon: typeof Ticket }> = [
      { id: 'customer', label: 'Customer Portal', icon: Ticket },
    ];
    if (isStaff || isAdmin) {
      items.push({ id: 'staff', label: 'Staff Desk', icon: Users });
    }
    if (isAdmin) {
      items.push({ id: 'admin', label: 'Admin Console', icon: Shield });
    }
    return items;
  }, [isStaff, isAdmin]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center">
        <div className="text-center space-y-2">
          <p className="text-xl font-bold text-[#101B32] font-display">LinkQBase</p>
          <p className="text-xs text-slate-500">Connecting to live queue network...</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <LandingView
        onSignIn={handleSignIn}
        signingIn={signingIn}
        authError={authError}
      />
    );
  }

  const currentWorkspaceLabel =
    availableWorkspaces.find((w) => w.id === activeWorkspaceRole)?.label ?? 'Customer Portal';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#101B32] flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col bg-[#101B32] text-white shrink-0 border-r border-slate-800">
        <div className="px-6 py-5 border-b border-white/10">
          <span className="text-lg font-bold tracking-tight font-display">LinkQBase</span>
          <p className="text-[11px] text-slate-400 mt-0.5">Connect. Queue. Get Served.</p>
        </div>

        <nav className="flex-1 p-4 space-y-1.5" aria-label="Workspace Navigation">
          <p className="px-3 py-1.5 text-[11px] font-medium text-slate-400">Workspaces</p>
          {availableWorkspaces.map((ws) => {
            const Icon = ws.icon;
            const active = activeWorkspaceRole === ws.id;
            return (
              <button
                key={ws.id}
                type="button"
                onClick={() => setActiveWorkspaceRole(ws.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#38BDF8] text-[#101B32] font-semibold'
                    : 'text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{ws.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-white/10 space-y-3">
          <div className="px-2">
            <p className="text-xs font-semibold text-white truncate">
              {profile?.displayName || user.displayName || 'User'}
            </p>
            <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
            <p className="text-[11px] text-[#38BDF8] mt-0.5 capitalize">
              Role: {isAdmin ? 'Admin' : isStaff ? 'Staff' : 'Customer'}
            </p>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-white/10 hover:bg-white/15 text-xs font-medium text-white rounded-lg transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50"
            onClick={() => setMobileNavOpen(false)}
          />
          <div className="relative w-64 bg-[#101B32] text-white flex flex-col z-10">
            <div className="px-5 py-4 border-b border-white/10 flex items-center justify-between">
              <span className="text-lg font-bold font-display">LinkQBase</span>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                className="p-1.5 text-slate-300 hover:text-white"
                aria-label="Close navigation"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <nav className="flex-1 p-4 space-y-1.5">
              {availableWorkspaces.map((ws) => {
                const Icon = ws.icon;
                const active = activeWorkspaceRole === ws.id;
                return (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => {
                      setActiveWorkspaceRole(ws.id);
                      setMobileNavOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                      active
                        ? 'bg-[#38BDF8] text-[#101B32] font-semibold'
                        : 'text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{ws.label}</span>
                  </button>
                );
              })}
            </nav>
            <div className="p-4 border-t border-white/10">
              <button
                type="button"
                onClick={signOut}
                className="w-full flex items-center justify-center gap-2 px-3 py-2 bg-white/10 text-xs font-medium text-white rounded-lg"
              >
                <LogOut className="w-3.5 h-3.5" />
                Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-[#101B32]"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm truncate">
              <LayoutDashboard className="w-4 h-4 text-[#0284C7] shrink-0" />
              <span className="font-semibold text-[#101B32] truncate">
                {currentWorkspaceLabel}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {availableWorkspaces.length > 1 && (
              <div className="hidden sm:flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {availableWorkspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => setActiveWorkspaceRole(ws.id)}
                    className={`px-3 py-1 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      activeWorkspaceRole === ws.id
                        ? 'bg-white text-[#101B32] shadow-sm'
                        : 'text-slate-600 hover:text-[#101B32]'
                    }`}
                  >
                    {ws.id === 'customer' ? 'Customer' : ws.id === 'staff' ? 'Staff' : 'Admin'}
                  </button>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={signOut}
              className="lg:hidden px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-200 rounded-lg whitespace-nowrap"
            >
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {activeWorkspaceRole === 'customer' && (
            <CustomerDashboard
              organizations={organizations}
              servicePoints={servicePoints}
              myTickets={myTickets}
              notifications={notifications}
              selectedOrgId={selectedOrgId}
              onSelectOrg={setSelectedOrgId}
              loadingData={!orgsLoaded}
            />
          )}

          {activeWorkspaceRole === 'staff' && (isStaff || isAdmin) && (
            <StaffDashboard servicePoints={servicePoints} tickets={opsTickets} />
          )}

          {activeWorkspaceRole === 'admin' && isAdmin && (
            <AdminDashboard
              organizations={organizations}
              servicePoints={servicePoints}
              tickets={opsTickets}
              analyticsSnapshots={analyticsSnapshots}
              staffDirectory={staffDirectory}
              aiInsights={aiInsights}
              selectedOrgId={selectedOrgId}
              onSelectOrg={setSelectedOrgId}
            />
          )}
        </main>
      </div>
    </div>
  );
}
