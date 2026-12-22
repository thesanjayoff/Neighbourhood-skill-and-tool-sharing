import type { DatabaseSync } from 'node:sqlite';
import { Router } from 'express';
import { z } from 'zod';
import { createAuthMiddleware, requireCircleMember } from '../lib/auth.js';
import { newId, sanitizeText } from '../lib/security.js';
import { writeAudit } from '../db.js';

export function createIssuesRouter(db: DatabaseSync): Router {
  const router = Router();
  const requireAuth = createAuthMiddleware(db);

  // STRICT PRIVACY: only parties involved OR admin (when mediation requested) can view an issue!
  // Never publishes public late/problem borrower lists.
  router.get('/:circleId/issues', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const uid = req.user!.id;
    const isAdmin = req.membership!.role === 'admin' || req.membership!.role === 'co_admin';

    const rows = db
      .prepare(
        `SELECT i.*,
                r.display_name AS raised_by_name,
                o.display_name AS other_party_name
         FROM issues i
         JOIN users r ON r.id = i.raised_by_id
         LEFT JOIN users o ON o.id = i.other_party_id
         WHERE i.circle_id = ?
           AND (i.raised_by_id = ? OR i.other_party_id = ? OR (? = 1 AND i.mediation_requested = 1))
         ORDER BY i.updated_at DESC`,
      )
      .all(circleId, uid, uid, isAdmin ? 1 : 0) as Array<Record<string, unknown>>;

    const issues = rows.map((row) => {
      const messages = db
        .prepare(`SELECT id, author_id, author_name, body, is_mediator, created_at FROM issue_messages WHERE issue_id = ? ORDER BY created_at ASC`)
        .all(String(row.id));
      return {
        id: row.id,
        circleId: row.circle_id,
        loanId: row.loan_id,
        itemName: row.item_name,
        raisedById: row.raised_by_id,
        raisedByName: row.raised_by_name,
        otherPartyId: row.other_party_id,
        otherPartyName: row.other_party_name || 'Association / Member',
        type: row.type,
        summary: row.summary,
        proposedFix: row.proposed_fix,
        mediationRequested: Boolean(row.mediation_requested),
        status: row.status,
        resolutionNote: row.resolution_note,
        messages,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });

    res.json({ issues });
  });

  router.post('/:circleId/issues', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const parsed = z
      .object({
        loanId: z.string().max(60).nullable().optional(),
        itemName: z.string().max(120).default('Shared item'),
        otherPartyId: z.string().max(60).nullable().optional(),
        type: z.enum(['damage', 'delay', 'loss', 'misunderstanding']),
        summary: z.string().min(4).max(600),
        proposedFix: z.enum(['none', 'repair', 'replace', 'apology', 'nothing']).default('none'),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid issue report' });
      return;
    }
    const d = parsed.data;
    const id = newId('iss');
    const now = new Date().toISOString();

    let otherPartyId = d.otherPartyId || null;
    let itemName = sanitizeText(d.itemName, 120);
    if (d.loanId) {
      const loan = db
        .prepare(`SELECT l.borrower_id, l.owner_id, i.name_en FROM loans l JOIN items i ON i.id = l.item_id WHERE l.id = ? AND l.circle_id = ?`)
        .get(d.loanId, circleId) as { borrower_id: string; owner_id: string | null; name_en: string } | undefined;
      if (!loan || (loan.borrower_id !== req.user!.id && loan.owner_id !== req.user!.id && !['admin', 'co_admin', 'custodian'].includes(req.membership!.role))) {
        res.status(403).json({ error: 'You are not a party to that loan.' });
        return;
      }
      otherPartyId = loan.borrower_id === req.user!.id ? loan.owner_id : loan.borrower_id;
      itemName = loan.name_en;
      db.prepare(`UPDATE loans SET status = 'issue_open', updated_at = ? WHERE id = ?`).run(now, d.loanId);
    }

    db.prepare(
      `INSERT INTO issues (
        id, circle_id, loan_id, item_name, raised_by_id, other_party_id, type,
        summary, proposed_fix, mediation_requested, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'open', ?, ?)`,
    ).run(id, circleId, d.loanId || null, itemName, req.user!.id, otherPartyId, d.type, sanitizeText(d.summary, 600), d.proposedFix, now, now);

    writeAudit(db, circleId, req.user!.id, 'issue.opened', 'issue', id, `Opened neutral ${d.type} record (no fault assigned).`);
    res.status(201).json({ id });
  });

  // Add neutral message to private resolution thread
  router.post('/:circleId/issues/:issueId/messages', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const issueId = String(req.params.issueId);
    const parsed = z.object({ body: z.string().min(1).max(600) }).safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Message text required' });
      return;
    }
    const issue = db.prepare(`SELECT * FROM issues WHERE id = ? AND circle_id = ?`).get(issueId, circleId) as
      | Record<string, unknown>
      | undefined;
    if (!issue) {
      res.status(404).json({ error: 'Issue not found' });
      return;
    }
    const isParty = issue.raised_by_id === req.user!.id || issue.other_party_id === req.user!.id;
    const isMediator = ['admin', 'co_admin'].includes(req.membership!.role) && Boolean(issue.mediation_requested);
    if (!isParty && !isMediator) {
      res.status(403).json({ error: 'Not permitted to view or message this private issue.' });
      return;
    }
    const now = new Date().toISOString();
    const msgId = newId('imsg');
    db.prepare(
      `INSERT INTO issue_messages (id, issue_id, author_id, author_name, body, is_mediator, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(msgId, issueId, req.user!.id, req.user!.displayName, sanitizeText(parsed.data.body, 600), isMediator && !isParty ? 1 : 0, now);
    db.prepare(`UPDATE issues SET status = CASE WHEN status = 'open' THEN 'discussing' ELSE status END, updated_at = ? WHERE id = ?`).run(now, issueId);
    res.status(201).json({ id: msgId });
  });

  // Propose fix, request admin mediation, or mark mutually resolved
  router.patch('/:circleId/issues/:issueId', requireAuth, requireCircleMember(db), (req, res) => {
    const circleId = String(req.params.circleId);
    const issueId = String(req.params.issueId);
    const parsed = z
      .object({
        proposedFix: z.enum(['none', 'repair', 'replace', 'apology', 'nothing']).optional(),
        mediationRequested: z.boolean().optional(),
        status: z.enum(['open', 'discussing', 'mediation', 'resolved']).optional(),
        resolutionNote: z.string().max(400).optional(),
      })
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid issue update' });
      return;
    }
    const issue = db.prepare(`SELECT * FROM issues WHERE id = ? AND circle_id = ?`).get(issueId, circleId) as
      | Record<string, unknown>
      | undefined;
    if (!issue) {
      res.status(404).json({ error: 'Issue not found' });
      return;
    }
    const isParty = issue.raised_by_id === req.user!.id || issue.other_party_id === req.user!.id;
    const isMediator = ['admin', 'co_admin'].includes(req.membership!.role) && Boolean(issue.mediation_requested);
    if (!isParty && !isMediator) {
      res.status(403).json({ error: 'Not permitted to update this private issue.' });
      return;
    }
    const d = parsed.data;
    const nextMediation = d.mediationRequested !== undefined ? (d.mediationRequested ? 1 : 0) : Number(issue.mediation_requested);
    const nextStatus = d.status ?? (d.mediationRequested ? 'mediation' : String(issue.status));
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE issues SET proposed_fix = ?, mediation_requested = ?, status = ?, resolution_note = ?, updated_at = ? WHERE id = ?`,
    ).run(
      d.proposedFix ?? String(issue.proposed_fix),
      nextMediation,
      nextStatus,
      d.resolutionNote !== undefined ? sanitizeText(d.resolutionNote, 400) : (issue.resolution_note as string | null),
      now,
      issueId,
    );
    writeAudit(db, circleId, req.user!.id, 'issue.updated', 'issue', issueId, `Issue status=${nextStatus}, mediation=${Boolean(nextMediation)}.`);
    res.json({ ok: true, status: nextStatus });
  });

  return router;
}
