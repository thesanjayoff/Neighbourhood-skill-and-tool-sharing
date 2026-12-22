import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { newId, sanitizeText } from '../lib/security.js';
import { writeAudit } from '../db.js';

export function createShelfRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // List maintenance logs for a specific association shelf item
  router.get('/:circleId/shelf/:itemId/maintenance', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const itemId = String(req.params.itemId);
    const logs = db
      .prepare(
        `SELECT m.id, m.entry_type, m.note, m.cost_note, m.next_due_date, m.created_at,
                u.display_name AS logged_by_name
         FROM maintenance_logs m
         LEFT JOIN users u ON u.id = m.logged_by
         WHERE m.circle_id = ? AND m.item_id = ?
         ORDER BY m.created_at DESC`,
      )
      .all(circleId, itemId);
    res.json({ logs });
  });

  // Add maintenance/inspection/repair entry (custodian, co-admin, or admin)
  router.post('/:circleId/shelf/:itemId/maintenance', requireAuth, requireCircleMember(db, ['admin', 'co_admin', 'custodian']), (req, res) => {
    const circleId = String(req.params.circleId);
    const itemId = String(req.params.itemId);
    const parsed = z
      .object({
        entryType: z.enum(['inspection', 'repair', 'cleaning', 'replacement']),
        note: z.string().min(2).max(500),
        costNote: z.string().max(120).optional(),
        nextDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid maintenance entry' });
      return;
    }
    const item = db
      .prepare(`SELECT id, name_en FROM items WHERE id = ? AND circle_id = ? AND is_association_shelf = 1 AND removed_at IS NULL`)
      .get(itemId, circleId) as { id: string; name_en: string } | undefined;
    if (!item) {
      res.status(404).json({ error: 'Association Shelf item not found' });
      return;
    }
    const id = newId('mnt');
    db.prepare(
      `INSERT INTO maintenance_logs (id, circle_id, item_id, logged_by, entry_type, note, cost_note, next_due_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      circleId,
      itemId,
      req.user!.id,
      parsed.data.entryType,
      sanitizeText(parsed.data.note, 500),
      sanitizeText(parsed.data.costNote || '', 120),
      parsed.data.nextDueDate || null,
      new Date().toISOString(),
    );
    writeAudit(db, circleId, req.user!.id, 'shelf.maintenance_logged', 'item', itemId, `${parsed.data.entryType} logged for ${item.name_en}.`);
    res.status(201).json({ id });
  });

  // Batch printable QR labels for Association Shelf assets (Homebox-inspired label sheet)
  router.get('/:circleId/shelf/labels', requireAuth, requireCircleMember(db), async (req, res) => {
    const circleId = String(req.params.circleId);
    const rows = db
      .prepare(
        `SELECT id, asset_code, name_en, name_ta, pickup_place
         FROM items WHERE circle_id = ? AND is_association_shelf = 1 AND removed_at IS NULL
         ORDER BY asset_code ASC`,
      )
      .all(circleId) as Array<{ id: string; asset_code: string; name_en: string; name_ta: string; pickup_place: string }>;

    const labels = await Promise.all(
      rows.map(async (r) => {
        const url = `${req.protocol}://${req.get('host')}/?circle=${circleId}&item=${r.id}`;
        const qrSvg = await QRCode.toString(url, { type: 'svg', margin: 1, width: 120 });
        return {
          id: r.id,
          assetCode: r.asset_code,
          nameEn: r.name_en,
          nameTa: r.name_ta,
          pickupPlace: r.pickup_place,
          qrSvg,
        };
      }),
    );
    res.json({ labels });
  });

  return router;
}
