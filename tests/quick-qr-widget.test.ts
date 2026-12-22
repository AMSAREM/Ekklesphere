import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Member Home Quick QR Check-In Widget', () => {
  it('renders a high-contrast door-scannable QR widget with full-screen modal and copy action', () => {
    const widgetSource = readFileSync(
      join(process.cwd(), 'src/components/member/QuickQrCheckInWidget.tsx'),
      'utf8'
    );

    expect(widgetSource).toContain('QRCodeSVG');
    expect(widgetSource).toContain('value={memberId}');
    expect(widgetSource).toContain('level="H"');
    expect(widgetSource).toContain('bgColor="#FFFFFF"');
    expect(widgetSource).toContain('fgColor="#111827"');
    expect(widgetSource).toContain('role="dialog"');
    expect(widgetSource).toContain("e.key === 'Escape'".replace('e.', 'event.'));
    expect(widgetSource).toContain('data-testid="quick-qr-checkin-widget"');
    expect(widgetSource).toContain('Scan Service QR');
    expect(widgetSource).toContain('Enlarge Pass');
    expect(widgetSource).toContain('navigator.clipboard?.writeText');
  });

  it('mounts QuickQrCheckInWidget on the member home screen and passes initialMode to MemberQrScannerModal', () => {
    const memberAppSource = readFileSync(
      join(process.cwd(), 'src/components/member/MemberApp.tsx'),
      'utf8'
    );
    const homeStart = memberAppSource.indexOf('const renderHomeContent = () => {');
    const homeEnd = memberAppSource.indexOf('/* Visitation & Outreach Quick Card');
    expect(homeStart).toBeGreaterThan(-1);
    expect(homeEnd).toBeGreaterThan(homeStart);

    const homeTopSlice = memberAppSource.slice(homeStart, homeEnd);
    expect(homeTopSlice).toContain('<QuickQrCheckInWidget');
    expect(homeTopSlice).toContain('memberId={memberCode}');
    expect(homeTopSlice).toContain("setQrInitialMode('scanner')");

    expect(memberAppSource).toContain('initialMode={qrInitialMode}');
    expect(memberAppSource).toContain("setQrInitialMode('my_code')");
  });

  it('supports initialMode in MemberQrScannerModal without violating hook order', () => {
    const modalSource = readFileSync(
      join(process.cwd(), 'src/components/member/MemberQrScannerModal.tsx'),
      'utf8'
    );
    expect(modalSource).toContain("initialMode?: 'scanner' | 'my_code'");
    expect(modalSource).toContain('setActiveMode(initialMode)');

    const earlyReturnIdx = modalSource.indexOf('if (!isOpen) return null;');
    expect(earlyReturnIdx).toBeGreaterThan(-1);
    const afterEarlyReturn = modalSource.slice(earlyReturnIdx);
    expect(afterEarlyReturn).not.toMatch(/\buse(State|Effect|Memo|Callback|Ref)\s*\(/);
  });
});
