import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import QRCode from 'qrcode';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { hashToken, newId, newInviteCode, RateLimiter, sanitizeText } from '../lib/security.js';
import { writeAudit } from '../db.js';
import { addDays, dateOnly } from '../../packages/reminder-engine/index.js';
import { CIRCLE_TYPES } from '../../shared/config.js';

const joinLimiter = new RateLimiter(60_000, 15);

export const STARTER_RULES_EN = [
  '1. Default borrowing period is 3 days unless agreed otherwise.',
  '2. Return items clean, dry, and with all accessories checked.',
  '3. Quiet hours for requests and reminders: 10 PM to 7 AM.',
  '4. Prohibited items: cash/jewellery, prescription medicines, fireworks, gas cylinders.',
  '5. Lending is at members’ own risk. This app only keeps neutral records.',
].join('\n');

export const STARTER_RULES_TA = [
  '1. வேறுவிதமாக ஒப்புக்கொண்டால் தவிர இயல்பு கடன் காலம் 3 நாட்கள்.',
  '2. பொருட்களை சுத்தமாகவும், துணைப் பொருட்களுடனும் திருப்பித் தரவும்.',
  '3. அமைதி நேரம்: இரவு 10 மணி முதல் காலை 7 மணி வரை.',
  '4. தடை செய்யப்பட்டவை: பணம்/நகை, மருந்துகள், பட்டாசுகள், எரிவாயு சிலிண்டர்.',
  '5. கடன் வழங்குவதும் பெறுவதும் உறுப்பினர்களின் சொந்தப் பொறுப்பே.',
].join('\n');

export function createCirclesRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // List only circles the authenticated member belongs to
  router.get('/', requireAuth, (req, res) => {
    const rows = db
      .prepare(
        `SELECT c.*, m.role, m.status, m.flat_verified,
                (SELECT COUNT(*) FROM memberships m2 WHERE m2.circle_id = c.id AND m2.status = 'active') AS member_count,
                (SELECT COUNT(*) FROM items i WHERE i.circle_id = c.id AND i.removed_at IS NULL) AS item_count
         FROM memberships m
         JOIN circles c ON c.id = m.circle_id
         WHERE m.user_id = ?
         ORDER BY c.created_at DESC`,
      )
      .all(req.user!.id) as Array<Record<string, unknown>>;

    res.json({
      circles: rows.map((r) => ({
        id: r.id,
        name: r.name,
        area: r.area,
        type: r.type,
        rulesEn: r.rules_en,
        rulesTa: r.rules_ta,
        languages: JSON.parse(String(r.languages_json || '["ta","en"]')),
        requireApproval: Boolean(r.require_approval),
        quietStartHour: r.quiet_start_hour,
        quietEndHour: r.quiet_end_hour,
        defaultMaxDays: r.default_max_days,
        prohibitedItems: JSON.parse(String(r.prohibited_items_json || '[]')),
        aiEnabled: Boolean(r.ai_enabled),
        aiProvider: r.ai_provider,
        role: r.role,
        status: r.status,
        flatVerified: Boolean(r.flat_verified),
        memberCount: r.member_count,
        itemCount: r.item_count,
      })),
    });
  });

  // Create a new closed circle (creator becomes admin)
  router.post('/', requireAuth, (req, res) => {
    const parsed = z
      .object({
        name: z.string().min(2).max(80),
        area: z.string().min(2).max(80),
        type: z.enum(CIRCLE_TYPES).default('apartment'),
        languages: z.array(z.enum(['ta', 'en'])).min(1).default(['ta', 'en']),
        requireApproval: z.boolean().default(true),
        quietStartHour: z.number().int().min(0).max(23).default(22),
        quietEndHour: z.number().int().min(0).max(23).default(7),
        defaultMaxDays: z.number().int().min(1).max(30).default(3),
        rulesEn: z.string().max(4000).optional(),
        rulesTa: z.string().max(4000).optional(),
        prohibitedItems: z.array(z.string().max(80)).max(20).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid circle details' });
      return;
    }
    const d = parsed.data;
    const id = newId('circ');
    const now = new Date().toISOString();
    const prohibited = d.prohibitedItems ?? ['Fireworks / பட்டாசு', 'Prescription medicines / மருந்துகள்', 'Gas cylinders / எரிவாயு சிலிண்டர்'];

    db.prepare(
      `INSERT INTO circles (
        id, name, area, type, rules_en, rules_ta, languages_json,
        require_approval, quiet_start_hour, quiet_end_hour, default_max_days,
        prohibited_items_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      sanitizeText(d.name, 80),
      sanitizeText(d.area, 80),
      d.type,
      sanitizeText(d.rulesEn || STARTER_RULES_EN, 4000),
      sanitizeText(d.rulesTa || STARTER_RULES_TA, 4000),
      JSON.stringify(d.languages),
      d.requireApproval ? 1 : 0,
      d.quietStartHour,
      d.quietEndHour,
      d.defaultMaxDays,
      JSON.stringify(prohibited.map((p) => sanitizeText(p, 80))),
      now,
    );

    db.prepare(
      `INSERT INTO memberships (circle_id, user_id, role, status, flat_verified, joined_at)
       VALUES (?, ?, 'admin', 'active', 1, ?)`,
    ).run(id, req.user!.id, now);

    writeAudit(db, id, req.user!.id, 'circle.created', 'circle', id, `Created circle ${sanitizeText(d.name, 80)}.`);
    res.status(201).json({ id });
  });

  // Join an existing circle using a high-entropy invite code
  router.post('/join', requireAuth, (req, res) => {
    const key = `join:${req.user!.id}:${req.ip || 'local'}`;
    if (!joinLimiter.allow(key)) {
      res.status(429).json({ error: 'Too many join attempts. Please wait a minute.' });
      return;
    }
    const parsed = z.object({ code: z.string().min(6).max(40) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid invitation code required' });
      return;
    }
    const code = parsed.data.code.trim().toUpperCase();
    const invite = db
      .prepare(`SELECT id, circle_id, expires_at, max_uses, uses_count, revoked_at FROM invite_codes WHERE code_hash = ?`)
      .get(hashToken(code)) as
      | { id: string; circle_id: string; expires_at: string; max_uses: number; uses_count: number; revoked_at: string | null }
      | undefined;

    if (!invite || invite.revoked_at || invite.expires_at < new Date().toISOString() || invite.uses_count >= invite.max_uses) {
      res.status(400).json({ error: 'Invitation code is invalid, expired, or revoked.' });
      return;
    }
    const existing = db
      .prepare(`SELECT status FROM memberships WHERE circle_id = ? AND user_id = ?`)
      .get(invite.circle_id, req.user!.id) as { status: string } | undefined;
    if (existing) {
      res.json({ circleId: invite.circle_id, status: existing.status, alreadyMember: true });
      return;
    }
    const circle = db.prepare(`SELECT require_approval FROM circles WHERE id = ?`).get(invite.circle_id) as { require_approval: number };
    const status = circle.require_approval ? 'pending' : 'active';
    db.prepare(
      `INSERT INTO memberships (circle_id, user_id, role, status, flat_verified, joined_at)
       VALUES (?, ?, 'member', ?, 0, ?)`,
    ).run(invite.circle_id, req.user!.id, status, new Date().toISOString());
    db.prepare(`UPDATE invite_codes SET uses_count = uses_count + 1 WHERE id = ?`).run(invite.id);
    writeAudit(db, invite.circle_id, req.user!.id, 'member.joined', 'user', req.user!.id, `Joined via invite code (${status}).`);

    res.status(201).json({ circleId: invite.circle_id, status });
  });

  // Get circle details (members only)
  router.get('/:circleId', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const c = db.prepare(`SELECT * FROM circles WHERE id = ?`).get(circleId) as Record<string, unknown>;
    const memberCount = (db.prepare(`SELECT COUNT(*) AS c FROM memberships WHERE circle_id = ? AND status = 'active'`).get(circleId) as { c: number }).c;
    const itemCount = (db.prepare(`SELECT COUNT(*) AS c FROM items WHERE circle_id = ? AND removed_at IS NULL`).get(circleId) as { c: number }).c;
    const notices = db
      .prepare(
        `SELECT n.id, n.title, n.body, n.created_at, u.display_name AS author_name
         FROM notices n JOIN users u ON u.id = n.author_id
         WHERE n.circle_id = ? ORDER BY n.created_at DESC LIMIT 10`,
      )
      .all(circleId);

    res.json({
      circle: {
        id: c.id,
        name: c.name,
        area: c.area,
        type: c.type,
        rulesEn: c.rules_en,
        rulesTa: c.rules_ta,
        languages: JSON.parse(String(c.languages_json || '["ta","en"]')),
        requireApproval: Boolean(c.require_approval),
        quietStartHour: c.quiet_start_hour,
        quietEndHour: c.quiet_end_hour,
        defaultMaxDays: c.default_max_days,
        prohibitedItems: JSON.parse(String(c.prohibited_items_json || '[]')),
        aiEnabled: Boolean(c.ai_enabled),
        aiProvider: c.ai_provider,
        role: req.membership!.role,
        memberCount,
        itemCount,
      },
      notices,
    });
  });

  // Update circle rules & settings (admin / co-admin only)
  router.patch('/:circleId/rules', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({
        rulesEn: z.string().max(4000).optional(),
        rulesTa: z.string().max(4000).optional(),
        quietStartHour: z.number().int().min(0).max(23).optional(),
        quietEndHour: z.number().int().min(0).max(23).optional(),
        defaultMaxDays: z.number().int().min(1).max(30).optional(),
        requireApproval: z.boolean().optional(),
        prohibitedItems: z.array(z.string().max(80)).max(20).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid rules payload' });
      return;
    }
    const c = db.prepare(`SELECT * FROM circles WHERE id = ?`).get(circleId) as Record<string, unknown>;
    const d = parsed.data;
    db.prepare(
      `UPDATE circles SET rules_en = ?, rules_ta = ?, quiet_start_hour = ?, quiet_end_hour = ?,
                          default_max_days = ?, require_approval = ?, prohibited_items_json = ?
       WHERE id = ?`,
    ).run(
      d.rulesEn !== undefined ? sanitizeText(d.rulesEn, 4000) : String(c.rules_en),
      d.rulesTa !== undefined ? sanitizeText(d.rulesTa, 4000) : String(c.rules_ta),
      d.quietStartHour ?? Number(c.quiet_start_hour),
      d.quietEndHour ?? Number(c.quiet_end_hour),
      d.defaultMaxDays ?? Number(c.default_max_days),
      d.requireApproval !== undefined ? (d.requireApproval ? 1 : 0) : Number(c.require_approval),
      d.prohibitedItems !== undefined
        ? JSON.stringify(d.prohibitedItems.map((x) => sanitizeText(x, 80)))
        : String(c.prohibited_items_json),
      circleId,
    );
    writeAudit(db, circleId, req.user!.id, 'circle.rules_updated', 'circle', circleId, 'Updated circle rules/settings.');
    res.json({ ok: true });
  });

  // Post a circle notice
  router.post('/:circleId/notices', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z.object({ title: z.string().min(2).max(120), body: z.string().min(2).max(1000) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Title and body required' });
      return;
    }
    const id = newId('ntc');
    db.prepare(`INSERT INTO notices (id, circle_id, author_id, title, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`).run(
      id,
      circleId,
      req.user!.id,
      sanitizeText(parsed.data.title, 120),
      sanitizeText(parsed.data.body, 1000),
      new Date().toISOString(),
    );
    res.status(201).json({ id });
  });

  // List members (MINIMUM personal data — NEVER expose phone numbers in member directory!)
  router.get('/:circleId/members', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const isAdmin = req.membership!.role === 'admin' || req.membership!.role === 'co_admin';
    const rows = db
      .prepare(
        `SELECT u.id, u.display_name, u.flat_number, u.block, u.preferred_language,
                m.role, m.status, m.flat_verified, m.joined_at
         FROM memberships m
         JOIN users u ON u.id = m.user_id
         WHERE m.circle_id = ? AND u.deleted_at IS NULL ${isAdmin ? '' : "AND m.status = 'active'"}
         ORDER BY u.block, u.flat_number`,
      )
      .all(circleId);
    res.json({ members: rows });
  });

  // Update member status/verification/role (admin/co-admin)
  router.patch('/:circleId/members/:memberId', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const memberId = String(req.params.memberId);
    const parsed = z
      .object({
        status: z.enum(['active', 'pending']).optional(),
        flatVerified: z.boolean().optional(),
        role: z.enum(['admin', 'co_admin', 'custodian', 'member']).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid member update' });
      return;
    }
    const existing = db
      .prepare(`SELECT role, status, flat_verified FROM memberships WHERE circle_id = ? AND user_id = ?`)
      .get(circleId, memberId) as { role: string; status: string; flat_verified: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Member not found in this circle' });
      return;
    }
    if (parsed.data.role && req.membership!.role !== 'admin') {
      res.status(403).json({ error: 'Only circle admin can change roles' });
      return;
    }
    db.prepare(`UPDATE memberships SET status = ?, flat_verified = ?, role = ? WHERE circle_id = ? AND user_id = ?`).run(
      parsed.data.status ?? existing.status,
      parsed.data.flatVerified !== undefined ? (parsed.data.flatVerified ? 1 : 0) : existing.flat_verified,
      parsed.data.role ?? existing.role,
      circleId,
      memberId,
    );
    writeAudit(
      db,
      circleId,
      req.user!.id,
      'member.updated',
      'user',
      memberId,
      `Updated status=${parsed.data.status ?? existing.status}, role=${parsed.data.role ?? existing.role}, verified=${parsed.data.flatVerified ?? Boolean(existing.flat_verified)}`,
    );
    res.json({ ok: true });
  });

  // Leave circle at any time (removes member's listings in that circle)
  router.post('/:circleId/leave', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const now = new Date().toISOString();
    db.prepare(`UPDATE items SET removed_at = ? WHERE circle_id = ? AND owner_id = ?`).run(now, circleId, req.user!.id);
    db.prepare(`DELETE FROM skills WHERE circle_id = ? AND member_id = ?`).run(circleId, req.user!.id);
    db.prepare(`DELETE FROM memberships WHERE circle_id = ? AND user_id = ?`).run(circleId, req.user!.id);
    writeAudit(db, circleId, req.user!.id, 'member.left', 'user', req.user!.id, 'Member left circle and listings were removed.');
    res.json({ ok: true });
  });

  // List & create invite codes (admin / co-admin)
  router.get('/:circleId/invites', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), async (req, res) => {
    const circleId = String(req.params.circleId);
    const rows = db
      .prepare(
        `SELECT id, code_prefix, display_code, expires_at, max_uses, uses_count, revoked_at, created_at
         FROM invite_codes WHERE circle_id = ? ORDER BY created_at DESC LIMIT 20`,
      )
      .all(circleId) as Array<Record<string, unknown>>;

    const enriched = await Promise.all(
      rows.map(async (r) => {
        const joinUrl = `${req.protocol}://${req.get('host')}/?invite=${encodeURIComponent(String(r.display_code))}`;
        const qrSvg = r.revoked_at ? null : await QRCode.toString(joinUrl, { type: 'svg', margin: 1, width: 160 });
        return {
          id: r.id,
          code: r.display_code,
          expiresAt: r.expires_at,
          maxUses: r.max_uses,
          usesCount: r.uses_count,
          revokedAt: r.revoked_at,
          qrSvg,
        };
      }),
    );
    res.json({ invites: enriched });
  });

  router.post('/:circleId/invites', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), async (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({ expiresInDays: z.number().int().min(1).max(180).default(14), maxUses: z.number().int().min(1).max(200).default(25) })
      .safeParse(req.body || {});
    const opts = parsed.success ? parsed.data : { expiresInDays: 14, maxUses: 25 };
    const id = newId('inv');
    const code = newInviteCode();
    const expiresAt = addDays(dateOnly(new Date()), opts.expiresInDays) + 'T23:59:59Z';
    db.prepare(
      `INSERT INTO invite_codes (id, circle_id, code_hash, code_prefix, display_code, created_by, expires_at, max_uses, uses_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`,
    ).run(id, circleId, hashToken(code), code.slice(0, 4), code, req.user!.id, expiresAt, opts.maxUses, new Date().toISOString());

    const joinUrl = `${req.protocol}://${req.get('host')}/?invite=${encodeURIComponent(code)}`;
    const qrSvg = await QRCode.toString(joinUrl, { type: 'svg', margin: 1, width: 180 });
    writeAudit(db, circleId, req.user!.id, 'invite.created', 'invite', id, `Created invite expiring ${expiresAt}.`);
    res.status(201).json({ id, code, expiresAt, maxUses: opts.maxUses, qrSvg });
  });

  router.delete('/:circleId/invites/:inviteId', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const inviteId = String(req.params.inviteId);
    db.prepare(`UPDATE invite_codes SET revoked_at = ? WHERE id = ? AND circle_id = ?`).run(new Date().toISOString(), inviteId, circleId);
    writeAudit(db, circleId, req.user!.id, 'invite.revoked', 'invite', inviteId, 'Revoked invitation code.');
    res.json({ ok: true });
  });

  // Audit log (admin / co-admin)
  router.get('/:circleId/audit', requireAuth, requireCircleMember(db, ['admin', 'co_admin']), (req, res) => {
    const circleId = String(req.params.circleId);
    const logs = db
      .prepare(
        `SELECT a.id, a.action, a.target_type, a.target_id, a.summary, a.created_at,
                u.display_name AS actor_name
         FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
         WHERE a.circle_id = ? ORDER BY a.created_at DESC LIMIT 100`,
      )
      .all(circleId);
    res.json({ logs });
  });

  return router;
}
