import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Building2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  UserPlus,
  Wrench,
} from 'lucide-react';
import {
  arrayRemove,
  arrayUnion,
  doc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { apiRequest } from '../lib/apiClient';
import {
  BLUEPRINT_LIMITS,
  type AiInsightReport,
  type AnalyticsSnapshot,
  type Organization,
  type QueueTicket,
  type ServicePoint,
  type StaffDirectoryEntry,
} from '../types/linkqbase';
import { useAuth } from '../context/AuthContext';

interface AdminDashboardProps {
  organizations: Organization[];
  servicePoints: ServicePoint[];
  tickets: QueueTicket[];
  analyticsSnapshots: AnalyticsSnapshot[];
  staffDirectory: StaffDirectoryEntry[];
  aiInsights: AiInsightReport[];
  selectedOrgId: string;
  onSelectOrg: (orgId: string) => void;
}

export function AdminDashboard({
  organizations,
  servicePoints,
  tickets,
  analyticsSnapshots,
  staffDirectory,
  aiInsights,
  selectedOrgId,
  onSelectOrg,
}: AdminDashboardProps) {
  const { user, isAdmin } = useAuth();
  const [adminTab, setAdminTab] = useState<'overview' | 'desks' | 'staff'>('overview');
  const [busy, setBusy] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // New Service Point Form
  const [spName, setSpName] = useState('');
  const [spPrefix, setSpPrefix] = useState('');
  const [spLocation, setSpLocation] = useState('');
  const [spDescription, setSpDescription] = useState('');
  const [spAvgMin, setSpAvgMin] = useState(8);

  // New Organization Form
  const [orgName, setOrgName] = useState('');
  const [orgCode, setOrgCode] = useState('');
  const [orgLocation, setOrgLocation] = useState('');

  // Invite / Edit Staff Form
  const [editingStaffId, setEditingStaffId] = useState<string | null>(null);
  const [staffEmail, setStaffEmail] = useState('');
  const [staffName, setStaffName] = useState('');
  const [staffSpIds, setStaffSpIds] = useState<string[]>([]);

  const selectedOrg = useMemo(
    () => organizations.find((o) => o.id === selectedOrgId) ?? organizations[0] ?? null,
    [organizations, selectedOrgId]
  );

  const orgServicePoints = useMemo(
    () =>
      servicePoints
        .filter((sp) => !selectedOrg || sp.orgId === selectedOrg.id)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [servicePoints, selectedOrg]
  );

  const orgTickets = useMemo(
    () => tickets.filter((t) => !selectedOrg || t.orgId === selectedOrg.id),
    [tickets, selectedOrg]
  );

  const orgSnapshots = useMemo(
    () =>
      analyticsSnapshots
        .filter((s) => !selectedOrg || s.orgId === selectedOrg.id)
        .sort((a, b) => a.hourLabel.localeCompare(b.hourLabel)),
    [analyticsSnapshots, selectedOrg]
  );

  const orgStaff = useMemo(
    () => staffDirectory.filter((s) => !selectedOrg || s.orgId === selectedOrg.id),
    [staffDirectory, selectedOrg]
  );

  const editingStaffEntry = useMemo(
    () => orgStaff.find((s) => s.id === editingStaffId) ?? null,
    [orgStaff, editingStaffId]
  );

  const canManageStaffAccess = Boolean(
    user &&
      user.emailVerified &&
      selectedOrg &&
      (isAdmin || selectedOrg.adminUids.includes(user.uid))
  );

  const latestInsight = useMemo(() => {
    const filtered = aiInsights.filter((i) => !selectedOrg || i.orgId === selectedOrg.id);
    return filtered[0] ?? null;
  }, [aiInsights, selectedOrg]);

  const kpis = useMemo(() => {
    const uniqueCustomers = new Set(orgTickets.map((t) => t.customerId)).size;
    const activeQueues = orgServicePoints.filter((sp) => sp.status === 'open').length;
    const totalIssued = orgTickets.length;
    const completedTickets = orgTickets.filter((t) => t.status === 'completed');
    const completedServices = completedTickets.length;

    const waitedTickets = orgTickets.filter(
      (t) =>
        t.status === 'called' ||
        t.status === 'serving' ||
        t.status === 'completed' ||
        t.actualWaitMinutes > 0
    );
    const avgWait =
      waitedTickets.length > 0
        ? Math.round(
            waitedTickets.reduce((sum, t) => sum + (t.actualWaitMinutes || 0), 0) /
              waitedTickets.length
          )
        : 0;

    const measuredServiceTickets = completedTickets.filter((t) => t.serviceDurationMinutes > 0);
    const avgServiceDuration =
      measuredServiceTickets.length > 0
        ? Number(
            (
              measuredServiceTickets.reduce((sum, t) => sum + t.serviceDurationMinutes, 0) /
              measuredServiceTickets.length
            ).toFixed(1)
          )
        : 0;

    return {
      uniqueCustomers,
      activeQueues,
      totalIssued,
      completedServices,
      avgWait,
      avgServiceDuration,
    };
  }, [orgTickets, orgServicePoints]);

  const servicePointChartData = useMemo(
    () =>
      orgServicePoints.map((sp) => {
        const spTickets = orgTickets.filter((t) => t.servicePointId === sp.id);
        const completed = spTickets.filter((t) => t.status === 'completed');
        const waiting = spTickets.filter((t) => t.status === 'waiting').length;
        const measured = completed.filter((t) => t.serviceDurationMinutes > 0);
        const avgService =
          measured.length > 0
            ? Number(
                (
                  measured.reduce((sum, t) => sum + t.serviceDurationMinutes, 0) / measured.length
                ).toFixed(1)
              )
            : 0;

        return {
          name: sp.prefix,
          fullName: sp.name,
          waiting,
          completed: completed.length,
          avgService,
        };
      }),
    [orgServicePoints, orgTickets]
  );

  const handleSeedEsut = async () => {
    setStatusBanner(null);
    setBusy('seed');
    try {
      const res = await apiRequest<{ alreadySeeded: boolean }>('/api/demo/seed-esut', {
        method: 'POST',
      });
      setStatusBanner({
        type: 'success',
        text: res.alreadySeeded
          ? 'ESUT demonstration organization is already active.'
          : 'ESUT organization and 5 service points initialized successfully.',
      });
      onSelectOrg('esut');
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to seed ESUT demo.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleGenerateInsights = async () => {
    if (!selectedOrg) return;
    setStatusBanner(null);
    setBusy('ai');
    try {
      const liveServicePoints = orgServicePoints.map((sp) => {
        const spTickets = orgTickets.filter((t) => t.servicePointId === sp.id);
        const waitingCount = spTickets.filter((t) => t.status === 'waiting').length;
        const completedTickets = spTickets.filter((t) => t.status === 'completed');
        const skippedCount = spTickets.filter((t) => t.status === 'skipped').length;
        const measured = completedTickets.filter((t) => t.serviceDurationMinutes > 0);
        const measuredAvgService =
          measured.length > 0
            ? Number(
                (
                  measured.reduce((sum, t) => sum + t.serviceDurationMinutes, 0) / measured.length
                ).toFixed(1)
              )
            : 0;

        return {
          name: sp.name,
          prefix: sp.prefix,
          status: sp.status,
          waitingCount,
          completedCount: completedTickets.length,
          skippedCount,
          avgServiceMinutes: measuredAvgService,
          operatingHoursStart: sp.operatingHoursStart,
          operatingHoursEnd: sp.operatingHoursEnd,
        };
      });

      const liveSnapshots = orgSnapshots
        .filter((s) => !s.isDemoData)
        .map((s) => ({
          hourLabel: s.hourLabel,
          servicePointName: s.servicePointName,
          ticketsIssued: s.ticketsIssued,
          ticketsCompleted: s.ticketsCompleted,
          ticketsSkipped: s.ticketsSkipped,
          avgWaitMinutes: s.avgWaitMinutes,
          avgServiceMinutes: s.avgServiceMinutes,
          isDemoData: s.isDemoData,
        }));

      await apiRequest<AiInsightReport>('/api/ai/insights', {
        method: 'POST',
        body: {
          orgId: selectedOrg.id,
          orgName: selectedOrg.name,
          adminUids: selectedOrg.adminUids,
          saveToFirestore: true,
          liveSummary: {
            totalTickets: kpis.totalIssued,
            completedTickets: kpis.completedServices,
            activeTickets: orgTickets.filter(
              (t) => t.status === 'waiting' || t.status === 'called' || t.status === 'serving'
            ).length,
            skippedTickets: orgTickets.filter((t) => t.status === 'skipped').length,
            uniqueCustomers: kpis.uniqueCustomers,
            openQueues: orgServicePoints.filter((sp) => sp.status === 'open').length,
            pausedQueues: orgServicePoints.filter((sp) => sp.status === 'paused').length,
            closedQueues: orgServicePoints.filter((sp) => sp.status === 'closed').length,
            avgWaitMinutes: kpis.avgWait,
            avgServiceMinutes: kpis.avgServiceDuration,
          },
          servicePoints: liveServicePoints,
          hourlySnapshots: liveSnapshots,
        },
      });
      setStatusBanner({
        type: 'success',
        text: 'Gemini AI operational insights generated and saved.',
      });
    } catch (err) {
      setStatusBanner({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to generate AI insights.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleToggleOperatingHoursEnforcement = async () => {
    if (!selectedOrg) return;
    try {
      await updateDoc(doc(db, 'organizations', selectedOrg.id), {
        enforceOperatingHours: !selectedOrg.enforceOperatingHours,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `organizations/${selectedOrg.id}`);
    }
  };

  const handleUpdateOrgHours = async (start: string, end: string) => {
    if (!selectedOrg) return;
    if (!BLUEPRINT_LIMITS.TIME_PATTERN.test(start) || !BLUEPRINT_LIMITS.TIME_PATTERN.test(end)) {
      return;
    }
    try {
      await updateDoc(doc(db, 'organizations', selectedOrg.id), {
        operatingHoursStart: start,
        operatingHoursEnd: end,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `organizations/${selectedOrg.id}`);
    }
  };

  const handleCreateServicePoint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg || !user) return;
    const cleanName = spName.trim().slice(0, BLUEPRINT_LIMITS.SP_NAME_MAX);
    const cleanPrefix = spPrefix
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9]/g, '')
      .slice(0, BLUEPRINT_LIMITS.SP_PREFIX_MAX);
    if (cleanName.length < 2 || cleanPrefix.length < 2) {
      setStatusBanner({
        type: 'error',
        text: 'Service point name and 2–6 character alphanumeric prefix are required.',
      });
      return;
    }

    const spId = `${selectedOrg.id}-${cleanPrefix.toLowerCase()}-${Date.now().toString().slice(-4)}`;
    const today = new Date().toISOString().slice(0, 10);

    setBusy('create-sp');
    try {
      await setDoc(doc(db, 'servicePoints', spId), {
        id: spId,
        orgId: selectedOrg.id,
        name: cleanName,
        prefix: cleanPrefix,
        description:
          spDescription.trim().slice(0, BLUEPRINT_LIMITS.SP_DESC_MAX) ||
          `${cleanName} service counter`,
        location:
          spLocation.trim().slice(0, BLUEPRINT_LIMITS.SP_LOCATION_MAX) || selectedOrg.location,
        status: 'open',
        operatingHoursStart: selectedOrg.operatingHoursStart,
        operatingHoursEnd: selectedOrg.operatingHoursEnd,
        sessionDate: today,
        lastSequenceNumber: 0,
        waitingCount: 0,
        completedCount: 0,
        skippedCount: 0,
        avgServiceMinutes: Math.max(1, Math.min(240, Number(spAvgMin) || 8)),
        totalServedDurationMinutes: 0,
        currentTicketId: '',
        currentTicketNumber: '',
        currentCustomerName: '',
        nextTicketNumber: '',
        staffUids: [user.uid],
        adminUids: selectedOrg.adminUids,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSpName('');
      setSpPrefix('');
      setSpLocation('');
      setSpDescription('');
      setStatusBanner({ type: 'success', text: `Created service point "${cleanName}".` });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `servicePoints/${spId}`);
    } finally {
      setBusy(null);
    }
  };

  const handleCreateOrganization = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const cleanName = orgName.trim().slice(0, BLUEPRINT_LIMITS.ORG_NAME_MAX);
    const cleanCode = orgCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_-]/g, '')
      .slice(0, BLUEPRINT_LIMITS.ORG_CODE_MAX);
    if (cleanName.length < 2 || cleanCode.length < 2) {
      setStatusBanner({
        type: 'error',
        text: 'Organization name and 2–16 character code are required.',
      });
      return;
    }

    const newOrgId = `${cleanCode.toLowerCase()}-${Date.now().toString().slice(-4)}`;
    setBusy('create-org');
    try {
      await setDoc(doc(db, 'organizations', newOrgId), {
        id: newOrgId,
        name: cleanName,
        code: cleanCode,
        description: `${cleanName} digital queue network`,
        location: orgLocation.trim().slice(0, BLUEPRINT_LIMITS.ORG_LOCATION_MAX) || 'Main Campus',
        operatingHoursStart: '08:00',
        operatingHoursEnd: '17:00',
        enforceOperatingHours: false,
        isActive: true,
        adminUids: [user.uid],
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setOrgName('');
      setOrgCode('');
      setOrgLocation('');
      onSelectOrg(newOrgId);
      setStatusBanner({ type: 'success', text: `Organization "${cleanName}" created.` });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `organizations/${newOrgId}`);
    } finally {
      setBusy(null);
    }
  };

  const resetStaffForm = () => {
    setEditingStaffId(null);
    setStaffEmail('');
    setStaffName('');
    setStaffSpIds([]);
  };

  const handleStartEditStaff = (entry: StaffDirectoryEntry) => {
    setStatusBanner(null);
    setEditingStaffId(entry.id);
    setStaffName(entry.displayName);
    setStaffEmail(entry.email);
    setStaffSpIds(Array.isArray(entry.assignedServicePointIds) ? [...entry.assignedServicePointIds] : []);
  };

  const handleInviteStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrg || !user) return;
    if (!canManageStaffAccess) {
      setStatusBanner({
        type: 'error',
        text: 'Unauthorized: Organization Administrator permission is required to manage staff.',
      });
      return;
    }

    if (editingStaffEntry) {
      const validOrgSpIds = new Set(orgServicePoints.map((sp) => sp.id));
      const nextAssignedIds = Array.from(
        new Set(staffSpIds.filter((id) => validOrgSpIds.has(id)))
      ).slice(0, 20);

      setBusy('update-staff');
      try {
        await updateDoc(doc(db, 'staffDirectory', editingStaffEntry.id), {
          assignedServicePointIds: nextAssignedIds,
          updatedAt: serverTimestamp(),
        });
        const nextMsg = editingStaffEntry.uid
          ? `Updated desk assignment for ${editingStaffEntry.displayName} (${nextAssignedIds.length} desk(s)). Click "Sync Desk Access" to apply UID permissions.`
          : `Updated desk assignment for ${editingStaffEntry.displayName} (${nextAssignedIds.length} desk(s)). Status remains awaiting Google sign-in UID.`;
        resetStaffForm();
        setStatusBanner({ type: 'success', text: nextMsg });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `staffDirectory/${editingStaffEntry.id}`);
      } finally {
        setBusy(null);
      }
      return;
    }

    const email = staffEmail.trim().toLowerCase().slice(0, BLUEPRINT_LIMITS.EMAIL_MAX);
    const displayName = staffName.trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
    if (!email.includes('@') || !displayName) {
      setStatusBanner({ type: 'error', text: 'Valid staff email and full name are required.' });
      return;
    }

    const duplicate = orgStaff.find((s) => s.email.toLowerCase() === email);
    if (duplicate) {
      setStatusBanner({
        type: 'error',
        text: `A staff record for ${email} already exists. Use "Edit Desks" on their existing row instead of creating a duplicate.`,
      });
      return;
    }

    const staffId = `stf_${Date.now()}`;
    setBusy('invite-staff');
    try {
      await setDoc(doc(db, 'staffDirectory', staffId), {
        id: staffId,
        orgId: selectedOrg.id,
        email,
        displayName,
        uid: '',
        assignedServicePointIds:
          staffSpIds.length > 0 ? staffSpIds.slice(0, 20) : orgServicePoints.map((sp) => sp.id).slice(0, 5),
        orgAdminUids: selectedOrg.adminUids,
        status: 'invited',
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      resetStaffForm();
      setStatusBanner({
        type: 'success',
        text: `Staff invitation saved for ${email}. Once they sign in with Google, click "Sync Desk Access" to authorize their UID on assigned service points.`,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `staffDirectory/${staffId}`);
    } finally {
      setBusy(null);
    }
  };

  const handleSyncStaffDeskAccess = async (entry: StaffDirectoryEntry) => {
    if (!user || !canManageStaffAccess) {
      setStatusBanner({
        type: 'error',
        text: 'Unauthorized: Organization Administrator permission is required to sync desk access.',
      });
      return;
    }
    if (!entry.uid) {
      setStatusBanner({
        type: 'error',
        text: `Cannot sync desk access for ${entry.displayName}: Awaiting Sign-In UID.`,
      });
      return;
    }
    if (entry.status === 'suspended') {
      setStatusBanner({
        type: 'error',
        text: `Cannot sync desk access while ${entry.displayName} is suspended.`,
      });
      return;
    }

    setBusy(`sync-${entry.id}`);
    const targetSet = new Set(entry.assignedServicePointIds);
    let addedCount = 0;
    let removedCount = 0;

    try {
      for (const sp of orgServicePoints) {
        const isAuthorizedForSp = isAdmin || sp.adminUids.includes(user.uid);
        if (!isAuthorizedForSp) {
          throw new Error(`Unauthorized to modify service point ${sp.name}.`);
        }

        const shouldHaveAccess = targetSet.has(sp.id);
        const currentlyHasAccess = sp.staffUids.includes(entry.uid);

        if (shouldHaveAccess && !currentlyHasAccess) {
          if (sp.staffUids.length >= 25) {
            throw new Error(`Service point ${sp.name} has reached the maximum of 25 staff UIDs.`);
          }
          await updateDoc(doc(db, 'servicePoints', sp.id), {
            staffUids: arrayUnion(entry.uid),
            updatedAt: serverTimestamp(),
          });
          addedCount += 1;
        } else if (!shouldHaveAccess && currentlyHasAccess) {
          await updateDoc(doc(db, 'servicePoints', sp.id), {
            staffUids: arrayRemove(entry.uid),
            updatedAt: serverTimestamp(),
          });
          removedCount += 1;
        }
      }

      setStatusBanner({
        type: 'success',
        text:
          addedCount === 0 && removedCount === 0
            ? `Desk access for ${entry.displayName} is already in sync (${entry.assignedServicePointIds.length} assigned desk(s)).`
            : `Synced desk access for ${entry.displayName}: added to ${addedCount} desk(s), removed from ${removedCount} unassigned desk(s).`,
      });
    } catch (err) {
      if (err instanceof Error && (err.message.startsWith('Unauthorized') || err.message.includes('maximum of 25'))) {
        setStatusBanner({ type: 'error', text: err.message });
      } else {
        handleFirestoreError(err, OperationType.UPDATE, `servicePoints/${entry.assignedServicePointIds[0] ?? ''}`);
      }
    } finally {
      setBusy(null);
    }
  };

  const handleToggleStaffStatus = async (entry: StaffDirectoryEntry) => {
    if (!canManageStaffAccess) {
      setStatusBanner({
        type: 'error',
        text: 'Unauthorized: Organization Administrator permission is required to change staff status.',
      });
      return;
    }
    const nextStatus = entry.status === 'suspended' ? (entry.uid ? 'active' : 'invited') : 'suspended';
    try {
      await updateDoc(doc(db, 'staffDirectory', entry.id), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `staffDirectory/${entry.id}`);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Org Selector */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Organization Administrator Console</p>
          <div className="flex flex-wrap items-center gap-3 mt-1.5">
            {organizations.length > 0 ? (
              <select
                aria-label="Select Organization"
                value={selectedOrg?.id ?? ''}
                onChange={(e) => onSelectOrg(e.target.value)}
                className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-base font-bold text-[#101B32] focus:outline-none focus:ring-2 focus:ring-[#38BDF8]"
              >
                {organizations.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name} ({org.code})
                  </option>
                ))}
              </select>
            ) : (
              <h1 className="text-xl font-bold text-[#101B32]">No Organizations Yet</h1>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {[
              { id: 'overview', label: 'Analytics & AI' },
              { id: 'desks', label: 'Desks & Hours' },
              { id: 'staff', label: 'Staff Access' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAdminTab(tab.id as 'overview' | 'desks' | 'staff')}
                className={`px-3.5 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  adminTab === tab.id
                    ? 'bg-white text-[#101B32] shadow-sm'
                    : 'text-slate-600 hover:text-[#101B32]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {!organizations.some((o) => o.id === 'esut') && (
            <button
              type="button"
              onClick={handleSeedEsut}
              disabled={busy !== null}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#101B32] text-white text-xs font-semibold rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Initialize ESUT Demo
            </button>
          )}
        </div>
      </section>

      {statusBanner && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-4 ${
            statusBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{statusBanner.text}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="text-xs font-semibold underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 6 Required KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        {[
          { label: 'Total Customers', value: String(kpis.uniqueCustomers), color: 'text-[#101B32]' },
          { label: 'Active Queues', value: String(kpis.activeQueues), color: 'text-[#22C55E]' },
          { label: 'Tickets Issued', value: String(kpis.totalIssued), color: 'text-[#101B32]' },
          { label: 'Completed Services', value: String(kpis.completedServices), color: 'text-[#0284C7]' },
          { label: 'Avg Waiting Time', value: `${kpis.avgWait}m`, color: 'text-[#101B32]' },
          { label: 'Avg Service Duration', value: `${kpis.avgServiceDuration}m`, color: 'text-[#101B32]' },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">{kpi.label}</p>
            <p className={`font-mono text-2xl font-bold mt-1 ${kpi.color}`}>{kpi.value}</p>
          </div>
        ))}
      </div>

      {adminTab === 'overview' && (
        <>
          {/* Charts Grid */}
          <div className="grid lg:grid-cols-12 gap-6">
            <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-5">
                <div>
                  <h2 className="text-base font-semibold text-[#101B32]">
                    Hourly Queue Throughput & Wait Profile
                  </h2>
                  <p className="text-xs text-slate-500">
                    {orgSnapshots.some((s) => s.isDemoData)
                      ? 'Demo Baseline Data (tagged isDemoData) — live KPIs above reflect actual database tickets'
                      : 'Live organizational throughput snapshots'}
                  </p>
                </div>
                <span className="text-xs font-mono text-slate-500">
                  {orgSnapshots.some((s) => s.isDemoData) ? 'DEMO BASELINE · ' : ''}
                  {orgSnapshots.length} intervals
                </span>
              </div>

              <div className="h-72 w-full">
                {orgSnapshots.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-sm text-slate-500">
                    No hourly snapshot records available yet.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={orgSnapshots}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="hourLabel" tick={{ fontSize: 12, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 12, fill: '#64748B' }} />
                      <Tooltip />
                      <Area
                        type="monotone"
                        dataKey="ticketsIssued"
                        name="Tickets Issued"
                        stroke="#101B32"
                        fill="#38BDF8"
                        fillOpacity={0.25}
                        strokeWidth={2}
                      />
                      <Area
                        type="monotone"
                        dataKey="ticketsCompleted"
                        name="Completed"
                        stroke="#22C55E"
                        fill="#22C55E"
                        fillOpacity={0.15}
                        strokeWidth={2}
                      />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>

            <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
              <div className="mb-5">
                <h2 className="text-base font-semibold text-[#101B32]">
                  Service Point Load & Avg Duration
                </h2>
                <p className="text-xs text-slate-500">
                  Live waiting count vs average service minutes per desk
                </p>
              </div>

              <div className="h-72 w-full">
                {servicePointChartData.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-sm text-slate-500">
                    No service points configured.
                  </div>
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={servicePointChartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis dataKey="name" tick={{ fontSize: 12, fill: '#64748B' }} />
                      <YAxis tick={{ fontSize: 12, fill: '#64748B' }} />
                      <Tooltip />
                      <Bar dataKey="completed" name="Completed" fill="#101B32" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="waiting" name="Waiting Now" fill="#38BDF8" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="avgService" name="Avg Min" fill="#22C55E" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>
          </div>

          {/* Gemini AI Operational Insights */}
          <section className="bg-[#101B32] text-white rounded-xl p-6 border border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-white/10 pb-5 mb-5">
              <div>
                <div className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-[#38BDF8]" />
                  <h2 className="text-lg font-semibold">AI Operational Intelligence</h2>
                </div>
                <p className="text-xs text-slate-300 mt-1">
                  Identifies recurring service delays, bottlenecks, and staffing recommendations from
                  live telemetry.
                </p>
              </div>

              <button
                type="button"
                onClick={handleGenerateInsights}
                disabled={busy !== null || !selectedOrg}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#38BDF8] text-[#101B32] text-xs font-bold rounded-lg hover:bg-sky-300 transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="w-4 h-4" />
                {busy === 'ai' ? 'Analyzing Telemetry...' : 'Generate AI Insights'}
              </button>
            </div>

            {!latestInsight ? (
              <div className="py-8 text-center">
                <p className="text-sm text-slate-200">
                  No AI operational report generated yet for {selectedOrg?.name ?? 'this organization'}.
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Click Generate AI Insights to analyze current queue pressure and hourly delay patterns.
                </p>
              </div>
            ) : (
              <div className="grid lg:grid-cols-12 gap-6">
                <div className="lg:col-span-5 space-y-4">
                  <div className="bg-white/5 border border-white/10 rounded-xl p-4">
                    <p className="text-xs text-[#38BDF8] font-medium">Executive Summary</p>
                    <p className="text-sm text-slate-100 leading-relaxed mt-1.5">
                      {latestInsight.summary}
                    </p>
                  </div>
                  <div className="bg-white/5 border border-white/10 rounded-xl p-4">
                    <p className="text-xs text-amber-300 font-medium">Primary Bottleneck</p>
                    <p className="text-base font-bold text-white mt-1">
                      {latestInsight.bottleneckServicePoint}
                    </p>
                  </div>
                </div>

                <div className="lg:col-span-7 grid sm:grid-cols-2 gap-4">
                  <div className="bg-white/5 border border-white/10 rounded-xl p-4">
                    <p className="text-xs text-slate-300 font-semibold mb-3">
                      Recurring Service Delays
                    </p>
                    <ul className="space-y-2.5 text-xs text-slate-200 leading-relaxed">
                      {latestInsight.recurringDelays.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="font-mono text-[#38BDF8]">0{idx + 1}.</span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="bg-white/5 border border-white/10 rounded-xl p-4">
                    <p className="text-xs text-[#22C55E] font-semibold mb-3">
                      Operational Recommendations
                    </p>
                    <ul className="space-y-2.5 text-xs text-slate-200 leading-relaxed">
                      {latestInsight.recommendations.map((rec, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="font-mono text-[#22C55E]">0{idx + 1}.</span>
                          <span>{rec}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      {adminTab === 'desks' && (
        <div className="grid lg:grid-cols-12 gap-6">
          {/* Service Points Table & Operating Hours */}
          <section className="lg:col-span-7 space-y-6">
            {selectedOrg && (
              <div className="bg-white border border-slate-200 rounded-xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
                  <div>
                    <h2 className="text-base font-semibold text-[#101B32]">
                      Operating Hours Configuration
                    </h2>
                    <p className="text-xs text-slate-500">
                      Configure session window for {selectedOrg.name}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleToggleOperatingHoursEnforcement}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                      selectedOrg.enforceOperatingHours
                        ? 'bg-[#101B32] text-white border-[#101B32]'
                        : 'bg-slate-50 text-slate-700 border-slate-200'
                    }`}
                  >
                    {selectedOrg.enforceOperatingHours
                      ? 'Strict Hours: Enforced'
                      : 'Strict Hours: Flexible (Demo 24/7)'}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <label className="text-xs text-slate-600 block">
                    Opens At
                    <input
                      type="time"
                      defaultValue={selectedOrg.operatingHoursStart}
                      onBlur={(e) =>
                        void handleUpdateOrgHours(e.target.value, selectedOrg.operatingHoursEnd)
                      }
                      className="mt-1 w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono text-[#101B32]"
                    />
                  </label>
                  <label className="text-xs text-slate-600 block">
                    Closes At
                    <input
                      type="time"
                      defaultValue={selectedOrg.operatingHoursEnd}
                      onBlur={(e) =>
                        void handleUpdateOrgHours(selectedOrg.operatingHoursStart, e.target.value)
                      }
                      className="mt-1 w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-sm font-mono text-[#101B32]"
                    />
                  </label>
                </div>
              </div>
            )}

            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold text-[#101B32] flex items-center gap-2">
                  <Wrench className="w-4 h-4 text-[#0284C7]" />
                  Service Points ({orgServicePoints.length})
                </h2>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2 pr-3 font-medium">Desk</th>
                      <th className="py-2 pr-3 font-medium">Prefix</th>
                      <th className="py-2 pr-3 font-medium">Waiting</th>
                      <th className="py-2 pr-3 font-medium">Avg Dur</th>
                      <th className="py-2 font-medium text-right">Control</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {orgServicePoints.map((sp) => (
                      <tr key={sp.id}>
                        <td className="py-3 pr-3 font-medium text-[#101B32]">{sp.name}</td>
                        <td className="py-3 pr-3 font-mono text-xs text-slate-500">{sp.prefix}</td>
                        <td className="py-3 pr-3 font-mono">
                          {
                            orgTickets.filter(
                              (t) => t.servicePointId === sp.id && t.status === 'waiting'
                            ).length
                          }
                        </td>
                        <td className="py-3 pr-3 font-mono">{sp.avgServiceMinutes}m</td>
                        <td className="py-3 text-right">
                          <select
                            aria-label={`Status for ${sp.name}`}
                            value={sp.status}
                            onChange={(e) =>
                              void apiRequest('/api/queue/status', {
                                method: 'POST',
                                body: { servicePointId: sp.id, status: e.target.value },
                              })
                            }
                            className="px-2.5 py-1 text-xs border border-slate-200 rounded-md bg-slate-50"
                          >
                            <option value="open">Open</option>
                            <option value="paused">Paused</option>
                            <option value="closed">Closed</option>
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>

          {/* Create Service Point & Create Org */}
          <section className="lg:col-span-5 space-y-6">
            <form
              onSubmit={handleCreateServicePoint}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h2 className="text-base font-semibold text-[#101B32] flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#0284C7]" />
                Add Service Point
              </h2>
              <div className="grid grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={spName}
                  onChange={(e) => setSpName(e.target.value)}
                  placeholder="Desk name (e.g., Bursary)"
                  className="col-span-2 px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  required
                  value={spPrefix}
                  onChange={(e) => setSpPrefix(e.target.value.toUpperCase())}
                  placeholder="Prefix (BUR)"
                  maxLength={6}
                  className="px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <input
                  type="text"
                  value={spLocation}
                  onChange={(e) => setSpLocation(e.target.value)}
                  placeholder="Building / Room"
                  className="col-span-2 px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={spAvgMin}
                  onChange={(e) => setSpAvgMin(Number(e.target.value))}
                  placeholder="Avg min"
                  className="px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <input
                type="text"
                value={spDescription}
                onChange={(e) => setSpDescription(e.target.value)}
                placeholder="Services handled at this counter"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
              <button
                type="submit"
                disabled={busy !== null || !selectedOrg}
                className="w-full py-2.5 bg-[#101B32] text-white text-xs font-semibold rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {busy === 'create-sp' ? 'Creating...' : 'Create Service Point'}
              </button>
            </form>

            <form
              onSubmit={handleCreateOrganization}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <h2 className="text-base font-semibold text-[#101B32] flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#0284C7]" />
                Create New Organization
              </h2>
              <div className="grid grid-cols-3 gap-3">
                <input
                  type="text"
                  required
                  value={orgName}
                  onChange={(e) => setOrgName(e.target.value)}
                  placeholder="Organization name"
                  className="col-span-2 px-3 py-2 text-sm border border-slate-200 rounded-lg"
                />
                <input
                  type="text"
                  required
                  value={orgCode}
                  onChange={(e) => setOrgCode(e.target.value.toUpperCase())}
                  placeholder="Code"
                  maxLength={12}
                  className="px-3 py-2 text-sm font-mono border border-slate-200 rounded-lg"
                />
              </div>
              <input
                type="text"
                value={orgLocation}
                onChange={(e) => setOrgLocation(e.target.value)}
                placeholder="City / Campus location"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg"
              />
              <button
                type="submit"
                disabled={busy !== null}
                className="w-full py-2.5 bg-slate-900 text-white text-xs font-semibold rounded-lg hover:bg-slate-800 transition-colors cursor-pointer"
              >
                {busy === 'create-org' ? 'Creating...' : 'Create Organization'}
              </button>
            </form>
          </section>
        </div>
      )}

      {adminTab === 'staff' && (
        <div className="grid lg:grid-cols-12 gap-6">
          <section className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
            <h2 className="text-base font-semibold text-[#101B32] mb-4">
              Staff Directory & Permissions ({orgStaff.length})
            </h2>

            {orgStaff.length === 0 ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                No additional staff members invited yet. Organization administrators can operate all
                desks directly.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs text-slate-500">
                      <th className="py-2 pr-3 font-medium">Staff Member</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 pr-3 font-medium">Desks</th>
                      <th className="py-2 font-medium text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {orgStaff.map((entry) => {
                      const assignedDesks = entry.assignedServicePointIds.map((spId) => {
                        const match =
                          orgServicePoints.find((sp) => sp.id === spId) ??
                          servicePoints.find((sp) => sp.id === spId);
                        return match ? `${match.name} (${match.prefix})` : spId;
                      });
                      const hasUid = Boolean(entry.uid);
                      const canSync = hasUid && entry.status !== 'suspended' && canManageStaffAccess;
                      const isEditingRow = editingStaffId === entry.id;

                      return (
                        <tr key={entry.id} className={isEditingRow ? 'bg-sky-50/50' : undefined}>
                          <td className="py-3 pr-3 align-top">
                            <p className="font-medium text-[#101B32]">{entry.displayName}</p>
                            <p className="text-xs text-slate-500">{entry.email}</p>
                          </td>
                          <td className="py-3 pr-3 text-xs align-top space-y-1">
                            <span
                              className={`block font-semibold capitalize ${
                                entry.status === 'suspended'
                                  ? 'text-rose-600'
                                  : hasUid
                                    ? 'text-[#16A34A]'
                                    : 'text-amber-600'
                              }`}
                            >
                              {entry.status === 'suspended'
                                ? 'Suspended'
                                : hasUid
                                  ? 'Active'
                                  : 'Awaiting Sign-In UID'}
                            </span>
                            <span className="block text-[11px] text-slate-500">
                              {hasUid
                                ? entry.status === 'suspended'
                                  ? 'UID present (suspended)'
                                  : 'UID verified'
                                : 'Sync unavailable until Google sign-in'}
                            </span>
                          </td>
                          <td className="py-3 pr-3 text-xs align-top">
                            {assignedDesks.length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {assignedDesks.map((label) => (
                                  <span
                                    key={label}
                                    className="px-2 py-0.5 bg-slate-100 text-slate-700 rounded border border-slate-200"
                                  >
                                    {label}
                                  </span>
                                ))}
                              </div>
                            ) : (
                              <span className="text-slate-400">None assigned</span>
                            )}
                          </td>
                          <td className="py-3 text-right align-top">
                            <div className="inline-flex flex-wrap justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleStartEditStaff(entry)}
                                disabled={busy !== null || !canManageStaffAccess}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-100 text-[#101B32] rounded-md hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
                              >
                                <Pencil className="w-3 h-3" />
                                Edit Desks
                              </button>
                              {hasUid ? (
                                <button
                                  type="button"
                                  onClick={() => void handleSyncStaffDeskAccess(entry)}
                                  disabled={busy !== null || !canSync}
                                  title={
                                    entry.status === 'suspended'
                                      ? 'Reactivate staff member to sync desk access'
                                      : 'Sync assigned service point permissions'
                                  }
                                  className="px-2.5 py-1 text-xs font-medium bg-sky-50 text-[#0284C7] rounded-md hover:bg-sky-100 disabled:opacity-50 cursor-pointer"
                                >
                                  {busy === `sync-${entry.id}` ? 'Syncing...' : 'Sync Desk Access'}
                                </button>
                              ) : (
                                <span
                                  title="Staff member must sign in with Google once to populate their UID before Sync Desk Access can run"
                                  className="px-2.5 py-1 text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200 rounded-md"
                                >
                                  Awaiting Sign-In UID
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => void handleToggleStaffStatus(entry)}
                                disabled={busy !== null || !canManageStaffAccess}
                                className="px-2.5 py-1 text-xs font-medium bg-slate-100 text-slate-700 rounded-md hover:bg-slate-200 disabled:opacity-50 cursor-pointer"
                              >
                                {entry.status === 'suspended' ? 'Activate' : 'Suspend'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="lg:col-span-5">
            <form
              onSubmit={handleInviteStaff}
              className="bg-white border border-slate-200 rounded-xl p-6 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-base font-semibold text-[#101B32] flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-[#0284C7]" />
                  {editingStaffEntry ? 'Edit Desk Assignment' : 'Assign Staff Member'}
                </h2>
                {editingStaffEntry && (
                  <button
                    type="button"
                    onClick={resetStaffForm}
                    className="text-xs font-medium text-slate-500 hover:text-[#101B32] underline cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
              </div>

              {editingStaffEntry && (
                <p className="text-xs text-[#0284C7] bg-sky-50 border border-sky-200 rounded-lg px-3 py-2">
                  Editing existing staff record for{' '}
                  <span className="font-semibold">{editingStaffEntry.displayName}</span> (
                  {editingStaffEntry.email}).
                </p>
              )}

              <input
                type="text"
                required
                disabled={Boolean(editingStaffEntry)}
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                placeholder="Staff full name"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50 disabled:text-slate-500"
              />
              <input
                type="email"
                required
                disabled={Boolean(editingStaffEntry)}
                value={staffEmail}
                onChange={(e) => setStaffEmail(e.target.value)}
                placeholder="Staff Google account email"
                className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg disabled:bg-slate-50 disabled:text-slate-500"
              />

              <div className="space-y-2">
                <p className="text-xs font-medium text-slate-600">Assigned Service Points</p>
                <div className="space-y-1.5 max-h-40 overflow-y-auto border border-slate-200 rounded-lg p-3">
                  {orgServicePoints.map((sp) => (
                    <label key={sp.id} className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={staffSpIds.includes(sp.id)}
                        onChange={(e) =>
                          setStaffSpIds((prev) =>
                            e.target.checked
                              ? [...prev, sp.id]
                              : prev.filter((id) => id !== sp.id)
                          )
                        }
                      />
                      <span>
                        {sp.name} ({sp.prefix})
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <button
                type="submit"
                disabled={busy !== null || !selectedOrg || !canManageStaffAccess}
                className="w-full py-2.5 bg-[#101B32] text-white text-xs font-semibold rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors cursor-pointer"
              >
                {editingStaffEntry
                  ? busy === 'update-staff'
                    ? 'Updating...'
                    : 'Update Assignment'
                  : busy === 'invite-staff'
                    ? 'Saving...'
                    : 'Invite & Assign Staff'}
              </button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
