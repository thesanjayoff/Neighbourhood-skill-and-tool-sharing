import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { hashToken, newOpaqueToken } from '../lib/security.js';
import { dateOnly, generateICalFeed, type ReminderInput } from '../../packages/reminder-engine/index.js';
import { APP_CONFIG } from '../../shared/config.js';

export function createCalendarRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // Rotate/issue member's private iCalendar feed token
  router.post('/me/token', requireAuth, (req, res) => {
    const token = newOpaqueToken();
    db.prepare(`UPDATE users SET ical_token_hash = ? WHERE id = ?`).run(hashToken(token), req.user!.id);
    const feedUrl = `${req.protocol}://${req.get('host')}/api/calendar/member/${token}.ics`;
    res.json({ feedUrl, note: 'Keep this link private. Regenerating revokes the previous link.' });
  });

  // Member private iCalendar feed (no personal phone numbers or exact addresses inside!)
  router.get('/member/:token.ics', (req, res) => {
    const token = String(req.params.token || '');
    const user = db.prepare(`SELECT id, display_name FROM users WHERE ical_token_hash = ? AND deleted_at IS NULL`).get(hashToken(token)) as
      | { id: string; display_name: string }
      | undefined;
    if (!user) {
      res.status(404).type('text/plain').send('Calendar feed not found or revoked');
      return;
    }

    const loans = db
      .prepare(
        `SELECT l.id, l.item_id, l.start_date, l.due_date, l.status, i.name_en, i.name_ta
         FROM loans l JOIN items i ON i.id = l.item_id
         WHERE (l.borrower_id = ? OR l.owner_id = ?) AND l.status IN ('accepted', 'handed_over', 'return_pending', 'overdue')`,
      )
      .all(user.id, user.id) as Array<{ id: string; item_id: string; start_date: string; due_date: string; status: string; name_en: string; name_ta: string }>;

    const reminders: ReminderInput[] = loans.map((l) => ({
      id: l.id,
      entityId: l.item_id,
      title: `Return: ${l.name_en}`,
      kind: 'loan_return',
      mode: 'date',
      dueDate: l.due_date,
      recurring: false,
      leadDays: [2, 1],
      important: true,
      enabled: true,
    }));

    const labels = Object.fromEntries(loans.map((l) => [l.item_id, l.name_ta ? `${l.name_en} (${l.name_ta})` : l.name_en]));
    const ics = generateICalFeed(reminders, { today: dateOnly(new Date()) }, {
      productId: APP_CONFIG.icalProdId,
      domain: APP_CONFIG.icalDomain,
      calendarName: `${APP_CONFIG.name} — My Loans`,
      entityLabels: labels,
      disclaimer: APP_CONFIG.disclaimer.en,
    });

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.send(ics);
  });

  // Issue/rotate an item's iCalendar feed URL (circle members only)
  router.post('/:circleId/items/:itemId/token', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const itemId = String(req.params.itemId);
    const row = db.prepare(`SELECT id FROM items WHERE id = ? AND circle_id = ? AND removed_at IS NULL`).get(itemId, circleId);
    if (!row) {
      res.status(404).json({ error: 'Item not found' });
      return;
    }
    const token = newOpaqueToken();
    db.prepare(`UPDATE items SET ical_token_hash = ? WHERE id = ?`).run(hashToken(token), itemId);
    res.json({ feedUrl: `${req.protocol}://${req.get('host')}/api/calendar/item/${token}.ics` });
  });

  // Item availability iCalendar feed (never includes borrower names or phone numbers!)
  router.get('/item/:token.ics', (req, res) => {
    const token = String(req.params.token || '');
    const item = db
      .prepare(`SELECT id, name_en, name_ta, asset_code FROM items WHERE ical_token_hash = ? AND removed_at IS NULL`)
      .get(hashToken(token)) as { id: string; name_en: string; name_ta: string; asset_code: string } | undefined;
    if (!item) {
      res.status(404).type('text/plain').send('Item calendar feed not found or revoked');
      return;
    }
    const bookings = db
      .prepare(`SELECT id, start_date, due_date, status FROM loans WHERE item_id = ? AND status IN ('accepted', 'handed_over', 'return_pending', 'overdue')`)
      .all(item.id) as Array<{ id: string; start_date: string; due_date: string; status: string }>;

    const reminders: ReminderInput[] = bookings.map((b) => ({
      id: b.id,
      entityId: item.id,
      title: `Reserved — ${item.asset_code}`,
      kind: 'booking',
      mode: 'date',
      dueDate: b.due_date,
      recurring: false,
      leadDays: [1],
      enabled: true,
    }));

    const ics = generateICalFeed(reminders, { today: dateOnly(new Date()) }, {
      productId: APP_CONFIG.icalProdId,
      domain: APP_CONFIG.icalDomain,
      calendarName: `${APP_CONFIG.name} — ${item.name_en}`,
      entityLabels: { [item.id]: item.name_en },
      disclaimer: 'Booking busy window only — no personal data included.',
    });

    res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.send(ics);
  });

  return router;
}
