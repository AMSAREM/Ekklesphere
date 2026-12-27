export interface PageSeoMetadata {
  title: string;
  description: string;
  robots?: string;
  canonicalPath?: string;
  ogType?: 'website' | 'article';
  pageName?: string;
}

export const SITE_BRAND_NAME = 'Ekklesphere';

export const DEFAULT_SEO: PageSeoMetadata = {
  title: 'Ekklesphere - Church Management & Proximity Attendance',
  description:
    'Church management system featuring automatic proximity attendance, usher door tools, member mobile portal, and proactive pastoral care follow-up.',
  robots: 'index, follow',
  canonicalPath: '/',
  ogType: 'website',
  pageName: 'Ekklesphere Home',
};

export interface AeoFaqItem {
  question: string;
  answer: string;
}

export const AEO_FAQS: readonly AeoFaqItem[] = [
  {
    question: 'What is Ekklesphere?',
    answer:
      'Ekklesphere is a multi-tenant church management and attendance platform featuring automatic geofence check-in, scheduled service QR codes, an offline-ready usher door station, a mobile member pass, giving tools, customizable church messaging templates, and automated pastoral care follow-up.',
  },
  {
    question: 'How does automatic geofence attendance check-in work?',
    answer:
      'Church administrators set their campus GPS coordinates, inner arrival radius, and dwell time in System Settings. When a member approaches or arrives on campus during a live service window with location enabled, the Member Portal automatically marks their attendance without manual queues.',
  },
  {
    question: 'How does Ekklesphere handle absent member and visitor pastoral care?',
    answer:
      'When a service closes or a first-time visitor is registered, Ekklesphere automatically sends personalized welcome or check-in messages and assigns follow-up tasks to Cell Leaders, Elders, Deacons, and Pastors with SMS, email, and portal reminders.',
  },
  {
    question: 'Can churches customize their own SMS, email, and pastoral reminder templates?',
    answer:
      'Yes. Church administrators can customize welcome templates, absent-member outreach templates, leader care reminder templates, and save up to 30 reusable custom broadcast templates with placeholders like {{firstName}}, {{fullName}}, {{churchName}}, {{serviceTime}}, and {{contactPhone}}.',
  },
  {
    question: 'How do ushers check in members and register visitors at the door?',
    answer:
      'Ushers use the dedicated Usher Door Station to scan member QR passes, check in members from the directory, display the service QR code, and add first-time visitors in one tap, with offline queuing and automatic sync.',
  },
];

function cleanChurchLabel(churchName?: string): string {
  const trimmed = (churchName || '').trim();
  return trimmed || SITE_BRAND_NAME;
}

export function resolveRouteSeo(pathname: string = '/', search: string = ''): PageSeoMetadata {
  const path = pathname.toLowerCase().replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(search || '');
  const auth = (params.get('auth') || params.get('tab') || '').trim().toLowerCase();

  if (path === '/creator' || path === '/console') {
    return {
      title: 'Platform Creator Console | Ekklesphere',
      description:
        'Multi-tenant platform administration console for managing churches, subscriptions, usage telemetry, and security audit logs.',
      robots: 'noindex, nofollow',
      canonicalPath: path,
      ogType: 'website',
      pageName: 'Platform Creator Console',
    };
  }

  if (path === '/connect' || path.startsWith('/connect/')) {
    return {
      title: 'Visitor Connect Card | Ekklesphere',
      description:
        'Share your contact details, residence directions, preferred ministry, and prayer requests so our church visitation and welcome team can connect with you.',
      robots: 'index, follow',
      canonicalPath: path,
      ogType: 'website',
      pageName: 'Visitor Connect Card',
    };
  }

  if (
    auth === 'org_signup' ||
    auth === 'org-signup' ||
    auth === 'org' ||
    auth === 'trial' ||
    auth === 'organisation' ||
    auth === 'organization' ||
    auth === 'signup' ||
    auth === 'sign-up' ||
    auth === 'register' ||
    path === '/signup' ||
    path === '/register'
  ) {
    return {
      title: 'Start Your 14-Day Church Free Trial | Ekklesphere',
      description:
        'Launch your church workspace in minutes with automatic proximity attendance, visitor follow-up, cell group tracking, and member portals.',
      robots: 'index, follow',
      canonicalPath: '/app?auth=org_signup',
      ogType: 'website',
      pageName: 'Start Church Free Trial',
    };
  }

  if (
    auth === 'login' ||
    auth === 'signin' ||
    auth === 'sign-in' ||
    path === '/login' ||
    path === '/signin' ||
    path === '/app' ||
    path === '/portal' ||
    params.get('view') === 'app'
  ) {
    return {
      title: 'Sign In to Your Church Portal | Ekklesphere',
      description:
        'Sign in with Google or your church credentials to access Ekklesphere church administration, usher door check-in, or your member pass.',
      robots: 'index, follow',
      canonicalPath: '/app?auth=login',
      ogType: 'website',
      pageName: 'Sign In Portal',
    };
  }

  return DEFAULT_SEO;
}

export function getAuthTabSeo(
  tab: 'login' | 'org_signup',
  options?: { isCreatorGate?: boolean; churchName?: string }
): PageSeoMetadata {
  if (options?.isCreatorGate) {
    return {
      title: 'Platform Creator Sign In | Ekklesphere',
      description:
        'Sign in with verified Platform Creator credentials to access the Ekklesphere multi-tenant operations console.',
      robots: 'noindex, nofollow',
      canonicalPath: '/creator',
      ogType: 'website',
      pageName: 'Platform Creator Sign In',
    };
  }

  if (tab === 'org_signup') {
    return {
      title: 'Start Your 14-Day Church Free Trial | Ekklesphere',
      description:
        'Launch your church workspace in minutes with automatic proximity attendance, visitor follow-up, cell group tracking, and member portals.',
      robots: 'index, follow',
      canonicalPath: '/app?auth=org_signup',
      ogType: 'website',
      pageName: 'Start Church Free Trial',
    };
  }

  const customChurch = (options?.churchName || '').trim();
  const churchSuffix =
    customChurch && customChurch !== 'Ekklesphere Sanctuary' ? ` – ${customChurch}` : '';
  return {
    title: `Sign In${churchSuffix} | Ekklesphere`,
    description:
      'Sign in with Google or your church credentials to open your church leadership dashboard, usher door station, or member pass.',
    robots: 'index, follow',
    canonicalPath: '/app?auth=login',
    ogType: 'website',
    pageName: `Sign In${churchSuffix}`,
  };
}

const ADMIN_TAB_SEO_MAP: Record<string, { label: string; description: string }> = {
  dashboard: {
    label: 'Admin Dashboard',
    description:
      'Live service attendance overview, congregational pulse, upcoming services, and quick pastoral actions.',
  },
  history: {
    label: 'Service Registers & History',
    description:
      'Browse scheduled and completed church services, attendance registers, QR codes, and CSV exports.',
  },
  insights: {
    label: 'Live Service Insights',
    description:
      'Real-time check-in breakdown by method, group participation, and active congregation arrivals.',
  },
  analytics: {
    label: 'Attendance Analytics & Trends',
    description:
      'Weekly attendance trends, visitor conversion funnels, and individual member attendance frequency analytics.',
  },
  workflows: {
    label: 'Members & Visitors Directory',
    description:
      'Manage active members, visitors, cell groups, departments, birth-month fellowships, and CSV imports.',
  },
  members: {
    label: 'Members & Visitors Directory',
    description:
      'Manage active members, visitors, cell groups, departments, birth-month fellowships, and CSV imports.',
  },
  users: {
    label: 'User Accounts & Roles',
    description:
      'Manage church administrators, pastors, ushers, finance officers, and member login credentials.',
  },
  integrations: {
    label: 'SMS, Email & Payment Gateways',
    description:
      'Configure Arkesel SMS credits, Resend email delivery, and Paystack giving gateway status.',
  },
  pastoral: {
    label: 'Pastoral Care Follow-Up Queue',
    description:
      'Monitor absentee alerts, first-timer follow-up SLAs, leader assignments, and pastoral outreach dispatches.',
  },
  programs: {
    label: 'Programs & Service Outlines',
    description:
      'Design church orders of service, event programs, and conference schedules ready to export as PDF or image.',
  },
  proximity: {
    label: 'Geofence & Check-In Settings',
    description:
      'Configure church campus GPS coordinates, geofence radii, dwell times, and proximity check-in windows.',
  },
  calendar: {
    label: 'Year Calendar of Activities',
    description:
      'Plan the entire church year with worship services, ministry programs, observances, PDF/PNG exports, and SMS/Email reminders.',
  },
  settings: {
    label: 'System Settings',
    description:
      'Manage church profile, groups, geofence check-in, pastoral templates, privacy governance, and billing.',
  },
};

export function getAdminTabSeo(tab: string, churchName?: string): PageSeoMetadata {
  const church = cleanChurchLabel(churchName);
  const entry = ADMIN_TAB_SEO_MAP[tab] || ADMIN_TAB_SEO_MAP.dashboard;
  return {
    title: `${entry.label} – ${church} | Ekklesphere`,
    description: entry.description,
    robots: 'noindex, nofollow',
    canonicalPath: '/app',
    ogType: 'website',
    pageName: entry.label,
  };
}

const SETTINGS_TAB_SEO_MAP: Record<string, { label: string; description: string }> = {
  general: {
    label: 'Church Profile & Identity Settings',
    description: 'Configure church name, campus address, senior pastor, contact phone, and branding.',
  },
  groups: {
    label: 'Church Groups & Ministries Settings',
    description: 'Manage home cells, ministries, fellowships, leadership assignments, and custom group categories.',
  },
  proximity: {
    label: 'Geofence & Proximity Settings',
    description: 'Set church campus coordinates, inner and outer geofence radii, dwell time, and check-in windows.',
  },
  radar: {
    label: 'Live Proximity Radar Settings',
    description: 'Simulate and verify geofence entry, dwell verification, and automatic attendance triggers.',
  },
  pastoral: {
    label: 'Pastoral & Message Templates Settings',
    description: 'Customize absentee thresholds, welcome messages, leader care reminders, and custom broadcast templates.',
  },
  privacy: {
    label: 'Privacy & Data Governance Settings',
    description: 'Manage explicit proximity consent rules, audit log retention, and idle session timeout.',
  },
  gateways: {
    label: 'SMS, Email & Payment Gateways Settings',
    description: 'Configure church-owned Arkesel SMS, Resend email, Paystack keys, and push notifications.',
  },
  staff: {
    label: 'Staff & Member Access Settings',
    description: 'Provision accounts, assign usher and leadership roles, and send onboarding credentials.',
  },
  billing: {
    label: 'Subscription & License Settings',
    description: 'View active plan limits, seat usage, and manage your church workspace subscription.',
  },
};

export function getSettingsTabSeo(settingsTab: string, churchName?: string): PageSeoMetadata {
  const church = cleanChurchLabel(churchName);
  const entry = SETTINGS_TAB_SEO_MAP[settingsTab] || SETTINGS_TAB_SEO_MAP.general;
  return {
    title: `${entry.label} – ${church} | Ekklesphere`,
    description: entry.description,
    robots: 'noindex, nofollow',
    canonicalPath: '/app',
    ogType: 'website',
    pageName: entry.label,
  };
}

const MEMBER_TAB_SEO_MAP: Record<string, { label: string; description: string }> = {
  home: {
    label: 'My Pass & Check-In',
    description: 'Access your personal digital church QR pass, automatic geofence check-in status, and service attendance.',
  },
  events: {
    label: 'Services & Church Wall',
    description: 'View upcoming church services, community announcements, birthdays, and Church Wall posts.',
  },
  give: {
    label: 'Tithes & Offering',
    description: 'Support church ministry with tithes, offerings, project giving, and personal giving history.',
  },
  me: {
    label: 'My Profile & Preferences',
    description: 'Manage your contact details, birth month, ministries, geofence consent, and notification preferences.',
  },
};

export function getMemberTabSeo(tab: string, churchName?: string): PageSeoMetadata {
  const church = cleanChurchLabel(churchName);
  const entry = MEMBER_TAB_SEO_MAP[tab] || MEMBER_TAB_SEO_MAP.home;
  return {
    title: `${entry.label} – ${church} | Ekklesphere`,
    description: entry.description,
    robots: 'noindex, nofollow',
    canonicalPath: '/app',
    ogType: 'website',
    pageName: entry.label,
  };
}

export function getUsherSeo(churchName?: string, isVisitorModalOpen?: boolean): PageSeoMetadata {
  const church = cleanChurchLabel(churchName);
  if (isVisitorModalOpen) {
    return {
      title: `Register First-Time Visitor – Usher Station – ${church} | Ekklesphere`,
      description: 'Quickly register and welcome a first-time church visitor at the door.',
      robots: 'noindex, nofollow',
      canonicalPath: '/app',
      ogType: 'website',
      pageName: 'Register First-Time Visitor',
    };
  }
  return {
    title: `Usher Door Check-In Station – ${church} | Ekklesphere`,
    description:
      'Scan member QR passes, mark service arrival, display service QR codes, and register visitors at the church door.',
    robots: 'noindex, nofollow',
    canonicalPath: '/app',
    ogType: 'website',
    pageName: 'Usher Door Check-In Station',
  };
}

const CREATOR_TAB_SEO_MAP: Record<string, string> = {
  dashboard: 'Creator Overview',
  organisations: 'Organisations & Churches',
  licenses: 'Subscriptions & Licenses',
  plans: 'Plans & Pricing Tiers',
  usage: 'Platform Usage & Telemetry',
  alerts: 'Security & System Alerts',
  announcements: 'Platform Announcements',
  feature_flags: 'Feature Flags',
  data_requests: 'Data Export & Deletion Requests',
  audit_log: 'Platform Audit Log',
  landing_leads: 'Demo & Sales Leads',
  landing_cms: 'Landing Page CMS',
  gateways: 'Platform SMS & Email Gateways',
  profile: 'Creator Profile & Security',
};

export function getCreatorTabSeo(tab: string): PageSeoMetadata {
  const label = CREATOR_TAB_SEO_MAP[tab] || 'Creator Console';
  return {
    title: `${label} – Platform Console | Ekklesphere`,
    description:
      'Ekklesphere Platform Creator Console for multi-tenant church management, licensing, leads, and compliance.',
    robots: 'noindex, nofollow',
    canonicalPath: '/creator',
    ogType: 'website',
    pageName: label,
  };
}

export function buildStructuredDataGraph(
  origin: string,
  page?: PageSeoMetadata & { url?: string }
) {
  const cleanOrigin = (origin || 'https://ekklesphere.com').replace(/\/+$/, '');
  const activeSeo = page || DEFAULT_SEO;
  const pageUrl =
    page?.url || `${cleanOrigin}${activeSeo.canonicalPath || '/'}`;

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${cleanOrigin}/#organization`,
        name: SITE_BRAND_NAME,
        url: `${cleanOrigin}/`,
        logo: `${cleanOrigin}/pwa-512x512.png`,
        description: DEFAULT_SEO.description,
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${cleanOrigin}/#software`,
        name: SITE_BRAND_NAME,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web, iOS, Android',
        url: `${cleanOrigin}/`,
        description: DEFAULT_SEO.description,
        publisher: {
          '@id': `${cleanOrigin}/#organization`,
        },
        featureList: [
          'Automatic Geofence Attendance Check-In',
          'Scheduled Service QR Code Attendance',
          'Offline-Ready Usher Door Station',
          'Automated Pastoral Care & Leader Reminders',
          'Customizable Church SMS, Email & Broadcast Templates',
          'Member Digital Pass & Tithes/Offering Portal',
        ],
        offers: {
          '@type': 'AggregateOffer',
          priceCurrency: 'USD',
          lowPrice: '19',
          highPrice: '119',
          offerCount: '3',
        },
      },
      {
        '@type': 'WebPage',
        '@id': `${pageUrl}#webpage`,
        url: pageUrl,
        name: activeSeo.title,
        description: activeSeo.description,
        isPartOf: {
          '@id': `${cleanOrigin}/#software`,
        },
        about: {
          '@id': `${cleanOrigin}/#organization`,
        },
      },
      {
        '@type': 'FAQPage',
        '@id': `${cleanOrigin}/#faq`,
        mainEntity: AEO_FAQS.map((faq) => ({
          '@type': 'Question',
          name: faq.question,
          acceptedAnswer: {
            '@type': 'Answer',
            text: faq.answer,
          },
        })),
      },
    ],
  };
}
