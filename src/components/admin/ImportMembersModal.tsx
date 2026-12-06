import React, { useState, useRef, useEffect, useMemo } from 'react';
import Papa from 'papaparse';
import {
  X,
  UploadCloud,
  FileSpreadsheet,
  AlertTriangle,
  CheckCircle2,
  FileText,
  Download,
  Database,
  ArrowRight,
  Filter,
  Check,
  RefreshCw,
  ShieldCheck,
  Copy,
  Search,
  Table2,
  ClipboardPaste,
} from 'lucide-react';
import { Person, type ChurchGroup } from '../../types/ekklesphere';
import {
  validateMemberImportBatch,
  type ImportDuplicateMode,
  type MemberImportValidationSummary,
  type ValidatedImportRow,
} from '../../shared/memberImportValidation';
import {
  generateMemberImportTemplate,
  getTemplateColumns,
  type MemberImportTemplateFormat,
  type MemberImportTemplateVariant,
} from '../../shared/memberImportTemplate';
import { downloadMemberImportTemplate } from '../../utils/memberImportTemplateDownload';

export interface RemoteImportValidationResult {
  summary: MemberImportValidationSummary;
  rows: ValidatedImportRow[];
  license?: {
    allowed: boolean;
    code: string;
    message: string;
    seatsUsed: number;
    seatsLimit: number;
    remainingSeats: number | null;
    wouldExceedSeatLimit: boolean;
  };
  source: 'server' | 'local';
}

interface ImportMembersModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportComplete: (
    importedMembers: Person[],
    options?: { duplicateMode: ImportDuplicateMode }
  ) => Promise<unknown> | void;
  onValidateRemote?: (
    rawRows: Record<string, unknown>[],
    duplicateMode: ImportDuplicateMode
  ) => Promise<RemoteImportValidationResult>;
  existingMembers: Person[];
  churchGroups?: ChurchGroup[];
}

const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

export const ImportMembersModal: React.FC<ImportMembersModalProps> = ({
  isOpen,
  onClose,
  onImportComplete,
  onValidateRemote,
  existingMembers,
  churchGroups,
}) => {
  const [activeTab, setActiveTab] = useState<'upload' | 'paste' | 'template' | 'preview'>('upload');
  const [pastedText, setPastedText] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [rawInputRows, setRawInputRows] = useState<Record<string, string>[]>([]);
  const [parsedRows, setParsedRows] = useState<ValidatedImportRow[]>([]);
  const [summary, setSummary] = useState<MemberImportValidationSummary | null>(null);
  const [duplicateMode, setDuplicateMode] = useState<ImportDuplicateMode>('skip');
  const [filterMode, setFilterMode] = useState<'all' | 'actionable' | 'updates' | 'skipped' | 'errors'>('all');
  const [fileName, setFileName] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isVerifyingServer, setIsVerifyingServer] = useState(false);
  const [validationSource, setValidationSource] = useState<'server' | 'local'>('local');
  const [licenseStatus, setLicenseStatus] = useState<RemoteImportValidationResult['license'] | null>(null);

  // Template configurator state
  const [templateVariant, setTemplateVariant] = useState<MemberImportTemplateVariant>('full');
  const [templateIncludeSamples, setTemplateIncludeSamples] = useState<boolean>(true);
  const [templateFormat, setTemplateFormat] = useState<MemberImportTemplateFormat>('csv');
  const [columnSearch, setColumnSearch] = useState('');
  const [columnFilter, setColumnFilter] = useState<'all' | 'required' | 'essential'>('all');
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const generatedTemplate = useMemo(
    () =>
      generateMemberImportTemplate({
        variant: templateVariant,
        includeSamples: templateIncludeSamples,
        format: templateFormat,
        includeBom: templateFormat === 'csv',
        churchGroups,
      }),
    [templateVariant, templateIncludeSamples, templateFormat, churchGroups]
  );

  const allSchemaColumns = useMemo(() => getTemplateColumns('full'), []);
  const essentialColumnsCount = useMemo(() => getTemplateColumns('essential').length, []);
  const requiredColumnsCount = useMemo(
    () => allSchemaColumns.filter((c) => c.required).length,
    [allSchemaColumns]
  );

  const filteredSchemaColumns = useMemo(() => {
    const query = columnSearch.trim().toLowerCase();
    return allSchemaColumns.filter((col) => {
      if (columnFilter === 'required' && !col.required) return false;
      if (columnFilter === 'essential' && !col.essential) return false;
      if (!query) return true;
      return (
        col.header.toLowerCase().includes(query) ||
        col.label.toLowerCase().includes(query) ||
        col.formatHint.toLowerCase().includes(query) ||
        col.category.toLowerCase().includes(query)
      );
    });
  }, [allSchemaColumns, columnFilter, columnSearch]);

  const showTempNotice = (msg: string) => {
    setTemplateNotice(msg);
    window.setTimeout(() => {
      setTemplateNotice((curr) => (curr === msg ? null : curr));
    }, 2600);
  };

  const runValidation = async (
    rowsToValidate: Record<string, string>[],
    mode: ImportDuplicateMode,
    switchToPreview = false
  ) => {
    setSubmitError(null);
    const existingIndex = existingMembers.map((m) => ({
      id: m.id,
      memberId: m.memberId,
      phoneE164: m.phoneE164,
      email: m.email,
    }));

    const localResult = validateMemberImportBatch(rowsToValidate, existingIndex, mode);
    setParsedRows(localResult.rows);
    setSummary(localResult.summary);
    setValidationSource('local');
    setLicenseStatus(null);
    if (switchToPreview) {
      setActiveTab('preview');
    }

    if (onValidateRemote && rowsToValidate.length > 0) {
      setIsVerifyingServer(true);
      try {
        const remote = await onValidateRemote(rowsToValidate, mode);
        setParsedRows(remote.rows);
        setSummary(remote.summary);
        setValidationSource(remote.source);
        setLicenseStatus(remote.license || null);
      } catch {
        // Keep local validation results if server dry-run is unreachable
      } finally {
        setIsVerifyingServer(false);
      }
    }
  };

  useEffect(() => {
    if (!isOpen) {
      setParseError(null);
      setSubmitError(null);
      setIsDragging(false);
      setTemplateNotice(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const parseFile = (file: File) => {
    const lowerName = file.name.toLowerCase();
    if (!lowerName.endsWith('.csv') && !lowerName.endsWith('.tsv') && !lowerName.endsWith('.txt')) {
      setParseError('Unsupported file type. Please upload a .csv, .tsv, or .txt tabular file.');
      return;
    }
    if (file.size > MAX_IMPORT_FILE_BYTES) {
      setParseError('File exceeds the 5 MB limit. Split large rosters into smaller batches.');
      return;
    }

    setFileName(file.name);
    setParseError(null);
    setSubmitError(null);
    setIsParsing(true);

    Papa.parse<Record<string, string>>(file, {
      header: true,
      skipEmptyLines: 'greedy',
      complete: (results) => {
        setIsParsing(false);
        if (results.data && results.data.length > 0) {
          setRawInputRows(results.data);
          void runValidation(results.data, duplicateMode, true);
        } else {
          setParseError('The uploaded file was empty or contained header rows only. Fill in at least one member row and re-upload.');
        }
      },
      error: (error) => {
        setIsParsing(false);
        setParseError(`Error parsing CSV file: ${error.message}`);
      },
    });
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    parseFile(file);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      parseFile(file);
    }
  };

  const handlePasteParse = () => {
    if (!pastedText.trim()) return;

    setParseError(null);
    setSubmitError(null);
    setIsParsing(true);
    Papa.parse<Record<string, string>>(pastedText, {
      header: true,
      skipEmptyLines: 'greedy',
      complete: (results) => {
        setIsParsing(false);
        if (results.data && results.data.length > 0) {
          setFileName('pasted-roster.csv');
          setRawInputRows(results.data);
          void runValidation(results.data, duplicateMode, true);
        } else {
          setParseError('Could not find valid tabular rows below the header line in the pasted text.');
        }
      },
      error: (error: Error) => {
        setIsParsing(false);
        setParseError(`Error parsing pasted data: ${error.message}`);
      },
    });
  };

  const handleDuplicateModeChange = (nextMode: ImportDuplicateMode) => {
    setDuplicateMode(nextMode);
    if (rawInputRows.length > 0) {
      void runValidation(rawInputRows, nextMode, false);
    }
  };

  const handleDownloadConfiguredTemplate = (override?: {
    variant?: MemberImportTemplateVariant;
    includeSamples?: boolean;
    format?: MemberImportTemplateFormat;
  }) => {
    const downloaded = downloadMemberImportTemplate({
      variant: override?.variant ?? templateVariant,
      includeSamples: override?.includeSamples ?? templateIncludeSamples,
      format: override?.format ?? templateFormat,
      churchGroups,
    });
    showTempNotice(`Downloaded ${downloaded.filename}`);
  };

  const handleCopyTemplate = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(generatedTemplate.rawText);
        showTempNotice('Template copied to clipboard');
      } else {
        setPastedText(generatedTemplate.rawText);
        setActiveTab('paste');
        showTempNotice('Template loaded into Paste Text editor');
      }
    } catch {
      setPastedText(generatedTemplate.rawText);
      setActiveTab('paste');
      showTempNotice('Template loaded into Paste Text editor');
    }
  };

  const handleLoadIntoPasteEditor = (options?: {
    variant?: MemberImportTemplateVariant;
    includeSamples?: boolean;
  }) => {
    const nextTemplate = generateMemberImportTemplate({
      variant: options?.variant ?? templateVariant,
      includeSamples: options?.includeSamples ?? templateIncludeSamples,
      format: 'csv',
      includeBom: false,
      churchGroups,
    });
    setPastedText(nextTemplate.rawText);
    setParseError(null);
    setActiveTab('paste');
  };

  const handleDownloadErrorReport = () => {
    const failed = parsedRows.filter((r) => !r.isValid);
    if (failed.length === 0) return;

    const exportData = failed.map((row) => ({
      ROW_NUMBER: row.rowIndex,
      VALIDATION_STATUS: row.action.toUpperCase(),
      VALIDATION_ERRORS: row.errors.join(' | '),
      VALIDATION_WARNINGS: row.warnings.join(' | '),
      ...row.raw,
    }));

    const csv = `\uFEFF${Papa.unparse(exportData)}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `member_import_errors_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const actionableRows = parsedRows.filter((r) => r.action === 'insert' || r.action === 'update');
  const insertRows = parsedRows.filter((r) => r.action === 'insert');
  const updateRows = parsedRows.filter((r) => r.action === 'update');
  const skippedRows = parsedRows.filter((r) => r.action === 'skip');
  const errorRows = parsedRows.filter((r) => !r.isValid);

  const displayedRows = parsedRows.filter((r) => {
    if (filterMode === 'actionable') return r.action === 'insert' || r.action === 'update';
    if (filterMode === 'updates') return r.action === 'update';
    if (filterMode === 'skipped') return r.action === 'skip';
    if (filterMode === 'errors') return !r.isValid;
    return true;
  });

  const seatLimitBlocked = Boolean(licenseStatus?.wouldExceedSeatLimit);

  const handleFinalImport = async () => {
    if (actionableRows.length === 0 || seatLimitBlocked) return;

    setIsSubmitting(true);
    setSubmitError(null);

    const convertedMembers: Person[] = actionableRows.map((r, i) => {
      const d = r.data;
      const initials = `${(d.firstName || 'M')[0]}${(d.lastName || 'M')[0]}`.toUpperCase();
      const generatedId = d.id || `m-import-${Date.now()}-${i}`;

      return {
        id: generatedId,
        tenantId: 'tenant-live',
        firstName: d.firstName || 'Unknown',
        middleName: d.middleName || undefined,
        lastName: d.lastName || 'Member',
        email: d.email || undefined,
        specificLocation: d.specificLocation || undefined,
        remarks: d.remarks || undefined,
        memberId: d.memberId || `MEM-${new Date().getFullYear()}-${String(i + 1).padStart(3, '0')}`,
        squads: d.squads || undefined,
        department: d.department || 'General Congregation',
        departments: Array.isArray(d.departments) ? d.departments : undefined,
        officerName: d.officerName || undefined,
        gender: d.gender || 'other',
        dateOfBirth: d.dateOfBirth || undefined,
        phoneE164: d.phoneE164 || '+233000000000',
        phoneNumber: d.phoneE164,
        placeOfResidence: d.placeOfResidence || undefined,
        residentialDigitalAddress: d.residentialDigitalAddress || undefined,
        hometown: d.hometown || undefined,
        occupation: d.occupation || undefined,
        homeCellGroup: d.homeCellGroup || d.groupName || 'General Congregation',
        groupName: d.homeCellGroup || d.groupName || 'General Congregation',
        monthOfBirth: d.monthOfBirth || undefined,
        birthMonthGroup: d.birthMonthGroup || undefined,
        maritalStatus: d.maritalStatus || 'Single',
        spouseName: d.spouseName || undefined,
        numberOfChildren: d.numberOfChildren || 0,
        emergencyContactPerson: d.emergencyContactPerson || undefined,
        emergencyContactPhone: d.emergencyContactPhone || undefined,
        imageUrl: d.imageUrl || undefined,
        dateOfBaptism: d.dateOfBaptism || undefined,
        dateOfMarriage: d.dateOfMarriage || undefined,
        dateOfSalvation: d.dateOfSalvation || undefined,
        dateOfMembership: d.dateOfMembership || new Date().toISOString().split('T')[0],
        status: d.status || 'member',
        autoCheckinOptedIn: true,
        avatarInitials: initials,
        joinedOn: d.dateOfMembership || new Date().toISOString().split('T')[0],
        consecutiveAbsences: 0,
      };
    });

    try {
      await onImportComplete(convertedMembers, { duplicateMode });
      setIsSubmitting(false);
      onClose();
    } catch (err: any) {
      setIsSubmitting(false);
      setSubmitError(err?.message || 'Failed to complete member import. Please review the errors above.');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] rounded-3xl w-full max-w-5xl max-h-[92dvh] flex flex-col shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-[#E9EBF5] dark:border-[#2D2D55] flex items-center justify-between gap-3 shrink-0 bg-slate-50/60 dark:bg-white/[0.02]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-[#6D5CF2]/10 dark:bg-[#6D5CF2]/20 flex items-center justify-center text-[#6D5CF2] shrink-0">
              <Database className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-bold text-[#1D1B3A] dark:text-[#F2F2FA] truncate">
                Import Church Members
              </h2>
              <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] truncate">
                Upload CSV/TSV rosters or configure a validated import template
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleDownloadConfiguredTemplate({ variant: 'full', includeSamples: true, format: 'csv' })}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold bg-white dark:bg-[#1D1D3D] text-[#6D5CF2] dark:text-[#9D90FF] border border-[#E9EBF5] dark:border-[#2D2D55] hover:bg-[#EFEDFF]/60 dark:hover:bg-[#2A2A55] transition-colors cursor-pointer whitespace-nowrap"
              title="Download CSV template with sample rows"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">Template</span>
              <span className="hidden sm:inline">Download Template</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close import modal"
              className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-1.5 px-4 sm:px-5 py-2.5 border-b border-[#E9EBF5] dark:border-[#2D2D55] bg-white dark:bg-[#14142E] shrink-0 overflow-x-auto scrollbar-none">
          <button
            type="button"
            onClick={() => setActiveTab('upload')}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'upload'
                ? 'bg-[#6D5CF2] text-white shadow-xs'
                : 'text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-100 dark:hover:bg-white/5'
            }`}
          >
            <UploadCloud className="w-3.5 h-3.5 shrink-0" />
            <span>Upload File</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('paste')}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'paste'
                ? 'bg-[#6D5CF2] text-white shadow-xs'
                : 'text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-100 dark:hover:bg-white/5'
            }`}
          >
            <FileText className="w-3.5 h-3.5 shrink-0" />
            <span>Paste Text</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('template')}
            className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'template'
                ? 'bg-[#6D5CF2] text-white shadow-xs'
                : 'text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-100 dark:hover:bg-white/5'
            }`}
          >
            <Table2 className="w-3.5 h-3.5 shrink-0" />
            <span>Import Template</span>
          </button>

          {parsedRows.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveTab('preview')}
              className={`min-h-[36px] px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 tabular-nums ${
                activeTab === 'preview'
                  ? 'bg-[#6D5CF2] text-white shadow-xs'
                  : 'text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-100 dark:hover:bg-white/5'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
              <span>Preview &amp; Validate ({parsedRows.length})</span>
            </button>
          )}
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5">
          {(parseError || submitError) && (
            <div className="mb-4 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{submitError || parseError}</span>
            </div>
          )}

          {templateNotice && (
            <div className="mb-4 px-3 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{templateNotice}</span>
            </div>
          )}

          {activeTab === 'upload' && (
            <div className="flex flex-col items-center justify-center py-4 sm:py-6 space-y-5">
              <div
                onClick={() => fileInputRef.current?.click()}
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={`w-full max-w-2xl border-2 border-dashed rounded-3xl p-6 sm:p-8 flex flex-col items-center justify-center text-center cursor-pointer transition-colors ${
                  isDragging
                    ? 'border-[#6D5CF2] bg-[#EFEDFF]/40 dark:bg-[#2A2A55]/40'
                    : 'border-[#CBC6F7] dark:border-[#3B3B72] hover:border-[#6D5CF2] bg-slate-50/50 dark:bg-white/[0.01] hover:bg-[#EFEDFF]/20'
                }`}
              >
                <div className="w-14 h-14 rounded-2xl bg-[#EFEDFF] dark:bg-[#2A2A55] text-[#6D5CF2] flex items-center justify-center mb-3">
                  <UploadCloud className="w-7 h-7" />
                </div>
                <h3 className="text-base font-bold text-[#1D1B3A] dark:text-[#F2F2FA] mb-1">
                  {isDragging ? 'Drop your CSV/TSV file here' : 'Choose a CSV file or drag and drop here'}
                </h3>
                <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] max-w-sm mb-4">
                  Supports comma-delimited or tab-delimited CSV/TSV church rosters up to 5 MB.
                </p>

                <button
                  type="button"
                  disabled={isParsing}
                  className="min-h-[40px] px-5 py-2 rounded-xl text-xs font-bold bg-[#6D5CF2] text-white shadow-xs hover:bg-[#5b4be0] transition-colors cursor-pointer"
                >
                  {isParsing ? 'Parsing File...' : 'Browse Files'}
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv, .tsv, .txt"
                  onChange={handleFileUpload}
                  className="hidden"
                />
              </div>

              {/* Template Quick-Start Strip */}
              <div className="w-full max-w-2xl p-4 sm:p-5 rounded-2xl bg-[#F6F7FC] dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Standard Church Import Templates
                    </h4>
                    <p className="text-[11px] text-[#666A86] dark:text-[#A9ACC8] mt-0.5 tabular-nums">
                      Required: FIRST NAME, LASTNAME, PHONE NUMBER · {allSchemaColumns.length} supported columns
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('template')}
                    className="text-xs font-bold text-[#6D5CF2] dark:text-[#9D90FF] hover:underline inline-flex items-center gap-1 self-start sm:self-auto cursor-pointer whitespace-nowrap"
                  >
                    <span>Open Field Guide</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadConfiguredTemplate({
                        variant: 'full',
                        includeSamples: true,
                        format: 'csv',
                      })
                    }
                    className="min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-[#14142E] text-[#1D1B3A] dark:text-[#F2F2FA] border border-[#E9EBF5] dark:border-[#2D2D55] hover:border-[#6D5CF2] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[#6D5CF2]" />
                    <span>Full Template + Sample Rows (.csv)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadConfiguredTemplate({
                        variant: 'full',
                        includeSamples: false,
                        format: 'csv',
                      })
                    }
                    className="min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-[#14142E] text-[#1D1B3A] dark:text-[#F2F2FA] border border-[#E9EBF5] dark:border-[#2D2D55] hover:border-[#6D5CF2] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[#6D5CF2]" />
                    <span>Blank Headers Only (.csv)</span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      handleDownloadConfiguredTemplate({
                        variant: 'essential',
                        includeSamples: true,
                        format: 'csv',
                      })
                    }
                    className="min-h-[38px] px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-[#14142E] text-[#1D1B3A] dark:text-[#F2F2FA] border border-[#E9EBF5] dark:border-[#2D2D55] hover:border-[#6D5CF2] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[#6D5CF2]" />
                    <span>Quick Start (10 Columns)</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'paste' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <label
                  htmlFor="member-import-paste-textarea"
                  className="block text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]"
                >
                  Paste Comma-Separated or Tab-Separated Data
                </label>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleLoadIntoPasteEditor({ variant: 'essential', includeSamples: true })
                    }
                    className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-[#6D5CF2]" />
                    <span>Insert Essential Sample</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      handleLoadIntoPasteEditor({ variant: 'full', includeSamples: false })
                    }
                    className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold bg-slate-100 dark:bg-[#1D1D3D] text-[#1D1B3A] dark:text-[#F2F2FA] hover:bg-[#EFEDFF] dark:hover:bg-[#2A2A55] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  >
                    <Table2 className="w-3.5 h-3.5 text-[#6D5CF2]" />
                    <span>Insert Full Headers</span>
                  </button>
                  {pastedText && (
                    <button
                      type="button"
                      onClick={() => setPastedText('')}
                      className="min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-semibold text-[#666A86] dark:text-[#A9ACC8] hover:text-rose-600 transition-colors cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <textarea
                id="member-import-paste-textarea"
                rows={11}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="FIRST NAME,MIDDLE NAME,LASTNAME,PHONE NUMBER,EMAIL,SPECIFIC LOCATION,HOME CELL GROUP..."
                className="w-full p-3.5 font-mono text-xs rounded-2xl bg-white dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] outline-none focus:ring-2 focus:ring-[#6D5CF2] placeholder-slate-400"
              />

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                  Supports direct copy-paste from Excel, Google Sheets, or CSV files.
                </span>
                <button
                  type="button"
                  onClick={handlePasteParse}
                  disabled={!pastedText.trim() || isParsing}
                  className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold bg-[#6D5CF2] text-white hover:bg-[#5b4be0] disabled:opacity-50 transition-colors inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  <span>Parse &amp; Validate</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {activeTab === 'template' && (
            <div className="space-y-5">
              {/* Template Configurator Toolbar */}
              <div className="p-4 rounded-2xl bg-[#F6F7FC] dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                      Configure Member Import Template
                    </h3>
                    <p className="text-xs text-[#666A86] dark:text-[#A9ACC8] mt-0.5 tabular-nums">
                      {generatedTemplate.headers.length} columns ·{' '}
                      {generatedTemplate.includeSamples
                        ? `${generatedTemplate.rowCount} validated sample rows included`
                        : 'Header row only'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleDownloadConfiguredTemplate()}
                      className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold bg-[#6D5CF2] text-white hover:bg-[#5b4be0] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" />
                      <span>Download {templateFormat.toUpperCase()}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleCopyTemplate()}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-[#14142E] text-[#1D1B3A] dark:text-[#F2F2FA] border border-[#E9EBF5] dark:border-[#2D2D55] hover:border-[#6D5CF2] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#6D5CF2] shrink-0" />
                      <span>Copy Template</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleLoadIntoPasteEditor()}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold bg-white dark:bg-[#14142E] text-[#6D5CF2] dark:text-[#9D90FF] border border-[#E9EBF5] dark:border-[#2D2D55] hover:bg-[#EFEDFF]/60 dark:hover:bg-[#2A2A55] transition-colors inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5 shrink-0" />
                      <span>Open in Paste Editor</span>
                    </button>
                  </div>
                </div>

                {/* Segmented Options */}
                <div className="flex flex-wrap items-center gap-3 pt-3 border-t border-[#E9EBF5] dark:border-[#2D2D55]">
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
                    <button
                      type="button"
                      onClick={() => setTemplateVariant('full')}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        templateVariant === 'full'
                          ? 'bg-[#6D5CF2] text-white'
                          : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                      }`}
                    >
                      Full Schema ({allSchemaColumns.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setTemplateVariant('essential')}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        templateVariant === 'essential'
                          ? 'bg-[#6D5CF2] text-white'
                          : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                      }`}
                    >
                      Quick Start ({essentialColumnsCount})
                    </button>
                  </div>

                  <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
                    <button
                      type="button"
                      onClick={() => setTemplateIncludeSamples(true)}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        templateIncludeSamples
                          ? 'bg-[#6D5CF2] text-white'
                          : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                      }`}
                    >
                      With Sample Rows
                    </button>
                    <button
                      type="button"
                      onClick={() => setTemplateIncludeSamples(false)}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        !templateIncludeSamples
                          ? 'bg-[#6D5CF2] text-white'
                          : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                      }`}
                    >
                      Blank Headers Only
                    </button>
                  </div>

                  <div className="flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55]">
                    <button
                      type="button"
                      onClick={() => setTemplateFormat('csv')}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        templateFormat === 'csv'
                          ? 'bg-[#6D5CF2] text-white'
                          : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                      }`}
                    >
                      CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => setTemplateFormat('tsv')}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        templateFormat === 'tsv'
                          ? 'bg-[#6D5CF2] text-white'
                          : 'text-[#666A86] dark:text-[#A9ACC8] hover:text-[#1D1B3A] dark:hover:text-white'
                      }`}
                    >
                      TSV
                    </button>
                  </div>
                </div>

                {/* Output File Preview */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-[#666A86] dark:text-[#A9ACC8]">
                    <span className="font-semibold">Template Preview</span>
                    <span className="font-mono truncate max-w-xs">{generatedTemplate.filename}</span>
                  </div>
                  <pre className="p-3 rounded-xl bg-white dark:bg-[#14142E] border border-[#E9EBF5] dark:border-[#2D2D55] text-[11px] font-mono text-[#1D1B3A] dark:text-[#E2E4F3] overflow-x-auto max-h-36 whitespace-pre">
                    {generatedTemplate.rawText}
                  </pre>
                </div>
              </div>

              {/* Column Reference & Format Rules */}
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="flex items-center gap-1 p-1 rounded-xl bg-slate-100 dark:bg-[#1D1D3D] self-start">
                    <button
                      type="button"
                      onClick={() => setColumnFilter('all')}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        columnFilter === 'all'
                          ? 'bg-white dark:bg-[#14142E] text-[#6D5CF2] shadow-xs'
                          : 'text-[#666A86] dark:text-[#A9ACC8]'
                      }`}
                    >
                      All Columns ({allSchemaColumns.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => setColumnFilter('required')}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        columnFilter === 'required'
                          ? 'bg-white dark:bg-[#14142E] text-[#6D5CF2] shadow-xs'
                          : 'text-[#666A86] dark:text-[#A9ACC8]'
                      }`}
                    >
                      Required ({requiredColumnsCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setColumnFilter('essential')}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap tabular-nums ${
                        columnFilter === 'essential'
                          ? 'bg-white dark:bg-[#14142E] text-[#6D5CF2] shadow-xs'
                          : 'text-[#666A86] dark:text-[#A9ACC8]'
                      }`}
                    >
                      Quick Start ({essentialColumnsCount})
                    </button>
                  </div>

                  <div className="relative w-full sm:w-64">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#666A86] dark:text-[#A9ACC8] pointer-events-none" />
                    <input
                      type="text"
                      value={columnSearch}
                      onChange={(e) => setColumnSearch(e.target.value)}
                      placeholder="Filter column names or formats..."
                      className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-xs rounded-xl bg-slate-50 dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55] text-[#1D1B3A] dark:text-[#F2F2FA] placeholder-[#666A86] dark:placeholder-[#A9ACC8] outline-none focus:ring-2 focus:ring-[#6D5CF2]"
                    />
                  </div>
                </div>

                <div className="border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl overflow-hidden">
                  <div className="overflow-x-auto max-h-72">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-slate-100 dark:bg-[#1D1D3D] border-b border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8] font-bold">
                        <tr>
                          <th className="py-2.5 px-3 whitespace-nowrap">CSV Column Header</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Requirement</th>
                          <th className="py-2.5 px-3">Accepted Format &amp; Values</th>
                          <th className="py-2.5 px-3 whitespace-nowrap">Example</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                        {filteredSchemaColumns.length === 0 ? (
                          <tr>
                            <td colSpan={4} className="py-6 px-3 text-center text-xs text-[#666A86] dark:text-[#A9ACC8]">
                              No columns match &ldquo;{columnSearch}&rdquo;.
                            </td>
                          </tr>
                        ) : (
                          filteredSchemaColumns.map((col) => (
                            <tr
                              key={col.header}
                              className="hover:bg-slate-50/70 dark:hover:bg-white/[0.02] transition-colors"
                            >
                              <td className="py-2 px-3 font-mono font-semibold text-[#1D1B3A] dark:text-[#F2F2FA] whitespace-nowrap">
                                {col.header}
                              </td>
                              <td className="py-2 px-3 whitespace-nowrap">
                                {col.required ? (
                                  <span className="font-bold text-rose-600 dark:text-rose-400">
                                    Required
                                  </span>
                                ) : (
                                  <span className="text-[#666A86] dark:text-[#A9ACC8]">
                                    Optional
                                  </span>
                                )}
                              </td>
                              <td className="py-2 px-3 text-[#666A86] dark:text-[#A9ACC8]">
                                {col.formatHint}
                              </td>
                              <td className="py-2 px-3 font-mono text-[11px] text-[#6D5CF2] dark:text-[#9D90FF] whitespace-nowrap">
                                {col.example || '—'}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'preview' && (
            <div className="space-y-4">
              {/* Validation Summary Bar */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 tabular-nums">
                <div className="bg-slate-50 dark:bg-[#1D1D3D] p-3 rounded-2xl border border-[#E9EBF5] dark:border-[#2D2D55]">
                  <span className="text-[11px] font-bold text-[#666A86] dark:text-[#A9ACC8]">
                    Total Rows
                  </span>
                  <div className="text-xl font-extrabold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    {summary?.total ?? parsedRows.length}
                  </div>
                </div>

                <div className="bg-emerald-50/70 dark:bg-emerald-950/30 p-3 rounded-2xl border border-emerald-200 dark:border-emerald-800">
                  <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" />
                    New Inserts
                  </span>
                  <div className="text-xl font-extrabold text-emerald-700 dark:text-emerald-400">
                    {summary?.newInserts ?? insertRows.length}
                  </div>
                </div>

                <div className="bg-indigo-50/70 dark:bg-indigo-950/30 p-3 rounded-2xl border border-indigo-200 dark:border-indigo-800">
                  <span className="text-[11px] font-bold text-indigo-700 dark:text-indigo-400 flex items-center gap-1">
                    <RefreshCw className="w-3 h-3" />
                    Updates
                  </span>
                  <div className="text-xl font-extrabold text-indigo-700 dark:text-indigo-400">
                    {summary?.updates ?? updateRows.length}
                  </div>
                </div>

                <div className="bg-amber-50/70 dark:bg-amber-950/30 p-3 rounded-2xl border border-amber-200 dark:border-amber-800">
                  <span className="text-[11px] font-bold text-amber-700 dark:text-amber-400 flex items-center gap-1">
                    <RefreshCw className="w-3 h-3" />
                    Skipped Dups
                  </span>
                  <div className="text-xl font-extrabold text-amber-700 dark:text-amber-400">
                    {summary?.skipped ?? skippedRows.length}
                  </div>
                </div>

                <div className="bg-rose-50/70 dark:bg-rose-950/30 p-3 rounded-2xl border border-rose-200 dark:border-rose-800">
                  <span className="text-[11px] font-bold text-rose-700 dark:text-rose-400 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" />
                    Errors
                  </span>
                  <div className="text-xl font-extrabold text-rose-700 dark:text-rose-400">
                    {summary?.invalid ?? errorRows.length}
                  </div>
                </div>
              </div>

              {/* Duplicate Handling & Server Dry-Run Controls */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 rounded-2xl bg-[#F6F7FC] dark:bg-[#1D1D3D] border border-[#E9EBF5] dark:border-[#2D2D55]">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                    Duplicate Handling:
                  </span>
                  {(
                    [
                      { id: 'skip', label: 'Skip Existing' },
                      { id: 'update', label: 'Update Existing' },
                      { id: 'error', label: 'Treat as Errors' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleDuplicateModeChange(opt.id)}
                      className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold transition-colors cursor-pointer whitespace-nowrap ${
                        duplicateMode === opt.id
                          ? 'bg-[#6D5CF2] text-white shadow-xs'
                          : 'bg-white dark:bg-[#14142E] text-[#666A86] dark:text-[#A9ACC8] border border-[#E9EBF5] dark:border-[#2D2D55] hover:border-[#6D5CF2]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold ${
                      validationSource === 'server'
                        ? 'bg-emerald-100/80 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-200/70 dark:bg-white/10 text-[#666A86] dark:text-[#A9ACC8]'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {isVerifyingServer
                      ? 'Checking Server DB...'
                      : validationSource === 'server'
                      ? 'Server DB Verified'
                      : 'Client Pre-Validated'}
                  </span>

                  {onValidateRemote && (
                    <button
                      type="button"
                      disabled={isVerifyingServer || rawInputRows.length === 0}
                      onClick={() => void runValidation(rawInputRows, duplicateMode, false)}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-bold bg-white dark:bg-[#14142E] text-[#6D5CF2] border border-[#E9EBF5] dark:border-[#2D2D55] hover:bg-[#EFEDFF]/50 transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    >
                      Re-Verify DB
                    </button>
                  )}

                  {errorRows.length > 0 && (
                    <button
                      type="button"
                      onClick={handleDownloadErrorReport}
                      className="min-h-[32px] inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold bg-rose-600 text-white hover:bg-rose-700 transition-colors cursor-pointer whitespace-nowrap tabular-nums"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Export Errors CSV ({errorRows.length})</span>
                    </button>
                  )}
                </div>
              </div>

              {/* License Seat Limit Warning */}
              {licenseStatus && licenseStatus.seatsLimit > 0 && (
                <div
                  className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 tabular-nums ${
                    seatLimitBlocked
                      ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300'
                      : 'bg-slate-50 dark:bg-white/[0.02] border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8]'
                  }`}
                >
                  <span>
                    License Seat Quota: <b>{licenseStatus.seatsUsed}</b> used / <b>{licenseStatus.seatsLimit}</b> max
                    {summary ? ` (+${summary.newInserts} new inserts, ${summary.updates} updates require 0 extra seats)` : ''}
                  </span>
                  {seatLimitBlocked && (
                    <span className="font-bold">
                      Exceeds limit by {(licenseStatus.seatsUsed + (summary?.newInserts || 0)) - licenseStatus.seatsLimit} seat(s)
                    </span>
                  )}
                </div>
              )}

              {/* Filter Row */}
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-1.5 flex-wrap tabular-nums">
                  <Filter className="w-3.5 h-3.5 text-[#666A86] dark:text-[#A9ACC8]" />
                  <span className="text-xs font-bold text-[#666A86] dark:text-[#A9ACC8]">Filter:</span>

                  <button
                    type="button"
                    onClick={() => setFilterMode('all')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      filterMode === 'all'
                        ? 'bg-[#6D5CF2] text-white'
                        : 'bg-slate-100 dark:bg-[#1D1D3D] text-[#666A86] dark:text-[#A9ACC8]'
                    }`}
                  >
                    All ({parsedRows.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('actionable')}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                      filterMode === 'actionable'
                        ? 'bg-emerald-600 text-white'
                        : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    To Import ({actionableRows.length})
                  </button>
                  {updateRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilterMode('updates')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        filterMode === 'updates'
                          ? 'bg-indigo-600 text-white'
                          : 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-400'
                      }`}
                    >
                      Updates ({updateRows.length})
                    </button>
                  )}
                  {skippedRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilterMode('skipped')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        filterMode === 'skipped'
                          ? 'bg-amber-600 text-white'
                          : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      Skipped ({skippedRows.length})
                    </button>
                  )}
                  {errorRows.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFilterMode('errors')}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold cursor-pointer whitespace-nowrap ${
                        filterMode === 'errors'
                          ? 'bg-rose-600 text-white'
                          : 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-400'
                      }`}
                    >
                      Errors ({errorRows.length})
                    </button>
                  )}
                </div>

                {fileName && (
                  <span className="text-xs font-mono text-[#666A86] dark:text-[#A9ACC8] truncate max-w-xs">
                    File: {fileName}
                  </span>
                )}
              </div>

              {/* Data Preview Table */}
              <div className="border border-[#E9EBF5] dark:border-[#2D2D55] rounded-2xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto max-h-[360px]">
                  <table className="w-full text-left text-xs whitespace-nowrap">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-[#1D1D3D] border-b border-[#E9EBF5] dark:border-[#2D2D55] text-[#666A86] dark:text-[#A9ACC8] z-10 font-bold">
                      <tr>
                        <th className="p-2.5 w-12 text-center">Row</th>
                        <th className="p-2.5 w-24">Action</th>
                        <th className="p-2.5">FIRST NAME</th>
                        <th className="p-2.5">MIDDLE NAME</th>
                        <th className="p-2.5">LASTNAME</th>
                        <th className="p-2.5">PHONE NUMBER</th>
                        <th className="p-2.5">EMAIL</th>
                        <th className="p-2.5">STATUS</th>
                        <th className="p-2.5">ID</th>
                        <th className="p-2.5">DEPARTMENT</th>
                        <th className="p-2.5">HOME CELL GROUP</th>
                        <th className="p-2.5">DATE OF BIRTH</th>
                        <th className="p-2.5">MARITAL STATUS</th>
                        <th className="p-2.5">Validation Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E9EBF5] dark:divide-[#2D2D55]">
                      {displayedRows.map((row) => (
                        <tr
                          key={row.rowIndex}
                          className={`${
                            row.action === 'error'
                              ? 'bg-rose-50/40 dark:bg-rose-950/20'
                              : row.action === 'skip'
                              ? 'bg-amber-50/30 dark:bg-amber-950/15'
                              : row.action === 'update'
                              ? 'bg-indigo-50/30 dark:bg-indigo-950/15'
                              : 'hover:bg-slate-50 dark:hover:bg-white/5'
                          } transition-colors`}
                        >
                          <td className="p-2.5 text-center font-mono text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                            {row.rowIndex}
                          </td>
                          <td className="p-2.5">
                            {row.action === 'insert' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-400">
                                <Check className="w-3 h-3" />
                                Insert
                              </span>
                            )}
                            {row.action === 'update' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-400">
                                <RefreshCw className="w-3 h-3" />
                                Update
                              </span>
                            )}
                            {row.action === 'skip' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400">
                                Skip
                              </span>
                            )}
                            {row.action === 'error' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-extrabold bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-400">
                                <AlertTriangle className="w-3 h-3" />
                                Error
                              </span>
                            )}
                          </td>
                          <td className="p-2.5 font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                            {row.data.firstName || <span className="text-rose-500 italic">Missing</span>}
                          </td>
                          <td className="p-2.5 text-[#666A86] dark:text-[#A9ACC8]">
                            {row.data.middleName || '-'}
                          </td>
                          <td className="p-2.5 font-bold text-[#1D1B3A] dark:text-[#F2F2FA]">
                            {row.data.lastName || <span className="text-rose-500 italic">Missing</span>}
                          </td>
                          <td className="p-2.5 font-mono text-[#1D1B3A] dark:text-[#F2F2FA] tabular-nums">
                            {row.data.phoneE164 || <span className="text-rose-500 italic">Missing</span>}
                          </td>
                          <td className="p-2.5 text-[#666A86] dark:text-[#A9ACC8]">
                            {row.data.email || '-'}
                          </td>
                          <td className="p-2.5 text-[#666A86] dark:text-[#A9ACC8]">
                            {row.data.status || 'member'}
                          </td>
                          <td className="p-2.5 font-mono text-[#6D5CF2]">
                            {row.data.memberId || '-'}
                          </td>
                          <td className="p-2.5 text-[#666A86] dark:text-[#A9ACC8]">
                            {row.data.department || '-'}
                          </td>
                          <td className="p-2.5 text-[#666A86] dark:text-[#A9ACC8]">
                            {row.data.homeCellGroup || '-'}
                          </td>
                          <td className="p-2.5 font-mono text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
                            {row.data.dateOfBirth || '-'}
                          </td>
                          <td className="p-2.5 text-[#666A86] dark:text-[#A9ACC8]">
                            {row.data.maritalStatus || 'Single'}
                          </td>
                          <td className="p-2.5 max-w-md whitespace-normal">
                            {row.errors.length > 0 && (
                              <div className="text-rose-600 dark:text-rose-400 font-semibold text-[11px]">
                                {row.errors.join('; ')}
                              </div>
                            )}
                            {row.warnings.length > 0 && (
                              <div className="text-amber-600 dark:text-amber-400 text-[10px]">
                                {row.warnings.join('; ')}
                              </div>
                            )}
                            {row.errors.length === 0 && row.warnings.length === 0 && (
                              <span className="text-slate-400 text-[10px]">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-[#E9EBF5] dark:border-[#2D2D55] bg-slate-50/50 dark:bg-white/[0.02] flex items-center justify-between gap-2 shrink-0 flex-wrap">
          <div className="text-xs text-[#666A86] dark:text-[#A9ACC8] tabular-nums">
            {parsedRows.length > 0 ? (
              <span>
                Ready to process <b className="text-emerald-600 dark:text-emerald-400">{insertRows.length}</b> new
                {updateRows.length > 0 && (
                  <>
                    {' '}
                    + <b className="text-indigo-600 dark:text-indigo-400">{updateRows.length}</b> updates
                  </>
                )}
                .
                {skippedRows.length > 0 && (
                  <span className="text-amber-600 dark:text-amber-400 ml-1">
                    ({skippedRows.length} duplicate rows skipped)
                  </span>
                )}
                {errorRows.length > 0 && (
                  <span className="text-rose-500 ml-1">
                    ({errorRows.length} invalid rows excluded)
                  </span>
                )}
                <span className="block text-[11px] text-[#8F93AF] dark:text-[#7A7E9F] mt-0.5">
                  Imported members with a phone number or email automatically receive Member Portal credentials with a temporary generic password they can change.
                </span>
              </span>
            ) : (
              <span>Upload, paste, or customize an import template to get started.</span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-4 py-2 rounded-xl text-xs font-bold text-[#666A86] dark:text-[#A9ACC8] hover:bg-slate-200/50 dark:hover:bg-white/5 transition-colors cursor-pointer"
            >
              Cancel
            </button>

            {parsedRows.length > 0 && (
              <button
                type="button"
                onClick={handleFinalImport}
                disabled={actionableRows.length === 0 || isSubmitting || seatLimitBlocked}
                className="min-h-[38px] px-5 py-2 rounded-xl text-xs font-bold bg-[#6D5CF2] text-white hover:bg-[#5b4be0] disabled:opacity-50 shadow-sm transition-colors flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                {isSubmitting ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>
                  {actionableRows.length > 0
                    ? `Import ${actionableRows.length} Member${actionableRows.length === 1 ? '' : 's'}`
                    : 'No Importable Rows'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
