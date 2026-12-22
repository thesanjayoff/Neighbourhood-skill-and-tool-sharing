import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createAuthMiddleware } from '../lib/auth.js';
import { sanitizeUploadedImage } from '../lib/media.js';
import { newId, RateLimiter } from '../lib/security.js';
import { APP_CONFIG } from '../../shared/config.js';

const uploadLimiter = new RateLimiter(60_000, 20);

export function createUploadsRouter(db: DatabaseSync, uploadDir: string): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);
  mkdirSync(uploadDir, { recursive: true });

  // Accepts JSON base64 data URL (simple for low-end Android & weak connections without multipart parsing deps)
  router.post('/', requireAuth, (req, res) => {
    if (!uploadLimiter.allow(`up:${req.user!.id}`)) {
      res.status(429).json({ error: 'Upload rate limit reached. Please wait a minute.' });
      return;
    }
    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    const match = dataUrl.match(/^data:image\/[a-zA-Z0-9+.-]+;base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      res.status(400).json({ error: 'Invalid image payload. Please upload a JPEG, PNG, or WebP photo.' });
      return;
    }
    const rawBuf = Buffer.from(match[1], 'base64');
    if (rawBuf.length > APP_CONFIG.maxPhotoBytes) {
      res.status(413).json({ error: `Photo must be under ${APP_CONFIG.maxPhotoBytes / 1024 / 1024} MB.` });
      return;
    }
    try {
      const clean = sanitizeUploadedImage(rawBuf);
      const filename = `${newId('img')}.${clean.ext}`;
      writeFileSync(join(uploadDir, filename), clean.buffer);
      res.status(201).json({
        url: `/media/${filename}`,
        mime: clean.mime,
        bytes: clean.buffer.length,
        metadataStripped: true,
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid image file' });
    }
  });

  return router;
}
