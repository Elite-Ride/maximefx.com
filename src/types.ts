import type { BillingPlan, PlatformKey } from './shared/catalog';

export interface CartItem {
  productId: string;
  planType: BillingPlan;
  platform: PlatformKey;
}

export interface MarketQuote {
  symbol: string;
  displaySymbol: string;
  name: string;
  category: 'stocks' | 'forex' | 'indices';
  price: number;
  change: number;
  changePct: number;
  high: number;
  low: number;
  previousClose: number;
  decimals: number;
  source: 'live' | 'reference';
  updatedAt: string;
}

export interface MarketChartPoint {
  time: string;
  price: number;
}

export interface CandlePoint {
  time: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
}

export type ChartTimeframe = '1H' | '4H' | '1D' | '1W' | '1M' | '3M' | '1Y' | '5Y';

export interface MemberAuditEvent {
  id: string;
  timestamp: string;
  event: string;
  ip: string;
  route: string;
  detail?: string;
}

export interface MarketChartResponse {
  symbol: string;
  displaySymbol: string;
  range: ChartTimeframe;
  source: 'live' | 'reference';
  points: MarketChartPoint[];
  candles: CandlePoint[];
  updatedAt: string;
}

export interface PriceAlertRecord {
  id: string;
  ownerId: string;
  symbol: string;
  displaySymbol: string;
  category: 'stocks' | 'forex' | 'indices';
  condition: 'above' | 'below';
  targetPrice: number;
  active: boolean;
  triggered: boolean;
  triggeredPrice?: number;
  triggeredAt?: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface PropFirmRulesConfig {
  accountSize: number;
  dailyLossPct: number;
  maxDrawdownPct: number;
  profitTargetPct: number;
  minTradingDays: number;
}

export interface PreTradeChecklistConfig {
  dayKey: string;
  checkedIds: string[];
  dailyLossLimitUsd: number;
  realizedLossTodayUsd: number;
}

export interface UserProfileRecord {
  uid: string;
  email: string;
  displayName: string;
  photoURL?: string;
  memberTier: 'starter' | 'licensed';
  starterIssued: boolean;
  watchlist: string[];
  favoriteIndicators?: string[];
  preferredPlatform?: PlatformKey;
  dismissedAlerts?: string[];
  billingCompany?: string;
  billingTaxId?: string;
  billingAddress?: string;
  propFirmRules?: PropFirmRulesConfig;
  preTradeChecklist?: PreTradeChecklistConfig;
  adminNotes?: string;
  crmTags?: string[];
  createdAt: unknown;
  updatedAt: unknown;
}

export interface OrderRecord {
  id: string;
  ownerId: string;
  itemsSummary: string;
  productIds: string[];
  totalCents: number;
  currency: 'USD';
  paymentMethod: 'whop' | 'stripe' | 'sandbox_card' | 'google_pay' | 'paypal';
  paymentStatus: 'paid' | 'refunded';
  receiptRef: string;
  billingName: string;
  last4: string;
  refundedAt?: string;
  refundReason?: string;
  refundedBy?: string;
  gatewayRefundId?: string;
  createdAt: unknown;
}

export interface LicenseRecord {
  id: string;
  ownerId: string;
  orderId: string;
  productId: string;
  productName: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  licenseKey: string;
  keySignature: string;
  seatLimit: number;
  activations: string[];
  status: 'active' | 'revoked';
  subscriptionStatus?: 'active' | 'paused' | 'canceled';
  subscriptionUpdatedAt?: string;
  expiresAt: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface IssuedLicensePayload {
  id: string;
  orderId: string;
  productId: string;
  productName: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  licenseKey: string;
  keySignature: string;
  seatLimit: number;
  expiresAt: string;
}

export interface DownloadHistoryRecord {
  id: string;
  productId: string;
  productName: string;
  itemType: 'software' | 'indicator';
  target: string;
  planType: 'starter_trial' | 'monthly' | 'lifetime';
  licenseKeyMasked: string;
  downloadedAt: string;
}

export type WebhookLifecycleEvent =
  | 'order.created'
  | 'order.paid'
  | 'order.refunded'
  | 'order.payment_failed'
  | 'license.issued'
  | 'license.activated'
  | 'license.hwid_bound'
  | 'license.hwid_reset'
  | 'license.rotated'
  | 'license.revoked';

export interface WebhookEndpointRecord {
  id: string;
  ownerId: string;
  url: string;
  description?: string;
  events: WebhookLifecycleEvent[];
  active: boolean;
  secretVersion: number;
  lastDeliveryAt?: string;
  lastDeliveryStatus?: number;
  lastDeliveryLatencyMs?: number;
  lastDeliveryEvent?: WebhookLifecycleEvent | string;
  lastDeliveryError?: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface WebhookTestDeliveryResult {
  ok: boolean;
  deliveryId: string;
  eventType: WebhookLifecycleEvent;
  statusCode: number;
  latencyMs: number;
  timestamp: string;
  signatureHeader: string;
  responseSnippet: string;
  error?: string;
  deliveredAt: string;
}

export type AppView =
  | 'store'
  | 'dashboard'
  | 'admin'
  | 'privacy'
  | 'terms'
  | 'refund'
  | 'risk'
  | 'contact'
  | 'gpay'
  | 'status'
  | 'docs'
  | 'faq'
  | 'verify'
  | 'confirmation';
export type DashboardTab =
  | 'overview'
  | 'software'
  | 'indicators'
  | 'licenses'
  | 'markets'
  | 'calculator'
  | 'journal'
  | 'webhooks'
  | 'billing'
  | 'portal'
  | 'referrals'
  | 'support';

export type SupportTicketCategory = 'billing' | 'license' | 'technical' | 'mt4_setup' | 'other';
export type SupportTicketStatus = 'open' | 'replied' | 'resolved';

export interface SupportTicketRecord {
  id: string;
  ownerId: string;
  ownerEmail: string;
  subject: string;
  category: SupportTicketCategory;
  priority: 'normal' | 'high';
  status: SupportTicketStatus;
  message: string;
  adminReply?: string;
  repliedBy?: string;
  repliedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TradingPresetRecord {
  id: string;
  ownerId: string;
  name: string;
  kind: 'risk' | 'backtest';
  symbol: string;
  mode: 'stocks' | 'forex';
  direction: 'long' | 'short';
  balance: number;
  riskPct: number;
  entry: number;
  stop: number;
  target: number;
  leverage?: number;
  commission?: number;
  summary?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface AnnouncementBannerConfig {
  id: 'announcement';
  enabled: boolean;
  message: string;
  promoCode?: string;
  ctaLabel?: string;
  ctaTarget?: 'software' | 'pricing-comparison' | 'indicators' | 'faq';
  tone: 'emerald' | 'amber' | 'neutral';
  updatedBy: string;
  updatedAt?: unknown;
}

export interface ProductReviewRecord {
  id: string;
  productId: string;
  ownerId: string;
  authorName: string;
  rating: number;
  title: string;
  body: string;
  verifiedBuyer: boolean;
  orderId?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface CatalogOverrideRecord {
  productId: string;
  lifetimePriceCents: number;
  monthlyPriceCents: number;
  promoBadge?: string;
  featuredOverride?: boolean;
  updatedBy: string;
  updatedAt?: unknown;
}

export type ContactInquiryTopic =
  | 'sales'
  | 'support'
  | 'billing'
  | 'security'
  | 'partnership'
  | 'other';

export type ContactInquiryStatus = 'new' | 'replied' | 'closed';

export interface ContactInquiryRecord {
  id: string;
  name: string;
  email: string;
  topic: ContactInquiryTopic;
  subject: string;
  message: string;
  orderRef?: string;
  ownerId?: string;
  status: ContactInquiryStatus;
  adminNote?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type DisplayCurrency = 'USD' | 'EUR' | 'GBP' | 'JPY' | 'CAD' | 'AUD';

export interface ReferralCodeRecord {
  code: string;
  ownerId: string;
  ownerEmail: string;
  buyerDiscountPct: number;
  creditPct: number;
  active: boolean;
  totalUses: number;
  totalCreditCents: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type ReferralConversionStatus = 'pending' | 'credited' | 'paid';

export interface ReferralConversionRecord {
  id: string;
  code: string;
  referrerUid: string;
  buyerUid: string;
  buyerEmail: string;
  orderId: string;
  orderTotalCents: number;
  discountCents: number;
  creditCents: number;
  status: ReferralConversionStatus;
  payoutRef?: string;
  payoutNote?: string;
  paidAt?: string;
  paidBy?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export type TerminalPresetSession = 'all' | 'london' | 'new_york' | 'overlap';

export interface TerminalPresetRecord {
  id: string;
  ownerId: string;
  productId: string;
  name: string;
  terminal: 'MT4' | 'MT5';
  riskPct: number;
  maxSpreadPoints: number;
  session: TerminalPresetSession;
  enablePushAlerts: boolean;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TradeJournalEntry {
  id: string;
  ownerId: string;
  symbol: string;
  side: 'long' | 'short';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  feesUsd: number;
  pnlUsd: number;
  rMultiple?: number;
  strategy?: string;
  notes?: string;
  tradedAt: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChangelogEntryRecord {
  id: string;
  version: string;
  date: string;
  tag: string;
  title: string;
  highlights: string[];
  sortOrder: number;
  updatedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}
