import type {
  CircleType,
  ItemCategory,
  LoanStatus,
  Locale,
  MemberRole,
  RiskTier,
  SkillCategory,
} from './config.js';

export interface MemberProfile {
  id: string;
  displayName: string;
  flatNumber: string;
  block: string;
  phone?: string;
  preferredLanguage: Locale;
  createdAt: string;
}

export interface CircleSummary {
  id: string;
  name: string;
  area: string;
  type: CircleType;
  rulesEn: string;
  rulesTa: string;
  languages: Locale[];
  requireApproval: boolean;
  quietStartHour: number;
  quietEndHour: number;
  defaultMaxDays: number;
  prohibitedItems: string[];
  role: MemberRole;
  memberCount: number;
  itemCount: number;
  status: 'active' | 'pending';
}

export interface ItemRecord {
  id: string;
  circleId: string;
  assetCode: string;
  nameEn: string;
  nameTa: string;
  category: ItemCategory;
  description: string;
  condition: 'new' | 'good' | 'fair' | 'needs_care';
  accessories: string[];
  ownerId: string | null; // null when association shelf
  ownerName: string;
  ownerFlat: string;
  isAssociationShelf: boolean;
  custodianId: string | null;
  maxDays: number;
  ownerPresentRequired: boolean;
  askFirst: boolean;
  pickupPlace: string;
  safetyNotes: string;
  riskTier: RiskTier;
  visibility: 'circle' | 'blocks' | 'request_only';
  allowedBlocks: string[];
  photoUrl: string | null;
  feeNote: string; // free-text optional note; app never processes money
  available: boolean;
  seasonalDriveId: string | null;
  createdAt: string;
}

export interface RequestRecord {
  id: string;
  circleId: string;
  requesterId: string;
  requesterName: string;
  requesterFlat: string;
  queryText: string;
  category: ItemCategory | null;
  neededFrom: string;
  neededUntil: string;
  notes: string;
  viaVoice: boolean;
  voiceProvider: string | null;
  status: 'open' | 'matched' | 'fulfilled' | 'expired' | 'cancelled';
  expiresAt: string;
  createdAt: string;
}

export interface LoanRecord {
  id: string;
  circleId: string;
  itemId: string;
  itemNameEn: string;
  itemNameTa: string;
  itemAssetCode: string;
  itemRiskTier: RiskTier;
  ownerPresentRequired: boolean;
  borrowerId: string;
  borrowerName: string;
  borrowerFlat: string;
  ownerId: string | null;
  ownerName: string;
  ownerFlat: string;
  isAssociationShelf: boolean;
  startDate: string;
  dueDate: string;
  status: LoanStatus;
  declineReason: string | null;
  safetyAcknowledged: boolean;
  firstLoanDisclaimerAck: boolean;
  contactPhoneVisible: string | null; // only populated server-side for accepted active loans
  pickupPhotoUrl: string | null;
  pickupCondition: string | null;
  pickupChecklist: string[];
  pickupOwnerConfirmedAt: string | null;
  pickupBorrowerConfirmedAt: string | null;
  returnPhotoUrl: string | null;
  returnCondition: string | null;
  returnChecklist: string[];
  returnOwnerConfirmedAt: string | null;
  returnBorrowerConfirmedAt: string | null;
  extensionRequestedDate: string | null;
  snoozeUntil: string | null;
  snoozeCount: number;
  thankYouNote: string | null;
  workedWell: boolean | null;
  createdAt: string;
}

export interface SkillRecord {
  id: string;
  circleId: string;
  memberId: string;
  memberName: string;
  memberFlat: string;
  kind: 'offer' | 'request';
  category: SkillCategory;
  titleEn: string;
  titleTa: string;
  description: string;
  availability: string;
  rateType: 'free' | 'volunteer' | 'own_rate';
  rateNote: string;
  safetyScopeNote: string;
  involvesMinors: boolean;
  swapPreferred: boolean;
  status: 'active' | 'paused';
  createdAt: string;
}

export interface IssueRecord {
  id: string;
  circleId: string;
  loanId: string | null;
  itemName: string;
  raisedById: string;
  raisedByName: string;
  otherPartyId: string | null;
  otherPartyName: string;
  type: 'damage' | 'delay' | 'loss' | 'misunderstanding';
  summary: string;
  proposedFix: 'none' | 'repair' | 'replace' | 'apology' | 'nothing';
  mediationRequested: boolean;
  status: 'open' | 'discussing' | 'mediation' | 'resolved';
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SeasonalDrive {
  id: string;
  circleId: string;
  titleEn: string;
  titleTa: string;
  description: string;
  startDate: string;
  endDate: string;
  active: boolean;
}
