import { MEMBERSHIP_TABLE_HEADERS, type ChurchGroup, type Person } from '../types/ekklesphere';
import { mapHeaderToMemberField } from './memberImportValidation';

export type MemberImportTemplateVariant = 'full' | 'essential';
export type MemberImportTemplateFormat = 'csv' | 'tsv';

export interface MemberImportTemplateColumn {
  header: string;
  field: keyof Person;
  label: string;
  required: boolean;
  essential: boolean;
  category: 'identity' | 'contact' | 'location' | 'church' | 'personal' | 'emergency' | 'spiritual';
  formatHint: string;
  example: string;
}

const COLUMN_METADATA: Record<
  string,
  Omit<MemberImportTemplateColumn, 'header' | 'field' | 'label'>
> = {
  'FIRST NAME': {
    required: true,
    essential: true,
    category: 'identity',
    formatHint: 'Minimum 2 characters',
    example: 'Kofi',
  },
  'MIDDLE NAME': {
    required: false,
    essential: false,
    category: 'identity',
    formatHint: 'Optional given middle name',
    example: 'Kwabena',
  },
  LASTNAME: {
    required: true,
    essential: true,
    category: 'identity',
    formatHint: 'Minimum 2 characters',
    example: 'Mensah',
  },
  'PHONE NUMBER': {
    required: true,
    essential: true,
    category: 'contact',
    formatHint: 'E.164 (+233241234567) or 10-digit local (0241234567)',
    example: '+233241110101',
  },
  EMAIL: {
    required: false,
    essential: true,
    category: 'contact',
    formatHint: 'Valid email for portal login & Resend alerts',
    example: 'kofi.mensah@example.org',
  },
  STATUS: {
    required: false,
    essential: true,
    category: 'church',
    formatHint: 'Active Member, Visitor, Inactive, Backslider, Stopped Church, Transferred, Deceased',
    example: 'Active Member',
  },
  ID: {
    required: false,
    essential: false,
    category: 'identity',
    formatHint: 'Unique church card/member ID (auto-generated if blank)',
    example: 'MEM-2026-101',
  },
  GENDER: {
    required: false,
    essential: true,
    category: 'identity',
    formatHint: 'Male, Female, or Other (M / F / O accepted)',
    example: 'Male',
  },
  'DATE OF BIRTH': {
    required: false,
    essential: true,
    category: 'personal',
    formatHint: 'YYYY-MM-DD or DD/MM/YYYY (not in the future)',
    example: '1992-05-14',
  },
  'MONTH OF BIRTH': {
    required: false,
    essential: false,
    category: 'personal',
    formatHint: 'Full month name (auto-synced from Date of Birth)',
    example: 'May',
  },
  DEPARTMENT: {
    required: false,
    essential: true,
    category: 'church',
    formatHint: 'Single or comma-separated ministries (e.g. Choir, Media)',
    example: 'Choir',
  },
  'HOME CELL GROUP': {
    required: false,
    essential: true,
    category: 'church',
    formatHint: 'Home cell or fellowship group name',
    example: 'Grace Cell',
  },
  'MEMBERS/OFFICERS NAME': {
    required: false,
    essential: true,
    category: 'church',
    formatHint: 'Member, Deacon, Deaconess, Elder, Pastor, Cell Leader, Usher Captain',
    example: 'Member',
  },
  SQUADS: {
    required: false,
    essential: false,
    category: 'church',
    formatHint: 'Service squad or outreach unit',
    example: 'Hospitality Squad',
  },
  'SPECIFIC LOCATION': {
    required: false,
    essential: false,
    category: 'location',
    formatHint: 'Nearest landmark or neighborhood junction',
    example: 'Near Spintex Shell',
  },
  'PLACE OF RESIDENCE': {
    required: false,
    essential: false,
    category: 'location',
    formatHint: 'City, suburb, or town of residence',
    example: 'East Legon, Accra',
  },
  'RESIDENTIAL/DIGITAL ADDRESS': {
    required: false,
    essential: false,
    category: 'location',
    formatHint: 'GhanaPost GPS or digital address code',
    example: 'GA-184-2291',
  },
  HOMETOWN: {
    required: false,
    essential: false,
    category: 'personal',
    formatHint: 'Family hometown or region',
    example: 'Kumasi',
  },
  OCCUPATION: {
    required: false,
    essential: false,
    category: 'personal',
    formatHint: 'Profession or trade',
    example: 'Civil Engineer',
  },
  'MARITAL STATUS': {
    required: false,
    essential: false,
    category: 'personal',
    formatHint: 'Single, Married, Widowed, or Divorced',
    example: 'Married',
  },
  'NAME OF SPOUSE': {
    required: false,
    essential: false,
    category: 'personal',
    formatHint: 'Full name of spouse (if married)',
    example: 'Akosua Mensah',
  },
  'NUMBER OF CHILDREN': {
    required: false,
    essential: false,
    category: 'personal',
    formatHint: 'Non-negative whole number (0, 1, 2...)',
    example: '2',
  },
  'NAME OF PERSON TO CONTACT IN CASE OF EMERGENCY': {
    required: false,
    essential: false,
    category: 'emergency',
    formatHint: 'Full name of emergency contact',
    example: 'Akosua Mensah',
  },
  EMERGENCY: {
    required: false,
    essential: false,
    category: 'emergency',
    formatHint: 'Emergency contact phone (E.164 or 10-digit local)',
    example: '+233242220102',
  },
  IMAGE: {
    required: false,
    essential: false,
    category: 'identity',
    formatHint: 'Optional HTTPS portrait photo URL',
    example: '',
  },
  'date of baptism': {
    required: false,
    essential: false,
    category: 'spiritual',
    formatHint: 'YYYY-MM-DD or DD/MM/YYYY',
    example: '2016-04-10',
  },
  'date of marriage': {
    required: false,
    essential: false,
    category: 'spiritual',
    formatHint: 'YYYY-MM-DD or DD/MM/YYYY',
    example: '2019-11-02',
  },
  'date of salvation': {
    required: false,
    essential: false,
    category: 'spiritual',
    formatHint: 'YYYY-MM-DD or DD/MM/YYYY',
    example: '2014-08-18',
  },
  'date of membership': {
    required: false,
    essential: false,
    category: 'spiritual',
    formatHint: 'YYYY-MM-DD or DD/MM/YYYY (defaults to today)',
    example: '2020-01-12',
  },
  REMARKS: {
    required: false,
    essential: false,
    category: 'church',
    formatHint: 'Pastoral notes or onboarding context',
    example: 'Active choir tenor',
  },
};

export const MEMBER_IMPORT_TEMPLATE_COLUMNS: readonly MemberImportTemplateColumn[] = [
  ...MEMBERSHIP_TABLE_HEADERS.map((h) => {
    const meta = COLUMN_METADATA[h.header];
    return {
      header: h.header,
      field: mapHeaderToMemberField(h.header) || h.key,
      label: h.label,
      required: meta?.required ?? false,
      essential: meta?.essential ?? false,
      category: meta?.category ?? 'personal',
      formatHint: meta?.formatHint ?? 'Text value',
      example: meta?.example ?? '',
    };
  }),
  {
    header: 'EMAIL',
    field: 'email',
    label: 'Email Address',
    ...COLUMN_METADATA.EMAIL,
  },
  {
    header: 'STATUS',
    field: 'status',
    label: 'Membership Status',
    ...COLUMN_METADATA.STATUS,
  },
];

export function getTemplateColumns(
  variant: MemberImportTemplateVariant = 'full'
): MemberImportTemplateColumn[] {
  if (variant === 'essential') {
    const essentialOrder = [
      'FIRST NAME',
      'LASTNAME',
      'PHONE NUMBER',
      'EMAIL',
      'GENDER',
      'DATE OF BIRTH',
      'DEPARTMENT',
      'HOME CELL GROUP',
      'MEMBERS/OFFICERS NAME',
      'STATUS',
    ];
    return essentialOrder
      .map((header) => MEMBER_IMPORT_TEMPLATE_COLUMNS.find((c) => c.header === header))
      .filter((c): c is MemberImportTemplateColumn => Boolean(c));
  }
  return [...MEMBER_IMPORT_TEMPLATE_COLUMNS];
}

export function getTemplateHeaders(
  variant: MemberImportTemplateVariant = 'full'
): string[] {
  return getTemplateColumns(variant).map((c) => c.header);
}

function sanitizeSafeLabel(raw: string | undefined, fallback: string): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[\r\n]+/g, ' ')
    .replace(/^[=+\-@\t]+/, '')
    .trim();
  return cleaned || fallback;
}

export function buildMemberImportSampleRows(options?: {
  churchGroups?: ChurchGroup[];
  groupNames?: string[];
  departmentNames?: string[];
}): Record<string, string>[] {
  const activeGroups = (options?.churchGroups || []).filter((g) => g.active !== false);
  const derivedDepartments =
    options?.departmentNames && options.departmentNames.length > 0
      ? options.departmentNames
      : activeGroups.filter((g) => g.category === 'ministry').map((g) => g.name);
  const derivedCells =
    options?.groupNames && options.groupNames.length > 0
      ? options.groupNames
      : activeGroups.filter((g) => g.category === 'cell_group').map((g) => g.name);

  const primaryDept = sanitizeSafeLabel(derivedDepartments[0], 'Choir');
  const secondaryDept = sanitizeSafeLabel(derivedDepartments[1] || derivedDepartments[0], 'Media');
  const primaryCell = sanitizeSafeLabel(derivedCells[0], 'Grace Cell');
  const secondaryCell = sanitizeSafeLabel(derivedCells[1] || derivedCells[0], 'Covenant Cell');

  return [
    {
      'FIRST NAME': 'Kofi',
      'MIDDLE NAME': 'Kwabena',
      LASTNAME: 'Mensah',
      'SPECIFIC LOCATION': 'Near Spintex Shell',
      REMARKS: 'Active choir tenor',
      ID: 'MEM-2026-101',
      SQUADS: 'Hospitality Squad',
      DEPARTMENT: primaryDept,
      'MEMBERS/OFFICERS NAME': 'Member',
      GENDER: 'Male',
      'DATE OF BIRTH': '1992-05-14',
      'PHONE NUMBER': '+233241110101',
      'PLACE OF RESIDENCE': 'East Legon, Accra',
      'RESIDENTIAL/DIGITAL ADDRESS': 'GA-184-2291',
      HOMETOWN: 'Kumasi',
      OCCUPATION: 'Civil Engineer',
      'HOME CELL GROUP': primaryCell,
      'MONTH OF BIRTH': 'May',
      'MARITAL STATUS': 'Married',
      'NAME OF SPOUSE': 'Akosua Mensah',
      'NUMBER OF CHILDREN': '2',
      'NAME OF PERSON TO CONTACT IN CASE OF EMERGENCY': 'Akosua Mensah',
      EMERGENCY: '+233242220102',
      IMAGE: '',
      'date of baptism': '2016-04-10',
      'date of marriage': '2019-11-02',
      'date of salvation': '2014-08-18',
      'date of membership': '2020-01-12',
      EMAIL: 'kofi.mensah.sample@example.org',
      STATUS: 'Active Member',
    },
    {
      'FIRST NAME': 'Abena',
      'MIDDLE NAME': '',
      LASTNAME: 'Osei',
      'SPECIFIC LOCATION': 'Madina Zongo Junction',
      REMARKS: 'First-time guest welcome packet sent',
      ID: 'MEM-2026-102',
      SQUADS: 'Outreach Team',
      DEPARTMENT: secondaryDept,
      'MEMBERS/OFFICERS NAME': 'Member',
      GENDER: 'Female',
      'DATE OF BIRTH': '1996-11-22',
      'PHONE NUMBER': '0241110102',
      'PLACE OF RESIDENCE': 'Adenta, Accra',
      'RESIDENTIAL/DIGITAL ADDRESS': 'GD-092-4410',
      HOMETOWN: 'Cape Coast',
      OCCUPATION: 'Pharmacist',
      'HOME CELL GROUP': secondaryCell,
      'MONTH OF BIRTH': 'November',
      'MARITAL STATUS': 'Single',
      'NAME OF SPOUSE': '',
      'NUMBER OF CHILDREN': '0',
      'NAME OF PERSON TO CONTACT IN CASE OF EMERGENCY': 'Yaw Osei',
      EMERGENCY: '0243330103',
      IMAGE: '',
      'date of baptism': '',
      'date of marriage': '',
      'date of salvation': '2025-03-09',
      'date of membership': '2026-02-01',
      EMAIL: 'abena.osei.sample@example.org',
      STATUS: 'Visitor',
    },
  ];
}

function escapeTabularCell(value: string, delimiter: ',' | '\t'): string {
  const normalized = value.replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
  if (delimiter === '\t') {
    const tabSafe = normalized.replace(/\t/g, ' ');
    if (tabSafe.includes('"')) {
      return `"${tabSafe.replace(/"/g, '""')}"`;
    }
    return tabSafe;
  }
  if (normalized.includes(',') || normalized.includes('"')) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

export interface GeneratedMemberImportTemplate {
  variant: MemberImportTemplateVariant;
  format: MemberImportTemplateFormat;
  includeSamples: boolean;
  headers: string[];
  rowCount: number;
  filename: string;
  mimeType: string;
  content: string;
  rawText: string;
}

export function generateMemberImportTemplate(options?: {
  variant?: MemberImportTemplateVariant;
  includeSamples?: boolean;
  format?: MemberImportTemplateFormat;
  includeBom?: boolean;
  churchGroups?: ChurchGroup[];
  groupNames?: string[];
  departmentNames?: string[];
}): GeneratedMemberImportTemplate {
  const variant: MemberImportTemplateVariant = options?.variant === 'essential' ? 'essential' : 'full';
  const format: MemberImportTemplateFormat = options?.format === 'tsv' ? 'tsv' : 'csv';
  const includeSamples = Boolean(options?.includeSamples);
  const includeBom = options?.includeBom ?? format === 'csv';
  const delimiter: ',' | '\t' = format === 'tsv' ? '\t' : ',';

  const headers = getTemplateHeaders(variant);
  const lines: string[] = [
    headers.map((header) => escapeTabularCell(header, delimiter)).join(delimiter),
  ];

  let rowCount = 0;
  if (includeSamples) {
    const sampleRows = buildMemberImportSampleRows({
      churchGroups: options?.churchGroups,
      groupNames: options?.groupNames,
      departmentNames: options?.departmentNames,
    });
    rowCount = sampleRows.length;
    for (const row of sampleRows) {
      lines.push(
        headers
          .map((header) => escapeTabularCell(row[header] ?? '', delimiter))
          .join(delimiter)
      );
    }
  } else {
    // Trailing newline keeps blank header CSVs cleanly formatted for spreadsheets
    lines.push('');
  }

  const rawText = lines.join('\n');
  const content = includeBom ? `\uFEFF${rawText}` : rawText;
  const suffix = [
    variant === 'essential' ? 'essential' : 'full',
    includeSamples ? 'with_samples' : 'blank',
  ].join('_');

  return {
    variant,
    format,
    includeSamples,
    headers,
    rowCount,
    filename: `ekklesphere_member_import_template_${suffix}.${format}`,
    mimeType:
      format === 'tsv'
        ? 'text/tab-separated-values;charset=utf-8'
        : 'text/csv;charset=utf-8',
    content,
    rawText,
  };
}
