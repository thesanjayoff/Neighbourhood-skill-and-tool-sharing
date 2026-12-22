import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { csvEscape, newId, sanitizeText } from '../lib/security.js';
import { writeAudit } from '../db.js';
import { matchBilingualQuery } from '../../shared/tamil.js';

export function createAdminRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Aggregate circle dashboard (admin/co-admin). Strictly NO individual scores or late-borrower lists!
  router.get('/:circleId/dashboard', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const itemsShared = (db.prepare(`SELECT COUNT(*) AS c FROM items WHERE circle_id = ? AND removed_at IS NULL`).get(circleId) as { c: number }).c;
    const shelfItems = (db.prepare(`SELECT COUNT(*) AS c FROM items WHERE circle_id = ? AND is_association_shelf = 1 AND removed_at IS NULL`).get(circleId) as { c: number }).c;
    const skillsCount = (db.prepare(`SELECT COUNT(*) AS c FROM skills WHERE circle_id = ? AND status = 'active'`).get(circleId) as { c: number }).c;
    const membersCount = (db.prepare(`SELECT COUNT(*) AS c FROM memberships WHERE circle_id = ? AND status = 'active'`).get(circleId) as { c: number }).c;

    const thirtyDaysAgo = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const loansPerMonth = (db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE circle_id = ? AND created_at >= ?`).get(circleId, thirtyDaysAgo) as { c: number }).c;

    const returned = db
      .prepare(`SELECT due_date, returned_at FROM loans WHERE circle_id = ? AND status = 'returned' AND returned_at IS NOT NULL`)
      .all(circleId) as Array<{ due_date: string; returned_at: string }>;
    const onTime = returned.filter((r) => r.returned_at.slice(0, 10) <= r.due_date).length;
    const onTimeReturnRate = returned.length > 0 ? Math.round((onTime / returned.length) * 100) : 100;

    const openIssues = (db.prepare(`SELECT COUNT(*) AS c FROM issues WHERE circle_id = ? AND status != 'resolved'`).get(circleId) as { c: number }).c;
    const resolvedIssues = (db.prepare(`SELECT COUNT(*) AS c FROM issues WHERE circle_id = ? AND status = 'resolved'`).get(circleId) as { c: number }).c;

    // Aggregate most-requested missing items (to help the association decide what to buy for the shelf)
    const openReqs = db
      .prepare(`SELECT query_text FROM requests WHERE circle_id = ? AND status = 'open'`)
      .all(circleId) as Array<{ query_text: string }>;
    const allItems = db
      .prepare(`SELECT name_en, name_ta FROM items WHERE circle_id = ? AND removed_at IS NULL`)
      .all(circleId) as Array<{ name_en: string; name_ta: string }>;

    const missingCounts = new Map<string, number>();
    for (const reqRow of openReqs) {
      const hasItem = allItems.some((it) => matchBilingualQuery(reqRow.query_text, [it.name_en, it.name_ta]) >= 55);
      if (!hasItem) {
        const key = reqRow.query_text.toLowerCase().split(' for ')[0].trim();
        missingCounts.set(key, (missingCounts.get(key) ?? 0) + 1);
      }
    }
    const mostRequestedMissing = Array.from(missingCounts.entries())
      .map(([query, count]) => ({ query, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);

    res.json({
      privacyNote: 'Aggregate statistics only. No individual borrower scores, rankings, or late-return lists exist in this app.',
      stats: {
        membersCount,
        itemsShared,
        shelfItems,
        skillsCount,
        loansPerMonth,
        totalReturnedLoans: returned.length,
        onTimeReturnRate,
        openIssues,
        resolvedIssues,
      },
      mostRequestedMissing,
    });
  });

  // Seasonal & event drives (visible to all members; created/managed by admins)
  router.get('/:circleId/drives', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const drives = db
      .prepare(`SELECT * FROM seasonal_drives WHERE circle_id = ? ORDER BY start_date DESC`)
      .all(circleId);
    res.json({ drives });
  });

  router.post('/:circleId/drives', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({
        titleEn: z.string().min(2).max(100),
        titleTa: z.string().max(100).default(''),
        description: z.string().max(400).default(''),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid seasonal drive details' });
      return;
    }
    const d = parsed.data;
    const id = newId('drv');
    db.prepare(
      `INSERT INTO seasonal_drives (id, circle_id, title_en, title_ta, description, start_date, end_date, active, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(id, circleId, sanitizeText(d.titleEn, 100), sanitizeText(d.titleTa, 100), sanitizeText(d.description, 400), d.startDate, d.endDate, new Date().toISOString());
    writeAudit(db, circleId, req.user!.id, 'drive.created', 'drive', id, `Created seasonal drive: ${sanitizeText(d.titleEn, 80)}`);
    res.status(201).json({ id });
  });

  // Soft private reciprocity summary for the CURRENT MEMBER ONLY (never public!)
  router.get('/:circleId/my-reciprocity', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const uid = req.user!.id;
    const lentCount = (db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE circle_id = ? AND owner_id = ? AND status = 'returned'`).get(circleId, uid) as { c: number }).c;
    const borrowedCount = (db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE circle_id = ? AND borrower_id = ? AND status = 'returned'`).get(circleId, uid) as { c: number }).c;
    const itemsListed = (db.prepare(`SELECT COUNT(*) AS c FROM items WHERE circle_id = ? AND owner_id = ? AND removed_at IS NULL`).get(circleId, uid) as { c: number }).c;
    res.json({
      privateOnly: true,
      itemsListed,
      lentCount,
      borrowedCount,
      gentleNote:
        lentCount === 0 && itemsListed === 0
          ? 'Whenever you feel comfortable, sharing even one unused item helps neighbours.'
          : 'Thank you for being part of your circle. This view is private to you.',
    });
  });

  // Pilot evaluation metrics & WhatsApp baseline comparison
  router.get('/:circleId/pilot', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const circle = db.prepare(`SELECT whatsapp_baseline_json FROM circles WHERE id = ?`).get(circleId) as { whatsapp_baseline_json: string | null };
    const totalReq = (db.prepare(`SELECT COUNT(*) AS c FROM requests WHERE circle_id = ?`).get(circleId) as { c: number }).c;
    const fulfilledReq = (db.prepare(`SELECT COUNT(*) AS c FROM requests WHERE circle_id = ? AND status IN ('matched', 'fulfilled')`).get(circleId) as { c: number }).c;
    const completedLoans = (db.prepare(`SELECT COUNT(*) AS c FROM loans WHERE circle_id = ? AND status = 'returned'`).get(circleId) as { c: number }).c;
    const incidents = (db.prepare(`SELECT COUNT(*) AS c FROM issues WHERE circle_id = ? AND type IN ('damage', 'loss')`).get(circleId) as { c: number }).c;
    const resolvedIssues = (db.prepare(`SELECT COUNT(*) AS c FROM issues WHERE circle_id = ? AND status = 'resolved'`).get(circleId) as { c: number }).c;
    const repeatUsers = (
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM (
             SELECT borrower_id FROM loans WHERE circle_id = ? GROUP BY borrower_id HAVING COUNT(*) >= 2
           )`,
        )
        .get(circleId) as { c: number }
    ).c;

    const feedback = db
      .prepare(`SELECT * FROM pilot_feedback WHERE circle_id = ? ORDER BY created_at DESC LIMIT 50`)
      .all(circleId);

    res.json({
      baselineWhatsApp: circle.whatsapp_baseline_json ? JSON.parse(circle.whatsapp_baseline_json) : null,
      liveMetrics: {
        membersJoined: (db.prepare(`SELECT COUNT(*) AS c FROM memberships WHERE circle_id = ? AND status = 'active'`).get(circleId) as { c: number }).c,
        itemsListed: (db.prepare(`SELECT COUNT(*) AS c FROM items WHERE circle_id = ? AND removed_at IS NULL`).get(circleId) as { c: number }).c,
        skillsListed: (db.prepare(`SELECT COUNT(*) AS c FROM skills WHERE circle_id = ?`).get(circleId) as { c: number }).c,
        requestsPosted: totalReq,
        requestsMatchedOrFulfilled: fulfilledReq,
        fulfilRate: totalReq > 0 ? Math.round((fulfilledReq / totalReq) * 100) : 0,
        completedLoans,
        damageOrLossIncidents: incidents,
        resolvedIssues,
        repeatBorrowers: repeatUsers,
      },
      feedback,
    });
  });

  router.post('/:circleId/pilot/feedback', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({
        respondentLabel: z.string().min(1).max(60),
        ageGroup: z.string().max(20).default('30-50'),
        languageUsed: z.enum(['ta', 'en', 'both']).default('ta'),
        barriers: z.string().max(400).default(''),
        privacyConcern: z.string().max(400).default(''),
        trustNote: z.string().max(400).default(''),
        unusedFeatures: z.string().max(300).default(''),
        timeToListSec: z.number().int().min(1).max(3600).nullable().optional(),
        timeToVoiceReqSec: z.number().int().min(1).max(3600).nullable().optional(),
        timeToHandoverSec: z.number().int().min(1).max(3600).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid pilot feedback entry' });
      return;
    }
    const d = parsed.data;
    const id = newId('pf');
    db.prepare(
      `INSERT INTO pilot_feedback (
        id, circle_id, respondent_label, age_group, language_used, barriers,
        privacy_concern, trust_note, unused_features, time_to_list_sec,
        time_to_voice_req_sec, time_to_handover_sec, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id, circleId, sanitizeText(d.respondentLabel, 60), sanitizeText(d.ageGroup, 20), d.languageUsed,
      sanitizeText(d.barriers, 400), sanitizeText(d.privacyConcern, 400), sanitizeText(d.trustNote, 400),
      sanitizeText(d.unusedFeatures, 300), d.timeToListSec ?? null, d.timeToVoiceReqSec ?? null, d.timeToHandoverSec ?? null,
      new Date().toISOString(),
    );
    res.status(201).json({ id });
  });

  // CSV export of pilot interviews (with formula-injection protection)
  router.get('/:circleId/pilot/export.csv', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const rows = db.prepare(`SELECT * FROM pilot_feedback WHERE circle_id = ? ORDER BY created_at DESC`).all(circleId) as Array<Record<string, unknown>>;
    const header = ['respondent', 'age_group', 'language', 'barriers', 'privacy_concern', 'trust_note', 'unused_features', 'list_sec', 'voice_sec', 'handover_sec'];
    const lines = [
      header.join(','),
      ...rows.map((r) =>
        [
          r.respondent_label, r.age_group, r.language_used, r.barriers, r.privacy_concern,
          r.trust_note, r.unused_features, r.time_to_list_sec, r.time_to_voice_req_sec, r.time_to_handover_sec,
        ]
          .map(csvEscape)
          .join(','),
      ),
    ];
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="pilot-feedback.csv"');
    res.send(lines.join('\r\n'));
  });

  return router;
}
