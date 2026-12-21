import 'dotenv/config';
import path from 'path';
import express from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import authRouter from './routes/auth';
import accountRouter from './routes/account';
import usersRouter from './routes/users';
import teamsRouter from './routes/teams';
import projectsRouter from './routes/projects';
import deliveryRouter from './routes/delivery';
import previewRouter from './routes/preview';
import settingsRouter from './routes/settings';
import notificationsRouter from './routes/notifications';
import auditRouter from './routes/audit';
import { publicAssets } from './routes/assets';
import { drawioFiles, publicDiagrams } from './routes/diagrams';
import { drawioDir } from './services/render/diagram';
import { errorHandler } from './http/errors';
import { apiRateLimit } from './http/rateLimit';
import { trustProxySetting } from './http/trustProxy';
import { securityHeaders } from './http/securityHeaders';

// Builds the Express app without starting a listener, so tests can drive it directly.
// The database must already be connected (connectDb) before requests arrive.
export function createApp() {
  const app = express();
  // Whose X-Forwarded-For to believe for req.ip (http/trustProxy.ts).
  app.set('trust proxy', trustProxySetting(process.env.TRUST_PROXY));

  // Only needed when the client is served from a different origin than the API.
  // In dev the Vite proxy and in production Express itself keep them same-origin.
  if (process.env.CORS_ORIGIN) {
    app.use(cors({
      origin: process.env.CORS_ORIGIN.split(','),
      credentials: true,
    }));
  }
  app.use(cookieParser());

  // CSP, frame and referrer rules for the app's pages and API (http/securityHeaders.ts).
  const clientDist = process.env.CLIENT_DIST_DIR ? path.resolve(process.env.CLIENT_DIST_DIR) : undefined;
  const appHeaders = securityHeaders(clientDist);
  app.use('/api', appHeaders);

  // APP_VERSION is baked into the image at build time (see Dockerfile / .build/package.sh).
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', version: process.env.APP_VERSION || 'dev' });
  });

  // Every other API request counts towards the request limit, before its body is even read
  // (http/rateLimit.ts).
  app.use('/api', apiRateLimit);
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/auth', authRouter);
  app.use('/api/account', accountRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/teams', teamsRouter);
  app.use('/api/projects', projectsRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/audit', auditRouter);

  // Unknown API routes get a JSON 404 rather than falling through to the client.
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });

  // The headless Delivery API: delivery tokens, open CORS (see routes/delivery.ts).
  app.use('/v1/delivery', deliveryRouter);
  // The Preview Delivery API: preview tokens (gpt_…), live drafts (see routes/preview.ts).
  app.use('/v1/preview', previewRouter);
  app.use('/v1/assets', publicAssets);   // signed asset URLs (routes/assets.ts)
  app.use('/v1/diagrams', publicDiagrams);   // signed diagram pictures (routes/diagrams.ts)
  app.use('/v1', (_req, res) => {
    res.status(404).json({ error: 'Endpoint not found' });
  });

  // The draw.io editor, for diagram fields (DRAWIO_DIR; see routes/diagrams.ts).
  const drawio = drawioDir();
  if (drawio) app.use('/drawio', drawioFiles(drawio));

  // Serve the built React client (set in the Docker image). Any non-API route
  // falls through to index.html so client-side routing works on refresh.
  if (clientDist) {
    app.use(appHeaders);
    app.use(express.static(clientDist));
    app.get(/^(?!\/(api|v1|drawio)\/).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
