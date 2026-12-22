import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { newId, sanitizeText } from '../lib/security.js';
import { matchBilingualQuery } from '../../shared/tamil.js';
import { SKILL_CATEGORIES } from '../../shared/config.js';
import { writeAudit } from '../db.js';

export function createSkillsRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  router.get('/:circleId/skills', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const kind = typeof req.query.kind === 'string' ? req.query.kind : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';

    const rows = db
      .prepare(
        `SELECT s.*, u.display_name AS member_name, u.flat_number AS member_flat
         FROM skills s
         JOIN users u ON u.id = s.member_id
         WHERE s.circle_id = ? AND s.status = 'active' AND u.deleted_at IS NULL
         ORDER BY s.created_at DESC`,
      )
      .all(circleId) as Array<Record<string, unknown>>;

    let skills = rows
      .filter((r) => (!kind || r.kind === kind) && (!category || r.category === category))
      .map((r) => ({
        id: r.id,
        circleId: r.circle_id,
        memberId: r.member_id,
        memberName: r.member_name,
        memberFlat: r.member_flat,
        kind: r.kind,
        category: r.category,
        titleEn: r.title_en,
        titleTa: r.title_ta,
        description: r.description,
        availability: r.availability,
        rateType: r.rate_type,
        rateNote: r.rate_note,
        safetyScopeNote: r.safety_scope_note,
        involvesMinors: Boolean(r.involves_minors),
        swapPreferred: Boolean(r.swap_preferred),
        status: r.status,
        createdAt: r.created_at,
      }));

    if (q) {
      skills = skills
        .map((s) => ({
          s,
          score: matchBilingualQuery(q, [String(s.titleEn), String(s.titleTa), String(s.description), String(s.category)]),
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.s);
    }

    // Suggest complementary offer<->request matches & skill swaps
    const offers = skills.filter((s) => s.kind === 'offer');
    const requests = skills.filter((s) => s.kind === 'request');
    const matches = requests.flatMap((r) =>
      offers
        .filter((o) => o.memberId !== r.memberId && o.category === r.category)
        .map((o) => ({
          requestId: r.id,
          requestTitle: r.titleEn,
          offerId: o.id,
          offerTitle: o.titleEn,
          offerMember: o.memberName,
          swapSuggested: Boolean(r.swapPreferred && o.swapPreferred),
        })),
    );

    res.json({
      skills,
      matches,
      disclaimer: 'This app does not vet skills or provide certification. Major electrical/structural work should involve licensed professionals.',
    });
  });

  router.post('/:circleId/skills', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({
        kind: z.enum(['offer', 'request']),
        category: z.enum(SKILL_CATEGORIES),
        titleEn: z.string().min(2).max(100),
        titleTa: z.string().max(100).optional(),
        description: z.string().max(500).optional(),
        availability: z.string().max(100).default('Weekends'),
        rateType: z.enum(['free', 'volunteer', 'own_rate']).default('free'),
        rateNote: z.string().max(160).optional(),
        safetyScopeNote: z.string().max(300).optional(),
        involvesMinors: z.boolean().default(false),
        swapPreferred: z.boolean().default(false),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid skill details' });
      return;
    }
    const d = parsed.data;
    const autoSafety =
      d.involvesMinors && !d.safetyScopeNote
        ? 'Safeguarding: activity involving minors must happen in shared/public complex spaces with parent awareness.'
        : d.category === 'repairs' && !d.safetyScopeNote
          ? 'Electrical or structural work should involve a licensed professional.'
          : d.safetyScopeNote || '';

    const id = newId('skl');
    db.prepare(
      `INSERT INTO skills (
        id, circle_id, member_id, kind, category, title_en, title_ta, description,
        availability, rate_type, rate_note, safety_scope_note, involves_minors,
        swap_preferred, status, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)`,
    ).run(
      id,
      circleId,
      req.user!.id,
      d.kind,
      d.category,
      sanitizeText(d.titleEn, 100),
      sanitizeText(d.titleTa || '', 100),
      sanitizeText(d.description || '', 500),
      sanitizeText(d.availability, 100),
      d.rateType,
      sanitizeText(d.rateNote || '', 160),
      sanitizeText(autoSafety, 300),
      d.involvesMinors ? 1 : 0,
      d.swapPreferred ? 1 : 0,
      new Date().toISOString(),
    );
    writeAudit(db, circleId, req.user!.id, 'skill.created', 'skill', id, `Posted skill ${d.kind}: ${sanitizeText(d.titleEn, 80)}`);
    res.status(201).json({ id });
  });

  router.delete('/:circleId/skills/:skillId', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const skillId = String(req.params.skillId);
    const row = db.prepare(`SELECT member_id FROM skills WHERE id = ? AND circle_id = ?`).get(skillId, circleId) as
      | { member_id: string }
      | undefined;
    if (!row) {
      res.status(404).json({ error: 'Skill entry not found' });
      return;
    }
    if (row.member_id !== req.user!.id && !['admin', 'co_admin'].includes(req.membership!.role)) {
      res.status(403).json({ error: 'Only the author or admin can remove this skill' });
      return;
    }
    db.prepare(`DELETE FROM skills WHERE id = ? AND circle_id = ?`).run(skillId, circleId);
    res.json({ ok: true });
  });

  return router;
}
