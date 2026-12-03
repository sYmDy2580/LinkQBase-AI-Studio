export type UserRole = 'customer' | 'staff' | 'admin';

export type ServicePointStatus = 'open' | 'paused' | 'closed';

export type TicketStatus =
  | 'waiting'
  | 'called'
  | 'serving'
  | 'completed'
  | 'skipped'
  | 'cancelled';

export type NotificationType =
  | 'ticket_issued'
  | 'approaching_turn'
  | 'called'
  | 'serving'
  | 'completed'
  | 'skipped'
  | 'cancelled'
  | 'queue_paused';

// Synchronized verbatim with firebase-blueprint.json & firestore.rules
export const BLUEPRINT_LIMITS = {
  ID_MAX_LEN: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ORG_NAME_MAX: 120,
  ORG_CODE_MAX: 16,
  ORG_CODE_PATTERN: /^[A-Z0-9_-]+$/,
  ORG_DESC_MAX: 500,
  ORG_LOCATION_MAX: 200,
  SP_NAME_MAX: 120,
  SP_PREFIX_MAX: 6,
  SP_PREFIX_PATTERN: /^[A-Z0-9]+$/,
  SP_DESC_MAX: 400,
  SP_LOCATION_MAX: 150,
  TIME_PATTERN: /^([01]\d|2[0-3]):[0-5]\d$/,
  NOTES_MAX: 240,
  EMAIL_MAX: 256,
  DISPLAY_NAME_MAX: 120,
} as const;

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  organizationId: string;
  assignedServicePointIds: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Organization {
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
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ServicePoint {
  id: string;
  orgId: string;
  name: string;
  prefix: string;
  description: string;
  location: string;
  status: ServicePointStatus;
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
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface StaffDirectoryEntry {
  id: string;
  orgId: string;
  email: string;
  displayName: string;
  uid: string;
  assignedServicePointIds: string[];
  orgAdminUids: string[];
  status: 'invited' | 'active' | 'suspended';
  createdBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface QueueTicket {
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
  status: TicketStatus;
  estimatedWaitMinutes: number;
  actualWaitMinutes: number;
  serviceDurationMinutes: number;
  staffUids: string[];
  adminUids: string[];
  calledByUid: string;
  createdAt?: unknown;
  calledAt?: unknown;
  servedAt?: unknown;
  completedAt?: unknown;
  updatedAt?: unknown;
}

export interface QueueNotification {
  id: string;
  recipientUid: string;
  orgId: string;
  ticketId: string;
  ticketNumber: string;
  type: NotificationType;
  title: string;
  message: string;
  isRead: boolean;
  createdByUid: string;
  createdAt?: unknown;
}

export interface AnalyticsSnapshot {
  id: string;
  orgId: string;
  servicePointId: string;
  servicePointName: string;
  date: string;
  hourLabel: string;
  ticketsIssued: number;
  ticketsCompleted: number;
  ticketsSkipped: number;
  avgWaitMinutes: number;
  avgServiceMinutes: number;
  isDemoData: boolean;
  createdAt?: unknown;
}

export interface AiInsightReport {
  id: string;
  orgId: string;
  summary: string;
  bottleneckServicePoint: string;
  recurringDelays: string[];
  recommendations: string[];
  adminUids?: string[];
  generatedByUid?: string;
  createdAt?: unknown;
  generatedAt?: string;
}

export function predictWaitMinutes(waitingAhead: number, avgServiceMinutes: number) {
  const safeAhead = Math.max(0, waitingAhead);
  const safeAvg = Math.max(1, Number(avgServiceMinutes || 8));
  const estimatedWaitMinutes =
    safeAhead === 0 ? Math.max(1, Math.round(safeAvg * 0.5)) : Math.round(safeAhead * safeAvg);
  return {
    estimatedWaitMinutes,
    minRangeMinutes: Math.max(1, Math.floor(estimatedWaitMinutes * 0.8)),
    maxRangeMinutes: Math.max(2, Math.ceil(estimatedWaitMinutes * 1.25)),
    basisLabel: `${safeAhead} ahead × ${safeAvg}m historical avg`,
  };
}

export function formatFirestoreTime(val: unknown): string {
  if (!val) return 'Just now';
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (typeof val === 'string') {
    const d = new Date(val);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    }
  }
  return 'Just now';
}
