import type { ChurchGroup } from '../types/ekklesphere';
import {
  generateMemberImportTemplate,
  type GeneratedMemberImportTemplate,
  type MemberImportTemplateFormat,
  type MemberImportTemplateVariant,
} from '../shared/memberImportTemplate';

export function downloadMemberImportTemplate(options?: {
  variant?: MemberImportTemplateVariant;
  includeSamples?: boolean;
  format?: MemberImportTemplateFormat;
  churchGroups?: ChurchGroup[];
}): GeneratedMemberImportTemplate {
  const generated = generateMemberImportTemplate({
    variant: options?.variant,
    includeSamples: options?.includeSamples,
    format: options?.format,
    includeBom: options?.format !== 'tsv',
    churchGroups: options?.churchGroups,
  });

  const blob = new Blob([generated.content], { type: generated.mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = generated.filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);

  return generated;
}
