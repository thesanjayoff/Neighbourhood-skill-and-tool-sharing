import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  migrateSchema(db);
  return db;
}

export function migrateSchema(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      handle TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      display_name TEXT NOT NULL,
      flat_number TEXT NOT NULL,
      block TEXT NOT NULL DEFAULT 'A',
      phone TEXT,
      preferred_language TEXT NOT NULL DEFAULT 'ta',
      first_loan_ack INTEGER NOT NULL DEFAULT 0,
      notifications_enabled INTEGER NOT NULL DEFAULT 0,
      ical_token_hash TEXT,
      created_at TEXT NOT NULL,
      deleted_at TEXT
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS circles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      area TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'apartment',
      rules_en TEXT NOT NULL,
      rules_ta TEXT NOT NULL,
      languages_json TEXT NOT NULL DEFAULT '["ta","en"]',
      require_approval INTEGER NOT NULL DEFAULT 0,
      quiet_start_hour INTEGER NOT NULL DEFAULT 22,
      quiet_end_hour INTEGER NOT NULL DEFAULT 7,
      default_max_days INTEGER NOT NULL DEFAULT 3,
      prohibited_items_json TEXT NOT NULL DEFAULT '[]',
      ai_enabled INTEGER NOT NULL DEFAULT 0,
      ai_provider TEXT NOT NULL DEFAULT 'off',
      whatsapp_baseline_json TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS memberships (
      circle_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      status TEXT NOT NULL DEFAULT 'active',
      flat_verified INTEGER NOT NULL DEFAULT 0,
      joined_at TEXT NOT NULL,
      PRIMARY KEY (circle_id, user_id),
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS invite_codes (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      code_hash TEXT NOT NULL UNIQUE,
      code_prefix TEXT NOT NULL,
      display_code TEXT NOT NULL,
      created_by TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      max_uses INTEGER NOT NULL DEFAULT 20,
      uses_count INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS seasonal_drives (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      title_en TEXT NOT NULL,
      title_ta TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS items (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      asset_code TEXT NOT NULL,
      name_en TEXT NOT NULL,
      name_ta TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      condition TEXT NOT NULL DEFAULT 'good',
      accessories_json TEXT NOT NULL DEFAULT '[]',
      owner_id TEXT,
      is_association_shelf INTEGER NOT NULL DEFAULT 0,
      custodian_id TEXT,
      max_days INTEGER NOT NULL DEFAULT 3,
      owner_present_required INTEGER NOT NULL DEFAULT 0,
      ask_first INTEGER NOT NULL DEFAULT 1,
      pickup_place TEXT NOT NULL DEFAULT 'Flat door / lobby',
      safety_notes TEXT NOT NULL DEFAULT '',
      risk_tier TEXT NOT NULL DEFAULT 'standard',
      visibility TEXT NOT NULL DEFAULT 'circle',
      allowed_blocks_json TEXT NOT NULL DEFAULT '[]',
      photo_url TEXT,
      fee_note TEXT NOT NULL DEFAULT '',
      seasonal_drive_id TEXT,
      ical_token_hash TEXT,
      search_index TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      removed_at TEXT,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE,
      FOREIGN KEY (owner_id) REFERENCES users(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_items_circle ON items(circle_id, removed_at);

    CREATE TABLE IF NOT EXISTS maintenance_logs (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      logged_by TEXT NOT NULL,
      entry_type TEXT NOT NULL,
      note TEXT NOT NULL,
      cost_note TEXT NOT NULL DEFAULT '',
      next_due_date TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      requester_id TEXT NOT NULL,
      query_text TEXT NOT NULL,
      category TEXT,
      needed_from TEXT NOT NULL,
      needed_until TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      via_voice INTEGER NOT NULL DEFAULT 0,
      voice_provider TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      share_token_hash TEXT,
      expires_at TEXT NOT NULL,
      fulfilled_at TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE,
      FOREIGN KEY (requester_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_requests_circle ON requests(circle_id, status);

    CREATE TABLE IF NOT EXISTS loans (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      borrower_id TEXT NOT NULL,
      owner_id TEXT,
      start_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'requested',
      decline_reason TEXT,
      safety_acknowledged INTEGER NOT NULL DEFAULT 0,
      first_loan_disclaimer_ack INTEGER NOT NULL DEFAULT 0,
      pickup_photo_url TEXT,
      pickup_condition TEXT,
      pickup_checklist_json TEXT NOT NULL DEFAULT '[]',
      pickup_owner_confirmed_at TEXT,
      pickup_borrower_confirmed_at TEXT,
      return_photo_url TEXT,
      return_condition TEXT,
      return_checklist_json TEXT NOT NULL DEFAULT '[]',
      return_owner_confirmed_at TEXT,
      return_borrower_confirmed_at TEXT,
      returned_at TEXT,
      extension_requested_date TEXT,
      snooze_until TEXT,
      snooze_count INTEGER NOT NULL DEFAULT 0,
      thank_you_note TEXT,
      worked_well INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE,
      FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE,
      FOREIGN KEY (borrower_id) REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_loans_circle ON loans(circle_id, status);
    CREATE INDEX IF NOT EXISTS idx_loans_item ON loans(item_id, status);

    CREATE TABLE IF NOT EXISTS skills (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      member_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      category TEXT NOT NULL,
      title_en TEXT NOT NULL,
      title_ta TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      availability TEXT NOT NULL DEFAULT 'Weekends',
      rate_type TEXT NOT NULL DEFAULT 'free',
      rate_note TEXT NOT NULL DEFAULT '',
      safety_scope_note TEXT NOT NULL DEFAULT '',
      involves_minors INTEGER NOT NULL DEFAULT 0,
      swap_preferred INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE,
      FOREIGN KEY (member_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS issues (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      loan_id TEXT,
      item_name TEXT NOT NULL DEFAULT '',
      raised_by_id TEXT NOT NULL,
      other_party_id TEXT,
      type TEXT NOT NULL,
      summary TEXT NOT NULL,
      proposed_fix TEXT NOT NULL DEFAULT 'none',
      mediation_requested INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'open',
      resolution_note TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS issue_messages (
      id TEXT PRIMARY KEY,
      issue_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      body TEXT NOT NULL,
      is_mediator INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      actor_id TEXT,
      action TEXT NOT NULL,
      target_type TEXT NOT NULL,
      target_id TEXT,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notices (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      author_id TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (circle_id) REFERENCES circles(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS pilot_feedback (
      id TEXT PRIMARY KEY,
      circle_id TEXT NOT NULL,
      respondent_label TEXT NOT NULL,
      age_group TEXT NOT NULL,
      language_used TEXT NOT NULL,
      barriers TEXT NOT NULL,
      privacy_concern TEXT NOT NULL,
      trust_note TEXT NOT NULL,
      unused_features TEXT NOT NULL DEFAULT '',
      time_to_list_sec INTEGER,
      time_to_voice_req_sec INTEGER,
      time_to_handover_sec INTEGER,
      created_at TEXT NOT NULL
    );
  `);
}

export function writeAudit(
  db: DatabaseSync,
  circleId: string,
  actorId: string | null,
  action: string,
  targetType: string,
  targetId: string | null,
  summary: string,
): void {
  db.prepare(
    `INSERT INTO audit_logs (id, circle_id, actor_id, action, target_type, target_id, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    circleId,
    actorId,
    action,
    targetType,
    targetId,
    summary,
    new Date().toISOString(),
  );
}
