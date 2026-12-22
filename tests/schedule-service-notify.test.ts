import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  buildDefaultServiceScheduleMessage,
  hasRecipientLevelPlaceholders,
  interpolateBroadcastTemplate,
} from '../src/shared/messageTemplates';

describe('Schedule Service SMS/Email Notification Helpers', () => {
  it('generates a concise invitation draft containing service details and member placeholder', () => {
    const draft = buildDefaultServiceScheduleMessage({
      serviceName: 'Sunday Main Service',
      dateLabel: 'Sun, Dec 27, 2026',
      startsAt: '08:00',
      endsAt: '10:30',
      churchName: 'Grace Chapel',
    });

    expect(draft.subject).toBe('Sunday Main Service');
    expect(draft.body).toContain('{{firstName}}');
    expect(draft.body).toContain('Sunday Main Service');
    expect(draft.body).toContain('Sun, Dec 27, 2026 (08:00-10:30)');
    expect(draft.body).toContain('Grace Chapel');
    expect(hasRecipientLevelPlaceholders(draft.body)).toBe(true);
    expect(draft.subject.length + draft.body.length).toBeLessThan(180);
  });

  it('falls back gracefully when optional fields are omitted', () => {
    const draft = buildDefaultServiceScheduleMessage({});
    expect(draft.subject).toBe('Church Service');
    expect(draft.body).toContain('Church Service');
    expect(draft.body).toContain('08:00');
    expect(draft.body).toContain('our church');
  });

  it('preserves recipient placeholders during template pre-fill for server-side personalization', () => {
    const filled = interpolateBroadcastTemplate(
      'Shalom {{firstName}}, join {{churchName}} at {{serviceTime}}.',
      {
        churchName: 'Grace Chapel',
        serviceTime: 'Sun, Dec 27, 2026, 08:00-10:30',
        preserveMemberPlaceholders: true,
      }
    );

    expect(filled).toBe(
      'Shalom {{firstName}}, join Grace Chapel at Sun, Dec 27, 2026, 08:00-10:30.'
    );
  });
});

describe('AddServiceModal Notification Wiring Guards', () => {
  it('keeps all React hooks strictly before the early return and defaults notifications off', () => {
    const modalsSource = readFileSync(
      join(process.cwd(), 'src/components/admin/AdminDashboardModals.tsx'),
      'utf8'
    );
    const startIdx = modalsSource.indexOf('export const AddServiceModal');
    const endIdx = modalsSource.indexOf('export interface EditableServiceTarget');
    expect(startIdx).toBeGreaterThan(-1);
    expect(endIdx).toBeGreaterThan(startIdx);

    const componentBody = modalsSource.slice(startIdx, endIdx);
    const earlyReturnIdx = componentBody.indexOf('if (!isOpen) return null;');
    expect(earlyReturnIdx).toBeGreaterThan(-1);

    const afterEarlyReturn = componentBody.slice(earlyReturnIdx);
    expect(afterEarlyReturn).not.toMatch(/\buse(State|Effect|Memo|Callback|Ref)\s*\(/);
    expect(componentBody).toContain('useState(false)');
    expect(componentBody).toContain('for (const ch of activeChannels)');
    expect(componentBody).toContain('onSendServiceNotice({');
    expect(componentBody).toContain('setNoticeDispatchResults(results)');
  });

  it('wires AddServiceModal to the existing broadcast handler inside AdminDashboard', () => {
    const dashboardSource = readFileSync(
      join(process.cwd(), 'src/components/admin/AdminDashboard.tsx'),
      'utf8'
    );
    const modalIdx = dashboardSource.indexOf('<AddServiceModal');
    expect(modalIdx).toBeGreaterThan(-1);
    const modalSlice = dashboardSource.slice(modalIdx, modalIdx + 700);

    expect(modalSlice).toContain('onSendServiceNotice={sendCommunicationBroadcast}');
    expect(modalSlice).toContain('members={members}');
    expect(modalSlice).toContain('churchGroups={churchGroups}');
    expect(modalSlice).toContain('communicationStatus={communicationStatus}');
    expect(modalSlice).toContain("onOpenGatewaySettings={() => requestOpenSettings('gateways')}");
  });
});
