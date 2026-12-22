import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { getVoiceAdapters, parseVoiceRequest } from '../lib/voice.js';
import { rankItemMatches } from './requests.js';

export function createVoiceRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.get('/providers', requireAuth, (_req, res) => {
    res.json({
      providers: getVoiceAdapters().map((a) => ({
        name: a.name,
        configured: a.configured,
      })),
    });
  });

  // Always returns parsed draft with requiresConfirm=true — never auto-posts!
  router.post('/:circleId/voice/parse', requireAuth, requireCircleMember(db), async (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({
        provider: z.enum(['offline', 'bhashini', 'sarvam']).default('offline'),
        language: z.enum(['ta', 'en']).default('ta'),
        transcript: z.string().max(400).optional(),
        audioBase64: z.string().max(2_000_000).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid voice request payload' });
      return;
    }
    const result = await parseVoiceRequest(parsed.data);
    const matches = result.queryText
      ? rankItemMatches(db, circleId, result.queryText, result.neededFrom, result.neededUntil, req.user!.block, req.user!.id)
      : [];

    res.json({ ...result, matches });
  });

  return router;
}
