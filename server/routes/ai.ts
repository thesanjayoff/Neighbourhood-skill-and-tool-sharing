import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { runOptionalAiHelper } from '../lib/ai.js';
import { writeAudit } from '../db.js';

export function createAiRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Toggle optional AI helper (admin only, OFF by default)
  router.patch('/:circleId/ai/settings', requireAuth, requireCircleMember(db, ['admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({
        enabled: z.boolean(),
        provider: z.enum(['off', 'local_ollama', 'deterministic_local']).default('deterministic_local'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI settings' });
      return;
    }
    const provider = parsed.data.enabled ? parsed.data.provider : 'off';
    db.prepare(`UPDATE circles SET ai_enabled = ?, ai_provider = ? WHERE id = ?`).run(
      parsed.data.enabled ? 1 : 0,
      provider,
      circleId,
    );
    writeAudit(db, circleId, req.user!.id, 'ai.settings_updated', 'circle', circleId, `AI helper set to enabled=${parsed.data.enabled} (${provider}).`);
    res.json({ ok: true, enabled: parsed.data.enabled, provider });
  });

  // Preview or execute helper (always guards against prompt injection & never decides disputes)
  router.post('/:circleId/ai/assist', requireAuth, requireCircleMember(db), async (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({
        task: z.enum(['draft_polite_message', 'translate_ta_en', 'suggest_category']),
        text: z.string().min(1).max(300),
        targetLang: z.enum(['ta', 'en']).default('ta'),
        previewOnly: z.boolean().default(false),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid AI helper request' });
      return;
    }
    const circle = db.prepare(`SELECT ai_enabled, ai_provider FROM circles WHERE id = ?`).get(circleId) as {
      ai_enabled: number;
      ai_provider: 'off' | 'local_ollama' | 'deterministic_local';
    };
    const result = await runOptionalAiHelper({
      circleAiEnabled: Boolean(circle.ai_enabled),
      provider: circle.ai_provider || 'off',
      ...parsed.data,
    });
    res.json(result);
  });

  return router;
}
