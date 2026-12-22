import type { Request, Response, NextFunction } from 'express';
import type { DatabaseSync } from 'node:sqlite';
import type { MemberRole } from '../../shared/config.js';
import { hashToken } from './security.js';

export interface AuthUser {
  id: string;
  handle: string;
  displayName: string;
  flatNumber: string;
  block: string;
  phone: string | null;
  preferredLanguage: 'ta' | 'en';
  firstLoanAck: boolean;
  notificationsEnabled: boolean;
}

export interface MembershipRow {
  circle_id: string;
  user_id: string;
  role: MemberRole;
  status: 'active' | 'pending';
  flat_verified: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
      membership?: MembershipRow;
    }
  }
}

export function extractToken(req: Request): string | null {
  const auth = req.headers.authorization;
  if (auth?.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k === 'pn_session') return decodeURIComponent(v.join('='));
    }
  }
  return null;
}

export function createAuthMiddleware(db: DatabaseSync) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const token = extractToken(req);
    if (!token) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const now = new Date().toISOString();
    const row = db
      .prepare(
        `SELECT u.id, u.handle, u.display_name, u.flat_number, u.block, u.phone,
                u.preferred_language, u.first_loan_ack, u.notifications_enabled, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND u.deleted_at IS NULL`,
      )
      .get(hashToken(token)) as
      | {
          id: string;
          handle: string;
          display_name: string;
          flat_number: string;
          block: string;
          phone: string | null;
          preferred_language: 'ta' | 'en';
          first_loan_ack: number;
          notifications_enabled: number;
          expires_at: string;
        }
      | undefined;

    if (!row || row.expires_at < now) {
      res.status(401).json({ error: 'Invalid or expired session' });
      return;
    }
    req.user = {
      id: row.id,
      handle: row.handle,
      displayName: row.display_name,
      flatNumber: row.flat_number,
      block: row.block,
      phone: row.phone,
      preferredLanguage: row.preferred_language,
      firstLoanAck: Boolean(row.first_loan_ack),
      notificationsEnabled: Boolean(row.notifications_enabled),
    };
    next();
  };
}

export function requireCircleMember(db: DatabaseSync, roles?: MemberRole[]) {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    const circleId = String(req.params.circleId || req.body?.circleId || req.query?.circleId || '');
    if (!circleId) {
      res.status(400).json({ error: 'circleId is required' });
      return;
    }
    const m = db
      .prepare(
        `SELECT circle_id, user_id, role, status, flat_verified
         FROM memberships
         WHERE circle_id = ? AND user_id = ?`,
      )
      .get(circleId, req.user.id) as MembershipRow | undefined;

    if (!m || m.status !== 'active') {
      res.status(403).json({ error: 'Not an active member of this circle' });
      return;
    }
    if (roles && !roles.includes(m.role)) {
      res.status(403).json({ error: 'Insufficient role permissions in this circle' });
      return;
    }
    req.membership = m;
    next();
  };
}
