import React, { useMemo, useState } from 'react';
import {
  Bell,
  Building2,
  Check,
  Clock,
  History,
  MapPin,
  Ticket as TicketIcon,
  XCircle,
} from 'lucide-react';
import { doc, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { apiRequest } from '../lib/apiClient';
import {
  BLUEPRINT_LIMITS,
  formatFirestoreTime,
  predictWaitMinutes,
  type Organization,
  type QueueNotification,
  type QueueTicket,
  type ServicePoint,
} from '../types/linkqbase';
import { useAuth } from '../context/AuthContext';

interface CustomerDashboardProps {
  organizations: Organization[];
  servicePoints: ServicePoint[];
  myTickets: QueueTicket[];
  notifications: QueueNotification[];
  selectedOrgId: string;
  onSelectOrg: (orgId: string) => void;
  loadingData: boolean;
}

export function CustomerDashboard({
  organizations,
  servicePoints,
  myTickets,
  notifications,
  selectedOrgId,
  onSelectOrg,
  loadingData,
}: CustomerDashboardProps) {
  const { user, profile } = useAuth();
  const [visitNotes, setVisitNotes] = useState<Record<string, string>>({});
  const [joiningSpId, setJoiningSpId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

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

  const activeTickets = useMemo(
    () =>
      myTickets.filter((t) => t.status === 'waiting' || t.status === 'called' || t.status === 'serving'),
    [myTickets]
  );

  const historyTickets = useMemo(
    () =>
      myTickets
        .filter((t) => t.status === 'completed' || t.status === 'skipped' || t.status === 'cancelled')
        .slice(0, 12),
    [myTickets]
  );

  const unreadNotifications = useMemo(
    () => notifications.filter((n) => !n.isRead),
    [notifications]
  );

  const handleJoinQueue = async (sp: ServicePoint) => {
    setActionMessage(null);
    setJoiningSpId(sp.id);
    try {
      const note = (visitNotes[sp.id] ?? '').trim().slice(0, BLUEPRINT_LIMITS.NOTES_MAX);
      const result = await apiRequest<{
        ticket: QueueTicket;
        position: number;
        prediction: { estimatedWaitMinutes: number };
      }>('/api/queue/join', {
        method: 'POST',
        body: {
          orgId: sp.orgId,
          servicePointId: sp.id,
          notes: note,
        },
      });
      setVisitNotes((prev) => ({ ...prev, [sp.id]: '' }));
      setActionMessage({
        type: 'success',
        text: `Ticket ${result.ticket.ticketNumber} issued for ${sp.name}. Position #${result.position}, predicted wait ~${result.prediction.estimatedWaitMinutes} min.`,
      });
    } catch (err) {
      setActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to join queue.',
      });
    } finally {
      setJoiningSpId(null);
    }
  };

  const handleCancelTicket = async (ticket: QueueTicket) => {
    setActionMessage(null);
    setCancellingId(ticket.id);
    try {
      await apiRequest('/api/queue/cancel', {
        method: 'POST',
        body: { ticketId: ticket.id },
      });
      setActionMessage({
        type: 'success',
        text: `Ticket ${ticket.ticketNumber} cancelled and queue spot released.`,
      });
    } catch (err) {
      setActionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to cancel ticket.',
      });
    } finally {
      setCancellingId(null);
    }
  };

  const handleMarkRead = async (notifId: string) => {
    try {
      await updateDoc(doc(db, 'notifications', notifId), { isRead: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notifications/${notifId}`);
    }
  };

  const computeTicketPosition = (ticket: QueueTicket): number => {
    if (ticket.status === 'called' || ticket.status === 'serving') return 0;
    const sp = servicePoints.find((s) => s.id === ticket.servicePointId);
    if (!sp) return 1;

    const waitingCount = Math.max(1, sp.waitingCount || 1);
    if (sp.nextTicketNumber && ticket.ticketNumber === sp.nextTicketNumber) {
      return 1;
    }
    if (waitingCount <= 1) return 1;

    const parseSeq = (ticketNum?: string) => {
      if (!ticketNum) return 0;
      const tail = ticketNum.split('-').pop() ?? '0';
      return Number.parseInt(tail, 10) || 0;
    };

    const nextSeq = parseSeq(sp.nextTicketNumber);
    if (nextSeq > 0 && ticket.sequenceNumber >= nextSeq) {
      return Math.max(1, Math.min(waitingCount, 1 + (ticket.sequenceNumber - nextSeq)));
    }

    const currentSeq = parseSeq(sp.currentTicketNumber);
    if (currentSeq > 0 && ticket.sequenceNumber > currentSeq) {
      return Math.max(1, Math.min(waitingCount, ticket.sequenceNumber - currentSeq));
    }

    const lastSeq = Math.max(ticket.sequenceNumber, sp.lastSequenceNumber || ticket.sequenceNumber);
    const distanceFromTail = Math.max(0, lastSeq - ticket.sequenceNumber);
    return Math.max(1, Math.min(waitingCount, waitingCount - distanceFromTail));
  };

  return (
    <div className="space-y-8">
      {/* Welcome Header */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Customer Workspace · Connect. Queue. Get Served.
          </p>
          <h1 className="text-2xl font-bold text-[#101B32] tracking-tight mt-1">
            Welcome, {profile?.displayName || user?.displayName || 'Visitor'}
          </h1>
          <p className="text-sm text-slate-600 mt-1">
            Select an organization and service point below to claim a virtual queue ticket and track
            your live turn status.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-6 text-sm shrink-0">
          <div>
            <p className="text-xs text-slate-500">Active Tickets</p>
            <p className="font-mono text-xl font-bold text-[#101B32]">{activeTickets.length}</p>
          </div>
          <div className="h-8 w-px bg-slate-200" />
          <div>
            <p className="text-xs text-slate-500">Unread Alerts</p>
            <p className="font-mono text-xl font-bold text-[#0284C7]">
              {unreadNotifications.length}
            </p>
          </div>
          <div className="h-8 w-px bg-slate-200" />
          <div>
            <p className="text-xs text-slate-500">Completed Visits</p>
            <p className="font-mono text-xl font-bold text-[#22C55E]">
              {historyTickets.filter((t) => t.status === 'completed').length}
            </p>
          </div>
        </div>
      </section>

      {actionMessage && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-4 ${
            actionMessage.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{actionMessage.text}</span>
          <button
            type="button"
            onClick={() => setActionMessage(null)}
            className="text-xs font-semibold underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Active Queue Tickets + Notification Centre Split */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Active Ticket Panel */}
        <section className="lg:col-span-7 bg-[#101B32] text-white rounded-xl p-6 border border-slate-800">
          <div className="flex items-center justify-between border-b border-white/10 pb-4 mb-5">
            <div className="flex items-center gap-2.5">
              <TicketIcon className="w-5 h-5 text-[#38BDF8]" />
              <h2 className="text-lg font-semibold">Active Queue Ticket</h2>
            </div>
            <span className="text-xs text-slate-300 font-mono">
              {activeTickets.length} active
            </span>
          </div>

          {activeTickets.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-slate-200">
                You do not hold an active queue ticket right now.
              </p>
              <p className="text-xs text-slate-400 mt-1.5">
                Select any open service point below and click Join Queue to receive a sequential
                ticket number.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {activeTickets.map((ticket) => {
                const sp = servicePoints.find((s) => s.id === ticket.servicePointId);
                const position = computeTicketPosition(ticket);
                const prediction = predictWaitMinutes(
                  Math.max(0, position - 1),
                  sp?.avgServiceMinutes ?? 8
                );

                return (
                  <div
                    key={ticket.id}
                    className="bg-white/5 border border-white/10 rounded-xl p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <p className="text-xs text-[#38BDF8] font-medium">
                          {ticket.orgName} · {ticket.servicePointName}
                        </p>
                        <p className="font-mono text-3xl font-bold tracking-tight mt-1">
                          {ticket.ticketNumber}
                        </p>
                        {ticket.notes && (
                          <p className="text-xs text-slate-300 mt-1.5">Note: {ticket.notes}</p>
                        )}
                      </div>

                      <div className="text-right">
                        <p className="text-xs text-slate-400">Live Status</p>
                        <p
                          className={`text-sm font-semibold mt-1 ${
                            ticket.status === 'called'
                              ? 'text-[#38BDF8]'
                              : ticket.status === 'serving'
                                ? 'text-[#22C55E]'
                                : 'text-white'
                          }`}
                        >
                          {ticket.status === 'called'
                            ? 'Called — Proceed to Desk'
                            : ticket.status === 'serving'
                              ? 'Serving Now'
                              : 'Waiting in Queue'}
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-4 mt-5 pt-4 border-t border-white/10">
                      <div>
                        <p className="text-xs text-slate-400">Queue Position</p>
                        <p className="font-mono text-lg font-semibold mt-0.5">
                          {position === 0 ? 'At Desk' : `#${position}`}
                        </p>
                      </div>
                      <div>
                        <p className="text-xs text-slate-400">Predicted Wait Time</p>
                        <p className="font-mono text-lg font-semibold mt-0.5">
                          {position === 0 ? 'Now' : `~${prediction.estimatedWaitMinutes} min`}
                        </p>
                        {position > 0 && (
                          <p className="text-[11px] text-slate-400">
                            Prediction ({prediction.minRangeMinutes}–{prediction.maxRangeMinutes}m)
                          </p>
                        )}
                      </div>
                      <div className="flex items-end justify-end">
                        {ticket.status === 'waiting' && (
                          <button
                            type="button"
                            onClick={() => handleCancelTicket(ticket)}
                            disabled={cancellingId === ticket.id}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-white/10 hover:bg-rose-500/20 border border-white/15 text-xs font-medium text-white rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            {cancellingId === ticket.id ? 'Cancelling...' : 'Cancel Ticket'}
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Notification Centre */}
        <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#0284C7]" />
              <h2 className="text-base font-semibold text-[#101B32]">Notification Centre</h2>
            </div>
            <span className="text-xs font-mono text-slate-500">
              {unreadNotifications.length} unread
            </span>
          </div>

          {notifications.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              Queue alerts and turn notifications will appear here in real time.
            </p>
          ) : (
            <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
              {notifications.slice(0, 10).map((notif) => (
                <div
                  key={notif.id}
                  className={`rounded-lg border p-3.5 transition-colors ${
                    notif.isRead
                      ? 'bg-slate-50 border-slate-200/80'
                      : 'bg-sky-50/70 border-sky-200'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="text-xs font-mono text-slate-500">
                        {notif.ticketNumber} · {formatFirestoreTime(notif.createdAt)}
                      </p>
                      <p className="text-sm font-semibold text-[#101B32] mt-0.5">{notif.title}</p>
                      <p className="text-xs text-slate-600 mt-1 leading-relaxed">{notif.message}</p>
                    </div>
                    {!notif.isRead && (
                      <button
                        type="button"
                        onClick={() => handleMarkRead(notif.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-[#0284C7] hover:bg-sky-100 rounded-md shrink-0 cursor-pointer"
                        title="Mark as read"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Read
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Organizations & Available Service Points */}
      <section className="space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-[#101B32] tracking-tight">
              Available Organizations & Service Points
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Wait times are real-time predictions derived from queue depth and historical service
              duration.
            </p>
          </div>

          {organizations.length > 0 && (
            <div className="flex items-center gap-2 flex-wrap">
              <Building2 className="w-4 h-4 text-slate-500" />
              <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
                {organizations.map((org) => (
                  <button
                    key={org.id}
                    type="button"
                    onClick={() => onSelectOrg(org.id)}
                    className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                      selectedOrg?.id === org.id
                        ? 'bg-white text-[#101B32] shadow-sm'
                        : 'text-slate-600 hover:text-[#101B32]'
                    }`}
                  >
                    {org.code}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {loadingData ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {[1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-56 bg-white border border-slate-200 rounded-xl p-6 animate-pulse"
              />
            ))}
          </div>
        ) : orgServicePoints.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
            <p className="text-base font-semibold text-[#101B32]">
              No active service points found yet
            </p>
            <p className="text-sm text-slate-500 mt-1">
              An Organization Administrator needs to initialize the organization and service desks.
            </p>
          </div>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {orgServicePoints.map((sp) => {
              const alreadyInQueue = activeTickets.some((t) => t.servicePointId === sp.id);
              const prediction = predictWaitMinutes(sp.waitingCount, sp.avgServiceMinutes);

              return (
                <div
                  key={sp.id}
                  className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <h3 className="text-base font-semibold text-[#101B32]">{sp.name}</h3>
                        <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 shrink-0" />
                          <span>{sp.location}</span>
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold whitespace-nowrap ${
                          sp.status === 'open'
                            ? 'text-[#16A34A]'
                            : sp.status === 'paused'
                              ? 'text-amber-600'
                              : 'text-rose-600'
                        }`}
                      >
                        {sp.status === 'open'
                          ? 'Open'
                          : sp.status === 'paused'
                            ? 'Paused'
                            : 'Closed'}
                      </span>
                    </div>

                    <p className="text-xs text-slate-600 mt-3 leading-relaxed">{sp.description}</p>

                    <div className="grid grid-cols-3 gap-3 mt-5 pt-4 border-t border-slate-100">
                      <div>
                        <p className="text-[11px] text-slate-500">Waiting</p>
                        <p className="font-mono text-base font-bold text-[#101B32]">
                          {sp.waitingCount}
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">Predicted Wait</p>
                        <p className="font-mono text-base font-bold text-[#0284C7]">
                          ~{prediction.estimatedWaitMinutes}m
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-slate-500">Now Serving</p>
                        <p className="font-mono text-sm font-semibold text-[#101B32] mt-0.5">
                          {sp.currentTicketNumber || '—'}
                        </p>
                      </div>
                    </div>

                    <p className="text-[11px] text-slate-400 mt-2 flex items-center gap-1">
                      <Clock className="w-3 h-3 shrink-0" />
                      <span>
                        Prediction ({prediction.basisLabel}) · Hours {sp.operatingHoursStart}–
                        {sp.operatingHoursEnd}
                      </span>
                    </p>
                  </div>

                  <div className="mt-5 pt-4 border-t border-slate-100 space-y-2.5">
                    <input
                      type="text"
                      value={visitNotes[sp.id] ?? ''}
                      onChange={(e) =>
                        setVisitNotes((prev) => ({
                          ...prev,
                          [sp.id]: e.target.value.slice(0, BLUEPRINT_LIMITS.NOTES_MAX),
                        }))
                      }
                      placeholder="Optional visit reason (e.g., Portal reset)"
                      disabled={alreadyInQueue || sp.status !== 'open'}
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#38BDF8] disabled:opacity-50"
                    />
                    <button
                      type="button"
                      onClick={() => handleJoinQueue(sp)}
                      disabled={alreadyInQueue || sp.status !== 'open' || joiningSpId === sp.id}
                      className="w-full py-2.5 px-4 bg-[#101B32] text-white text-xs font-semibold rounded-lg hover:bg-slate-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
                    >
                      {alreadyInQueue
                        ? 'Active Ticket Held'
                        : sp.status !== 'open'
                          ? `Queue ${sp.status}`
                          : joiningSpId === sp.id
                            ? 'Issuing Ticket...'
                            : 'Join Queue'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Recent Queue History */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h2 className="text-base font-semibold text-[#101B32]">Recent Queue History</h2>
          </div>
          <span className="text-xs font-mono text-slate-500">{historyTickets.length} records</span>
        </div>

        {historyTickets.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">
            Completed, skipped, or cancelled tickets will appear here.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Ticket</th>
                  <th className="py-2.5 pr-4 font-medium">Service Point</th>
                  <th className="py-2.5 pr-4 font-medium">Outcome</th>
                  <th className="py-2.5 pr-4 font-medium text-right">Wait</th>
                  <th className="py-2.5 font-medium text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {historyTickets.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="py-3 pr-4 font-mono font-semibold text-[#101B32]">
                      {t.ticketNumber}
                    </td>
                    <td className="py-3 pr-4 text-slate-700">
                      {t.servicePointName}{' '}
                      <span className="text-xs text-slate-400">· {t.sessionDate}</span>
                    </td>
                    <td className="py-3 pr-4">
                      <span
                        className={`text-xs font-semibold capitalize ${
                          t.status === 'completed'
                            ? 'text-[#16A34A]'
                            : t.status === 'skipped'
                              ? 'text-amber-600'
                              : 'text-slate-500'
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="py-3 pr-4 font-mono text-right text-slate-600">
                      {t.actualWaitMinutes}m
                    </td>
                    <td className="py-3 font-mono text-right text-slate-600">
                      {t.serviceDurationMinutes > 0 ? `${t.serviceDurationMinutes}m` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
