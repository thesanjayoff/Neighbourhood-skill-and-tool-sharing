import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { hashPassword, hashToken, newId, newOpaqueToken, RateLimiter, sanitizeText, verifyPassword } from '../lib/security.js';
import { createAuthMiddleware, extractToken } from '../lib/auth.js';
import { writeAudit } from '../db.js';
import { addDays, dateOnly } from '../../packages/reminder-engine/index.js';

const authLimiter = new RateLimiter(60_000, 30);

export function createAuthRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  function issueSession(userId: string) {
    const raw = newOpaqueToken();
    const now = new Date().toISOString();
    const expires = addDays(dateOnly(new Date()), 30) + 'T23:59:59Z';
    db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`).run(
      hashToken(raw),
      userId,
      expires,
      now,
    );
    return { token: raw, expiresAt: expires };
  }

  router.post('/login', (req, res) => {
    const ip = req.ip || 'local';
    if (!authLimiter.allow(`login:${ip}`)) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
      return;
    }
    const parsed = z
      .object({ handle: z.string().min(3).max(120), password: z.string().min(4).max(120) })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid credentials format' });
      return;
    }
    const handle = parsed.data.handle.trim().toLowerCase();
    const user = db
      .prepare(
        `SELECT id, handle, password_hash, display_name, flat_number, block, phone,
                preferred_language, first_loan_ack, notifications_enabled
         FROM users WHERE handle = ? AND deleted_at IS NULL`,
      )
      .get(handle) as
      | {
          id: string;
          handle: string;
          password_hash: string;
          display_name: string;
          flat_number: string;
          block: string;
          phone: string | null;
          preferred_language: 'ta' | 'en';
          first_loan_ack: number;
          notifications_enabled: number;
        }
      | undefined;

    if (!user || !verifyPassword(parsed.data.password, user.password_hash)) {
      res.status(401).json({ error: 'Incorrect handle or passcode' });
      return;
    }
    const session = issueSession(user.id);
    res.setHeader(
      'Set-Cookie',
      `pn_session=${encodeURIComponent(session.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 86400}`,
    );
    res.json({
      token: session.token,
      user: {
        id: user.id,
        handle: user.handle,
        displayName: user.display_name,
        flatNumber: user.flat_number,
        block: user.block,
        phone: user.phone,
        preferredLanguage: user.preferred_language,
        firstLoanAck: Boolean(user.first_loan_ack),
        notificationsEnabled: Boolean(user.notifications_enabled),
      },
    });
  });

  // Register via invite code OR register to create a new circle
  router.post('/register', (req, res) => {
    const ip = req.ip || 'local';
    if (!authLimiter.allow(`reg:${ip}`)) {
      res.status(429).json({ error: 'Too many attempts. Please wait a minute.' });
      return;
    }
    const schema = z.object({
      handle: z.string().min(3).max(120),
      password: z.string().min(6).max(120),
      displayName: z.string().min(1).max(60),
      flatNumber: z.string().min(1).max(20),
      block: z.string().min(1).max(12).default('A'),
      phone: z.string().max(20).optional(),
      preferredLanguage: z.enum(['ta', 'en']).default('ta'),
      inviteCode: z.string().max(40).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please fill all required fields accurately.' });
      return;
    }
    const d = parsed.data;
    const handle = d.handle.trim().toLowerCase();
    const exists = db.prepare(`SELECT id FROM users WHERE handle = ?`).get(handle);
    if (exists) {
      res.status(409).json({ error: 'This handle is already registered. Please sign in.' });
      return;
    }

    // If inviteCode is provided, validate BEFORE creating user
    let inviteRow: { id: string; circle_id: string; expires_at: string; max_uses: number; uses_count: number; revoked_at: string | null } | undefined;
    if (d.inviteCode?.trim()) {
      const codeNorm = d.inviteCode.trim().toUpperCase();
      inviteRow = db
        .prepare(`SELECT id, circle_id, expires_at, max_uses, uses_count, revoked_at FROM invite_codes WHERE code_hash = ?`)
        .get(hashToken(codeNorm)) as typeof inviteRow;
      if (
        !inviteRow ||
        inviteRow.revoked_at ||
        inviteRow.expires_at < new Date().toISOString() ||
        inviteRow.uses_count >= inviteRow.max_uses
      ) {
        res.status(400).json({ error: 'Invite code is invalid, expired, or revoked.' });
        return;
      }
    }

    const userId = newId('usr');
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO users (id, handle, password_hash, display_name, flat_number, block, phone, preferred_language, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      userId,
      handle,
      hashPassword(d.password),
      sanitizeText(d.displayName, 60),
      sanitizeText(d.flatNumber, 20),
      sanitizeText(d.block, 12).toUpperCase(),
      d.phone ? sanitizeText(d.phone, 20) : null,
      d.preferredLanguage,
      now,
    );

    let joinedCircleId: string | null = null;
    let membershipStatus: 'active' | 'pending' | null = null;
    if (inviteRow) {
      const circle = db.prepare(`SELECT require_approval FROM circles WHERE id = ?`).get(inviteRow.circle_id) as { require_approval: number } | undefined;
      membershipStatus = circle?.require_approval ? 'pending' : 'active';
      db.prepare(
        `INSERT INTO memberships (circle_id, user_id, role, status, flat_verified, joined_at)
         VALUES (?, ?, 'member', ?, 0, ?)`,
      ).run(inviteRow.circle_id, userId, membershipStatus, now);
      db.prepare(`UPDATE invite_codes SET uses_count = uses_count + 1 WHERE id = ?`).run(inviteRow.id);
      joinedCircleId = inviteRow.circle_id;
      writeAudit(db, inviteRow.circle_id, userId, 'member.joined_via_invite', 'user', userId, `Member joined via invite (${membershipStatus}).`);
    }

    const session = issueSession(userId);
    res.setHeader(
      'Set-Cookie',
      `pn_session=${encodeURIComponent(session.token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 86400}`,
    );
    res.status(201).json({
      token: session.token,
      joinedCircleId,
      membershipStatus,
      user: {
        id: userId,
        handle,
        displayName: sanitizeText(d.displayName, 60),
        flatNumber: sanitizeText(d.flatNumber, 20),
        block: sanitizeText(d.block, 12).toUpperCase(),
        phone: d.phone ? sanitizeText(d.phone, 20) : null,
        preferredLanguage: d.preferredLanguage,
        firstLoanAck: false,
        notificationsEnabled: false,
      },
    });
  });

  router.post('/logout', (req, res) => {
    const token = extractToken(req);
    if (token) {
      db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(hashToken(token));
    }
    res.setHeader('Set-Cookie', 'pn_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.json({ ok: true });
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  router.patch('/me', requireAuth, (req, res) => {
    const parsed = z
      .object({
        displayName: z.string().min(1).max(60).optional(),
        flatNumber: z.string().min(1).max(20).optional(),
        block: z.string().min(1).max(12).optional(),
        phone: z.string().max(20).nullable().optional(),
        preferredLanguage: z.enum(['ta', 'en']).optional(),
        firstLoanAck: z.boolean().optional(),
        notificationsEnabled: z.boolean().optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile update' });
      return;
    }
    const d = parsed.data;
    const u = req.user!;
    db.prepare(
      `UPDATE users SET display_name = ?, flat_number = ?, block = ?, phone = ?,
                        preferred_language = ?, first_loan_ack = ?, notifications_enabled = ?
       WHERE id = ?`,
    ).run(
      d.displayName ? sanitizeText(d.displayName, 60) : u.displayName,
      d.flatNumber ? sanitizeText(d.flatNumber, 20) : u.flatNumber,
      d.block ? sanitizeText(d.block, 12).toUpperCase() : u.block,
      d.phone === undefined ? u.phone : d.phone ? sanitizeText(d.phone, 20) : null,
      d.preferredLanguage ?? u.preferredLanguage,
      d.firstLoanAck !== undefined ? (d.firstLoanAck ? 1 : 0) : u.firstLoanAck ? 1 : 0,
      d.notificationsEnabled !== undefined ? (d.notificationsEnabled ? 1 : 0) : u.notificationsEnabled ? 1 : 0,
      u.id,
    );
    res.json({ ok: true });
  });

  // DPDP Act: member self-service data export (JSON)
  router.get('/me/export', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const user = db
      .prepare(`SELECT id, handle, display_name, flat_number, block, phone, preferred_language, created_at FROM users WHERE id = ?`)
      .get(uid);
    const memberships = db.prepare(`SELECT circle_id, role, status, flat_verified, joined_at FROM memberships WHERE user_id = ?`).all(uid);
    const items = db.prepare(`SELECT id, circle_id, asset_code, name_en, name_ta, category, condition, created_at FROM items WHERE owner_id = ?`).all(uid);
    const loans = db.prepare(`SELECT id, circle_id, item_id, start_date, due_date, status, pickup_condition, return_condition, created_at FROM loans WHERE borrower_id = ? OR owner_id = ?`).all(uid, uid);
    const requests = db.prepare(`SELECT id, circle_id, query_text, needed_from, needed_until, status, created_at FROM requests WHERE requester_id = ?`).all(uid);
    const skills = db.prepare(`SELECT id, circle_id, kind, category, title_en, title_ta, rate_type, created_at FROM skills WHERE member_id = ?`).all(uid);

    res.setHeader('Content-Disposition', 'attachment; filename="pagirvu-nanbar-my-data.json"');
    res.json({
      exportedAt: new Date().toISOString(),
      note: 'Personal data export aligned with India DPDP Act principles (not legal advice).',
      profile: user,
      memberships,
      items,
      loans,
      requests,
      skills,
    });
  });

  // DPDP Act: member account deletion & listing removal
  router.delete('/me', requireAuth, (req, res) => {
    const uid = req.user!.id;
    const now = new Date().toISOString();
    const myCircles = db.prepare(`SELECT circle_id FROM memberships WHERE user_id = ?`).all(uid) as Array<{ circle_id: string }>;
    for (const c of myCircles) {
      writeAudit(db, c.circle_id, null, 'member.account_deleted', 'user', uid, 'Member deleted their account and removed listings (DPDP request).');
    }
    db.prepare(`UPDATE items SET removed_at = ?, owner_id = NULL WHERE owner_id = ?`).run(now, uid);
    db.prepare(`DELETE FROM skills WHERE member_id = ?`).run(uid);
    db.prepare(`DELETE FROM requests WHERE requester_id = ? AND status = 'open'`).run(uid);
    db.prepare(`DELETE FROM memberships WHERE user_id = ?`).run(uid);
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(uid);
    db.prepare(
      `UPDATE users SET display_name = 'Deleted Member', phone = NULL, flat_number = '-', handle = ?, password_hash = 'deleted', deleted_at = ? WHERE id = ?`,
    ).run(`deleted_${uid}`, now, uid);

    res.setHeader('Set-Cookie', 'pn_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0');
    res.json({ ok: true, deleted: true });
  });

  return router;
}
