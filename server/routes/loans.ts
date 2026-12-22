import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { newId, sanitizeText } from '../lib/security.js';
import { canTransitionLoan, dateRangesOverlap } from '../lib/loan-machine.js';
import { writeAudit } from '../db.js';
import { addDays, dateOnly } from '../../packages/reminder-engine/index.js';
import type { LoanStatus } from '../../shared/config.js';

const ACTIVE_CONTACT_STATUSES = new Set<string>(['accepted', 'handed_over', 'return_pending', 'overdue', 'issue_open']);

function sanitizePhotoUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  return /^\/media\/[A-Za-z0-9_.-]+\.(jpg|png|webp)$/.test(url) ? url : null;
}

export function createLoansRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  function canActAsOwner(loan: Record<string, unknown>, userId: string, role: string): boolean {
    if (loan.owner_id === userId) return true;
    if (Boolean(loan.is_association_shelf) && ['admin', 'co_admin', 'custodian'].includes(role)) return true;
    return false;
  }

  // List my loans & incoming owner/custodian requests (strict contact-exposure enforcement!)
  router.get('/:circleId/loans', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const uid = req.user!.id;
    const isShelfManager = ['admin', 'co_admin', 'custodian'].includes(req.membership!.role);
    const today = dateOnly(new Date());

    // Softly mark handed_over loans past due_date as overdue
    db.prepare(`UPDATE loans SET status = 'overdue' WHERE circle_id = ? AND status = 'handed_over' AND due_date < ?`).run(
      circleId,
      today,
    );

    const rows = db
      .prepare(
        `SELECT l.*,
                i.name_en AS item_name_en, i.name_ta AS item_name_ta, i.asset_code AS item_asset_code,
                i.risk_tier AS item_risk_tier, i.owner_present_required, i.is_association_shelf,
                i.accessories_json AS item_accessories_json,
                b.display_name AS borrower_name, b.flat_number AS borrower_flat, b.phone AS borrower_phone,
                o.display_name AS owner_name, o.flat_number AS owner_flat, o.phone AS owner_phone
         FROM loans l
         JOIN items i ON i.id = l.item_id
         JOIN users b ON b.id = l.borrower_id
         LEFT JOIN users o ON o.id = l.owner_id
         WHERE l.circle_id = ?
           AND (l.borrower_id = ? OR l.owner_id = ? OR (? = 1 AND i.is_association_shelf = 1))
         ORDER BY l.updated_at DESC
         LIMIT 60`,
      )
      .all(circleId, uid, uid, isShelfManager ? 1 : 0) as Array<Record<string, unknown>>;

    const loans = rows.map((r) => {
      const isBorrower = r.borrower_id === uid;
      const showContact = ACTIVE_CONTACT_STATUSES.has(String(r.status));
      // Phone number ONLY exposed to the other party during an accepted active loan, NEVER before or after!
      const contactPhoneVisible = showContact ? (isBorrower ? (r.owner_phone as string | null) : (r.borrower_phone as string | null)) : null;

      return {
        id: r.id,
        circleId: r.circle_id,
        itemId: r.item_id,
        itemNameEn: r.item_name_en,
        itemNameTa: r.item_name_ta,
        itemAssetCode: r.item_asset_code,
        itemRiskTier: r.item_risk_tier,
        itemAccessories: JSON.parse(String(r.item_accessories_json || '[]')),
        ownerPresentRequired: Boolean(r.owner_present_required),
        borrowerId: r.borrower_id,
        borrowerName: r.borrower_name,
        borrowerFlat: r.borrower_flat,
        ownerId: r.owner_id,
        ownerName: r.is_association_shelf ? 'Association Shelf' : r.owner_name || 'Member',
        ownerFlat: r.is_association_shelf ? 'Clubhouse' : r.owner_flat || '-',
        isAssociationShelf: Boolean(r.is_association_shelf),
        startDate: r.start_date,
        dueDate: r.due_date,
        status: r.status,
        declineReason: r.decline_reason,
        safetyAcknowledged: Boolean(r.safety_acknowledged),
        firstLoanDisclaimerAck: Boolean(r.first_loan_disclaimer_ack),
        contactPhoneVisible,
        pickupPhotoUrl: r.pickup_photo_url,
        pickupCondition: r.pickup_condition,
        pickupChecklist: JSON.parse(String(r.pickup_checklist_json || '[]')),
        pickupOwnerConfirmedAt: r.pickup_owner_confirmed_at,
        pickupBorrowerConfirmedAt: r.pickup_borrower_confirmed_at,
        returnPhotoUrl: r.return_photo_url,
        returnCondition: r.return_condition,
        returnChecklist: JSON.parse(String(r.return_checklist_json || '[]')),
        returnOwnerConfirmedAt: r.return_owner_confirmed_at,
        returnBorrowerConfirmedAt: r.return_borrower_confirmed_at,
        extensionRequestedDate: r.extension_requested_date,
        snoozeUntil: r.snooze_until,
        snoozeCount: r.snooze_count,
        thankYouNote: r.thank_you_note,
        workedWell: r.worked_well == null ? null : Boolean(r.worked_well),
        createdAt: r.created_at,
      };
    });

    res.json({ loans });
  });

  // Create booking request (prevents double-booking conflicts & enforces first-loan + high-risk acknowledgements)
  router.post('/:circleId/loans', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({
        itemId: z.string().min(2).max(60),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        safetyAcknowledged: z.boolean().default(false),
        firstLoanDisclaimerAck: z.boolean().default(false),
      })
      .safeParse(req.body);

    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid booking dates or item' });
      return;
    }
    const d = parsed.data;
    if (d.dueDate < d.startDate) {
      res.status(400).json({ error: 'Return date cannot be earlier than start date.' });
      return;
    }

    const item = db
      .prepare(`SELECT * FROM items WHERE id = ? AND circle_id = ? AND removed_at IS NULL`)
      .get(d.itemId, circleId) as Record<string, unknown> | undefined;
    if (!item) {
      res.status(404).json({ error: 'Item not found in this circle' });
      return;
    }
    if (item.owner_id === req.user!.id) {
      res.status(400).json({ error: 'You cannot borrow your own item.' });
      return;
    }
    if (!req.user!.firstLoanAck && !d.firstLoanDisclaimerAck) {
      res.status(400).json({ error: 'Please acknowledge the safety and own-risk responsibility note before your first loan.' });
      return;
    }
    if (item.risk_tier === 'high' && !d.safetyAcknowledged) {
      res.status(400).json({ error: 'Safety acknowledgement is required for high-risk items.' });
      return;
    }

    // Conflict prevention: check overlapping accepted/handed_over/return_pending/overdue bookings
    const existing = db
      .prepare(
        `SELECT id, start_date, due_date FROM loans
         WHERE item_id = ? AND circle_id = ? AND status IN ('accepted', 'handed_over', 'return_pending', 'overdue')`,
      )
      .all(d.itemId, circleId) as Array<{ id: string; start_date: string; due_date: string }>;

    const conflict = existing.find((e) => dateRangesOverlap(d.startDate, d.dueDate, e.start_date, e.due_date));
    if (conflict) {
      res.status(409).json({
        error: `Booking conflict: already booked from ${conflict.start_date} to ${conflict.due_date}.`,
        conflict,
      });
      return;
    }

    if (d.firstLoanDisclaimerAck && !req.user!.firstLoanAck) {
      db.prepare(`UPDATE users SET first_loan_ack = 1 WHERE id = ?`).run(req.user!.id);
    }

    const id = newId('ln');
    const now = new Date().toISOString();
    const autoAccept = !item.ask_first && Boolean(item.is_association_shelf);
    const initialStatus: LoanStatus = autoAccept ? 'accepted' : 'requested';

    db.prepare(
      `INSERT INTO loans (
        id, circle_id, item_id, borrower_id, owner_id, start_date, due_date, status,
        safety_acknowledged, first_loan_disclaimer_ack, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      circleId,
      d.itemId,
      req.user!.id,
      item.owner_id ? String(item.owner_id) : null,
      d.startDate,
      d.dueDate,
      initialStatus,
      d.safetyAcknowledged ? 1 : 0,
      d.firstLoanDisclaimerAck || req.user!.firstLoanAck ? 1 : 0,
      now,
      now,
    );

    writeAudit(db, circleId, req.user!.id, 'loan.requested', 'loan', id, `Requested ${item.name_en} (${d.startDate} to ${d.dueDate}).`);
    res.status(201).json({ id, status: initialStatus });
  });

  // Accept, decline with reason, cancel, or reschedule
  router.patch('/:circleId/loans/:loanId/decision', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const loanId = String(req.params.loanId);
    const parsed = z
      .object({
        action: z.enum(['accept', 'decline', 'cancel', 'reschedule']),
        reason: z.string().max(300).optional(),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid decision payload' });
      return;
    }

    const loan = db
      .prepare(
        `SELECT l.*, i.is_association_shelf FROM loans l JOIN items i ON i.id = l.item_id
         WHERE l.id = ? AND l.circle_id = ?`,
      )
      .get(loanId, circleId) as Record<string, unknown> | undefined;
    if (!loan) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }

    const isOwner = canActAsOwner(loan, req.user!.id, req.membership!.role);
    const isBorrower = loan.borrower_id === req.user!.id;
    const now = new Date().toISOString();
    const current = String(loan.status) as LoanStatus;

    if (parsed.data.action === 'accept' || parsed.data.action === 'decline') {
      if (!isOwner) {
        res.status(403).json({ error: 'Only the item owner or custodian can accept/decline.' });
        return;
      }
      const target: LoanStatus = parsed.data.action === 'accept' ? 'accepted' : 'declined';
      if (!canTransitionLoan(current, target)) {
        res.status(409).json({ error: `Cannot move loan from ${current} to ${target}.` });
        return;
      }
      if (target === 'accepted') {
        const others = db
          .prepare(
            `SELECT id, start_date, due_date FROM loans
             WHERE item_id = ? AND id != ? AND status IN ('accepted', 'handed_over', 'return_pending', 'overdue')`,
          )
          .all(String(loan.item_id), loanId) as Array<{ id: string; start_date: string; due_date: string }>;
        if (others.some((o) => dateRangesOverlap(String(loan.start_date), String(loan.due_date), o.start_date, o.due_date))) {
          res.status(409).json({ error: 'Cannot accept: conflicts with another active booking.' });
          return;
        }
      }
      db.prepare(`UPDATE loans SET status = ?, decline_reason = ?, updated_at = ? WHERE id = ?`).run(
        target,
        target === 'declined' ? sanitizeText(parsed.data.reason || 'Not available for those dates', 300) : null,
        now,
        loanId,
      );
      res.json({ ok: true, status: target });
      return;
    }

    if (parsed.data.action === 'cancel') {
      if (!isBorrower && !isOwner) {
        res.status(403).json({ error: 'Not a party to this loan.' });
        return;
      }
      if (!canTransitionLoan(current, 'cancelled')) {
        res.status(409).json({ error: `Cannot cancel loan in status ${current}.` });
        return;
      }
      db.prepare(`UPDATE loans SET status = 'cancelled', updated_at = ? WHERE id = ?`).run(now, loanId);
      res.json({ ok: true, status: 'cancelled' });
      return;
    }

    // Reschedule
    if (!isBorrower && !isOwner) {
      res.status(403).json({ error: 'Not a party to this loan.' });
      return;
    }
    const start = parsed.data.startDate || String(loan.start_date);
    const due = parsed.data.dueDate || String(loan.due_date);
    if (due < start) {
      res.status(400).json({ error: 'Invalid date range' });
      return;
    }
    db.prepare(`UPDATE loans SET start_date = ?, due_date = ?, updated_at = ? WHERE id = ?`).run(start, due, now, loanId);
    res.json({ ok: true, startDate: start, dueDate: due });
  });

  // Handover confirmation (dual confirmation: both owner/custodian and borrower confirm facts + photo + checklist)
  router.post('/:circleId/loans/:loanId/handover', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const loanId = String(req.params.loanId);
    const parsed = z
      .object({
        condition: z.string().max(300).default('Good condition'),
        checklist: z.array(z.string().max(80)).max(20).default([]),
        photoUrl: z.string().max(200).nullable().optional(),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid handover payload' });
      return;
    }
    const loan = db
      .prepare(`SELECT l.*, i.is_association_shelf FROM loans l JOIN items i ON i.id = l.item_id WHERE l.id = ? AND l.circle_id = ?`)
      .get(loanId, circleId) as Record<string, unknown> | undefined;
    if (!loan) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    const isOwner = canActAsOwner(loan, req.user!.id, req.membership!.role);
    const isBorrower = loan.borrower_id === req.user!.id;
    if (!isOwner && !isBorrower) {
      res.status(403).json({ error: 'Only parties to this loan can confirm handover.' });
      return;
    }
    if (!['accepted', 'handed_over'].includes(String(loan.status))) {
      res.status(409).json({ error: 'Loan must be accepted before handover.' });
      return;
    }

    const now = new Date().toISOString();
    const ownerAt = isOwner ? now : (loan.pickup_owner_confirmed_at as string | null);
    const borrowerAt = isBorrower ? now : (loan.pickup_borrower_confirmed_at as string | null);
    const photo = sanitizePhotoUrl(parsed.data.photoUrl) ?? (loan.pickup_photo_url as string | null);

    db.prepare(
      `UPDATE loans SET status = 'handed_over', pickup_condition = ?, pickup_checklist_json = ?,
                        pickup_photo_url = ?, pickup_owner_confirmed_at = ?, pickup_borrower_confirmed_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      sanitizeText(parsed.data.condition, 300),
      JSON.stringify(parsed.data.checklist.map((c) => sanitizeText(c, 80))),
      photo,
      ownerAt,
      borrowerAt,
      now,
      loanId,
    );
    writeAudit(db, circleId, req.user!.id, 'loan.handover_confirmed', 'loan', loanId, `Handover confirmed (${isOwner ? 'owner' : 'borrower'}).`);
    res.json({ ok: true, bothConfirmed: Boolean(ownerAt && borrowerAt) });
  });

  // Return confirmation (neutral condition record; phone contact auto-hides once returned!)
  router.post('/:circleId/loans/:loanId/return', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const loanId = String(req.params.loanId);
    const parsed = z
      .object({
        condition: z.string().max(300).default('Returned clean and intact'),
        checklist: z.array(z.string().max(80)).max(20).default([]),
        photoUrl: z.string().max(200).nullable().optional(),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid return payload' });
      return;
    }
    const loan = db
      .prepare(`SELECT l.*, i.is_association_shelf FROM loans l JOIN items i ON i.id = l.item_id WHERE l.id = ? AND l.circle_id = ?`)
      .get(loanId, circleId) as Record<string, unknown> | undefined;
    if (!loan) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    const isOwner = canActAsOwner(loan, req.user!.id, req.membership!.role);
    const isBorrower = loan.borrower_id === req.user!.id;
    if (!isOwner && !isBorrower) {
      res.status(403).json({ error: 'Only parties to this loan can confirm return.' });
      return;
    }

    const now = new Date().toISOString();
    const ownerAt = isOwner ? now : (loan.return_owner_confirmed_at as string | null);
    const borrowerAt = isBorrower ? now : (loan.return_borrower_confirmed_at as string | null);
    const photo = sanitizePhotoUrl(parsed.data.photoUrl) ?? (loan.return_photo_url as string | null);
    const bothConfirmed = Boolean(ownerAt && borrowerAt);
    const newStatus: LoanStatus = bothConfirmed ? 'returned' : 'return_pending';

    db.prepare(
      `UPDATE loans SET status = ?, return_condition = ?, return_checklist_json = ?,
                        return_photo_url = ?, return_owner_confirmed_at = ?, return_borrower_confirmed_at = ?,
                        returned_at = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      newStatus,
      sanitizeText(parsed.data.condition, 300),
      JSON.stringify(parsed.data.checklist.map((c) => sanitizeText(c, 80))),
      photo,
      ownerAt,
      borrowerAt,
      bothConfirmed ? now : null,
      now,
      loanId,
    );
    writeAudit(db, circleId, req.user!.id, 'loan.return_confirmed', 'loan', loanId, `Return recorded (${newStatus}).`);
    res.json({ ok: true, status: newStatus, bothConfirmed });
  });

  // Private thank-you note & "worked well" feedback (NO public star ratings!)
  router.post('/:circleId/loans/:loanId/thanks', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const loanId = String(req.params.loanId);
    const parsed = z
      .object({
        note: z.string().max(300).optional(),
        workedWell: z.boolean().default(true),
      })
      .safeParse(req.body || {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid thank-you payload' });
      return;
    }
    const loan = db.prepare(`SELECT borrower_id, owner_id FROM loans WHERE id = ? AND circle_id = ?`).get(loanId, circleId) as
      | { borrower_id: string; owner_id: string | null }
      | undefined;
    if (!loan || (loan.borrower_id !== req.user!.id && loan.owner_id !== req.user!.id)) {
      res.status(403).json({ error: 'Only loan participants can leave private feedback.' });
      return;
    }
    db.prepare(`UPDATE loans SET thank_you_note = ?, worked_well = ?, updated_at = ? WHERE id = ?`).run(
      sanitizeText(parsed.data.note || 'Thank you!', 300),
      parsed.data.workedWell ? 1 : 0,
      new Date().toISOString(),
      loanId,
    );
    res.json({ ok: true });
  });

  // Extension request
  router.post('/:circleId/loans/:loanId/extend', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const loanId = String(req.params.loanId);
    const parsed = z.object({ requestedDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Valid date required' });
      return;
    }
    const loan = db.prepare(`SELECT borrower_id, owner_id, due_date FROM loans WHERE id = ? AND circle_id = ?`).get(loanId, circleId) as
      | { borrower_id: string; owner_id: string | null; due_date: string }
      | undefined;
    if (!loan) {
      res.status(404).json({ error: 'Loan not found' });
      return;
    }
    if (loan.borrower_id !== req.user!.id) {
      res.status(403).json({ error: 'Only borrower can request an extension' });
      return;
    }
    db.prepare(`UPDATE loans SET extension_requested_date = ?, updated_at = ? WHERE id = ?`).run(
      parsed.data.requestedDueDate,
      new Date().toISOString(),
      loanId,
    );
    res.json({ ok: true, extensionRequestedDate: parsed.data.requestedDueDate });
  });

  // Approve extension
  router.post('/:circleId/loans/:loanId/extend/approve', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const loanId = String(req.params.loanId);
    const loan = db
      .prepare(`SELECT l.*, i.is_association_shelf FROM loans l JOIN items i ON i.id = l.item_id WHERE l.id = ? AND l.circle_id = ?`)
      .get(loanId, circleId) as Record<string, unknown> | undefined;
    if (!loan || !canActAsOwner(loan, req.user!.id, req.membership!.role)) {
      res.status(403).json({ error: 'Only owner/custodian can approve extension' });
      return;
    }
    const nextDue = String(loan.extension_requested_date || addDays(String(loan.due_date), 2));
    db.prepare(`UPDATE loans SET due_date = ?, extension_requested_date = NULL, status = 'handed_over', updated_at = ? WHERE id = ?`).run(
      nextDue,
      new Date().toISOString(),
      loanId,
    );
    res.json({ ok: true, dueDate: nextDue });
  });

  return router;
}
