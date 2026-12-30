export type CheckinMethod = 'usher' | 'posted_qr' | 'beacon' | 'geofence' | 'email_link' | 'manual';

export type UserRole =
  | 'super_admin'
  | 'creator'
  | 'admin'
  | 'pastor'
  | 'usher'
  | 'member'
  | 'group_leader'
  | 'finance';

export const AUTHORIZED_CREATOR_EMAILS: readonly string[] = [
  'akokosolutions24@gmail.com',
  'amoakoemmanuel2020@gmail.com',
  'creator@ekklesphere.platform',
  'creator@ekklesphere.church',
  'admin@ekklesphere.church',
];

export function isAuthorizedCreatorEmail(email?: string | null): boolean {
  if (!email || typeof email !== 'string') return false;
  const normalized = email.trim().toLowerCase();
  const envEmail = (typeof import.meta !== 'undefined' ? (import.meta as any).env?.VITE_CREATOR_EMAIL : '')?.trim().toLowerCase();
  return (
    AUTHORIZED_CREATOR_EMAILS.includes(normalized) ||
    Boolean(envEmail && normalized === envEmail)
  );
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  verifiedRole?: UserRole;
  avatar?: string;
  initials: string;
  title: string;
  campusName: string;
  memberId?: string;
  tenant_id?: string;
  campus_id?: string;
  organization_id?: string;
  organizationName?: string;
  username?: string;
  designation?: string;
  permissions: string[];
  token?: string;
  is_creator?: boolean;
  mustChangePassword?: boolean;
}

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  code?: string;
  retryAfterSeconds?: number;
}

export type SignalKind =
  | 'geofence_outer'
  | 'geofence_inner'
  | 'geofence_dwell'
  | 'beacon'
  | 'qr'
  | 'usher'
  | 'email_link'
  | 'manual';

export type MemberStatus =
  | 'visitor'
  | 'member'
  | 'inactive'
  | 'backslider'
  | 'stopped'
  | 'transferred'
  | 'deceased';

export type FollowupReason = 'absent_2' | 'absent_3' | 'first_timer' | 'manual';
export type FollowupStatus = 'open' | 'contacted' | 'resolved' | 'dismissed';

export interface Tenant {
  id: string;
  name: string;
  slug: string;
  timezone: string;
  settings: Record<string, unknown>;
  createdAt: string;
}

export interface Campus {
  id: string;
  tenantId: string;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  innerRadiusM: number;
  outerRadiusM: number;
  active: boolean;
}

export interface Beacon {
  id: string;
  tenantId: string;
  campusId: string;
  beaconUuid: string;
  major: number;
  minor: number;
  label: string;
}

export interface Person {
  id: string;
  tenantId: string;
  // All 28 Church Membership Fields
  firstName: string; // FIRST NAME
  middleName?: string; // MIDDLE NAME
  lastName: string; // LASTNAME
  specificLocation?: string; // SPECIFIC LOCATION (landmark/area)
  remarks?: string; // REMARKS
  memberId?: string; // ID (membership ID or card number)
  squads?: string; // SQUADS
  department?: string; // DEPARTMENT (legacy/comma-joined display string, e.g. Ushering, Choir)
  departments?: string[]; // Selected Departments & Ministries (multi-select support)
  officerName?: string; // MEMBERS/OFFICERS NAME (Designation/Role/Portfolio)
  designation?: string; // Alias synced with officerName / staff designation
  gender?: 'male' | 'female' | 'other' | string; // GENDER
  dateOfBirth?: string; // DATE OF BIRTH (YYYY-MM-DD)
  phoneE164: string; // PHONE NUMBER (E.164 format)
  phoneNumber?: string; // raw phone
  placeOfResidence?: string; // PLACE OF RESIDENCE
  residentialDigitalAddress?: string; // RESIDENTIAL/DIGITAL ADDRESS (GhanaPost GPS)
  hometown?: string; // HOMETOWN
  occupation?: string; // OCCUPATION
  homeCellGroup?: string; // HOME CELL GROUP
  groupName: string; // Cell group / Fellowship group
  monthOfBirth?: string; // MONTH OF BIRTH
  birthMonthGroup?: string; // Auto-assigned Birth Month Group (e.g. "May Birthday Group")
  maritalStatus?: 'Single' | 'Married' | 'Widowed' | 'Divorced' | string; // MARITAL STATUS
  spouseName?: string; // NAME OF SPOUSE
  numberOfChildren?: number; // NUMBER OF CHILDREN
  emergencyContactPerson?: string; // NAME OF PERSON TO CONTACT IN CASE OF EMERGENCY
  emergencyContactPhone?: string; // EMERGENCY (Phone / Contact)
  imageUrl?: string; // IMAGE
  dateOfBaptism?: string; // date of baptism
  dateOfMarriage?: string; // date of marriage
  dateOfSalvation?: string; // date of salvation
  dateOfMembership?: string; // date of membership

  // System & Engagement fields
  email?: string;
  preferredName?: string;
  status: MemberStatus;
  householdRole?: 'head' | 'spouse' | 'child' | 'other';
  autoCheckinOptedIn: boolean;
  avatarInitials: string;
  joinedOn: string;
  consecutiveAbsences: number;
  notes?: string;
  howHeard?: string;
  invitedBy?: string;
  prayerRequest?: string;
  visitChannel?: 'usher_desk' | 'visitation_team' | 'group_leader' | 'qr_connect_card' | 'admin' | string;
  collectedBy?: string;
  preferredVisitTime?: string;
  onboardingCredentials?: OnboardingCredentialSummary;
}

export interface VisitorCaptureInput {
  fullName?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string;
  gender?: 'male' | 'female' | 'other' | string;
  howHeard?: string;
  invitedBy?: string;
  preferredGroupName?: string;
  placeOfResidence?: string;
  specificLocation?: string;
  residentialDigitalAddress?: string;
  prayerRequest?: string;
  visitNotes?: string;
  preferredVisitTime?: string;
  visitChannel?: 'usher_desk' | 'visitation_team' | 'group_leader' | 'qr_connect_card' | 'admin' | string;
  collectedBy?: string;
  checkInNow?: boolean;
}

export interface OnboardingCredentialSummary {
  provisioned: boolean;
  status: 'created' | 'already_exists' | 'skipped_no_contact';
  identifiers: string[];
  temporaryPassword?: string;
  mustChangePassword: boolean;
}

export interface MembershipColumnDef {
  key: keyof Person | string;
  header: string;
  required?: boolean;
  type?: 'text' | 'date' | 'phone' | 'number' | 'image' | 'select';
  width?: string;
  category: 'identity' | 'location' | 'church' | 'personal' | 'emergency' | 'spiritual';
}

export const MEMBERSHIP_TABLE_HEADERS: { header: string; key: keyof Person; label: string }[] = [
  { header: 'FIRST NAME', key: 'firstName', label: 'First Name' },
  { header: 'MIDDLE NAME', key: 'middleName', label: 'Middle Name' },
  { header: 'LASTNAME', key: 'lastName', label: 'Last Name' },
  { header: 'SPECIFIC LOCATION', key: 'specificLocation', label: 'Specific Location' },
  { header: 'REMARKS', key: 'remarks', label: 'Remarks' },
  { header: 'ID', key: 'memberId', label: 'Member ID' },
  { header: 'SQUADS', key: 'squads', label: 'Squads' },
  { header: 'DEPARTMENT', key: 'department', label: 'Department' },
  { header: 'MEMBERS/OFFICERS NAME', key: 'officerName', label: 'Members/Officers Name' },
  { header: 'GENDER', key: 'gender', label: 'Gender' },
  { header: 'DATE OF BIRTH', key: 'dateOfBirth', label: 'Date of Birth' },
  { header: 'PHONE NUMBER', key: 'phoneE164', label: 'Phone Number' },
  { header: 'PLACE OF RESIDENCE', key: 'placeOfResidence', label: 'Place of Residence' },
  { header: 'RESIDENTIAL/DIGITAL ADDRESS', key: 'residentialDigitalAddress', label: 'Residential/Digital Address' },
  { header: 'HOMETOWN', key: 'hometown', label: 'Hometown' },
  { header: 'OCCUPATION', key: 'occupation', label: 'Occupation' },
  { header: 'HOME CELL GROUP', key: 'homeCellGroup', label: 'Home Cell Group' },
  { header: 'MONTH OF BIRTH', key: 'monthOfBirth', label: 'Month of Birth' },
  { header: 'MARITAL STATUS', key: 'maritalStatus', label: 'Marital Status' },
  { header: 'NAME OF SPOUSE', key: 'spouseName', label: 'Name of Spouse' },
  { header: 'NUMBER OF CHILDREN', key: 'numberOfChildren', label: 'Number of Children' },
  { header: 'NAME OF PERSON TO CONTACT IN CASE OF EMERGENCY', key: 'emergencyContactPerson', label: 'Emergency Contact Person' },
  { header: 'EMERGENCY', key: 'emergencyContactPhone', label: 'Emergency Contact Phone' },
  { header: 'IMAGE', key: 'imageUrl', label: 'Image' },
  { header: 'date of baptism', key: 'dateOfBaptism', label: 'Date of Baptism' },
  { header: 'date of marriage', key: 'dateOfMarriage', label: 'Date of Marriage' },
  { header: 'date of salvation', key: 'dateOfSalvation', label: 'Date of Salvation' },
  { header: 'date of membership', key: 'dateOfMembership', label: 'Date of Membership' },
];

export interface ServiceDefinition {
  id: string;
  campusId: string;
  name: string;
  kind: 'service' | 'event' | 'group_meeting';
  startTime: string; // "08:00"
  durationMin: number;
  windowBeforeMin: number;
  windowAfterMin: number;
  dwellMin: number;
  expectedAttendance: number;
}

export interface ServiceInstance {
  id: string;
  serviceId: string;
  campusId: string;
  name: string;
  date?: string; // YYYY-MM-DD
  startsAt: string;
  endsAt: string;
  startTimeIso?: string;
  endTimeIso?: string;
  dwellMinutes?: number;
  status: 'scheduled' | 'open' | 'closed' | 'cancelled';
  manualClosed?: boolean;
  expectedAttendance: number;
}

export interface AttendanceSignal {
  id: string;
  personId: string;
  campusId: string;
  serviceInstanceId: string;
  kind: SignalKind;
  occurredAt: string;
  receivedAt: string;
  accuracyM?: number;
  mockLocation: boolean;
  signatureOk: boolean;
}

export interface AttendanceRecord {
  id: string;
  tenantId: string;
  personId: string;
  personName?: string;
  serviceInstanceId: string;
  campusId: string;
  method: CheckinMethod;
  confidence: number; // 0-100
  checkedInAt: string;
  checkedInIso?: string;
  departedAt?: string;
  late: boolean;
  recordedBy?: string;
  note?: string;
  distanceM?: number | null;
  lat?: number | null;
  lng?: number | null;
  waitingToSync?: boolean; // For offline Usher queue
}

export interface LiveTelemetrySignal {
  id: string;
  person_id?: string;
  person_name?: string;
  type: 'enter' | 'exit' | 'manual_in' | 'manual_out';
  source: string;
  distance_m: number | null;
  accuracy_m: number | null;
  is_mock: boolean;
  server_time: string;
  status: 'accepted' | 'flagged' | 'rejected';
  flag_reasons: string[];
}

export interface LiveTelemetrySummary {
  totalSignals: number;
  accepted: number;
  flagged: number;
  rejected: number;
  mockAttempts: number;
  openShifts: number;
  avgDwellMinutes: number | null;
  recentSignals: LiveTelemetrySignal[];
}

export interface WeeklyAttendanceBucket {
  weekKey: string;
  startDate: string;
  endDate: string;
  shortLabel: string;
  fullRangeLabel: string;
  isCurrentWeek: boolean;
  totalCheckins: number;
  uniqueAttendees: number;
  onTimeCount: number;
  lateCount: number;
  autoProximityCount: number;
  assistedDoorCount: number;
  servicesCount: number;
  engagementRatePct: number;
}

export interface ThirtyDayAttendanceTrendResponse {
  windowDays: number;
  startDate: string;
  endDate: string;
  totalCheckins30d: number;
  uniqueAttendees30d: number;
  averageWeeklyAttendance: number;
  peakWeekLabel: string | null;
  peakWeekCount: number;
  weeks: WeeklyAttendanceBucket[];
  historicalRecords: AttendanceRecord[];
  timestamp: string;
}

export interface FollowupTask {
  id: string;
  personId: string;
  personName: string;
  personPhone?: string;
  personEmail?: string;
  groupName: string;
  reason: FollowupReason;
  assignedToName: string;
  assignedToMemberId?: string;
  assignedToRole?: string;
  assignedToPhone?: string;
  assignedToEmail?: string;
  autoAssigned?: boolean;
  lastReminderAt?: string;
  reminderCount?: number;
  serviceEventId?: string;
  serviceName?: string;
  acknowledgedAt?: string;
  status: FollowupStatus;
  dueOn: string;
  outcome?: string;
  notes?: string;
  createdAt: string;
  resolvedAt?: string;
}

export type PastoralCareDispatchType = 'absent_member_alert' | 'leader_reminder' | 'checkin_welcome';
export type PastoralCareDispatchChannel = 'sms' | 'email' | 'push' | 'in_app';
export type PastoralCareDispatchStatus =
  | 'sent'
  | 'queued'
  | 'skipped_unconfigured'
  | 'skipped_opt_out'
  | 'skipped_no_contact'
  | 'failed';

export interface PastoralCareDispatch {
  id: string;
  organizationId: string;
  dispatchType: PastoralCareDispatchType;
  serviceEventId?: string;
  serviceName?: string;
  followupTaskId?: string;
  memberId?: string;
  memberName: string;
  recipientName: string;
  recipientRole?: string;
  recipientPhone?: string;
  recipientEmail?: string;
  channel: PastoralCareDispatchChannel;
  status: PastoralCareDispatchStatus;
  messageBody: string;
  provider?: string;
  errorMessage?: string;
  acknowledgedAt?: string;
  createdAt: string;
}

export interface LeaderAccountabilityRow {
  leaderName: string;
  leaderMemberId?: string;
  leaderRole?: string;
  leaderPhone?: string;
  leaderEmail?: string;
  openCount: number;
  contactedCount: number;
  resolvedCount: number;
  totalAssigned: number;
  remindersSent: number;
  lastReminderAt?: string | null;
}

export interface ServiceAbsenceSweepResult {
  success: boolean;
  alreadyProcessed?: boolean;
  eventId: string;
  eventName: string;
  absentMembersCount: number;
  memberMessagesSent: number;
  memberMessagesAttempted: number;
  tasksCreatedCount: number;
  leaderRemindersSent: number;
  leaderRemindersAttempted: number;
  dispatches: PastoralCareDispatch[];
  allTasks: FollowupTask[];
  message: string;
}

export interface PastoralCareMonitorSummary {
  tasks: FollowupTask[];
  dispatches: PastoralCareDispatch[];
  processedEventIds: string[];
  leaderScorecard: LeaderAccountabilityRow[];
  stats: {
    openTasksCount: number;
    contactedTasksCount: number;
    resolvedTasksCount: number;
    resolutionRatePct: number;
    absentMemberMessagesSent: number;
    checkinWelcomeMessagesSent?: number;
    leaderRemindersSent: number;
    totalDispatches: number;
  };
  generatedAt: string;
}

export interface DonationFund {
  id: string;
  name: string;
  active: boolean;
}

export interface Donation {
  id: string;
  personId?: string;
  personName?: string;
  fundId: string;
  fundName: string;
  amountMinor: number; // in minor units (100 = 1.00)
  currency: string;
  fxRateToBase?: number;
  baseAmountMinor?: number;
  method: 'momo' | 'card' | 'cash' | 'bank' | 'cheque';
  provider: 'MTN MoMo' | 'Telecel Cash' | 'Card' | 'Cash' | 'Bank Transfer' | 'Cheque';
  status: 'pending' | 'paid' | 'failed' | 'voided';
  source?: 'manual' | 'paystack';
  receiptNumber?: string;
  serviceId?: string;
  accountId?: string;
  notes?: string;
  recordedBy?: string;
  paidAt: string;
  reference?: string;
  voidedAt?: string;
  voidedBy?: string;
  voidReason?: string;
  reconciliationLineId?: string;
}

export interface AuditLogItem {
  id: string;
  actor: string;
  actorRole?: string;
  action: string;
  entityType: string;
  targetId?: string;
  timestamp: string;
  details: string;
  metadata?: Record<string, unknown>;
}

export interface SystemSettings {
  churchName: string;
  churchLogoUrl?: string;
  campusName: string;
  campusAddress: string;
  campusLatitude: number | null;
  campusLongitude: number | null;
  campusLocationAccuracyM?: number | null;
  campusLocationUpdatedAt?: string | null;
  seniorPastor: string;
  contactEmail: string;
  contactPhone: string;
  timezone: string;
  currency: string;
  outerGeofenceMeters: number;
  innerGeofenceMeters: number;
  dwellTimeMinutes: number;
  geofenceEnabled?: boolean;
  serviceWindowBeforeMinutes: number;
  serviceWindowAfterMinutes: number;
  bleBeaconRssiThreshold: number;
  driveByProtection: boolean;
  absenteeThresholdServices: number;
  firstTimerFollowupHours: number;
  autoAssignCellLeaders: boolean;
  autoMessageAbsentMembers?: boolean;
  absentMemberMessageChannel?: 'sms_and_email' | 'sms' | 'email';
  absentMemberMessageTemplate?: string;
  autoMessageAttendedMembers?: boolean;
  checkinWelcomeChannel?: 'sms_and_email' | 'sms' | 'email';
  checkinWelcomeMemberTemplate?: string;
  checkinWelcomeVisitorTemplate?: string;
  autoSendLeaderCareReminders?: boolean;
  leaderCareReminderTemplate?: string;
  customMessageTemplates?: ChurchMessageTemplate[];
  requireExplicitConsent: boolean;
  auditLogRetentionDays: number;
  sessionTimeoutMinutes?: number;
  smsGatewayProvider: string;
  smsSenderId: string;
  emailGatewayProvider?: string;
  emailFromAddress?: string;
  emailSenderName?: string;
  enablePushNotifications: boolean;
  customGroupCategories?: ChurchGroupCategoryDefinition[];
}

export type ChurchMessageTemplateCategory =
  | 'announcement'
  | 'service_reminder'
  | 'visitor_followup'
  | 'pastoral'
  | 'event'
  | 'giving';

export type ChurchMessageTemplateChannel = 'all' | 'push' | 'sms' | 'email';

export interface ChurchMessageTemplate {
  id: string;
  name: string;
  category?: ChurchMessageTemplateCategory;
  channel?: ChurchMessageTemplateChannel;
  audience?: string;
  subject: string;
  body: string;
  updatedAt?: string;
}

export interface TenantGatewayConfigSummary {
  arkeselConfigured: boolean;
  arkeselSource: 'tenant' | 'platform_saved' | 'platform_env' | 'none';
  arkeselKeyMasked: string | null;
  resendConfigured: boolean;
  resendSource: 'tenant' | 'platform_env' | 'none';
  resendKeyMasked: string | null;
  paystackConfigured: boolean;
  paystackSource: 'tenant' | 'platform_env' | 'none';
  paystackPublicKey: string;
  paystackSecretMasked: string | null;
  paystackMode: 'live' | 'test' | 'unconfigured';
  updatedAt?: string | null;
}

export type BuiltInChurchGroupCategory = 'ministry' | 'fellowship' | 'cell_group';

export type ChurchGroupCategory = BuiltInChurchGroupCategory | (string & {});

export type GroupCategoryColor =
  | 'indigo'
  | 'emerald'
  | 'sky'
  | 'violet'
  | 'amber'
  | 'rose'
  | 'teal';

export interface ChurchGroupCategoryDefinition {
  id: string;
  label: string;
  pluralLabel?: string;
  description?: string;
  color?: GroupCategoryColor;
  isBuiltIn?: boolean;
  createdAt?: string;
}

export type ChurchGroupLeadershipRole = 'primary_leader' | 'assistant_leader';

export type ChurchGroupLeadershipAction = 'assigned' | 'changed' | 'removed' | 'group_deleted';

export interface ChurchGroup {
  id: string;
  name: string;
  category: ChurchGroupCategory;
  leaderName: string;
  leaderMemberId?: string;
  leaderPhone?: string;
  leaderEmail?: string;
  assistantLeader?: string;
  assistantLeaderMemberId?: string;
  meetingDay?: string;
  meetingTime?: string;
  meetingLocation?: string;
  targetDemographic?: string;
  description: string;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface ChurchGroupLeadershipHistoryEntry {
  id: string;
  organizationId?: string;
  groupId: string;
  groupName: string;
  category: ChurchGroupCategory;
  role: ChurchGroupLeadershipRole;
  action: ChurchGroupLeadershipAction;
  previousLeaderName?: string | null;
  previousLeaderMemberId?: string | null;
  newLeaderName?: string | null;
  newLeaderMemberId?: string | null;
  changedById?: string | null;
  changedByName?: string | null;
  changedByEmail?: string | null;
  changedByRole?: string | null;
  reason?: string | null;
  createdAt: string;
}

// ==========================================
// CREATOR PLATFORM: TENANTS & LICENSES TYPES
// ==========================================

export type AppViewMode = 'app' | 'creator';

export type LicenseTier = 'grace_starter' | 'ministry_pro' | 'cathedral_enterprise';
export type TenantStatus = 'active' | 'trial' | 'suspended' | 'maintenance' | 'archived';
export type BillingCycle = 'monthly' | 'annual' | 'lifetime';
export type OrganisationType = 'church' | 'organisation';
export type LicenseStatus = 'active' | 'trial' | 'grace_period' | 'expired' | 'revoked' | 'suspended';
export type PaymentCurrency = 'GHS' | 'USD';
export type PaymentMethod = 'momo' | 'bank' | 'cash';

export interface TenantFeatures {
  bleRadar: boolean;
  smsGateway: boolean;
  biometrics: boolean;
  gdprPrivacyVault: boolean;
  multiCampus: boolean;
  mobileGivingMoMo: boolean;
  customDomain: boolean;
  exportAuditLogs: boolean;
}

export interface TenantChurch {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string;
  orgType?: OrganisationType;
  campusCode: string;
  city: string;
  country: string;
  seniorPastor: string;
  contactName?: string;
  contactEmail: string;
  contactPhone: string;
  status: TenantStatus;
  memberCount: number;
  maxCapacity: number;
  sitesCount?: number;
  sitesLimit?: number;
  licenseKey: string;
  licenseTier: LicenseTier;
  licenseStatus?: LicenseStatus;
  renewalDate: string;
  billingCycle: BillingCycle;
  customDomain?: string;
  geofenceRadiusMeters: number;
  geofenceConfigured?: boolean;
  smsConfigured?: boolean;
  pushConfigured?: boolean;
  checkins30d?: number;
  lastActivityAt?: string | null;
  features: TenantFeatures;
  createdAt: string;
}

export interface LicenseOverrides {
  seatsLimit?: number;
  sitesLimit?: number;
  monthlyCheckinsLimit?: number;
  features?: Partial<TenantFeatures>;
}

export interface SystemLicense {
  id: string;
  key: string;
  tier: LicenseTier;
  tenantId: string;
  organizationId?: string;
  tenantName: string;
  seatsLimit: number;
  sitesLimit?: number;
  monthlyCheckinsLimit?: number;
  seatsUsed?: number;
  sitesUsed?: number;
  status: LicenseStatus;
  issuedDate: string;
  expiresDate: string;
  graceEndsDate?: string | null;
  billingCycle: BillingCycle;
  annualCostUSD: number;
  overrides?: LicenseOverrides;
  notes?: string;
  enabledFeatures: string[];
}

export interface ConsolePlan {
  id: LicenseTier;
  name: string;
  description: string;
  monthlyCostUSD: number;
  annualCostUSD: number;
  seatsLimit: number;
  sitesLimit: number;
  monthlyCheckinsLimit: number;
  featureFlags: TenantFeatures;
  isActive: boolean;
  updatedAt: string;
}

export interface LicensePaymentRecord {
  id: string;
  licenseId: string;
  organizationId: string;
  organizationName?: string;
  amount: number;
  currency: PaymentCurrency;
  method: PaymentMethod;
  reference: string;
  paidAt: string;
  notes?: string;
  recordedByEmail: string;
  createdAt: string;
}

export interface UsageDailyAggregate {
  organizationId: string;
  organizationName?: string;
  usageDate: string;
  activeUsers: number;
  checkinsCount: number;
  flaggedCount: number;
  rejectedCount: number;
  mockLocationAttempts: number;
  sitesCount: number;
  pushSubscribers: number;
  lastActivityAt: string | null;
}

export type ConsoleAlertType =
  | 'expiring_license'
  | 'limit_exceeded'
  | 'usage_drop'
  | 'high_spoofing_rate'
  | 'geofence_not_configured'
  | 'comms_not_configured'
  | 'new_organisation';

export interface ConsoleAlert {
  id: string;
  organizationId: string | null;
  organizationName?: string;
  alertType: ConsoleAlertType;
  severity: 'info' | 'warning' | 'critical';
  status: 'open' | 'acknowledged' | 'resolved';
  title: string;
  message: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
  acknowledgedAt?: string | null;
  resolvedAt?: string | null;
}

export interface PlatformAnnouncement {
  id: string;
  title: string;
  body: string;
  severity: 'info' | 'warning' | 'critical';
  targetTiers: LicenseTier[];
  targetOrganizationIds: string[];
  active: boolean;
  startsAt: string;
  expiresAt?: string | null;
  createdByEmail?: string;
  createdAt: string;
}

export interface PlatformFeatureFlag {
  key: string;
  name: string;
  description: string;
  enabledGlobally: boolean;
  enabledTiers: LicenseTier[];
  organizationOverrides: Record<string, boolean>;
  updatedAt: string;
}

export interface DataPrivacyRequest {
  id: string;
  organizationId: string;
  organizationName?: string;
  requestType: 'export' | 'deletion';
  status: 'pending' | 'in_progress' | 'completed' | 'rejected';
  requestedByEmail: string;
  reason?: string;
  notes?: string;
  dueAt: string;
  completedAt?: string | null;
  createdAt: string;
}

export interface SupportGrantSession {
  id: string;
  organizationId: string;
  organizationName: string;
  creatorUserId: string;
  creatorEmail: string;
  reason: string;
  accessLevel: 'read_only_admin';
  startsAt: string;
  expiresAt: string;
  revokedAt?: string | null;
  active: boolean;
}

export interface ConsoleAuditLogRecord {
  id: string;
  actorId?: string | null;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId?: string | null;
  organizationId?: string | null;
  organizationName?: string;
  reason?: string | null;
  metadata?: Record<string, unknown>;
  ipAddress?: string | null;
  createdAt: string;
}

export interface LicenseEvaluationResult {
  allowed: boolean;
  code:
    | 'LICENSE_OK'
    | 'LICENSE_TRIAL'
    | 'LICENSE_GRACE_PERIOD'
    | 'LICENSE_MISSING'
    | 'LICENSE_EXPIRED'
    | 'LICENSE_REVOKED'
    | 'LICENSE_SUSPENDED';
  httpStatus: number;
  status: LicenseStatus | 'unlicensed';
  tier: LicenseTier | null;
  organizationId: string;
  licenseKey?: string;
  seatsUsed: number;
  seatsLimit: number;
  sitesUsed: number;
  sitesLimit: number;
  monthlyCheckinsLimit: number;
  expiresDate: string | null;
  graceEndsDate: string | null;
  inGracePeriod: boolean;
  daysRemaining: number | null;
  graceDaysRemaining: number | null;
  message: string;
}

export interface ConsoleDashboardSummary {
  organisationsByStatus: Record<string, number>;
  licensesByTier: Record<LicenseTier, number>;
  licensesByStatus: Record<string, number>;
  expiringIn7Days: SystemLicense[];
  expiringIn30Days: SystemLicense[];
  annualRunRateUSD: number;
  paymentsTotalGHS: number;
  paymentsTotalUSD: number;
  checkinsTrend: Array<{ date: string; checkins: number; flagged: number; mockAttempts: number }>;
  topOrganisations: Array<{ id: string; name: string; city: string; tier: LicenseTier; checkins30d: number; seatsUsed: number; seatsLimit: number }>;
  inactiveOrganisations: Array<{ id: string; name: string; city: string; status: string; lastActivityAt: string | null }>;
  nearOrOverLimits: Array<{
    id: string;
    name: string;
    seatsUsed: number;
    seatsLimit: number;
    sitesUsed: number;
    sitesLimit: number;
    seatUtilizationPct: number;
    siteUtilizationPct: number;
  }>;
  openAlertsCount: number;
  newLandingLeadsCount?: number;
  storageBackend: 'supabase' | 'sandbox_ephemeral';
  generatedAt: string;
}

export interface OrganisationDetailPayload {
  organisation: TenantChurch;
  license: SystemLicense | null;
  evaluation: LicenseEvaluationResult;
  payments: LicensePaymentRecord[];
  usageDaily: UsageDailyAggregate[];
  usersSummary: {
    totalMembersCount: number;
    visitorsCount: number;
    optedInProximityCount: number;
    staffByRole: Record<string, number>;
    staffAccounts: Array<{ id: string; role: string; status: string; joinedAt: string }>;
  };
  sites: Array<{
    id: string;
    name: string;
    address?: string;
    lat: number;
    lng: number;
    radius_m: number;
    outer_radius_m?: number;
    active: boolean;
  }>;
  audit: ConsoleAuditLogRecord[];
}

export interface LandingPageConfig {
  heroTitle: string;
  heroSubtitle: string;
  announcementBadge: string;
  isAnnouncementActive: boolean;
  contactSalesEmail: string;
  demoEnabled: boolean;
  showcaseHeadline: string;
  featuredStats: {
    congregationsServed: string;
    checkinsRecorded: string;
    proximityAccuracy: string;
    networkUptime: string;
  };
}

export type LandingLeadType = 'demo_request' | 'contact_inquiry' | 'quick_interest' | 'trial_intent';
export type LandingLeadStatus = 'new' | 'contacted' | 'qualified' | 'converted' | 'archived';

export interface LandingLeadRecord {
  id: string;
  leadType: LandingLeadType;
  email: string;
  fullName?: string | null;
  phone?: string | null;
  churchName: string;
  interest?: string | null;
  message?: string | null;
  sourceSection?: string | null;
  status: LandingLeadStatus;
  creatorNotes?: string | null;
  assignedOrganizationId?: string | null;
  contactedAt?: string | null;
  convertedAt?: string | null;
  metadata?: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type PublicChurchDisplayStatus = 'active' | 'trial' | 'grace_period' | 'expired';

export interface PublicEnrolledChurch {
  id: string;
  name: string;
  slug: string;
  logoUrl?: string;
  city?: string;
  country?: string;
  displayStatus?: PublicChurchDisplayStatus;
}

export interface PublicLandingOverview {
  landingConfig: LandingPageConfig;
  plans: ConsolePlan[];
  liveStats: {
    activeChurchesCount: number;
    activeSitesCount: number;
    totalCheckinsRecorded: number;
  };
  activeChurches?: PublicEnrolledChurch[];
}

export interface ChurchWallPost {
  id: string;
  organizationId: string;
  authorId: string;
  authorName: string;
  authorInitials: string;
  authorAvatar?: string;
  category: 'birthday' | 'testimony' | 'celebration';
  message: string;
  targetMemberId?: string;
  targetMemberName?: string;
  createdAt: string;
  amens: string[];
}

export interface ArkeselBalanceDetails {
  configured: boolean;
  source: 'tenant' | 'platform_saved' | 'platform_env' | 'none';
  smsCredits: number | null;
  mainBalance: number | null;
  currency: string;
  fetchedAt: string | null;
  error?: string | null;
}

export interface ArkeselSentMessageLog {
  id: string;
  source: 'broadcast' | 'pastoral' | 'test' | 'arkesel_api';
  senderId: string;
  recipientLabel: string;
  recipientCount: number;
  creditsUsed: number;
  status: 'sent' | 'failed' | 'delivered' | 'pending' | 'validated';
  subject?: string;
  messagePreview: string;
  sentAt: string;
  provider: string;
  providerMessageId?: string;
  errorMessage?: string;
}

export interface ArkeselCreditPurchase {
  id: string;
  organizationId: string;
  purchasedAt: string;
  packageName: string;
  creditsAdded: number;
  amountPaid: number;
  currency: string;
  paymentMethod: string;
  reference?: string;
  notes?: string;
  recordedByEmail?: string;
  createdAt: string;
}

export interface ArkeselOverviewSummary {
  configured: boolean;
  source: 'tenant' | 'platform_saved' | 'platform_env' | 'none';
  keyMasked: string | null;
  defaultSenderId: string;
  balance: ArkeselBalanceDetails;
  usage: {
    totalMessagesSent: number;
    totalRecipientsReached: number;
    totalCreditsUsed: number;
    broadcastCount: number;
    pastoralSmsCount: number;
    testSmsCount: number;
    arkeselApiLogsCount: number;
    lastSentAt: string | null;
  };
  purchasesSummary: {
    totalPurchasesCount: number;
    totalCreditsPurchased: number;
    totalAmountSpent: number;
    primaryCurrency: string;
    lastPurchaseAt: string | null;
  };
  recentMessages: ArkeselSentMessageLog[];
  purchases: ArkeselCreditPurchase[];
}

export interface ResendDomainInfo {
  id: string;
  name: string;
  status: string;
  region?: string;
  createdAt?: string;
}

export interface ResendSentEmailLog {
  id: string;
  source: 'broadcast' | 'pastoral' | 'test' | 'resend_api' | 'webhook';
  from: string;
  recipientLabel: string;
  recipientCount: number;
  subject: string;
  status: 'sent' | 'delivered' | 'bounced' | 'complained' | 'delivery_delayed' | 'failed' | 'scheduled';
  sentAt: string;
  provider: string;
  providerMessageId?: string;
  errorMessage?: string;
}

export interface ResendOverviewSummary {
  configured: boolean;
  source: 'tenant' | 'platform_env' | 'none';
  keyMasked: string | null;
  permissionScope: 'full_access' | 'sending_only' | 'unknown';
  fromEmail: string;
  fromName: string;
  defaultFromEmail: string;
  webhookConfigured: boolean;
  domainsCount: number;
  verifiedDomains: string[];
  domains: ResendDomainInfo[];
  domainsError?: string | null;
  usage: {
    totalEmailsSent: number;
    totalRecipientsReached: number;
    broadcastCount: number;
    pastoralEmailCount: number;
    testEmailCount: number;
    deliveredCount: number;
    bouncedCount: number;
    resendApiLogsCount: number;
    lastSentAt: string | null;
  };
  recentEmails: ResendSentEmailLog[];
}

// =========================================================================
// SERVICE & PROGRAM OUTLINES STUDIO
// =========================================================================

export type ProgramOutlineTemplateId =
  | 'royal_navy'
  | 'ivory_classic'
  | 'ekklesphere_indigo'
  | 'sage_olive'
  | 'burgundy_vespers'
  | 'midnight_worship';

export type ProgramOutlineFormat =
  | 'a4_portrait'
  | 'a5_card'
  | 'social_square'
  | 'story_vertical';

export type ProgramOutlineFontStyle = 'editorial_serif' | 'modern_sans';

export interface ProgramOutlineItem {
  id: string;
  type?: 'segment' | 'divider';
  time: string;
  durationMinutes?: number;
  title: string;
  lead?: string;
  category?: string;
  scriptureOrSong?: string;
  notes?: string;
}

export interface ProgramOutlineAnnouncement {
  id: string;
  title: string;
  detail: string;
}

export interface ProgramOutlineDisplayOptions {
  showLogo: boolean;
  showTimes: boolean;
  showDurations: boolean;
  showLeads: boolean;
  showScriptureOrSong: boolean;
  showBorderFrame: boolean;
  showCheckinQr: boolean;
  showAnnouncements: boolean;
  showGivingInfo: boolean;
  showFooterContact: boolean;
}

export interface ProgramOutlineRecord {
  id: string;
  organizationId: string;
  serviceId?: string | null;
  title: string;
  subtitle?: string;
  theme?: string;
  scriptureVerse?: string;
  date: string;
  startTime: string;
  endTime?: string;
  venue?: string;
  officiatingMinister?: string;
  templateId: ProgramOutlineTemplateId;
  format: ProgramOutlineFormat;
  fontStyle: ProgramOutlineFontStyle;
  items: ProgramOutlineItem[];
  announcements: ProgramOutlineAnnouncement[];
  givingNote?: string;
  footerBlessing?: string;
  contactLine?: string;
  displayOptions: ProgramOutlineDisplayOptions;
  status: 'draft' | 'ready' | 'archived';
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

// =========================================================================
// ANNUAL CALENDAR OF ACTIVITIES
// =========================================================================

export type CalendarActivityCategory =
  | 'worship_service'
  | 'conference'
  | 'ministry_program'
  | 'fellowship'
  | 'outreach'
  | 'prayer_fasting'
  | 'holiday'
  | 'leadership'
  | 'giving_harvest';

export type CalendarActivityVisibility = 'public' | 'members' | 'leaders';

export type CalendarActivityStatus = 'planned' | 'confirmed' | 'cancelled';

export type CalendarRecurrenceFrequency =
  | 'none'
  | 'weekly'
  | 'monthly'
  | 'nth_weekday'
  | 'yearly';

export interface CalendarRecurrenceRule {
  frequency: CalendarRecurrenceFrequency;
  interval?: number;
  /** 0 = Sunday ... 6 = Saturday (used for weekly and nth_weekday). */
  weekday?: number;
  /** 1..4 for 1st..4th, or -1 for Last (used for nth_weekday). */
  ordinal?: number;
  /** Optional inclusive YYYY-MM-DD end bound. */
  endDate?: string;
  /** Optional YYYY-MM-DD occurrences to skip. */
  excludedDates?: string[];
}

export interface AnnualCalendarActivity {
  id: string;
  organizationId: string;
  title: string;
  description?: string;
  category: CalendarActivityCategory;
  groupId?: string | null;
  groupName?: string | null;
  startDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD (defaults to startDate)
  allDay: boolean;
  startTime?: string; // HH:mm
  endTime?: string; // HH:mm
  venue?: string;
  leadPerson?: string;
  visibility: CalendarActivityVisibility;
  status: CalendarActivityStatus;
  recurrence: CalendarRecurrenceRule;
  linkedServiceId?: string | null;
  linkedOutlineId?: string | null;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AnnualCalendarYearSettings {
  organizationId: string;
  year: number;
  themeTitle: string;
  scriptureVerse?: string;
  pastoralNote?: string;
  updatedAt: string;
}

export interface CalendarOccurrence {
  occurrenceId: string;
  source: 'activity' | 'service';
  sourceId: string;
  title: string;
  description?: string;
  category: CalendarActivityCategory;
  groupId?: string | null;
  groupName?: string | null;
  date: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  isMultiDay: boolean;
  allDay: boolean;
  startTime?: string;
  endTime?: string;
  venue?: string;
  leadPerson?: string;
  visibility: CalendarActivityVisibility;
  status: CalendarActivityStatus;
  isRecurring: boolean;
  linkedServiceId?: string | null;
  linkedOutlineId?: string | null;
  activityRef?: AnnualCalendarActivity;
  serviceRef?: ServiceInstance;
}
