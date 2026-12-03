import crypto from 'crypto';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { batchGet, commitTransaction, fullDocName, toFirestoreFields } from './firestoreRest.ts';
import { sanitizeId, type AuthUser, type OrganizationDoc } from './queueEngine.ts';

export interface AiAnalysisInput {
  orgId: string;
  orgName: string;
  adminUids: string[];
  liveSummary?: {
    totalTickets: number;
    completedTickets: number;
    activeTickets: number;
    skippedTickets: number;
    uniqueCustomers: number;
    openQueues: number;
    pausedQueues: number;
    closedQueues: number;
    avgWaitMinutes: number;
    avgServiceMinutes: number;
  };
  servicePoints: Array<{
    name: string;
    prefix: string;
    status: string;
    waitingCount: number;
    completedCount: number;
    skippedCount: number;
    avgServiceMinutes: number;
    operatingHoursStart: string;
    operatingHoursEnd: string;
  }>;
  hourlySnapshots: Array<{
    hourLabel: string;
    servicePointName: string;
    ticketsIssued: number;
    ticketsCompleted: number;
    ticketsSkipped: number;
    avgWaitMinutes: number;
    avgServiceMinutes: number;
    isDemoData: boolean;
  }>;
  saveToFirestore?: boolean;
}

export interface AiAnalysisResult {
  id: string;
  orgId: string;
  summary: string;
  bottleneckServicePoint: string;
  recurringDelays: string[];
  recommendations: string[];
  generatedAt: string;
}

const BOOTSTRAPPED_ADMIN_EMAIL = 'daveinfinitz@gmail.com';

export async function generateQueueInsights(
  idToken: string,
  user: AuthUser,
  input: AiAnalysisInput
): Promise<AiAnalysisResult> {
  const orgId = sanitizeId(input.orgId);
  if (!orgId) {
    throw Object.assign(new Error('Valid organization ID is required.'), { status: 400 });
  }

  const docs = await batchGet(idToken, [`organizations/${orgId}`, `admins/${user.uid}`]);
  const org = docs.get(`organizations/${orgId}`) as OrganizationDoc | null;
  const adminDoc = docs.get(`admins/${user.uid}`);
  const isBootstrapped = user.emailVerified && user.email === BOOTSTRAPPED_ADMIN_EMAIL;
  const isOrgAdmin = Boolean(org && (org.adminUids ?? []).includes(user.uid));

  if (!isBootstrapped && !adminDoc && !isOrgAdmin) {
    throw Object.assign(
      new Error('Forbidden: Organization Administrator permission required to generate AI insights.'),
      { status: 403 }
    );
  }
  if (!org) {
    throw Object.assign(new Error('Organization not found.'), { status: 404 });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(
      new Error('GEMINI_API_KEY is not configured in Settings > Secrets.'),
      { status: 503 }
    );
  }

  const liveSnapshots = (input.hourlySnapshots ?? []).filter((s) => !s.isDemoData);
  const totalCompleted = input.liveSummary?.completedTickets ?? input.servicePoints.reduce((s, sp) => s + (sp.completedCount || 0), 0);
  const totalTickets = input.liveSummary?.totalTickets ?? totalCompleted + input.servicePoints.reduce((s, sp) => s + (sp.waitingCount || 0), 0);
  const insufficientData = totalTickets < 10 || liveSnapshots.length === 0;

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const prompt = `Analyze the following REAL live operational telemetry for ${org.name} (${orgId}) on LinkQBase.

Live Telemetry Summary:
${JSON.stringify(
  input.liveSummary ?? {
    totalTickets,
    completedTickets: totalCompleted,
  },
  null,
  2
)}

Live Service Points State (derived strictly from actual database records):
${JSON.stringify(input.servicePoints, null, 2)}

Live Non-Demo Hourly Snapshots (${liveSnapshots.length} intervals; synthetic demo baseline records were excluded):
${JSON.stringify(liveSnapshots, null, 2)}

Data Sufficiency Flag: insufficientLiveHistory=${insufficientData} (totalTickets=${totalTickets}, liveHourlySnapshots=${liveSnapshots.length})

Strict Grounding Rules:
1. Provide a concise executive summary grounded strictly in the observed numbers above.
2. CRITICAL: If insufficientLiveHistory is true (fewer than 10 live tickets or 0 non-demo hourly snapshots), you MUST explicitly state in the summary AND in recurringDelays that historical telemetry is currently insufficient to establish statistically reliable delay trends or performance improvements. Do NOT invent historical demand, unrecorded queue statistics, or fabricated improvements.
3. Identify the primary operational bottleneck or attention area strictly from current live state (for example, any paused/closed service desk, waiting depth, or highest observed service duration; if no bottleneck is evident from the limited data, state that clearly).
4. List up to 4 factual observations / recurring delay findings (explicitly noting data limitations when live volume is small).
5. Provide up to 4 practical, evidence-based operational recommendations grounded in the observed desk statuses, operating hours, and recorded ticket counts.`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction:
        'You are a senior service operations analyst for LinkQBase. Produce grounded, factual, concise operational insights strictly from the provided live database telemetry. Never invent historical data, queue statistics, or performance improvements. When live data is limited, explicitly state the limitation.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: {
            type: Type.STRING,
            description: 'Concise 2-3 sentence executive summary strictly citing observed live counts and stating data limitations if sample size is small.',
          },
          bottleneckServicePoint: {
            type: Type.STRING,
            description: 'Observed bottleneck or attention desk based on live telemetry, or "Insufficient data / None observed".',
          },
          recurringDelays: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2 to 4 factual delay observations or explicit data-sufficiency notes grounded in live records.',
          },
          recommendations: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: '2 to 4 practical, evidence-based recommendations for staff and administrators.',
          },
        },
        required: ['summary', 'bottleneckServicePoint', 'recurringDelays', 'recommendations'],
      },
    },
  });

  const rawText = (response.text ?? '{}').trim();
  const parsed = JSON.parse(rawText) as {
    summary: string;
    bottleneckServicePoint: string;
    recurringDelays: string[];
    recommendations: string[];
  };

  const insightId = `ins_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`;
  const result: AiAnalysisResult = {
    id: insightId,
    orgId: input.orgId,
    summary: String(parsed.summary || 'Queue metrics analyzed.').slice(0, 2000),
    bottleneckServicePoint: String(parsed.bottleneckServicePoint || 'Registry').slice(0, 120),
    recurringDelays: (parsed.recurringDelays ?? []).slice(0, 10).map((s) => String(s).slice(0, 300)),
    recommendations: (parsed.recommendations ?? []).slice(0, 10).map((s) => String(s).slice(0, 300)),
    generatedAt: new Date().toISOString(),
  };

  if (input.saveToFirestore) {
    const adminUids = Array.from(new Set([...(input.adminUids ?? []), user.uid])).slice(0, 10);
    await commitTransaction(idToken, [
      {
        update: {
          name: fullDocName('aiInsights', insightId),
          fields: toFirestoreFields({
            id: insightId,
            orgId: input.orgId,
            summary: result.summary,
            bottleneckServicePoint: result.bottleneckServicePoint,
            recurringDelays: result.recurringDelays,
            recommendations: result.recommendations,
            adminUids,
            generatedByUid: user.uid,
          }),
        },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: false },
      },
    ]);
  }

  return result;
}
