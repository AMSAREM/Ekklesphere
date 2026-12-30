// src/utils/financeExports.ts
// Client-side branded PDF generator (jsPDF) and formula-safe CSV export/import (PapaParse).

import { jsPDF } from 'jspdf';
import Papa from 'papaparse';
import {
  formatFinanceMoney,
  safeCsvCell,
  toMinorUnits,
  type FinanceIncomeEntry,
  type FinanceReconDirection,
  type FinanceReportResponse,
  type MemberGivingStatementResponse,
} from '../shared/finance';

export interface ChurchPrintHeader {
  churchName: string;
  address?: string;
  email?: string;
  phone?: string;
}

function drawChurchHeader(
  doc: jsPDF,
  church: ChurchPrintHeader,
  title: string,
  subtitle?: string
): number {
  const pageWidth = doc.internal.pageSize.getWidth();
  doc.setFillColor(109, 92, 242);
  doc.rect(0, 0, pageWidth, 6, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(29, 27, 58);
  doc.text(church.churchName || 'Ekklesphere Church', 16, 20);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(102, 106, 134);
  const metaParts = [church.address, church.email, church.phone].filter(Boolean);
  if (metaParts.length > 0) {
    doc.text(metaParts.join('  ·  '), 16, 26);
  }

  doc.setDrawColor(233, 235, 245);
  doc.line(16, 30, pageWidth - 16, 30);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(29, 27, 58);
  doc.text(title, 16, 39);

  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(102, 106, 134);
    doc.text(subtitle, 16, 45);
    return 53;
  }
  return 47;
}

function drawSignatures(doc: jsPDF, y: number): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const safeY = Math.min(Math.max(y, 180), doc.internal.pageSize.getHeight() - 32);
  doc.setDrawColor(180, 184, 205);
  doc.line(16, safeY, 86, safeY);
  doc.line(pageWidth - 86, safeY, pageWidth - 16, safeY);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(102, 106, 134);
  doc.text('Treasurer / Finance Officer', 16, safeY + 5);
  doc.text('Senior Pastor / Church Admin', pageWidth - 86, safeY + 5);
}

export function downloadIncomeReceiptPdf(
  entry: FinanceIncomeEntry,
  church: ChurchPrintHeader
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const receiptId = entry.receiptNumber || entry.reference || entry.id.slice(0, 8).toUpperCase();
  let y = drawChurchHeader(
    doc,
    church,
    'Official Giving Receipt',
    `Receipt No: ${receiptId}  ·  Date Issued: ${new Date().toISOString().slice(0, 10)}`
  );

  const rows: Array<[string, string]> = [
    ['Received From', entry.personName || 'Anonymous / Visitor'],
    ['Fund Designation', entry.fundName],
    ['Date Received', entry.paidAt],
    ['Payment Method', `${entry.provider} (${entry.source === 'paystack' ? 'Paystack Online' : 'Manual Ledger'})`],
    ['Transaction Reference', entry.reference || receiptId],
    ['Amount Received', formatFinanceMoney(entry.amountMinor, entry.currency)],
    ['Exchange Rate to Base', String(entry.fxRateToBase || 1)],
    ['Status', entry.status.toUpperCase()],
  ];
  if (entry.notes) rows.push(['Notes', entry.notes]);

  doc.setFillColor(246, 247, 252);
  doc.roundedRect(16, y, 178, rows.length * 10 + 8, 3, 3, 'F');
  y += 10;

  for (const [label, value] of rows) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(102, 106, 134);
    doc.text(label, 22, y);
    doc.setFont('helvetica', label === 'Amount Received' ? 'bold' : 'normal');
    doc.setTextColor(29, 27, 58);
    doc.text(value.slice(0, 85), 82, y);
    y += 10;
  }

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(9);
  doc.setTextColor(102, 106, 134);
  doc.text('Thank you for your faithful stewardship and generosity.', 16, y + 12);

  drawSignatures(doc, y + 36);
  doc.save(`receipt-${receiptId}.pdf`);
}

export function downloadMemberStatementPdf(
  statement: MemberGivingStatementResponse,
  church: ChurchPrintHeader
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = drawChurchHeader(
    doc,
    church,
    'Member Giving Statement',
    `${statement.memberName}  ·  Period: ${statement.periodStart} to ${statement.periodEnd}`
  );

  doc.setFillColor(246, 247, 252);
  doc.roundedRect(16, y, 178, 18, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(29, 27, 58);
  doc.text(
    `Total Verified Giving: ${formatFinanceMoney(statement.totalBaseMinor, statement.baseCurrency)}`,
    22,
    y + 8
  );
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(102, 106, 134);
  doc.text(`${statement.entryCount} verified contribution(s)`, 22, y + 14);
  y += 26;

  // Fund Summary
  if (statement.fundTotals.length > 0) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(29, 27, 58);
    doc.text('Summary by Fund', 16, y);
    y += 6;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    for (const ft of statement.fundTotals) {
      doc.setTextColor(29, 27, 58);
      doc.text(`${ft.fundName} (${ft.count})`, 16, y);
      doc.text(
        formatFinanceMoney(ft.totalBaseMinor, statement.baseCurrency),
        pageWidth - 16,
        y,
        { align: 'right' }
      );
      y += 6;
    }
    y += 4;
  }

  // Itemized Ledger
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(29, 27, 58);
  doc.text('Itemized Contributions', 16, y);
  y += 7;

  doc.setFontSize(8.5);
  doc.setTextColor(102, 106, 134);
  doc.text('Date', 16, y);
  doc.text('Receipt', 40, y);
  doc.text('Fund', 78, y);
  doc.text('Method', 128, y);
  doc.text(`Amount (${statement.baseCurrency})`, pageWidth - 16, y, { align: 'right' });
  y += 2;
  doc.setDrawColor(233, 235, 245);
  doc.line(16, y, pageWidth - 16, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(29, 27, 58);
  for (const e of statement.entries) {
    if (y > 265) {
      doc.addPage();
      y = 20;
    }
    doc.text(e.paidAt, 16, y);
    doc.text((e.receiptNumber || e.reference || e.id.slice(0, 8)).slice(0, 18), 40, y);
    doc.text(e.fundName.slice(0, 26), 78, y);
    doc.text(e.provider.slice(0, 16), 128, y);
    doc.text((e.baseAmountMinor / 100).toFixed(2), pageWidth - 16, y, { align: 'right' });
    y += 6;
  }

  drawSignatures(doc, y + 20);
  const safeName = statement.memberName.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);
  doc.save(`giving-statement-${safeName}-${statement.periodStart}.pdf`);
}

export function downloadFinancialReportPdf(
  report: FinanceReportResponse,
  title: string,
  church: ChurchPrintHeader
): void {
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: report.columns.length > 5 ? 'landscape' : 'portrait' });
  const pageWidth = doc.internal.pageSize.getWidth();
  let y = drawChurchHeader(
    doc,
    church,
    title,
    `Reporting Period: ${report.periodStart} to ${report.periodEnd}  ·  Currency: ${report.baseCurrency}`
  );

  // Column widths evenly distributed across printable width
  const printableW = pageWidth - 32;
  const colW = printableW / Math.max(1, report.columns.length);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(102, 106, 134);
  report.columns.forEach((col, i) => {
    const x = col.align === 'right' ? 16 + colW * (i + 1) - 2 : 16 + colW * i;
    doc.text(col.label, x, y, { align: col.align === 'right' ? 'right' : 'left' });
  });
  y += 2.5;
  doc.setDrawColor(200, 204, 224);
  doc.line(16, y, pageWidth - 16, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(29, 27, 58);
  for (const row of report.rows) {
    if (y > doc.internal.pageSize.getHeight() - 30) {
      doc.addPage();
      y = 20;
    }
    report.columns.forEach((col, i) => {
      const val = row[col.key] === null || row[col.key] === undefined ? '' : String(row[col.key]);
      const x = col.align === 'right' ? 16 + colW * (i + 1) - 2 : 16 + colW * i;
      doc.text(val.slice(0, 32), x, y, { align: col.align === 'right' ? 'right' : 'left' });
    });
    y += 6;
  }

  if (report.rows.length === 0) {
    doc.setTextColor(102, 106, 134);
    doc.text('No recorded transactions for the selected period.', 16, y + 6);
    y += 14;
  }

  drawSignatures(doc, y + 20);
  doc.save(`${report.reportType}-${report.periodStart}.pdf`);
}

export function exportRowsToCsv(
  filename: string,
  columns: Array<{ key: string; label: string }>,
  rows: Array<Record<string, unknown>>
): void {
  const headerLine = columns.map((c) => safeCsvCell(c.label)).join(',');
  const bodyLines = rows.map((row) => columns.map((c) => safeCsvCell(row[c.key])).join(','));
  const csv = [headerLine, ...bodyLines].join('\r\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename.endsWith('.csv') ? filename : `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export interface ParsedStatementLine {
  txnDate: string;
  description: string;
  reference: string;
  amountMinor: number;
  direction: FinanceReconDirection;
}

export function parseBankStatementCsv(file: File): Promise<ParsedStatementLine[]> {
  return new Promise((resolve, reject) => {
    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        const lines: ParsedStatementLine[] = [];
        for (const row of results.data || []) {
          const normalized: Record<string, string> = {};
          for (const [k, v] of Object.entries(row)) {
            normalized[k.trim().toLowerCase()] = String(v ?? '').trim();
          }
          const rawDate =
            normalized.date || normalized['transaction date'] || normalized['txn date'] || normalized['value date'] || '';
          const parsedDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate)
            ? rawDate.slice(0, 10)
            : new Date().toISOString().slice(0, 10);
          const description =
            normalized.description || normalized.narration || normalized.details || normalized.memo || 'Statement entry';
          const reference = normalized.reference || normalized.ref || normalized['transaction id'] || '';

          const creditStr = normalized.credit || normalized.deposit || normalized.inflow || '';
          const debitStr = normalized.debit || normalized.withdrawal || normalized.outflow || '';
          const amountStr = normalized.amount || '';
          const dirStr = (normalized.direction || normalized.type || '').toLowerCase();

          let amountMinor = 0;
          let direction: FinanceReconDirection = 'in';

          if (creditStr && Number.parseFloat(creditStr.replace(/,/g, '')) > 0) {
            amountMinor = toMinorUnits(creditStr.replace(/,/g, ''));
            direction = 'in';
          } else if (debitStr && Number.parseFloat(debitStr.replace(/,/g, '')) > 0) {
            amountMinor = toMinorUnits(debitStr.replace(/,/g, ''));
            direction = 'out';
          } else if (amountStr) {
            const num = Number.parseFloat(amountStr.replace(/,/g, ''));
            if (Number.isFinite(num) && num !== 0) {
              amountMinor = Math.abs(toMinorUnits(num));
              direction = num < 0 || dirStr === 'out' || dirStr === 'debit' ? 'out' : 'in';
            }
          }

          if (amountMinor > 0) {
            lines.push({ txnDate: parsedDate, description, reference, amountMinor, direction });
          }
        }
        resolve(lines);
      },
      error: (err) => reject(err),
    });
  });
}
