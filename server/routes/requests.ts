import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { hashToken, newId, newOpaqueToken, sanitizeText } from '../lib/security.js';
import { matchBilingualQuery } from '../../shared/tamil.js';
import { APP_CONFIG, ITEM_CATEGORIES } from '../../shared/config.js';
import { addDays, dateOnly } from '../../packages/reminder-engine/index.js';
import { buildRequestShareMessage, buildWhatsAppLink, dateRangesOverlap } from '../lib/loan-machine.js';
import { writeAudit } from '../db.js';

export function rankItemMatches(
  db: DatabaseSync,
  circleId: string,
  queryText: string,
  neededFrom: string,
  neededUntil: string,
  requesterBlock: string,
  requesterId: string,
) {
  const items = db
    .prepare(
      `SELECT i.*, u.display_name AS owner_name, u.flat_number AS owner_flat, u.block AS owner_block
       FROM items i
       LEFT JOIN users u ON u.id = i.owner_id
       WHERE i.circle_id = ? AND i.removed_at IS NULL`,
    )
    .all(circleId) as Array<Record<string, unknown>>;

  const bookedRows = db
    .prepare(
      `SELECT item_id, start_date, due_date FROM loans
       WHERE circle_id = ? AND status IN ('accepted', 'handed_over', 'return_pending', 'overdue')`,
    )
    .all(circleId) as Array<{ item_id: string; start_date: string; due_date: string }>;

  const pastLoans = db
    .prepare(
      `SELECT owner_id, COUNT(*) AS c FROM loans
       WHERE circle_id = ? AND borrower_id = ? AND status = 'returned' AND owner_id IS NOT NULL
       GROUP BY owner_id`,
    )
    .all(circleId, requesterId) as Array<{ owner_id: string; c: number }>;
  const pastMap = new Map(pastLoans.map((p) => [p.owner_id, p.c]));

  return items
    .map((it) => {
      const textScore = matchBilingualQuery(queryText, [
        String(it.name_en || ''),
        String(it.name_ta || ''),
        String(it.description || ''),
        String(it.category || ''),
      ]);
      if (textScore <= 0) return null;

      const hasConflict = bookedRows.some(
        (b) => b.item_id === it.id && dateRangesOverlap(neededFrom, neededUntil, b.start_date, b.due_date),
      );
      const sameBlock = it.is_association_shelf
        ? 10
        : String(it.owner_block || '').toUpperCase() === requesterBlock.toUpperCase()
          ? 12
          : 4;
      const pastLendingBonus = it.owner_id && pastMap.has(String(it.owner_id)) ? 10 : 0;
      const availabilityBonus = hasConflict ? -40 : 25;
      const totalScore = Math.max(0, textScore + availabilityBonus + sameBlock + pastLendingBonus);

      return {
        itemId: it.id,
        nameEn: it.name_en,
        nameTa: it.name_ta,
        category: it.category,
        assetCode: it.asset_code,
        ownerName: it.is_association_shelf ? 'Association Shelf' : it.owner_name || 'Member',
        ownerFlat: it.is_association_shelf ? 'Clubhouse' : it.owner_flat || '-',
        isAssociationShelf: Boolean(it.is_association_shelf),
        riskTier: it.risk_tier,
        ownerPresentRequired: Boolean(it.owner_present_required),
        available: !hasConflict,
        sameBlock: sameBlock >= 10,
        score: totalScore,
        reason: hasConflict
          ? 'Booked during selected window'
          : sameBlock === 12
            ? 'Available · Same block'
            : it.is_association_shelf
              ? 'Available · Association Shelf'
              : 'Available in circle',
      };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8);
}

export function createRequestsRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // List circle requests (auto-expiring old open requests)
  router.get('/:circleId/requests', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const nowIso = new Date().toISOString();
    db.prepare(`UPDATE requests SET status = 'expired' WHERE circle_id = ? AND status = 'open' AND expires_at < ?`).run(
      circleId,
      nowIso,
    );
    const rows = db
      .prepare(
        `SELECT r.*, u.display_name AS requester_name, u.flat_number AS requester_flat
         FROM requests r
         JOIN users u ON u.id = r.requester_id
         WHERE r.circle_id = ?
         ORDER BY CASE r.status WHEN 'open' THEN 0 WHEN 'matched' THEN 1 ELSE 2 END, r.created_at DESC
         LIMIT 50`,
      )
      .all(circleId) as Array<Record<string, unknown>>;

    res.json({
      requests: rows.map((r) => ({
        id: r.id,
        circleId: r.circle_id,
        requesterId: r.requester_id,
        requesterName: r.requester_name,
        requesterFlat: r.requester_flat,
        queryText: r.query_text,
        category: r.category,
        neededFrom: r.needed_from,
        neededUntil: r.needed_until,
        notes: r.notes,
        viaVoice: Boolean(r.via_voice),
        voiceProvider: r.voice_provider,
        status: r.status,
        expiresAt: r.expires_at,
        createdAt: r.created_at,
      })),
    });
  });

  // Preview ranked matches for a request without posting
  router.get('/:circleId/requests/match', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const today = dateOnly(new Date());
    const from = typeof req.query.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.from) ? req.query.from : today;
    const until = typeof req.query.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.until) ? req.query.until : addDays(from, 2);
    if (!q) {
      res.json({ matches: [] });
      return;
    }
    const matches = rankItemMatches(db, circleId, q, from, until, req.user!.block, req.user!.id);
    res.json({ matches });
  });

  // Post a request (broadcasts to circle board if no match, generates private circle-only WhatsApp share link)
  router.post('/:circleId/requests', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const today = dateOnly(new Date());
    const parsed = z
      .object({
        queryText: z.string().min(2).max(200),
        category: z.enum(ITEM_CATEGORIES).nullable().optional(),
        neededFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(today),
        neededUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).default(addDays(today, 2)),
        notes: z.string().max(400).optional(),
        viaVoice: z.boolean().optional(),
        voiceProvider: z.string().max(40).nullable().optional(),
        expiresInDays: z.number().int().min(1).max(APP_CONFIG.maxRequestExpiryDays).default(7),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid request fields' });
      return;
    }
    const d = parsed.data;
    if (d.neededUntil < d.neededFrom) {
      res.status(400).json({ error: 'Return date cannot be before start date.' });
      return;
    }

    const id = newId('req');
    const shareToken = newOpaqueToken();
    const expiresAt = addDays(today, d.expiresInDays) + 'T23:59:59Z';
    const queryText = sanitizeText(d.queryText, 200);
    const matches = rankItemMatches(db, circleId, queryText, d.neededFrom, d.neededUntil, req.user!.block, req.user!.id);

    db.prepare(
      `INSERT INTO requests (
        id, circle_id, requester_id, query_text, category, needed_from, needed_until,
        notes, via_voice, voice_provider, status, share_token_hash, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      circleId,
      req.user!.id,
      queryText,
      d.category || null,
      d.neededFrom,
      d.neededUntil,
      sanitizeText(d.notes || '', 400),
      d.viaVoice ? 1 : 0,
      d.voiceProvider || null,
      matches.some((m) => m.available) ? 'matched' : 'open',
      hashToken(shareToken),
      expiresAt,
      new Date().toISOString(),
    );

    const circle = db.prepare(`SELECT name FROM circles WHERE id = ?`).get(circleId) as { name: string };
    const shareUrl = `${req.protocol}://${req.get('host')}/?circle=${circleId}&req=${id}&tok=${shareToken}`;
    const whatsappText = buildRequestShareMessage({
      locale: req.user!.preferredLanguage,
      queryText,
      circleName: circle.name,
      neededFrom: d.neededFrom,
      neededUntil: d.neededUntil,
      shareUrl,
    });
    writeAudit(db, circleId, req.user!.id, 'request.created', 'request', id, `Posted request: ${queryText}`);

    res.status(201).json({
      id,
      matches,
      shareUrl,
      whatsappLink: buildWhatsAppLink(null, whatsappText),
      expiresAt,
    });
  });

  // Minimal circle-member-only share view (requires auth + circle membership + valid token)
  router.get('/:circleId/requests/:requestId/share', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const requestId = String(req.params.requestId);
    const tok = typeof req.query.tok === 'string' ? req.query.tok : '';
    const row = db
      .prepare(
        `SELECT r.id, r.query_text, r.needed_from, r.needed_until, r.notes, r.status, r.share_token_hash,
                u.display_name AS requester_name, u.flat_number AS requester_flat
         FROM requests r JOIN users u ON u.id = r.requester_id
         WHERE r.id = ? AND r.circle_id = ?`,
      )
      .get(requestId, circleId) as Record<string, unknown> | undefined;

    if (!row || (tok && row.share_token_hash !== hashToken(tok))) {
      res.status(404).json({ error: 'Shared request not found or link revoked' });
      return;
    }
    res.json({
      request: {
        id: row.id,
        queryText: row.query_text,
        neededFrom: row.needed_from,
        neededUntil: row.needed_until,
        notes: row.notes,
        status: row.status,
        requesterName: row.requester_name,
        requesterFlat: row.requester_flat,
      },
    });
  });

  router.patch('/:circleId/requests/:requestId', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const requestId = String(req.params.requestId);
    const parsed = z.object({ status: z.enum(['open', 'fulfilled', 'cancelled']) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid status' });
      return;
    }
    const row = db
      .prepare(`SELECT requester_id FROM requests WHERE id = ? AND circle_id = ?`)
      .get(requestId, circleId) as { requester_id: string } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Request not found' });
      return;
    }
    if (row.requester_id !== req.user!.id && !['admin', 'co_admin'].includes(req.membership!.role)) {
      res.status(403).json({ error: 'Only requester or admin can update this request' });
      return;
    }
    db.prepare(`UPDATE requests SET status = ?, fulfilled_at = ? WHERE id = ? AND circle_id = ?`).run(
      parsed.data.status,
      parsed.data.status === 'fulfilled' ? new Date().toISOString() : null,
      requestId,
      circleId,
    );
    res.json({ ok: true });
  });

  return router;
}
