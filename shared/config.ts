/**
 * Single source of truth for app branding, limits, and feature defaults.
 * Rename the application by changing `name`, `nameTa`, and `shortName` here.
 */
export const APP_CONFIG = {
  name: 'Pagirvu Nanbar',
  nameTa: 'பகிர்வு நண்பர்',
  shortName: 'Pagirvu',
  shortNameTa: 'பகிர்வு',
  tagline: 'Closed-circle tool & skill sharing for your neighbourhood',
  taglineTa: 'உங்கள் அக்கம் பக்கத்திற்கான மூடிய குழு கருவி & திறன் பகிர்வு',
  defaultLocale: 'ta' as 'ta' | 'en',
  supportedLocales: ['ta', 'en'] as const,
  version: '1.0.0',
  maxPhotoBytes: 4 * 1024 * 1024, // 4 MB
  allowedImageTypes: ['image/jpeg', 'image/png', 'image/webp'] as const,
  maxRequestExpiryDays: 14,
  defaultQuietHours: { enabled: true, startHour: 22, endHour: 7 },
  icalDomain: 'pagirvu-nanbar.local',
  icalProdId: '-//Pagirvu Nanbar//Neighbourhood Sharing//EN',
  disclaimer: {
    en: 'This app only keeps neutral records. Lending is at the owner’s and borrower’s own risk. It is not insurance, handles no payments, and provides no legal advice.',
    ta: 'இந்த செயலி நடுநிலையான பதிவுகளை மட்டுமே வைத்திருக்கிறது. கடன் வழங்குவதும் பெறுவதும் உரிமையாளர் மற்றும் பெறுபவரின் சொந்தப் பொறுப்பே. இது காப்பீடு அல்ல, பணம் கையாளப்படாது, சட்ட ஆலோசனையும் வழங்காது.',
  },
} as const;

export type Locale = (typeof APP_CONFIG.supportedLocales)[number];

export const ITEM_CATEGORIES = [
  'tools',
  'kitchen',
  'cleaning',
  'garden',
  'electronics',
  'sports',
  'kids_baby',
  'party_event',
  'books',
  'travel',
  'medical_aids',
] as const;
export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export const RISK_TIERS = ['standard', 'caution', 'high'] as const;
export type RiskTier = (typeof RISK_TIERS)[number];

export const HIGH_RISK_KEYWORDS = [
  'drill',
  'saw',
  'grinder',
  'ladder',
  'pressure cooker',
  'cooker',
  'gas',
  'welding',
  'electric',
  'inverter',
  'generator',
  'compressor',
  'trimmer',
  'chainsaw',
  'heat gun',
  'iron',
  'geyser',
  'துளையிடும்',
  'ஏணி',
  'குக்கர்',
  'எரிவாயு',
  'மின்சார',
  'கட்டர்',
];

export const SKILL_CATEGORIES = [
  'repairs',
  'tutoring',
  'language_practice',
  'cooking',
  'tailoring',
  'form_filling',
  'computer_help',
  'gardening',
  'pet_care',
] as const;
export type SkillCategory = (typeof SKILL_CATEGORIES)[number];

export const CIRCLE_TYPES = ['apartment', 'street', 'association', 'college_hostel', 'office'] as const;
export type CircleType = (typeof CIRCLE_TYPES)[number];

export const MEMBER_ROLES = ['admin', 'co_admin', 'custodian', 'member'] as const;
export type MemberRole = (typeof MEMBER_ROLES)[number];

export const LOAN_STATUSES = [
  'requested',
  'accepted',
  'declined',
  'cancelled',
  'handed_over',
  'return_pending',
  'returned',
  'overdue',
  'issue_open',
] as const;
export type LoanStatus = (typeof LOAN_STATUSES)[number];
