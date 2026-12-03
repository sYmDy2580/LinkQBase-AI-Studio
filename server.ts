import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'path';
import { getAdminAuth } from './server/firebaseConfig.ts';
import {
  calculateWaitPrediction,
  callNextCustomerEngine,
  cancelTicketEngine,
  joinQueueEngine,
  seedEsutDemoEngine,
  toggleServicePointStatusEngine,
  transitionTicketEngine,
  type AuthUser,
} from './server/queueEngine.ts';
import { generateQueueInsights, type AiAnalysisInput } from './server/aiInsights.ts';

interface AuthenticatedRequest extends Request {
  user?: AuthUser;
  idToken?: string;
}

async function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.headers.authorization ?? '';
    if (!authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Missing Authorization Bearer token.' });
      return;
    }
    const idToken = authHeader.slice('Bearer '.length).trim();
    if (!idToken) {
      res.status(401).json({ error: 'Empty ID token.' });
      return;
    }

    const decoded = await getAdminAuth().verifyIdToken(idToken);
    req.user = {
      uid: decoded.uid,
      email: (decoded.email ?? '').toLowerCase(),
      emailVerified: Boolean(decoded.email_verified),
      name: String(decoded.name ?? decoded.email ?? 'User'),
    };
    req.idToken = idToken;
    next();
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Invalid authentication token.';
    res.status(401).json({ error: message });
  }
}

function handleError(res: Response, err: unknown) {
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof (err as { status: unknown }).status === 'number'
      ? (err as { status: number }).status
      : 500;
  const safeStatus = status >= 400 && status < 600 ? status : 500;
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  console.error(`[API ${safeStatus}] ${message}`);
  res.status(safeStatus).json({ error: message });
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: '512kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'LinkQBase Queue Engine' });
  });

  app.post('/api/demo/seed-esut', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await seedEsutDemoEngine(req.idToken!, req.user!);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/queue/join', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { orgId, servicePointId, notes } = req.body ?? {};
      const result = await joinQueueEngine(req.idToken!, req.user!, {
        orgId: String(orgId ?? ''),
        servicePointId: String(servicePointId ?? ''),
        notes: typeof notes === 'string' ? notes : '',
      });
      res.status(201).json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/queue/cancel', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { ticketId } = req.body ?? {};
      const result = await cancelTicketEngine(req.idToken!, req.user!, String(ticketId ?? ''));
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/queue/call-next', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { servicePointId } = req.body ?? {};
      const result = await callNextCustomerEngine(
        req.idToken!,
        req.user!,
        String(servicePointId ?? '')
      );
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/queue/serve', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { ticketId } = req.body ?? {};
      const result = await transitionTicketEngine(req.idToken!, req.user!, String(ticketId ?? ''), 'serve');
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/queue/complete', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { ticketId } = req.body ?? {};
      const result = await transitionTicketEngine(
        req.idToken!,
        req.user!,
        String(ticketId ?? ''),
        'complete'
      );
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/queue/skip', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { ticketId } = req.body ?? {};
      const result = await transitionTicketEngine(req.idToken!, req.user!, String(ticketId ?? ''), 'skip');
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/queue/status', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const { servicePointId, status } = req.body ?? {};
      const result = await toggleServicePointStatusEngine(
        req.idToken!,
        req.user!,
        String(servicePointId ?? ''),
        status
      );
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  app.post('/api/queue/predict-wait', requireAuth, (req, res) => {
    const rawAhead = Number(req.body?.waitingAhead ?? 0);
    const rawAvg = Number(req.body?.avgServiceMinutes ?? 8);
    const waitingAhead = Number.isFinite(rawAhead) ? rawAhead : 0;
    const avgServiceMinutes = Number.isFinite(rawAvg) ? rawAvg : 8;
    res.json(calculateWaitPrediction(waitingAhead, avgServiceMinutes));
  });

  app.post('/api/ai/insights', requireAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const body = req.body as AiAnalysisInput;
      if (!body || !body.orgId || !Array.isArray(body.servicePoints)) {
        res.status(400).json({ error: 'Invalid analytics payload for AI insights.' });
        return;
      }
      const result = await generateQueueInsights(req.idToken!, req.user!, body);
      res.json(result);
    } catch (err) {
      handleError(res, err);
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LinkQBase server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LinkQBase server:', err);
  process.exit(1);
});
