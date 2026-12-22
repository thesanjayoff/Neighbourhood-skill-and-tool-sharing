import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import {
  buildDigest,
  buildNotificationPlan,
  dateOnly,
  isWithinQuietHours,
  snoozeReminder,
  type ReminderInput,
} from '../../packages/reminder-engine/index.js';
import { buildReturnReminderMessage, buildSmsLink, buildWhatsAppLink } from '../lib/loan-machine.js';

export function createRemindersRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  function loadMemberReminderInputs(circleId: string, userId: string, isShelfManager: boolean): {
    reminders: ReminderInput[];
    loanMeta: Map<string, { borrowerName: string; borrowerPhone: string | null; itemNameEn: string; itemNameTa: string; dueDate: string }>;
  } {
    const rows = db
      .prepare(
        `SELECT l.id, l.item_id, l.due_date, l.status, l.snooze_until, l.snooze_count,
                i.name_en, i.name_ta, i.is_association_shelf,
                b.display_name AS borrower_name, b.phone AS borrower_phone
         FROM loans l
         JOIN items i ON i.id = l.item_id
         JOIN users b ON b.id = l.borrower_id
         WHERE l.circle_id = ?
           AND l.status IN ('accepted', 'handed_over', 'return_pending', 'overdue')
           AND (l.borrower_id = ? OR l.owner_id = ? OR (? = 1 AND i.is_association_shelf = 1))`,
      )
      .all(circleId, userId, userId, isShelfManager ? 1 : 0) as Array<Record<string, unknown>>;

    const loanMeta = new Map<string, { borrowerName: string; borrowerPhone: string | null; itemNameEn: string; itemNameTa: string; dueDate: string }>();
    const reminders: ReminderInput[] = rows.map((r) => {
      loanMeta.set(String(r.id), {
        borrowerName: String(r.borrower_name),
        borrowerPhone: r.borrower_phone ? String(r.borrower_phone) : null,
        itemNameEn: String(r.name_en),
        itemNameTa: String(r.name_ta || r.name_en),
        dueDate: String(r.due_date),
      });
      return {
        id: String(r.id),
        entityId: String(r.item_id),
        title: String(r.name_en),
        kind: r.status === 'accepted' ? 'loan_pickup' : 'loan_return',
        mode: 'date',
        dueDate: String(r.due_date),
        recurring: false,
        leadDays: [3, 1],
        important: true,
        enabled: true,
        snoozeUntil: r.snooze_until ? String(r.snooze_until) : undefined,
        snoozeCount: Number(r.snooze_count || 0),
        maxSnoozes: 3,
      };
    });
    return { reminders, loanMeta };
  }

  // Get reminders, quiet hours status, escalation plan, and WhatsApp/SMS click-to-chat links
  router.get('/:circleId/reminders', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const circle = db
      .prepare(`SELECT name, quiet_start_hour, quiet_end_hour FROM circles WHERE id = ?`)
      .get(circleId) as { name: string; quiet_start_hour: number; quiet_end_hour: number };
    const quiet = { enabled: true, startHour: circle.quiet_start_hour, endHour: circle.quiet_end_hour };
    const isShelfManager = ['admin', 'co_admin', 'custodian'].includes(req.membership!.role);
    const { reminders, loanMeta } = loadMemberReminderInputs(circleId, req.user!.id, isShelfManager);
    const today = dateOnly(new Date());
    const currentHour = new Date().getHours();
    const quietNow = isWithinQuietHours(currentHour, quiet);
    const locale = req.user!.preferredLanguage;

    const digest = buildDigest(reminders, { today }, 'weekly');
    const plan = buildNotificationPlan(reminders, { today }, {
      preferredHour: quietNow ? quiet.endHour : currentHour,
      quietHours: quiet,
      includeEscalations: true,
      horizonDays: 30,
    });

    const items = [...digest.overdue, ...digest.dueNow, ...digest.comingUp].map(({ reminder, state }) => {
      const meta = loanMeta.get(reminder.id)!;
      const msg = buildReturnReminderMessage({
        locale,
        itemName: locale === 'ta' ? meta.itemNameTa : meta.itemNameEn,
        dueDate: meta.dueDate,
        borrowerName: meta.borrowerName,
        circleName: circle.name,
      });
      return {
        loanId: reminder.id,
        title: locale === 'ta' ? meta.itemNameTa : meta.itemNameEn,
        dueDate: meta.dueDate,
        borrowerName: meta.borrowerName,
        status: state.status,
        escalationLevel: state.escalationLevel,
        canSnooze: state.canSnooze,
        snoozeCount: state.snoozeCount,
        whatsappLink: buildWhatsAppLink(meta.borrowerPhone, msg),
        smsLink: buildSmsLink(meta.borrowerPhone, msg),
        messageText: msg,
      };
    });

    res.json({
      quietHours: quiet,
      quietHoursActiveNow: quietNow,
      summaryText: digest.summaryText,
      items,
      scheduledPlan: plan.slice(0, 20),
    });
  });

  // Snooze a loan reminder (respects maxSnoozes=3 via reminder-engine)
  router.post('/:circleId/reminders/:loanId/snooze', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const loanId = String(req.params.loanId);
    const parsed = z.object({ days: z.number().int().min(1).max(7).default(1) }).safeParse(req.body || {});
    const days = parsed.success ? parsed.data.days : 1;

    const loan = db
      .prepare(`SELECT id, borrower_id, owner_id, due_date, snooze_until, snooze_count FROM loans WHERE id = ? AND circle_id = ?`)
      .get(loanId, circleId) as
      | { id: string; borrower_id: string; owner_id: string | null; due_date: string; snooze_until: string | null; snooze_count: number }
      | undefined;

    if (!loan || (loan.borrower_id !== req.user!.id && loan.owner_id !== req.user!.id && !['admin', 'co_admin', 'custodian'].includes(req.membership!.role))) {
      res.status(404).json({ error: 'Reminder not found' });
      return;
    }

    const patch = snoozeReminder(
      {
        id: loan.id,
        entityId: loan.id,
        title: 'Loan return',
        kind: 'loan_return',
        mode: 'date',
        dueDate: loan.due_date,
        recurring: false,
        important: true,
        enabled: true,
        snoozeUntil: loan.snooze_until || undefined,
        snoozeCount: loan.snooze_count,
        maxSnoozes: 3,
      },
      days,
      dateOnly(new Date()),
    );

    if (!patch) {
      res.status(409).json({ error: 'Snooze limit reached (3/3). Please return the item or request an extension.' });
      return;
    }

    db.prepare(`UPDATE loans SET snooze_until = ?, snooze_count = ?, updated_at = ? WHERE id = ?`).run(
      patch.snoozeUntil ?? null,
      patch.snoozeCount ?? loan.snooze_count + 1,
      new Date().toISOString(),
      loanId,
    );
    res.json({ ok: true, snoozeUntil: patch.snoozeUntil, snoozeCount: patch.snoozeCount });
  });

  // Weekly member digest: new items, open requests they can help with, and active reminders
  router.get('/:circleId/digest', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const newItems = db
      .prepare(
        `SELECT id, name_en, name_ta, category, is_association_shelf, created_at
         FROM items WHERE circle_id = ? AND removed_at IS NULL AND created_at >= ?
         ORDER BY created_at DESC LIMIT 8`,
      )
      .all(circleId, weekAgo);

    const openRequests = db
      .prepare(
        `SELECT r.id, r.query_text, r.needed_from, r.needed_until, u.display_name AS requester_name
         FROM requests r JOIN users u ON u.id = r.requester_id
         WHERE r.circle_id = ? AND r.status = 'open' AND r.requester_id != ?
         ORDER BY r.created_at DESC LIMIT 6`,
      )
      .all(circleId, req.user!.id);

    const isShelfManager = ['admin', 'co_admin', 'custodian'].includes(req.membership!.role);
    const { reminders } = loadMemberReminderInputs(circleId, req.user!.id, isShelfManager);
    const remDigest = buildDigest(reminders, { today: dateOnly(new Date()) }, 'weekly');

    res.json({
      generatedAt: new Date().toISOString(),
      notificationsDefaultOffNote: 'Notifications are off by default except for your own active loans.',
      newItems,
      openRequests,
      remindersSummary: remDigest.summaryText,
      overdueCount: remDigest.overdue.length,
      upcomingCount: remDigest.dueNow.length + remDigest.comingUp.length,
    });
  });

  return router;
}
