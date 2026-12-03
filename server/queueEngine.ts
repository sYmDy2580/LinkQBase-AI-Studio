import crypto from 'crypto';
import {
  batchGet,
  batchGetWithMeta,
  commitTransaction,
  fullDocName,
  runCollectionQuery,
  toFirestoreFields,
  withQueueLock,
  type FirestoreWrite,
} from './firestoreRest.ts';

export interface AuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export interface OrganizationDoc {
  id: string;
  name: string;
  code: string;
  description: string;
  location: string;
  operatingHoursStart: string;
  operatingHoursEnd: string;
  enforceOperatingHours: boolean;
  isActive: boolean;
  adminUids: string[];
  createdBy: string;
}

export interface ServicePointDoc {
  id: string;
  orgId: string;
  name: string;
  prefix: string;
  description: string;
  location: string;
  status: 'open' | 'paused' | 'closed';
  operatingHoursStart: string;
  operatingHoursEnd: string;
  sessionDate: string;
  lastSequenceNumber: number;
  waitingCount: number;
  completedCount: number;
  skippedCount: number;
  avgServiceMinutes: number;
  totalServedDurationMinutes: number;
  currentTicketId: string;
  currentTicketNumber: string;
  currentCustomerName: string;
  nextTicketNumber: string;
  staffUids: string[];
  adminUids: string[];
}

export interface QueueTicketDoc {
  id: string;
  orgId: string;
  orgName: string;
  servicePointId: string;
  servicePointName: string;
  sessionDate: string;
  sequenceNumber: number;
  ticketNumber: string;
  customerId: string;
  customerLabel: string;
  notes: string;
  status: 'waiting' | 'called' | 'serving' | 'completed' | 'skipped' | 'cancelled';
  estimatedWaitMinutes: number;
  actualWaitMinutes: number;
  serviceDurationMinutes: number;
  staffUids: string[];
  adminUids: string[];
  calledByUid: string;
  createdAt?: string;
  calledAt?: string;
  servedAt?: string;
  completedAt?: string;
  updatedAt?: string;
}

const BOOTSTRAPPED_ADMIN_EMAIL = 'daveinfinitz@gmail.com';

export function getTodayDateString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function sanitizeId(input: string): string {
  return input.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 128);
}

export function formatCustomerLabel(name: string, email: string): string {
  const source = (name || email.split('@')[0] || 'Visitor').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 40);
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`.slice(0, 60);
}

export function isWithinOperatingHours(startHHMM: string, endHHMM: string): boolean {
  const now = new Date();
  const currentMinutes = now.getHours() * 60 + now.getMinutes();
  const [sh, sm] = startHHMM.split(':').map(Number);
  const [eh, em] = endHHMM.split(':').map(Number);
  const startMin = sh * 60 + sm;
  const endMin = eh * 60 + em;
  if (endMin >= startMin) {
    return currentMinutes >= startMin && currentMinutes <= endMin;
  }
  return currentMinutes >= startMin || currentMinutes <= endMin;
}

/**
 * Deterministic waiting-time prediction strictly computed from actual queue length
 * and historical rolling average service duration. Never fabricates times.
 */
export function calculateWaitPrediction(
  waitingAheadCount: number,
  avgServiceMinutes: number
): {
  estimatedWaitMinutes: number;
  minRangeMinutes: number;
  maxRangeMinutes: number;
  basisLabel: string;
} {
  const safeAhead = Math.max(0, waitingAheadCount);
  const safeAvg = Math.max(1, Number(avgServiceMinutes || 8));
  const rawEstimate = Math.round(safeAhead * safeAvg);
  const estimatedWaitMinutes = safeAhead === 0 ? Math.max(1, Math.round(safeAvg * 0.5)) : rawEstimate;
  const minRangeMinutes = Math.max(1, Math.floor(estimatedWaitMinutes * 0.8));
  const maxRangeMinutes = Math.max(minRangeMinutes + 1, Math.ceil(estimatedWaitMinutes * 1.25));
  return {
    estimatedWaitMinutes,
    minRangeMinutes,
    maxRangeMinutes,
    basisLabel: `Predicted from ${safeAhead} ahead × ${safeAvg}m historical avg`,
  };
}

function isUserAdminForDoc(user: AuthUser, adminUids: string[]): boolean {
  if (user.emailVerified && user.email === BOOTSTRAPPED_ADMIN_EMAIL) return true;
  return adminUids.includes(user.uid);
}

function isUserStaffOrAdmin(user: AuthUser, sp: ServicePointDoc): boolean {
  if (isUserAdminForDoc(user, sp.adminUids ?? [])) return true;
  return (sp.staffUids ?? []).includes(user.uid);
}

function isConcurrencyConflict(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status = (err as { status?: number }).status;
  const msg = err.message.toUpperCase();
  return (
    status === 409 ||
    (status === 400 && (msg.includes('FAILED_PRECONDITION') || msg.includes('VERSION') || msg.includes('UPDATE_TIME'))) ||
    msg.includes('ABORTED')
  );
}

async function withOptimisticRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts && isConcurrencyConflict(err)) {
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export async function joinQueueEngine(
  idToken: string,
  user: AuthUser,
  params: { orgId: string; servicePointId: string; notes?: string }
) {
  const orgId = sanitizeId(params.orgId);
  const servicePointId = sanitizeId(params.servicePointId);
  const notes = (params.notes ?? '').trim().slice(0, 240);

  if (!orgId || !servicePointId) {
    throw Object.assign(new Error('Valid organization and service point IDs are required.'), { status: 400 });
  }

  if (!user.emailVerified) {
    throw Object.assign(new Error('A verified Google account email is required to join a queue.'), { status: 403 });
  }

  return withQueueLock(servicePointId, () =>
    withOptimisticRetry(async () => {
      const orgPath = `organizations/${orgId}`;
      const spPath = `servicePoints/${servicePointId}`;
      const lockId = `${servicePointId}_${user.uid}`;
      const lockPath = `activeTicketLocks/${lockId}`;

      const docs = await batchGetWithMeta(idToken, [orgPath, spPath, lockPath]);
      const org = docs.get(orgPath)?.data as OrganizationDoc | undefined;
      const spMeta = docs.get(spPath);
      const sp = spMeta?.data as ServicePointDoc | undefined;
      const existingLock = docs.get(lockPath)?.data as { ticketNumber?: string } | undefined;

      if (!org || !org.isActive) {
        throw Object.assign(new Error('Organization not found or inactive.'), { status: 404 });
      }
      if (!sp || sp.orgId !== orgId) {
        throw Object.assign(new Error('Service point does not belong to the selected organization.'), { status: 404 });
      }
      if (sp.status !== 'open') {
        throw Object.assign(
          new Error(`Queue at ${sp.name} is currently ${sp.status}. Please check back shortly.`),
          { status: 409 }
        );
      }
      if (org.enforceOperatingHours && !isWithinOperatingHours(sp.operatingHoursStart, sp.operatingHoursEnd)) {
        throw Object.assign(
          new Error(`${sp.name} is outside operating hours (${sp.operatingHoursStart} – ${sp.operatingHoursEnd}).`),
          { status: 409 }
        );
      }
      if (existingLock) {
        throw Object.assign(
          new Error(
            `You already hold an active ticket (${existingLock.ticketNumber ?? 'Active'}) in ${sp.name}. Cancel or complete it before joining again.`
          ),
          { status: 409 }
        );
      }

      const today = getTodayDateString();
      const isNewSession = sp.sessionDate !== today;
      const baseSeq = isNewSession ? 0 : Number(sp.lastSequenceNumber || 0);
      const nextSeq = baseSeq + 1;
      const ticketNumber = `${sp.prefix}-${String(nextSeq).padStart(3, '0')}`;
      const ticketId = `tkt_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const notifId = `ntf_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

      const currentWaiting = Number(sp.waitingCount || 0);
      const prediction = calculateWaitPrediction(currentWaiting, sp.avgServiceMinutes);
      const customerLabel = formatCustomerLabel(user.name, user.email);

      const ticketData = {
        id: ticketId,
        orgId,
        orgName: org.name,
        servicePointId,
        servicePointName: sp.name,
        sessionDate: today,
        sequenceNumber: nextSeq,
        ticketNumber,
        customerId: user.uid,
        customerLabel,
        notes,
        status: 'waiting',
        estimatedWaitMinutes: prediction.estimatedWaitMinutes,
        actualWaitMinutes: 0,
        serviceDurationMinutes: 0,
        staffUids: sp.staffUids ?? [],
        adminUids: sp.adminUids ?? [],
        calledByUid: '',
      };

      const lockData = {
        servicePointId,
        customerId: user.uid,
        ticketId,
        ticketNumber,
      };

      const nextWaitingCount = currentWaiting + 1;
      const nextTicketDisplay = isNewSession || !sp.nextTicketNumber ? ticketNumber : sp.nextTicketNumber;

      const notifData = {
        id: notifId,
        recipientUid: user.uid,
        orgId,
        ticketId,
        ticketNumber,
        type: 'ticket_issued',
        title: `Ticket ${ticketNumber} Issued`,
        message: `You are #${nextWaitingCount} in line at ${sp.name}. Predicted wait: ~${prediction.estimatedWaitMinutes} mins.`,
        isRead: false,
        createdByUid: user.uid,
      };

      const writes: FirestoreWrite[] = [
        {
          update: {
            name: fullDocName('servicePoints', servicePointId),
            fields: toFirestoreFields({
              lastSequenceNumber: nextSeq,
              sessionDate: today,
              waitingCount: nextWaitingCount,
              nextTicketNumber: nextTicketDisplay,
            }),
          },
          updateMask: {
            fieldPaths: ['lastSequenceNumber', 'sessionDate', 'waitingCount', 'nextTicketNumber'],
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: spMeta?.updateTime ? { updateTime: spMeta.updateTime } : { exists: true },
        },
        {
          update: {
            name: fullDocName('activeTicketLocks', lockId),
            fields: toFirestoreFields(lockData),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        },
        {
          update: {
            name: fullDocName('tickets', ticketId),
            fields: toFirestoreFields(ticketData),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        },
        {
          update: {
            name: fullDocName('notifications', notifId),
            fields: toFirestoreFields(notifData),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        },
      ];

      await commitTransaction(idToken, writes);

      return {
        ticket: { ...ticketData, createdAt: new Date().toISOString() },
        position: nextWaitingCount,
        prediction,
      };
    })
  );
}

export async function cancelTicketEngine(
  idToken: string,
  user: AuthUser,
  ticketIdRaw: string
) {
  const ticketId = sanitizeId(ticketIdRaw);
  if (!ticketId) {
    throw Object.assign(new Error('Valid ticketId is required.'), { status: 400 });
  }

  // First read ticket to determine servicePointId for locking
  const initialDocs = await batchGet(idToken, [`tickets/${ticketId}`]);
  const initialTicket = initialDocs.get(`tickets/${ticketId}`) as QueueTicketDoc | null;
  if (!initialTicket) {
    throw Object.assign(new Error('Ticket not found.'), { status: 404 });
  }

  return withQueueLock(initialTicket.servicePointId, () =>
    withOptimisticRetry(async () => {
      const ticketPath = `tickets/${ticketId}`;
      const spPath = `servicePoints/${initialTicket.servicePointId}`;
      const lockId = `${initialTicket.servicePointId}_${initialTicket.customerId}`;
      const lockPath = `activeTicketLocks/${lockId}`;

      const docs = await batchGetWithMeta(idToken, [ticketPath, spPath, lockPath]);
      const ticketMeta = docs.get(ticketPath);
      const spMeta = docs.get(spPath);
      const ticket = ticketMeta?.data as QueueTicketDoc | undefined;
      const sp = spMeta?.data as ServicePointDoc | undefined;

      if (!ticket || !sp) {
        throw Object.assign(new Error('Ticket or service point missing.'), { status: 404 });
      }
      if (ticket.customerId !== user.uid && !isUserAdminForDoc(user, sp.adminUids ?? [])) {
        throw Object.assign(new Error('Forbidden: You can only cancel your own ticket.'), { status: 403 });
      }
      if (ticket.status !== 'waiting') {
        throw Object.assign(
          new Error(`Ticket ${ticket.ticketNumber} cannot be cancelled in "${ticket.status}" state.`),
          { status: 409 }
        );
      }

      const nextWaiting = Math.max(0, Number(sp.waitingCount || 0) - 1);
      const notifId = `ntf_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;

      const writes: FirestoreWrite[] = [
        {
          update: {
            name: fullDocName('tickets', ticketId),
            fields: toFirestoreFields({ status: 'cancelled' }),
          },
          updateMask: { fieldPaths: ['status'] },
          updateTransforms: [
            { fieldPath: 'completedAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: ticketMeta?.updateTime ? { updateTime: ticketMeta.updateTime } : { exists: true },
        },
        {
          delete: fullDocName('activeTicketLocks', lockId),
        },
        {
          update: {
            name: fullDocName('servicePoints', sp.id),
            fields: toFirestoreFields({
              waitingCount: nextWaiting,
              nextTicketNumber:
                nextWaiting === 0 || sp.nextTicketNumber === ticket.ticketNumber
                  ? ''
                  : sp.nextTicketNumber,
            }),
          },
          updateMask: { fieldPaths: ['waitingCount', 'nextTicketNumber'] },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: spMeta?.updateTime ? { updateTime: spMeta.updateTime } : { exists: true },
        },
        {
          update: {
            name: fullDocName('notifications', notifId),
            fields: toFirestoreFields({
              id: notifId,
              recipientUid: ticket.customerId,
              orgId: ticket.orgId,
              ticketId: ticket.id,
              ticketNumber: ticket.ticketNumber,
              type: 'cancelled',
              title: `Ticket ${ticket.ticketNumber} Cancelled`,
              message: `Your queue spot at ${sp.name} has been released.`,
              isRead: false,
              createdByUid: user.uid,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        },
      ];

      await commitTransaction(idToken, writes);
      return { ok: true, ticketId, status: 'cancelled' };
    })
  );
}

export async function callNextCustomerEngine(
  idToken: string,
  user: AuthUser,
  servicePointIdRaw: string
) {
  const servicePointId = sanitizeId(servicePointIdRaw);
  if (!servicePointId) {
    throw Object.assign(new Error('Valid servicePointId is required.'), { status: 400 });
  }

  return withQueueLock(servicePointId, () =>
    withOptimisticRetry(async () => {
      const spPath = `servicePoints/${servicePointId}`;
      const preDocs = await batchGetWithMeta(idToken, [spPath]);
      const preSp = preDocs.get(spPath)?.data as ServicePointDoc | undefined;
      if (!preSp) {
        throw Object.assign(new Error('Service point not found.'), { status: 404 });
      }
      if (!isUserStaffOrAdmin(user, preSp)) {
        throw Object.assign(new Error('Forbidden: Staff or admin permission required.'), { status: 403 });
      }

      // Query tickets visible to this staff/admin before committing
      const isBootstrapped = user.emailVerified && user.email === BOOTSTRAPPED_ADMIN_EMAIL;
      const isStaffMember = (preSp.staffUids ?? []).includes(user.uid);

      const queried = isBootstrapped
        ? await runCollectionQuery<QueueTicketDoc>(idToken, 'tickets', [
            { field: 'servicePointId', op: 'EQUAL', value: servicePointId },
          ])
        : await runCollectionQuery<QueueTicketDoc>(idToken, 'tickets', [
            { field: isStaffMember ? 'staffUids' : 'adminUids', op: 'ARRAY_CONTAINS', value: user.uid },
          ]);

      const serviceTickets = queried
        .filter((t) => t.servicePointId === servicePointId)
        .sort((a, b) => a.sessionDate.localeCompare(b.sessionDate) || a.sequenceNumber - b.sequenceNumber);

      const waitingList = serviceTickets.filter((t) => t.status === 'waiting');
      const nextTicket = waitingList[0];
      const upcomingTicket = waitingList[1];

      const docPaths = [spPath];
      if (nextTicket) docPaths.push(`tickets/${nextTicket.id}`);

      const docs = await batchGetWithMeta(idToken, docPaths);
      const spMeta = docs.get(spPath);
      const sp = spMeta?.data as ServicePointDoc | undefined;
      if (!sp) {
        throw Object.assign(new Error('Service point not found.'), { status: 404 });
      }
      if (!isUserStaffOrAdmin(user, sp)) {
        throw Object.assign(new Error('Forbidden: Staff or admin permission required.'), { status: 403 });
      }
      if (sp.currentTicketId) {
        throw Object.assign(
          new Error(
            `Ticket ${sp.currentTicketNumber} is currently active. Complete or skip it before calling the next customer.`
          ),
          { status: 409 }
        );
      }
      if (!nextTicket) {
        throw Object.assign(new Error('No waiting customers in this queue.'), { status: 404 });
      }

      const freshTicketMeta = docs.get(`tickets/${nextTicket.id}`);
      const freshTicket = freshTicketMeta?.data as QueueTicketDoc | undefined;
      if (!freshTicket || freshTicket.status !== 'waiting') {
        throw Object.assign(new Error('Next ticket state changed; please retry.'), { status: 409 });
      }

      const createdMs = freshTicket.createdAt ? Date.parse(freshTicket.createdAt) : Date.now();
      const actualWaitMinutes = Math.max(0, Math.round((Date.now() - createdMs) / 60000));
      const remainingWaiting = Math.max(0, Number(sp.waitingCount || 0) - 1);

      const notifCalledId = `ntf_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const writes: FirestoreWrite[] = [
        {
          update: {
            name: fullDocName('tickets', freshTicket.id),
            fields: toFirestoreFields({
              status: 'called',
              calledByUid: user.uid,
              actualWaitMinutes,
            }),
          },
          updateMask: { fieldPaths: ['status', 'calledByUid', 'actualWaitMinutes'] },
          updateTransforms: [
            { fieldPath: 'calledAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: freshTicketMeta?.updateTime
            ? { updateTime: freshTicketMeta.updateTime }
            : { exists: true },
        },
        {
          update: {
            name: fullDocName('servicePoints', servicePointId),
            fields: toFirestoreFields({
              currentTicketId: freshTicket.id,
              currentTicketNumber: freshTicket.ticketNumber,
              currentCustomerName: freshTicket.customerLabel,
              nextTicketNumber: upcomingTicket ? upcomingTicket.ticketNumber : '',
              waitingCount: remainingWaiting,
            }),
          },
          updateMask: {
            fieldPaths: [
              'currentTicketId',
              'currentTicketNumber',
              'currentCustomerName',
              'nextTicketNumber',
              'waitingCount',
            ],
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: spMeta?.updateTime ? { updateTime: spMeta.updateTime } : { exists: true },
        },
        {
          update: {
            name: fullDocName('notifications', notifCalledId),
            fields: toFirestoreFields({
              id: notifCalledId,
              recipientUid: freshTicket.customerId,
              orgId: sp.orgId,
              ticketId: freshTicket.id,
              ticketNumber: freshTicket.ticketNumber,
              type: 'called',
              title: `Now Calling ${freshTicket.ticketNumber}`,
              message: `Please proceed immediately to ${sp.name} (${sp.location}).`,
              isRead: false,
              createdByUid: user.uid,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        },
      ];

      if (upcomingTicket) {
        const notifSoonId = `ntf_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
        writes.push({
          update: {
            name: fullDocName('notifications', notifSoonId),
            fields: toFirestoreFields({
              id: notifSoonId,
              recipientUid: upcomingTicket.customerId,
              orgId: sp.orgId,
              ticketId: upcomingTicket.id,
              ticketNumber: upcomingTicket.ticketNumber,
              type: 'approaching_turn',
              title: `You Are Next — ${upcomingTicket.ticketNumber}`,
              message: `You are next in line at ${sp.name}. Please stay close to the service desk.`,
              isRead: false,
              createdByUid: user.uid,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        });
      }

      await commitTransaction(idToken, writes);
      return {
        calledTicket: { ...freshTicket, status: 'called', actualWaitMinutes },
        nextTicketNumber: upcomingTicket?.ticketNumber ?? '',
      };
    })
  );
}

export async function transitionTicketEngine(
  idToken: string,
  user: AuthUser,
  ticketIdRaw: string,
  action: 'serve' | 'complete' | 'skip'
) {
  const ticketId = sanitizeId(ticketIdRaw);
  if (!ticketId) {
    throw Object.assign(new Error('Valid ticketId is required.'), { status: 400 });
  }

  const preDocs = await batchGet(idToken, [`tickets/${ticketId}`]);
  const preTicket = preDocs.get(`tickets/${ticketId}`) as QueueTicketDoc | null;
  if (!preTicket) {
    throw Object.assign(new Error('Ticket not found.'), { status: 404 });
  }

  return withQueueLock(preTicket.servicePointId, () =>
    withOptimisticRetry(async () => {
      const ticketPath = `tickets/${ticketId}`;
      const spPath = `servicePoints/${preTicket.servicePointId}`;
      const lockId = `${preTicket.servicePointId}_${preTicket.customerId}`;

      const docs = await batchGetWithMeta(idToken, [ticketPath, spPath]);
      const ticketMeta = docs.get(ticketPath);
      const spMeta = docs.get(spPath);
      const ticket = ticketMeta?.data as QueueTicketDoc | undefined;
      const sp = spMeta?.data as ServicePointDoc | undefined;

      if (!ticket || !sp) {
        throw Object.assign(new Error('Ticket or service point not found.'), { status: 404 });
      }
      if (!isUserStaffOrAdmin(user, sp)) {
        throw Object.assign(new Error('Forbidden: Staff or admin permission required.'), { status: 403 });
      }

      const notifId = `ntf_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
      const writes: FirestoreWrite[] = [];
      const ticketPrecondition = ticketMeta?.updateTime ? { updateTime: ticketMeta.updateTime } : { exists: true };
      const spPrecondition = spMeta?.updateTime ? { updateTime: spMeta.updateTime } : { exists: true };

      if (action === 'serve') {
        if (ticket.status !== 'called') {
          throw Object.assign(new Error('Only a called ticket can be marked as serving.'), { status: 409 });
        }
        writes.push({
          update: {
            name: fullDocName('tickets', ticketId),
            fields: toFirestoreFields({ status: 'serving' }),
          },
          updateMask: { fieldPaths: ['status'] },
          updateTransforms: [
            { fieldPath: 'servedAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: ticketPrecondition,
        });
        writes.push({
          update: {
            name: fullDocName('notifications', notifId),
            fields: toFirestoreFields({
              id: notifId,
              recipientUid: ticket.customerId,
              orgId: sp.orgId,
              ticketId: ticket.id,
              ticketNumber: ticket.ticketNumber,
              type: 'serving',
              title: `Serving ${ticket.ticketNumber}`,
              message: `Your service session at ${sp.name} is now in progress.`,
              isRead: false,
              createdByUid: user.uid,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        });
      } else if (action === 'complete') {
        if (ticket.status !== 'called' && ticket.status !== 'serving') {
          throw Object.assign(new Error('Only called or serving tickets can be completed.'), { status: 409 });
        }
        const startIso = ticket.servedAt || ticket.calledAt || ticket.createdAt;
        const startMs = startIso ? Date.parse(startIso) : Date.now();
        const serviceDurationMinutes = Math.max(1, Math.round((Date.now() - startMs) / 60000));

        const nextCompletedCount = Number(sp.completedCount || 0) + 1;
        const nextTotalDuration = Number(sp.totalServedDurationMinutes || 0) + serviceDurationMinutes;
        const nextAvgService = Math.max(
          1,
          Math.min(240, Number((nextTotalDuration / nextCompletedCount).toFixed(1)))
        );

        writes.push({
          update: {
            name: fullDocName('tickets', ticketId),
            fields: toFirestoreFields({
              status: 'completed',
              serviceDurationMinutes,
            }),
          },
          updateMask: { fieldPaths: ['status', 'serviceDurationMinutes'] },
          updateTransforms: [
            { fieldPath: 'completedAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: ticketPrecondition,
        });

        writes.push({ delete: fullDocName('activeTicketLocks', lockId) });

        writes.push({
          update: {
            name: fullDocName('servicePoints', sp.id),
            fields: toFirestoreFields({
              completedCount: nextCompletedCount,
              totalServedDurationMinutes: nextTotalDuration,
              avgServiceMinutes: nextAvgService,
              currentTicketId: sp.currentTicketId === ticketId ? '' : sp.currentTicketId,
              currentTicketNumber: sp.currentTicketId === ticketId ? '' : sp.currentTicketNumber,
              currentCustomerName: sp.currentTicketId === ticketId ? '' : sp.currentCustomerName,
            }),
          },
          updateMask: {
            fieldPaths: [
              'completedCount',
              'totalServedDurationMinutes',
              'avgServiceMinutes',
              'currentTicketId',
              'currentTicketNumber',
              'currentCustomerName',
            ],
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: spPrecondition,
        });

        writes.push({
          update: {
            name: fullDocName('notifications', notifId),
            fields: toFirestoreFields({
              id: notifId,
              recipientUid: ticket.customerId,
              orgId: sp.orgId,
              ticketId: ticket.id,
              ticketNumber: ticket.ticketNumber,
              type: 'completed',
              title: `Service Completed — ${ticket.ticketNumber}`,
              message: `Thank you for visiting ${sp.name}. Service duration: ${serviceDurationMinutes} min.`,
              isRead: false,
              createdByUid: user.uid,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        });
      } else if (action === 'skip') {
        if (!['waiting', 'called', 'serving'].includes(ticket.status)) {
          throw Object.assign(new Error('Ticket is already in a terminal state.'), { status: 409 });
        }
        const wasWaiting = ticket.status === 'waiting';
        const isCurrent = sp.currentTicketId === ticketId;

        writes.push({
          update: {
            name: fullDocName('tickets', ticketId),
            fields: toFirestoreFields({ status: 'skipped' }),
          },
          updateMask: { fieldPaths: ['status'] },
          updateTransforms: [
            { fieldPath: 'completedAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: ticketPrecondition,
        });

        writes.push({ delete: fullDocName('activeTicketLocks', lockId) });

        const nextWaitingAfterSkip = wasWaiting
          ? Math.max(0, Number(sp.waitingCount || 0) - 1)
          : Number(sp.waitingCount || 0);
        const nextTicketDisplayAfterSkip =
          nextWaitingAfterSkip === 0 || sp.nextTicketNumber === ticket.ticketNumber
            ? ''
            : sp.nextTicketNumber;

        writes.push({
          update: {
            name: fullDocName('servicePoints', sp.id),
            fields: toFirestoreFields({
              skippedCount: Number(sp.skippedCount || 0) + 1,
              waitingCount: nextWaitingAfterSkip,
              nextTicketNumber: nextTicketDisplayAfterSkip,
              currentTicketId: isCurrent ? '' : sp.currentTicketId,
              currentTicketNumber: isCurrent ? '' : sp.currentTicketNumber,
              currentCustomerName: isCurrent ? '' : sp.currentCustomerName,
            }),
          },
          updateMask: {
            fieldPaths: [
              'skippedCount',
              'waitingCount',
              'nextTicketNumber',
              'currentTicketId',
              'currentTicketNumber',
              'currentCustomerName',
            ],
          },
          updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: spPrecondition,
        });

        writes.push({
          update: {
            name: fullDocName('notifications', notifId),
            fields: toFirestoreFields({
              id: notifId,
              recipientUid: ticket.customerId,
              orgId: sp.orgId,
              ticketId: ticket.id,
              ticketNumber: ticket.ticketNumber,
              type: 'skipped',
              title: `Ticket ${ticket.ticketNumber} Skipped`,
              message: `You were marked absent at ${sp.name}. You may rejoin the queue whenever ready.`,
              isRead: false,
              createdByUid: user.uid,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        });
      }

      await commitTransaction(idToken, writes);
      return { ok: true, ticketId, action };
    })
  );
}

export async function toggleServicePointStatusEngine(
  idToken: string,
  user: AuthUser,
  servicePointIdRaw: string,
  status: 'open' | 'paused' | 'closed'
) {
  const servicePointId = sanitizeId(servicePointIdRaw);
  if (!servicePointId || !['open', 'paused', 'closed'].includes(status)) {
    throw Object.assign(new Error('Valid servicePointId and status are required.'), { status: 400 });
  }

  return withQueueLock(servicePointId, async () => {
    const docs = await batchGet(idToken, [`servicePoints/${servicePointId}`]);
    const sp = docs.get(`servicePoints/${servicePointId}`) as ServicePointDoc | null;
    if (!sp) {
      throw Object.assign(new Error('Service point not found.'), { status: 404 });
    }
    if (!isUserStaffOrAdmin(user, sp)) {
      throw Object.assign(new Error('Forbidden: Staff or admin permission required.'), { status: 403 });
    }

    await commitTransaction(idToken, [
      {
        update: {
          name: fullDocName('servicePoints', servicePointId),
          fields: toFirestoreFields({ status }),
        },
        updateMask: { fieldPaths: ['status'] },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: true },
      },
    ]);

    return { ok: true, servicePointId, status };
  });
}

export async function seedEsutDemoEngine(idToken: string, user: AuthUser) {
  if (!user.emailVerified || user.email !== BOOTSTRAPPED_ADMIN_EMAIL) {
    // Also allow if user has /admins/{uid}
    const adminDocs = await batchGet(idToken, [`admins/${user.uid}`]);
    if (!adminDocs.get(`admins/${user.uid}`)) {
      throw Object.assign(new Error('Only an Organization Administrator can initialize ESUT demo data.'), {
        status: 403,
      });
    }
  }

  return withQueueLock('seed:esut', async () => {
    const today = getTodayDateString();
    const orgId = 'esut';

    const orgDoc: OrganizationDoc = {
      id: orgId,
      name: 'Enugu State University of Science and Technology (ESUT)',
      code: 'ESUT',
      description:
        'Official digital campus queue network for ESUT Agbani Campus administrative, ICT, medical, and student service desks.',
      location: 'Agbani Campus, Enugu State',
      operatingHoursStart: '08:00',
      operatingHoursEnd: '16:30',
      enforceOperatingHours: false,
      isActive: true,
      adminUids: [user.uid],
      createdBy: user.uid,
    };

    const servicePoints: ServicePointDoc[] = [
      {
        id: 'esut-ict',
        orgId,
        name: 'ICT Centre',
        prefix: 'ICT',
        description: 'Portal password resets, student email provisioning, CBT registration, and biometric clearance.',
        location: 'ICT Complex, Ground Floor',
        status: 'open',
        operatingHoursStart: '08:00',
        operatingHoursEnd: '16:30',
        sessionDate: today,
        lastSequenceNumber: 0,
        waitingCount: 0,
        completedCount: 0,
        skippedCount: 0,
        avgServiceMinutes: 6,
        totalServedDurationMinutes: 0,
        currentTicketId: '',
        currentTicketNumber: '',
        currentCustomerName: '',
        nextTicketNumber: '',
        staffUids: [user.uid],
        adminUids: [user.uid],
      },
      {
        id: 'esut-student-affairs',
        orgId,
        name: 'Student Affairs',
        prefix: 'SAO',
        description: 'Hostel allocation, SUG verification, NYSC mobilization clearance, and ID card issuance.',
        location: 'Senate Building, Wing B',
        status: 'open',
        operatingHoursStart: '08:00',
        operatingHoursEnd: '16:00',
        sessionDate: today,
        lastSequenceNumber: 0,
        waitingCount: 0,
        completedCount: 0,
        skippedCount: 0,
        avgServiceMinutes: 9,
        totalServedDurationMinutes: 0,
        currentTicketId: '',
        currentTicketNumber: '',
        currentCustomerName: '',
        nextTicketNumber: '',
        staffUids: [user.uid],
        adminUids: [user.uid],
      },
      {
        id: 'esut-registry',
        orgId,
        name: 'Registry',
        prefix: 'REG',
        description: 'Academic transcripts, admission verification, matriculation records, and certificate collection.',
        location: 'Central Registry Block',
        status: 'open',
        operatingHoursStart: '08:30',
        operatingHoursEnd: '16:00',
        sessionDate: today,
        lastSequenceNumber: 0,
        waitingCount: 0,
        completedCount: 0,
        skippedCount: 0,
        avgServiceMinutes: 12,
        totalServedDurationMinutes: 0,
        currentTicketId: '',
        currentTicketNumber: '',
        currentCustomerName: '',
        nextTicketNumber: '',
        staffUids: [user.uid],
        adminUids: [user.uid],
      },
      {
        id: 'esut-clinic',
        orgId,
        name: 'School Clinic',
        prefix: 'CLN',
        description: 'Medical registration, health screening, outpatient triage, and NHIS/TISHIP verification.',
        location: 'University Medical Centre',
        status: 'open',
        operatingHoursStart: '08:00',
        operatingHoursEnd: '18:00',
        sessionDate: today,
        lastSequenceNumber: 0,
        waitingCount: 0,
        completedCount: 0,
        skippedCount: 0,
        avgServiceMinutes: 11,
        totalServedDurationMinutes: 0,
        currentTicketId: '',
        currentTicketNumber: '',
        currentCustomerName: '',
        nextTicketNumber: '',
        staffUids: [user.uid],
        adminUids: [user.uid],
      },
      {
        id: 'esut-faculty-admin',
        orgId,
        name: 'Faculty Administration',
        prefix: 'FAC',
        description: 'Course registration sign-offs, faculty clearance, examination dockets, and advisory routing.',
        location: 'Faculty of Engineering & Sciences',
        status: 'open',
        operatingHoursStart: '08:00',
        operatingHoursEnd: '16:30',
        sessionDate: today,
        lastSequenceNumber: 0,
        waitingCount: 0,
        completedCount: 0,
        skippedCount: 0,
        avgServiceMinutes: 8,
        totalServedDurationMinutes: 0,
        currentTicketId: '',
        currentTicketNumber: '',
        currentCustomerName: '',
        nextTicketNumber: '',
        staffUids: [user.uid],
        adminUids: [user.uid],
      },
    ];

    // Demo baseline hourly snapshots (explicitly flagged isDemoData: true)
    const hours = [
      { hour: '08:00', issued: 14, completed: 12, skipped: 0, wait: 7, svc: 6 },
      { hour: '09:00', issued: 28, completed: 23, skipped: 1, wait: 14, svc: 8 },
      { hour: '10:00', issued: 36, completed: 29, skipped: 2, wait: 19, svc: 9 },
      { hour: '11:00', issued: 31, completed: 28, skipped: 1, wait: 16, svc: 8 },
      { hour: '12:00', issued: 22, completed: 20, skipped: 1, wait: 11, svc: 7 },
      { hour: '13:00', issued: 19, completed: 18, skipped: 0, wait: 9, svc: 7 },
      { hour: '14:00', issued: 26, completed: 22, skipped: 1, wait: 13, svc: 8 },
      { hour: '15:00', issued: 17, completed: 16, skipped: 0, wait: 8, svc: 6 },
    ];

    const spPaths = servicePoints.map((sp) => `servicePoints/${sp.id}`);
    const snapIds = hours.map((h) => `demo_${orgId}_${h.hour.replace(':', '')}`);
    const snapPaths = snapIds.map((id) => `analyticsSnapshots/${id}`);

    const existingDocs = await batchGet(idToken, [
      `organizations/${orgId}`,
      ...spPaths,
      ...snapPaths,
    ]);

    let orgWrite: FirestoreWrite | null = null;
    if (!existingDocs.get(`organizations/${orgId}`)) {
      orgWrite = {
        update: {
          name: fullDocName('organizations', orgId),
          fields: toFirestoreFields(orgDoc as unknown as Record<string, unknown>),
        },
        updateTransforms: [
          { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
          { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
        ],
        currentDocument: { exists: false },
      };
    }

    const childWrites: FirestoreWrite[] = [];

    for (const sp of servicePoints) {
      if (!existingDocs.get(`servicePoints/${sp.id}`)) {
        childWrites.push({
          update: {
            name: fullDocName('servicePoints', sp.id),
            fields: toFirestoreFields(sp as unknown as Record<string, unknown>),
          },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
          currentDocument: { exists: false },
        });
      }
    }

    hours.forEach((h, idx) => {
      const sp = servicePoints[idx % servicePoints.length];
      const snapId = snapIds[idx];
      if (!existingDocs.get(`analyticsSnapshots/${snapId}`)) {
        childWrites.push({
          update: {
            name: fullDocName('analyticsSnapshots', snapId),
            fields: toFirestoreFields({
              id: snapId,
              orgId,
              servicePointId: sp.id,
              servicePointName: sp.name,
              date: today,
              hourLabel: h.hour,
              ticketsIssued: h.issued,
              ticketsCompleted: h.completed,
              ticketsSkipped: h.skipped,
              avgWaitMinutes: h.wait,
              avgServiceMinutes: h.svc,
              isDemoData: true,
            }),
          },
          updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        });
      }
    });

    if (!orgWrite && childWrites.length === 0) {
      return { alreadySeeded: true, orgId };
    }

    let createdCount = 0;
    if (orgWrite) {
      await commitTransaction(idToken, [orgWrite]);
      createdCount += 1;
    }
    if (childWrites.length > 0) {
      await commitTransaction(idToken, childWrites);
      createdCount += childWrites.length;
    }

    return { alreadySeeded: false, orgId, createdCount };
  });
}
