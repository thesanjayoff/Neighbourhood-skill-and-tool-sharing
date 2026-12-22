import express, { type Express } from 'express';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { APP_CONFIG } from '../shared/config.js';
import { createAuthRouter } from './routes/auth.js';
import { createCirclesRouter } from './routes/circles.js';
import { createItemsRouter } from './routes/items.js';
import { createUploadsRouter } from './routes/uploads.js';
import { createRequestsRouter } from './routes/requests.js';
import { createLoansRouter } from './routes/loans.js';
import { createRemindersRouter } from './routes/reminders.js';
import { createShelfRouter } from './routes/shelf.js';
import { createSkillsRouter } from './routes/skills.js';
import { createIssuesRouter } from './routes/issues.js';
import { createAdminRouter } from './routes/admin.js';
import { createVoiceRouter } from './routes/voice.js';
import { createCalendarRouter } from './routes/calendar.js';
import { createAiRouter } from './routes/ai.js';

export function createApp(db: DatabaseSync, options?: { uploadDir?: string; staticDir?: string }): Express {
  const app = express();
  const uploadDir = options?.uploadDir ?? resolve(process.env.DATA_DIR || './data', 'uploads');
  const staticDir = options?.staticDir ?? resolve('./dist');

  app.disable('x-powered-by');
  app.use(express.json({ limit: '6mb' }));

  // Strict privacy & anti-tracking security headers (zero third-party requests!)
  app.use((_req, res, next) => {
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self';",
    );
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      app: APP_CONFIG.name,
      appTa: APP_CONFIG.nameTa,
      version: APP_CONFIG.version,
      tracking: false,
      ads: false,
      payments: false,
    });
  });

  // Never allow public robots indexing
  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  });

  // Serve sanitized uploaded images with strict content-type safety
  app.use('/media', express.static(uploadDir, { fallthrough: false, index: false, maxAge: '7d' }));

  app.use('/api/auth', createAuthRouter(db));
  app.use('/api/uploads', createUploadsRouter(db, uploadDir));
  app.use('/api/calendar', createCalendarRouter(db));
  app.use('/api/voice', createVoiceRouter(db));
  app.use('/api/circles', createCirclesRouter(db));
  app.use('/api/circles', createItemsRouter(db));
  app.use('/api/circles', createRequestsRouter(db));
  app.use('/api/circles', createLoansRouter(db));
  app.use('/api/circles', createRemindersRouter(db));
  app.use('/api/circles', createShelfRouter(db));
  app.use('/api/circles', createSkillsRouter(db));
  app.use('/api/circles', createIssuesRouter(db));
  app.use('/api/circles', createAdminRouter(db));
  app.use('/api/circles', createVoiceRouter(db));
  app.use('/api/circles', createCalendarRouter(db));
  app.use('/api/circles', createAiRouter(db));

  // Static PWA frontend (served from same single container)
  if (existsSync(staticDir)) {
    app.use(express.static(staticDir));
    app.get(/^(?!\/api\/|\/media\/).*/, (_req, res) => {
      res.sendFile(join(staticDir, 'index.html'));
    });
  }

  return app;
}
