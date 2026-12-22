import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { hashToken, newId, newOpaqueToken, RateLimiter, sanitizeText } from '../lib/security.js';
import { buildSearchTokens, detectRiskTier, matchBilingualQuery, normalizeText } from '../../shared/tamil.js';
import { HIGH_RISK_KEYWORDS, ITEM_CATEGORIES } from '../../shared/config.js';
import { writeAudit } from '../db.js';
import { dateOnly } from '../../packages/reminder-engine/index.js';

const searchLimiter = new RateLimiter(60_000, 120);

function mapItem(row: Record<string, unknown>, activeLoanItemIds: Set<string>) {
  return {
    id: row.id,
    circleId: row.circle_id,
    assetCode: row.asset_code,
    nameEn: row.name_en,
    nameTa: row.name_ta,
    category: row.category,
    description: row.description,
    condition: row.condition,
    accessories: JSON.parse(String(row.accessories_json || '[]')),
    ownerId: row.owner_id,
    ownerName: row.is_association_shelf ? 'Association Shelf' : row.owner_name || 'Member',
    ownerFlat: row.is_association_shelf ? 'Clubhouse' : row.owner_flat || '-',
    isAssociationShelf: Boolean(row.is_association_shelf),
    custodianId: row.custodian_id,
    maxDays: row.max_days,
    ownerPresentRequired: Boolean(row.owner_present_required),
    askFirst: Boolean(row.ask_first),
    pickupPlace: row.pickup_place,
    safetyNotes: row.safety_notes,
    riskTier: row.risk_tier,
    visibility: row.visibility,
    allowedBlocks: JSON.parse(String(row.allowed_blocks_json || '[]')),
    photoUrl: row.photo_url || null,
    feeNote: row.fee_note || '',
    seasonalDriveId: row.seasonal_drive_id || null,
    available: !activeLoanItemIds.has(String(row.id)),
    createdAt: row.created_at,
  };
}

function isProhibitedByCircle(nameEn: string, nameTa: string, prohibitedList: string[]): string | null {
  const combined = normalizeText(`${nameEn} ${nameTa}`);
  for (const raw of prohibitedList) {
    const parts = raw.split('/').map((p) => normalizeText(p)).filter((p) => p.length >= 3);
    for (const p of parts) {
      if (combined.includes(p)) return raw;
    }
  }
  return null;
}

export function createItemsRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // List/search items in a circle (strict membership & block visibility enforcement)
  router.get('/:circleId/items', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    if (!searchLimiter.allow(`srch:${req.user!.id}`)) {
      res.status(429).json({ error: 'Search rate limit reached. Please slow down.' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const shelfOnly = req.query.shelf === '1';
    const driveId = typeof req.query.driveId === 'string' ? req.query.driveId : '';

    const rows = db
      .prepare(
        `SELECT i.*, u.display_name AS owner_name, u.flat_number AS owner_flat
         FROM items i
         LEFT JOIN users u ON u.id = i.owner_id
         WHERE i.circle_id = ? AND i.removed_at IS NULL
         ORDER BY i.is_association_shelf DESC, i.created_at DESC`,
      )
      .all(circleId) as Array<Record<string, unknown>>;

    const today = dateOnly(new Date());
    const activeLoans = db
      .prepare(
        `SELECT item_id FROM loans
         WHERE circle_id = ? AND status IN ('accepted', 'handed_over', 'return_pending', 'overdue')
           AND start_date <= ? AND due_date >= ?`,
      )
      .all(circleId, today, today) as Array<{ item_id: string }>;
    const activeSet = new Set(activeLoans.map((l) => l.item_id));

    const userBlock = req.user!.block.toUpperCase();
    const isAdmin = req.membership!.role === 'admin' || req.membership!.role === 'co_admin';

    let items = rows
      .filter((r) => {
        if (category && r.category !== category) return false;
        if (shelfOnly && !r.is_association_shelf) return false;
        if (driveId && r.seasonal_drive_id !== driveId) return false;
        if (r.visibility === 'blocks' && r.owner_id !== req.user!.id && !isAdmin) {
          const allowed = (JSON.parse(String(r.allowed_blocks_json || '[]')) as string[]).map((b) => b.toUpperCase());
          if (allowed.length > 0 && !allowed.includes(userBlock)) return false;
        }
        return true;
      })
      .map((r) => mapItem(r, activeSet));

    if (q) {
      items = items
        .map((it) => ({
          it,
          score: matchBilingualQuery(q, [
          String(it.nameEn || ''),
          String(it.nameTa || ''),
          String(it.description || ''),
          String(it.category || ''),
          String(it.assetCode || ''),
        ]),
        }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.it);
    }

    res.json({ items });
  });

  // Duplicate check before adding ("3 members already have a drill")
  router.get('/:circleId/items/duplicates', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
    if (name.length < 2) {
      res.json({ matches: [] });
      return;
    }
    const rows = db
      .prepare(`SELECT id, name_en, name_ta, category, is_association_shelf FROM items WHERE circle_id = ? AND removed_at IS NULL`)
      .all(circleId) as Array<{ id: string; name_en: string; name_ta: string; category: string; is_association_shelf: number }>;
    const matches = rows
      .filter((r) => matchBilingualQuery(name, [r.name_en, r.name_ta]) >= 55)
      .slice(0, 6)
      .map((r) => ({ id: r.id, nameEn: r.name_en, nameTa: r.name_ta, isAssociationShelf: Boolean(r.is_association_shelf) }));
    res.json({ matches });
  });

  // Get single item + QR SVG + upcoming booked dates
  router.get('/:circleId/items/:itemId', requireAuth, requireCircleMember(db), async (req, res) => {
    const circleId = String(req.params.circleId);
    const itemId = String(req.params.itemId);
    const row = db
      .prepare(
        `SELECT i.*, u.display_name AS owner_name, u.flat_number AS owner_flat
         FROM items i LEFT JOIN users u ON u.id = i.owner_id
         WHERE i.id = ? AND i.circle_id = ? AND i.removed_at IS NULL`,
      )
      .get(itemId, circleId) as Record<string, unknown> | undefined;
    if (!row) {
      res.status(404).json({ error: 'Item not found in this circle' });
      return;
    }
    const bookedWindows = db
      .prepare(
        `SELECT start_date, due_date, status FROM loans
         WHERE item_id = ? AND circle_id = ? AND status IN ('accepted', 'handed_over', 'return_pending', 'overdue')
         ORDER BY start_date ASC`,
      )
      .all(itemId, circleId);

    const today = dateOnly(new Date());
    const activeSet = new Set<string>();
    if ((bookedWindows as Array<{ start_date: string; due_date: string }>).some((w) => w.start_date <= today && w.due_date >= today)) {
      activeSet.add(itemId);
    }

    const deepUrl = `${req.protocol}://${req.get('host')}/?circle=${circleId}&item=${itemId}`;
    const qrSvg = await QRCode.toString(deepUrl, { type: 'svg', margin: 1, width: 160 });

    res.json({ item: mapItem(row, activeSet), bookedWindows, qrSvg });
  });

  // Add item (quick add or full form) — blocks prohibited items
  router.post('/:circleId/items', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const schema = z.object({
      nameEn: z.string().min(2).max(100),
      nameTa: z.string().max(100).optional(),
      category: z.enum(ITEM_CATEGORIES).default('tools'),
      description: z.string().max(600).optional(),
      condition: z.enum(['new', 'good', 'fair', 'needs_care']).default('good'),
      accessories: z.array(z.string().max(60)).max(20).optional(),
      isAssociationShelf: z.boolean().optional(),
      maxDays: z.number().int().min(1).max(30).default(3),
      ownerPresentRequired: z.boolean().optional(),
      askFirst: z.boolean().default(true),
      pickupPlace: z.string().max(120).optional(),
      safetyNotes: z.string().max(400).optional(),
      visibility: z.enum(['circle', 'blocks', 'request_only']).default('circle'),
      allowedBlocks: z.array(z.string().max(12)).max(20).optional(),
      photoUrl: z.string().max(200).nullable().optional(),
      feeNote: z.string().max(200).optional(),
      seasonalDriveId: z.string().max(60).nullable().optional(),
      assetCode: z.string().max(32).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid item details' });
      return;
    }
    const d = parsed.data;
    if (d.isAssociationShelf && !['admin', 'co_admin', 'custodian'].includes(req.membership!.role)) {
      res.status(403).json({ error: 'Only admins or shelf custodians can add Association Shelf items.' });
      return;
    }

    const circle = db.prepare(`SELECT prohibited_items_json, default_max_days FROM circles WHERE id = ?`).get(circleId) as {
      prohibited_items_json: string;
      default_max_days: number;
    };
    const prohibitedHit = isProhibitedByCircle(d.nameEn, d.nameTa || '', JSON.parse(circle.prohibited_items_json || '[]'));
    if (prohibitedHit) {
      res.status(400).json({ error: `Item matches circle prohibited list: ${prohibitedHit}` });
      return;
    }

    // Only allow local sanitized /media/ photo URLs
    const safePhoto = d.photoUrl && /^\/media\/[A-Za-z0-9_.-]+\.(jpg|png|webp)$/.test(d.photoUrl) ? d.photoUrl : null;
    const id = newId('itm');
    const assetCode = sanitizeText(d.assetCode || (d.isAssociationShelf ? `ASC-${id.slice(-5).toUpperCase()}` : `ITM-${id.slice(-5).toUpperCase()}`), 32);
    const riskTier = detectRiskTier(`${d.nameEn} ${d.nameTa || ''}`, HIGH_RISK_KEYWORDS);
    const searchIndex = buildSearchTokens([d.nameEn, d.nameTa, d.description, d.category, assetCode]).join(' ');

    db.prepare(
      `INSERT INTO items (
        id, circle_id, asset_code, name_en, name_ta, category, description,
        condition, accessories_json, owner_id, is_association_shelf, custodian_id,
        max_days, owner_present_required, ask_first, pickup_place, safety_notes,
        risk_tier, visibility, allowed_blocks_json, photo_url, fee_note,
        seasonal_drive_id, ical_token_hash, search_index, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      circleId,
      assetCode,
      sanitizeText(d.nameEn, 100),
      sanitizeText(d.nameTa || '', 100),
      d.category,
      sanitizeText(d.description || '', 600),
      d.condition,
      JSON.stringify((d.accessories || []).map((a) => sanitizeText(a, 60)).filter(Boolean)),
      d.isAssociationShelf ? null : req.user!.id,
      d.isAssociationShelf ? 1 : 0,
      d.isAssociationShelf ? req.user!.id : null,
      d.maxDays || circle.default_max_days,
      d.ownerPresentRequired !== undefined ? (d.ownerPresentRequired ? 1 : 0) : riskTier === 'high' ? 1 : 0,
      d.askFirst ? 1 : 0,
      sanitizeText(d.pickupPlace || (d.isAssociationShelf ? 'Clubhouse / Security desk' : `Block ${req.user!.block} lobby`), 120),
      sanitizeText(d.safetyNotes || '', 400),
      riskTier,
      d.visibility,
      JSON.stringify((d.allowedBlocks || []).map((b) => sanitizeText(b, 12).toUpperCase())),
      safePhoto,
      sanitizeText(d.feeNote || '', 200),
      d.seasonalDriveId || null,
      hashToken(newOpaqueToken()),
      searchIndex,
      new Date().toISOString(),
    );

    writeAudit(db, circleId, req.user!.id, 'item.created', 'item', id, `Listed ${sanitizeText(d.nameEn, 80)} (${riskTier}).`);
    res.status(201).json({ id, assetCode, riskTier });
  });

  // Bulk add items by flat (simple CSV lines: nameEn,nameTa,category,condition,notes)
  router.post('/:circleId/items/bulk', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z.object({ csv: z.string().min(3).max(20_000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'CSV text required' });
      return;
    }
    const circle = db.prepare(`SELECT prohibited_items_json, default_max_days FROM circles WHERE id = ?`).get(circleId) as {
      prohibited_items_json: string;
      default_max_days: number;
    };
    const prohibitedList: string[] = JSON.parse(circle.prohibited_items_json || '[]');
    const lines = parsed.data.csv.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 50);
    const added: string[] = [];
    const skipped: Array<{ line: string; reason: string }> = [];

    for (const line of lines) {
      if (line.toLowerCase().startsWith('nameen,')) continue;
      const parts = line.split(',').map((p) => p.trim());
      const nameEn = sanitizeText(parts[0] || '', 100);
      const nameTa = sanitizeText(parts[1] || '', 100);
      const rawCat = (parts[2] || 'tools').toLowerCase();
      const category = (ITEM_CATEGORIES as readonly string[]).includes(rawCat) ? rawCat : 'tools';
      const rawCond = (parts[3] || 'good').toLowerCase();
      const condition = ['new', 'good', 'fair', 'needs_care'].includes(rawCond) ? rawCond : 'good';
      const description = sanitizeText(parts[4] || '', 300);

      if (nameEn.length < 2) {
        skipped.push({ line, reason: 'Name too short' });
        continue;
      }
      const pHit = isProhibitedByCircle(nameEn, nameTa, prohibitedList);
      if (pHit) {
        skipped.push({ line, reason: `Prohibited: ${pHit}` });
        continue;
      }
      const id = newId('itm');
      const assetCode = `ITM-${id.slice(-5).toUpperCase()}`;
      const riskTier = detectRiskTier(`${nameEn} ${nameTa}`, HIGH_RISK_KEYWORDS);
      const searchIndex = buildSearchTokens([nameEn, nameTa, description, category]).join(' ');
      db.prepare(
        `INSERT INTO items (
          id, circle_id, asset_code, name_en, name_ta, category, description, condition,
          owner_id, max_days, owner_present_required, pickup_place, risk_tier, search_index, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id, circleId, assetCode, nameEn, nameTa, category, description, condition,
        req.user!.id, circle.default_max_days, riskTier === 'high' ? 1 : 0,
        `Block ${req.user!.block} lobby`, riskTier, searchIndex, new Date().toISOString(),
      );
      added.push(id);
    }

    writeAudit(db, circleId, req.user!.id, 'item.bulk_added', 'item', null, `Bulk added ${added.length} items (${skipped.length} skipped).`);
    res.status(201).json({ addedCount: added.length, skipped });
  });

  // Delete / remove own item (or admin/custodian for association shelf)
  router.delete('/:circleId/items/:itemId', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const itemId = String(req.params.itemId);
    const row = db
      .prepare(`SELECT owner_id, is_association_shelf FROM items WHERE id = ? AND circle_id = ? AND removed_at IS NULL`)
      .get(itemId, circleId) as { owner_id: string | null; is_association_shelf: number } | undefined;
    if (!row) {
      res.status(404).json({ error: 'Item not found' });
      return;
    }
    const canDelete =
      row.owner_id === req.user!.id ||
      ['admin', 'co_admin'].includes(req.membership!.role) ||
      (Boolean(row.is_association_shelf) && req.membership!.role === 'custodian');
    if (!canDelete) {
      res.status(403).json({ error: 'Only the owner or circle admin can remove this item' });
      return;
    }
    db.prepare(`UPDATE items SET removed_at = ? WHERE id = ? AND circle_id = ?`).run(new Date().toISOString(), itemId, circleId);
    writeAudit(db, circleId, req.user!.id, 'item.removed', 'item', itemId, 'Removed item from circle.');
    res.json({ ok: true });
  });

  return router;
}
