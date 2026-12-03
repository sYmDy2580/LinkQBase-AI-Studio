import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  SkipForward,
  UserCheck,
  Users,
} from 'lucide-react';
import { apiRequest } from '../lib/apiClient';
import {
  formatFirestoreTime,
  type QueueTicket,
  type ServicePoint,
  type ServicePointStatus,
} from '../types/linkqbase';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../lib/firebase';
import { useAuth } from '../context/AuthContext';

interface StaffDashboardProps {
  servicePoints: ServicePoint[];
  tickets: QueueTicket[];
}

export function StaffDashboard({ servicePoints, tickets }: StaffDashboardProps) {
  const { user } = useAuth();
  const isBootstrappedSuperAdmin = Boolean(
    user?.emailVerified && user.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL
  );

  const accessibleServicePoints = useMemo(() => {
    const list = isBootstrappedSuperAdmin
      ? servicePoints
      : servicePoints.filter(
          (sp) =>
            (user && sp.staffUids.includes(user.uid)) ||
            (user && sp.adminUids.includes(user.uid))
        );
    return [...list].sort((a, b) => a.name.localeCompare(b.name));
  }, [servicePoints, user, isBootstrappedSuperAdmin]);

  const [selectedSpId, setSelectedSpId] = useState<string>('');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const activeSp = useMemo(() => {
    if (accessibleServicePoints.length === 0) return null;
    return (
      accessibleServicePoints.find((sp) => sp.id === selectedSpId) ?? accessibleServicePoints[0]
    );
  }, [accessibleServicePoints, selectedSpId]);

  const spTickets = useMemo(() => {
    if (!activeSp) return [];
    return tickets
      .filter((t) => t.servicePointId === activeSp.id)
      .sort((a, b) => a.sessionDate.localeCompare(b.sessionDate) || a.sequenceNumber - b.sequenceNumber);
  }, [tickets, activeSp]);

  const activeSessionDate = activeSp?.sessionDate || new Date().toISOString().slice(0, 10);

  const sessionTickets = useMemo(
    () => spTickets.filter((t) => t.sessionDate === activeSessionDate),
    [spTickets, activeSessionDate]
  );

  const waitingTickets = useMemo(
    () => spTickets.filter((t) => t.status === 'waiting'),
    [spTickets]
  );

  const currentTicket = useMemo(() => {
    if (!activeSp) return null;
    if (activeSp.currentTicketId) {
      const found = spTickets.find((t) => t.id === activeSp.currentTicketId);
      if (found) return found;
    }
    return spTickets.find((t) => t.status === 'serving' || t.status === 'called') ?? null;
  }, [spTickets, activeSp]);

  const nextWaiting = waitingTickets[0] ?? null;

  const sessionStats = useMemo(() => {
    const servedToday = sessionTickets.filter((t) => t.status === 'completed').length;
    const skippedToday = sessionTickets.filter((t) => t.status === 'skipped').length;
    const totalProcessed = servedToday + skippedToday;
    const completionRate =
      totalProcessed > 0 ? `${Math.round((servedToday / totalProcessed) * 100)}%` : '—';
    const lastIssuedSequence = sessionTickets.reduce(
      (max, t) => Math.max(max, Number(t.sequenceNumber) || 0),
      0
    );
    const completedWithDuration = sessionTickets.filter(
      (t) => t.status === 'completed' && t.serviceDurationMinutes > 0
    );
    const measuredAvgService =
      completedWithDuration.length > 0
        ? Number(
            (
              completedWithDuration.reduce((sum, t) => sum + t.serviceDurationMinutes, 0) /
              completedWithDuration.length
            ).toFixed(1)
          )
        : null;

    return {
      servedToday,
      skippedToday,
      completionRate,
      lastIssuedSequence,
      measuredAvgService,
      measuredCount: completedWithDuration.length,
    };
  }, [sessionTickets]);

  const runAction = async (
    label: string,
    url: string,
    body: Record<string, unknown>,
    successMsg: string
  ) => {
    setFeedback(null);
    setBusyAction(label);
    try {
      await apiRequest(url, { method: 'POST', body });
      setFeedback({ type: 'success', text: successMsg });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Operation failed.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  if (accessibleServicePoints.length === 0) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
        <h2 className="text-lg font-bold text-[#101B32]">No Assigned Service Points</h2>
        <p className="text-sm text-slate-600 mt-2 max-w-md mx-auto">
          Your account does not currently have desk assignments. Ask an Organization Administrator to
          assign your email to a service point.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Service Point Selector & Queue State */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5">
        <div>
          <p className="text-xs font-medium text-slate-500">Staff Operations Desk</p>
          <div className="flex flex-wrap items-center gap-3 mt-1.5">
            <select
              aria-label="Select Service Point"
              value={activeSp?.id ?? ''}
              onChange={(e) => setSelectedSpId(e.target.value)}
              className="px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-lg text-base font-bold text-[#101B32] focus:outline-none focus:ring-2 focus:ring-[#38BDF8]"
            >
              {accessibleServicePoints.map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.name} ({sp.prefix})
                </option>
              ))}
            </select>

            {activeSp && (
              <span
                className={`text-xs font-semibold ${
                  activeSp.status === 'open'
                    ? 'text-[#16A34A]'
                    : activeSp.status === 'paused'
                      ? 'text-amber-600'
                      : 'text-rose-600'
                }`}
              >
                {activeSp.status === 'open'
                  ? 'Queue Open'
                  : activeSp.status === 'paused'
                    ? 'Queue Paused'
                    : 'Queue Closed'}
              </span>
            )}
          </div>
          {activeSp && (
            <p className="text-xs text-slate-500 mt-2">
              {activeSp.location} · Hours {activeSp.operatingHoursStart}–{activeSp.operatingHoursEnd}{' '}
              · Session {activeSp.sessionDate}
            </p>
          )}
        </div>

        {activeSp && (
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => {
                const targetStatus: ServicePointStatus =
                  activeSp.status === 'open' ? 'paused' : 'open';
                void runAction(
                  'toggle-status',
                  '/api/queue/status',
                  { servicePointId: activeSp.id, status: targetStatus },
                  `Service point ${activeSp.name} is now ${targetStatus}.`
                );
              }}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-xs font-semibold text-[#101B32] rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
            >
              {activeSp.status === 'open' ? (
                <>
                  <PauseCircle className="w-4 h-4 text-amber-600" />
                  Pause Queue
                </>
              ) : (
                <>
                  <PlayCircle className="w-4 h-4 text-[#16A34A]" />
                  Resume Queue
                </>
              )}
            </button>

            <button
              type="button"
              disabled={
                busyAction !== null ||
                Boolean(currentTicket) ||
                waitingTickets.length === 0
              }
              onClick={() =>
                void runAction(
                  'call-next',
                  '/api/queue/call-next',
                  { servicePointId: activeSp.id },
                  `Called next customer${nextWaiting ? ` (${nextWaiting.ticketNumber})` : ''}.`
                )
              }
              className="inline-flex items-center gap-2 px-5 py-2.5 bg-[#101B32] hover:bg-slate-800 text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap cursor-pointer"
            >
              <UserCheck className="w-4 h-4 text-[#38BDF8]" />
              {busyAction === 'call-next' ? 'Calling...' : 'Call Next Customer'}
            </button>
          </div>
        )}
      </section>

      {feedback && (
        <div
          role="status"
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-4 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-semibold underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 4 Operational KPI Cards */}
      {activeSp && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs text-slate-500">Total Waiting</p>
            <p className="font-mono text-2xl font-bold text-[#101B32] mt-1">
              {waitingTickets.length}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs text-slate-500">Currently Active</p>
            <p className="font-mono text-2xl font-bold text-[#0284C7] mt-1">
              {currentTicket?.ticketNumber || activeSp.currentTicketNumber || 'None'}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs text-slate-500">Next in Line</p>
            <p className="font-mono text-2xl font-bold text-[#101B32] mt-1">
              {nextWaiting?.ticketNumber || '—'}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <p className="text-xs text-slate-500">Avg Service Duration</p>
            <p className="font-mono text-2xl font-bold text-[#22C55E] mt-1">
              {sessionStats.measuredAvgService !== null
                ? `${sessionStats.measuredAvgService}m`
                : `${activeSp.avgServiceMinutes}m`}
            </p>
            <p className="text-[11px] text-slate-400 mt-0.5">
              {sessionStats.measuredCount > 0
                ? `Measured (${sessionStats.measuredCount} served)`
                : 'Configured baseline'}
            </p>
          </div>
        </div>
      )}

      {/* Active Desk Control + Service Statistics Split */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-7 bg-[#101B32] text-white rounded-xl p-6 border border-slate-800">
          <div className="flex items-center justify-between border-b border-white/10 pb-4 mb-5">
            <h2 className="text-lg font-semibold">Active Counter Control</h2>
            <span className="font-mono text-xs text-slate-300">
              {currentTicket ? currentTicket.status.toUpperCase() : 'IDLE'}
            </span>
          </div>

          {!currentTicket ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-slate-200">No visitor is currently at the counter.</p>
              <p className="text-xs text-slate-400 mt-1.5">
                {waitingTickets.length > 0
                  ? `Click "Call Next Customer" to summon ${nextWaiting?.ticketNumber}.`
                  : 'Waiting for customers to join this service queue.'}
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="bg-white/5 border border-white/10 rounded-xl p-5 flex flex-wrap items-start justify-between gap-4">
                <div>
                  <p className="text-xs text-[#38BDF8] font-medium">
                    {currentTicket.status === 'called' ? 'Called to Counter' : 'Currently Serving'}
                  </p>
                  <p className="font-mono text-4xl font-bold mt-1">{currentTicket.ticketNumber}</p>
                  <p className="text-sm text-slate-200 mt-2">{currentTicket.customerLabel}</p>
                  {currentTicket.notes && (
                    <p className="text-xs text-slate-400 mt-1">Reason: {currentTicket.notes}</p>
                  )}
                </div>

                <div className="text-right text-xs text-slate-300 space-y-1">
                  <p>Joined: {formatFirestoreTime(currentTicket.createdAt)}</p>
                  <p>Wait: {currentTicket.actualWaitMinutes}m</p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {currentTicket.status === 'called' && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        'serve',
                        '/api/queue/serve',
                        { ticketId: currentTicket.id },
                        `Marked ${currentTicket.ticketNumber} as serving.`
                      )
                    }
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#38BDF8] text-[#101B32] text-xs font-bold rounded-lg hover:bg-sky-300 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                  >
                    <PlayCircle className="w-4 h-4" />
                    {busyAction === 'serve' ? 'Updating...' : 'Start Serving'}
                  </button>
                )}

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      'complete',
                      '/api/queue/complete',
                      { ticketId: currentTicket.id },
                      `Completed service for ${currentTicket.ticketNumber}.`
                    )
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#22C55E] text-[#101B32] text-xs font-bold rounded-lg hover:bg-emerald-400 transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {busyAction === 'complete' ? 'Completing...' : 'Complete Service'}
                </button>

                <button
                  type="button"
                  disabled={busyAction !== null}
                  onClick={() =>
                    void runAction(
                      'skip',
                      '/api/queue/skip',
                      { ticketId: currentTicket.id },
                      `Skipped absent customer ${currentTicket.ticketNumber}.`
                    )
                  }
                  className="inline-flex items-center gap-2 px-4 py-2.5 bg-white/10 hover:bg-white/20 border border-white/15 text-white text-xs font-semibold rounded-lg transition-colors disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  <SkipForward className="w-4 h-4" />
                  {busyAction === 'skip' ? 'Skipping...' : 'Skip Customer'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Service Statistics */}
        {activeSp && (
          <section className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
            <div className="border-b border-slate-100 pb-4 mb-4">
              <h2 className="text-base font-semibold text-[#101B32]">Service Point Statistics</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Live totals for session {activeSessionDate}
              </p>
            </div>
            <dl className="space-y-3.5 text-sm">
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">Served Today</dt>
                <dd className="font-mono font-semibold text-[#101B32]">
                  {sessionStats.servedToday}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">Skipped / Absent</dt>
                <dd className="font-mono font-semibold text-amber-600">
                  {sessionStats.skippedToday}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">Completion Rate</dt>
                <dd className="font-mono font-semibold text-[#16A34A]">
                  {sessionStats.completionRate}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="text-slate-500">Last Issued Sequence</dt>
                <dd className="font-mono font-semibold text-[#101B32]">
                  #{sessionStats.lastIssuedSequence}
                </dd>
              </div>
            </dl>
          </section>
        )}
      </div>

      {/* Live Queue List */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0284C7]" />
            <h2 className="text-base font-semibold text-[#101B32]">Live Waiting Queue</h2>
          </div>
          <span className="text-xs font-mono text-slate-500">
            {waitingTickets.length} waiting
          </span>
        </div>

        {waitingTickets.length === 0 ? (
          <p className="text-sm text-slate-500 py-8 text-center">
            No customers are currently waiting at {activeSp?.name}.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Pos</th>
                  <th className="py-2.5 pr-4 font-medium">Ticket</th>
                  <th className="py-2.5 pr-4 font-medium">Visitor</th>
                  <th className="py-2.5 pr-4 font-medium">Visit Note</th>
                  <th className="py-2.5 pr-4 font-medium text-right">Predicted Wait</th>
                  <th className="py-2.5 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {waitingTickets.map((t, index) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="py-3 pr-4 font-mono text-slate-500">#{index + 1}</td>
                    <td className="py-3 pr-4 font-mono font-bold text-[#101B32]">
                      {t.ticketNumber}
                    </td>
                    <td className="py-3 pr-4 text-slate-700">{t.customerLabel}</td>
                    <td className="py-3 pr-4 text-xs text-slate-500 max-w-xs truncate">
                      {t.notes || 'General service'}
                    </td>
                    <td className="py-3 pr-4 font-mono text-right text-slate-600">
                      ~{t.estimatedWaitMinutes}m
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction(
                            `skip-${t.id}`,
                            '/api/queue/skip',
                            { ticketId: t.id },
                            `Skipped ${t.ticketNumber}.`
                          )
                        }
                        className="px-3 py-1 text-xs font-medium text-slate-600 hover:text-rose-700 hover:bg-rose-50 rounded-md transition-colors cursor-pointer"
                      >
                        Skip
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {/* Session Ticket Lifecycle Log */}
      <section className="bg-white border border-slate-200 rounded-xl p-6">
        <div className="flex items-center justify-between border-b border-slate-100 pb-4 mb-4">
          <div>
            <h2 className="text-base font-semibold text-[#101B32]">Session Ticket Audit Log</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Verified database ticket records for {activeSp?.name} · Session {activeSessionDate}
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500">{sessionTickets.length} tickets</span>
        </div>

        {sessionTickets.length === 0 ? (
          <p className="text-sm text-slate-500 py-6 text-center">
            No tickets have been issued yet in session {activeSessionDate}.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500">
                  <th className="py-2.5 pr-4 font-medium">Ticket</th>
                  <th className="py-2.5 pr-4 font-medium">Visitor</th>
                  <th className="py-2.5 pr-4 font-medium">Status</th>
                  <th className="py-2.5 pr-4 font-medium">Issued</th>
                  <th className="py-2.5 pr-4 font-medium">Called / Served</th>
                  <th className="py-2.5 pr-4 font-medium text-right">Wait</th>
                  <th className="py-2.5 font-medium text-right">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {[...sessionTickets].reverse().slice(0, 20).map((t) => (
                  <tr key={t.id} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-4 font-mono font-semibold text-[#101B32]">
                      {t.ticketNumber}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-700">{t.customerLabel}</td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`text-xs font-semibold capitalize ${
                          t.status === 'completed'
                            ? 'text-[#16A34A]'
                            : t.status === 'skipped'
                              ? 'text-amber-600'
                              : t.status === 'cancelled'
                                ? 'text-slate-500'
                                : 'text-[#0284C7]'
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-500 font-mono">
                      {formatFirestoreTime(t.createdAt)}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-500 font-mono">
                      {t.calledAt ? formatFirestoreTime(t.calledAt) : '—'}
                      {t.servedAt ? ` → ${formatFirestoreTime(t.servedAt)}` : ''}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-right text-slate-600">
                      {t.actualWaitMinutes}m
                    </td>
                    <td className="py-2.5 font-mono text-right text-slate-600">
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
