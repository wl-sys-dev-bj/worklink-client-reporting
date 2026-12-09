import React, { useEffect, useMemo, useState } from 'react';
import { Download, Eye, EyeOff, FileDown, FileSpreadsheet, FileText, Search } from 'lucide-react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { auth } from '../lib/firebase';
import {
  calculateClientBalances,
  formatPaisaToNpr,
  maskPassportNumber,
  sanitizeDisplayFilename,
  type PaymentStatus,
  type UserRole,
} from '../lib/domain';
import {
  fetchClientDocuments,
  fetchClientPayments,
  writeAuditLog,
  type ClientDocumentRecord,
  type ClientRecord,
  type EmployeeInviteRecord,
  type PaymentRecord,
} from '../lib/firestoreApi';
import {
  buildBatchClientsBundlePdfBytes,
  buildClientBundlePdfBytes,
  triggerPdfDownload,
} from '../lib/pdfBundleExport';

function sanitizeCsvCell(val: string | number): string {
  const s = String(val ?? '');
  // Guard against spreadsheet formula injection (=, +, -, @, tab, CR)
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const csvLines = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((r) => r.map(sanitizeCsvCell).join(',')),
  ];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function downloadPdf(title: string, filename: string, headers: string[], rows: (string | number)[][]) {
  const doc = new jsPDF({ orientation: 'landscape' });
  doc.setFontSize(13);
  doc.text('WORK LINK INTERNATIONAL PVT. LTD.', 14, 15);
  doc.setFontSize(10);
  doc.text(`${title} — Generated ${new Date().toISOString().slice(0, 10)}`, 14, 22);
  autoTable(doc, {
    startY: 28,
    head: [headers],
    body: rows.map((r) => r.map((v) => String(v ?? ''))),
    styles: { fontSize: 7.5, cellPadding: 2 },
    headStyles: { fillColor: [15, 23, 42] },
  });
  doc.save(filename);
}

interface ClientDetailBundle {
  documents: ClientDocumentRecord[];
  payments: PaymentRecord[];
}

export function ReportsView({
  role,
  clients,
  invites,
  onToast,
}: {
  role: UserRole;
  clients: ClientRecord[];
  invites: EmployeeInviteRecord[];
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const [activeReport, setActiveReport] = useState<
    'employee_summary' | 'date_summary' | 'client_details' | 'payment_history' | 'missing_docs'
  >('employee_summary');

  const [paymentRows, setPaymentRows] = useState<
    Array<PaymentRecord & { clientName: string; employeeId: string; employeeName: string }>
  >([]);
  const [loadingPayments, setLoadingPayments] = useState(false);

  // Client Details by Employee Report state
  const [empFilter, setEmpFilter] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [payStatusFilter, setPayStatusFilter] = useState<'all' | PaymentStatus>('all');
  const [docStatusFilter, setDocStatusFilter] = useState<'all' | 'complete' | 'incomplete'>('all');
  const [detailSearch, setDetailSearch] = useState('');
  const [revealPassportsInReport, setRevealPassportsInReport] = useState(false);

  const [clientBundles, setClientBundles] = useState<Record<string, ClientDetailBundle>>({});
  const [loadingClientBundles, setLoadingClientBundles] = useState(false);
  const [exportingDocsClientId, setExportingDocsClientId] = useState<string | null>(null);
  const [batchExportingProgress, setBatchExportingProgress] = useState<string | null>(null);

  useEffect(() => {
    if (activeReport !== 'payment_history') return;
    let mounted = true;
    async function load() {
      setLoadingPayments(true);
      try {
        const subset = clients.slice(0, 60);
        const results = await Promise.all(
          subset.map(async (c) => {
            const pays = await fetchClientPayments(c.id, role);
            return pays.map((p) => ({
              ...p,
              clientName: c.clientName,
              employeeId: c.employeeId,
              employeeName: c.employeeName,
            }));
          }),
        );
        if (mounted) {
          setPaymentRows(results.flat().sort((a, b) => b.paymentDate.localeCompare(a.paymentDate)));
        }
      } finally {
        if (mounted) setLoadingPayments(false);
      }
    }
    void load();
    return () => {
      mounted = false;
    };
  }, [activeReport, clients, role]);

  const employeeOptions = useMemo(() => {
    const map = new Map<string, { value: string; employeeId: string; employeeName: string }>();
    for (const inv of invites) {
      map.set(inv.employeeId, {
        value: inv.employeeId,
        employeeId: inv.employeeId,
        employeeName: inv.employeeName,
      });
    }
    for (const c of clients) {
      if (!map.has(c.employeeId)) {
        map.set(c.employeeId, {
          value: c.employeeId,
          employeeId: c.employeeId,
          employeeName: c.employeeName,
        });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.employeeId.localeCompare(b.employeeId));
  }, [invites, clients]);

  const filteredDetailClients = useMemo(() => {
    const q = detailSearch.trim().toLowerCase();
    return clients.filter((c) => {
      if (empFilter !== 'all' && c.employeeId !== empFilter && c.employeeUid !== empFilter) {
        return false;
      }
      if (dateFrom && c.fileDate < dateFrom) return false;
      if (dateTo && c.fileDate > dateTo) return false;
      const bal = calculateClientBalances(
        c.totalCollectionPaisa,
        c.confirmedPaidPaisa,
        c.approvedAdjustmentPaisa,
      );
      if (payStatusFilter !== 'all' && bal.paymentStatus !== payStatusFilter) return false;
      if (docStatusFilter !== 'all' && c.documentStatus !== docStatusFilter) return false;
      if (q) {
        const hay = `${c.clientName} ${c.passportNumber} ${c.phoneNumber} ${c.email || ''} ${c.employeeId} ${c.employeeName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [clients, empFilter, dateFrom, dateTo, payStatusFilter, docStatusFilter, detailSearch]);

  useEffect(() => {
    if (activeReport !== 'client_details') return;
    const missing = filteredDetailClients
      .slice(0, 80)
      .filter((c) => !clientBundles[c.id]);
    if (missing.length === 0) return;

    let mounted = true;
    async function loadBundles() {
      setLoadingClientBundles(true);
      try {
        const loaded = await Promise.all(
          missing.map(async (c) => {
            const [documents, payments] = await Promise.all([
              fetchClientDocuments(c.id, role),
              fetchClientPayments(c.id, role),
            ]);
            return [c.id, { documents, payments }] as const;
          }),
        );
        if (!mounted) return;
        setClientBundles((prev) => {
          const next = { ...prev };
          for (const [cid, bundle] of loaded) {
            next[cid] = bundle;
          }
          return next;
        });
      } catch {
        // Individual permission/network errors handled softly while preserving loaded rows
      } finally {
        if (mounted) setLoadingClientBundles(false);
      }
    }
    void loadBundles();
    return () => {
      mounted = false;
    };
  }, [activeReport, filteredDetailClients, clientBundles, role]);

  const employeeSummaryRows = useMemo(() => {
    const map = new Map<
      string,
      {
        employeeId: string;
        employeeName: string;
        files: number;
        totalPaisa: number;
        paidPaisa: number;
        pendingPaisa: number;
      }
    >();

    for (const inv of invites) {
      map.set(inv.employeeId, {
        employeeId: inv.employeeId,
        employeeName: inv.employeeName,
        files: 0,
        totalPaisa: 0,
        paidPaisa: 0,
        pendingPaisa: 0,
      });
    }

    for (const c of clients) {
      const existing = map.get(c.employeeId) || {
        employeeId: c.employeeId,
        employeeName: c.employeeName,
        files: 0,
        totalPaisa: 0,
        paidPaisa: 0,
        pendingPaisa: 0,
      };
      const bal = calculateClientBalances(
        c.totalCollectionPaisa,
        c.confirmedPaidPaisa,
        c.approvedAdjustmentPaisa,
      );
      existing.files += 1;
      existing.totalPaisa += bal.totalCollectionPaisa;
      existing.paidPaisa += bal.netPaidPaisa;
      existing.pendingPaisa += bal.pendingPaisa;
      map.set(c.employeeId, existing);
    }

    return Array.from(map.values()).sort((a, b) => a.employeeId.localeCompare(b.employeeId));
  }, [clients, invites]);

  const dateSummaryRows = useMemo(() => {
    const map = new Map<
      string,
      { date: string; files: number; totalPaisa: number; paidPaisa: number; pendingPaisa: number }
    >();
    for (const c of clients) {
      const entry = map.get(c.fileDate) || {
        date: c.fileDate,
        files: 0,
        totalPaisa: 0,
        paidPaisa: 0,
        pendingPaisa: 0,
      };
      const bal = calculateClientBalances(
        c.totalCollectionPaisa,
        c.confirmedPaidPaisa,
        c.approvedAdjustmentPaisa,
      );
      entry.files += 1;
      entry.totalPaisa += bal.totalCollectionPaisa;
      entry.paidPaisa += bal.netPaidPaisa;
      entry.pendingPaisa += bal.pendingPaisa;
      map.set(c.fileDate, entry);
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [clients]);

  const missingDocRows = useMemo(() => {
    return clients.filter((c) => c.documentStatus !== 'complete');
  }, [clients]);

  const detailTotals = useMemo(() => {
    let totalPaisa = 0;
    let paidPaisa = 0;
    let pendingPaisa = 0;
    for (const c of filteredDetailClients) {
      const bal = calculateClientBalances(
        c.totalCollectionPaisa,
        c.confirmedPaidPaisa,
        c.approvedAdjustmentPaisa,
      );
      totalPaisa += bal.totalCollectionPaisa;
      paidPaisa += bal.netPaidPaisa;
      pendingPaisa += bal.pendingPaisa;
    }
    return { totalPaisa, paidPaisa, pendingPaisa };
  }, [filteredDetailClients]);

  const formatPaymentStatus = (status: PaymentStatus) => {
    if (status === 'fully_paid') return 'Fully Paid';
    if (status === 'partially_paid') return 'Partially Paid';
    return 'Unpaid';
  };

  const getSlotSummary = (docs: ClientDocumentRecord[] | undefined) => {
    const list = docs || [];
    const has = (cat: ClientDocumentRecord['category']) => list.some((d) => d.category === cat);
    const otherCount = list.filter((d) => d.category === 'other').length;
    return {
      passport: has('passport') ? 'Yes' : 'No',
      citzFront: has('citizenship_front') ? 'Yes' : 'No',
      citzBack: has('citizenship_back') ? 'Yes' : 'No',
      photo: has('passport_size') ? 'Yes' : 'No',
      otherCount,
    };
  };

  const handleExportSingleClientDocsPdf = async (c: ClientRecord) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      onToast('error', 'Authentication expired. Please sign in again.');
      return;
    }
    setExportingDocsClientId(c.id);
    try {
      const bundle = clientBundles[c.id] || {
        documents: await fetchClientDocuments(c.id, role),
        payments: await fetchClientPayments(c.id, role),
      };
      const { bytes, filename } = await buildClientBundlePdfBytes({
        client: c,
        documents: bundle.documents,
        payments: bundle.payments,
        includeCoverSummary: false,
        pairCitizenshipSides: true,
        includeUnmaskedPassportOnCover: revealPassportsInReport,
        token,
      });
      triggerPdfDownload(bytes, filename);

      await writeAuditLog({
        actorRole: role,
        action: 'DOCUMENT_BUNDLE_EXPORTED_PDF',
        targetType: 'document',
        targetId: c.id,
        summary: `Exported client documents PDF for ${c.clientName} (${bundle.documents.length} files) from Reports`,
      }).catch(() => undefined);

      onToast('success', `Exported ${filename}.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to export client PDF.');
    } finally {
      setExportingDocsClientId(null);
    }
  };

  const handleExportBatchEmployeeDocsPdf = async () => {
    if (filteredDetailClients.length === 0) {
      onToast('error', 'No client files match the current filter.');
      return;
    }
    if (filteredDetailClients.length > 25) {
      onToast(
        'error',
        'Please filter to 25 or fewer client files before combining all documents into one PDF.',
      );
      return;
    }

    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      onToast('error', 'Authentication expired. Please sign in again.');
      return;
    }

    setBatchExportingProgress('Gathering client documents...');
    try {
      const entries = await Promise.all(
        filteredDetailClients.map(async (c) => {
          const existing = clientBundles[c.id];
          if (existing) return { client: c, ...existing };
          const [documents, payments] = await Promise.all([
            fetchClientDocuments(c.id, role),
            fetchClientPayments(c.id, role),
          ]);
          return { client: c, documents, payments };
        }),
      );

      const empObj = employeeOptions.find((e) => e.value === empFilter);
      const labelPrefix = empObj
        ? `${empObj.employeeId}_${empObj.employeeName}`
        : 'worklink_filtered_clients';

      const { bytes, filename } = await buildBatchClientsBundlePdfBytes({
        clients: entries,
        includeUnmaskedPassportOnCover: revealPassportsInReport,
        pairCitizenshipSides: true,
        token,
        labelPrefix: sanitizeDisplayFilename(labelPrefix),
        onProgress: (msg) => setBatchExportingProgress(msg),
      });

      triggerPdfDownload(bytes, filename);

      await writeAuditLog({
        actorRole: role,
        action: 'REPORT_EXPORTED_DOCS_PDF',
        targetType: 'report',
        targetId: empFilter || 'all',
        summary: `Batch exported ${entries.length} client files & documents into one PDF (${filename})`,
      }).catch(() => undefined);

      onToast('success', `Exported combined PDF for ${entries.length} client files.`);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Batch PDF export failed.');
    } finally {
      setBatchExportingProgress(null);
    }
  };

  const handleExport = async (format: 'csv' | 'pdf') => {
    const stamp = new Date().toISOString().slice(0, 10);
    let title = '';
    let headers: string[] = [];
    let rows: (string | number)[][] = [];

    if (activeReport === 'employee_summary') {
      title = 'Employee-Wise Collection Summary';
      headers = [
        'Employee ID',
        'Employee Name',
        'File Count',
        'Total Collection (NPR)',
        'Total Paid (NPR)',
        'Total Pending (NPR)',
      ];
      rows = employeeSummaryRows.map((r) => [
        r.employeeId,
        r.employeeName,
        r.files,
        formatPaisaToNpr(r.totalPaisa),
        formatPaisaToNpr(r.paidPaisa),
        formatPaisaToNpr(r.pendingPaisa),
      ]);
    } else if (activeReport === 'date_summary') {
      title = 'Date-Wise Collection Summary';
      headers = [
        'File Date',
        'File Count',
        'Total Collection (NPR)',
        'Total Paid (NPR)',
        'Total Pending (NPR)',
      ];
      rows = dateSummaryRows.map((r) => [
        r.date,
        r.files,
        formatPaisaToNpr(r.totalPaisa),
        formatPaisaToNpr(r.paidPaisa),
        formatPaisaToNpr(r.pendingPaisa),
      ]);
    } else if (activeReport === 'client_details') {
      const selectedEmp = employeeOptions.find((e) => e.value === empFilter);
      title = selectedEmp
        ? `Client Collection Details — ${selectedEmp.employeeId} (${selectedEmp.employeeName})`
        : 'Client Collection Details — All Employees';

      const exportList = filteredDetailClients;
      const missingIds = exportList.filter((c) => !clientBundles[c.id]);
      const extraBundles: Record<string, ClientDetailBundle> = {};
      if (missingIds.length > 0) {
        const fetched = await Promise.all(
          missingIds.map(async (c) => {
            const [documents, payments] = await Promise.all([
              fetchClientDocuments(c.id, role),
              fetchClientPayments(c.id, role),
            ]);
            return [c.id, { documents, payments }] as const;
          }),
        );
        for (const [cid, b] of fetched) extraBundles[cid] = b;
      }

      if (format === 'csv') {
        headers = [
          'File Date',
          'Employee ID',
          'Employee Name',
          'Client Name',
          revealPassportsInReport ? 'Passport Number' : 'Passport (Masked)',
          'Phone Number',
          'Email',
          'Total Collection (NPR)',
          'Paid Amount (NPR)',
          'Pending Balance (NPR)',
          'Payment Status',
          'Payment References',
          'Required Docs (of 4)',
          'Passport Doc',
          'Citizenship Front',
          'Citizenship Back',
          'Passport Photo',
          'Other Docs',
        ];
        rows = exportList.map((c) => {
          const bal = calculateClientBalances(
            c.totalCollectionPaisa,
            c.confirmedPaidPaisa,
            c.approvedAdjustmentPaisa,
          );
          const bundle = clientBundles[c.id] || extraBundles[c.id];
          const slots = getSlotSummary(bundle?.documents);
          const refs =
            bundle?.payments
              ?.map((p) =>
                p.accountHolderName
                  ? `${p.referenceCode} (${p.accountHolderName})`
                  : p.referenceCode,
              )
              .join('; ') || 'None';
          return [
            c.fileDate,
            c.employeeId,
            c.employeeName,
            c.clientName,
            revealPassportsInReport ? c.passportNumber : maskPassportNumber(c.passportNumber),
            c.phoneNumber,
            c.email || '—',
            formatPaisaToNpr(bal.totalCollectionPaisa),
            formatPaisaToNpr(bal.netPaidPaisa),
            formatPaisaToNpr(bal.pendingPaisa),
            formatPaymentStatus(bal.paymentStatus),
            refs,
            `${c.requiredDocsCount}/4`,
            slots.passport,
            slots.citzFront,
            slots.citzBack,
            slots.photo,
            slots.otherCount,
          ];
        });
      } else {
        headers = [
          'Date',
          'Employee',
          'Client Name',
          revealPassportsInReport ? 'Passport' : 'Passport (Masked)',
          'Phone / Email',
          'Total (NPR)',
          'Paid (NPR)',
          'Pending (NPR)',
          'Docs',
          'Payment Refs',
        ];
        rows = exportList.map((c) => {
          const bal = calculateClientBalances(
            c.totalCollectionPaisa,
            c.confirmedPaidPaisa,
            c.approvedAdjustmentPaisa,
          );
          const bundle = clientBundles[c.id] || extraBundles[c.id];
          const slots = getSlotSummary(bundle?.documents);
          const refs =
            bundle?.payments?.map((p) => p.referenceCode).join(', ') || '—';
          const docStr = `${c.requiredDocsCount}/4 (P:${slots.passport[0]} CF:${slots.citzFront[0]} CB:${slots.citzBack[0]} Ph:${slots.photo[0]})`;
          return [
            c.fileDate,
            `${c.employeeId} ${c.employeeName}`,
            c.clientName,
            revealPassportsInReport ? c.passportNumber : maskPassportNumber(c.passportNumber),
            c.email ? `${c.phoneNumber} / ${c.email}` : c.phoneNumber,
            formatPaisaToNpr(bal.totalCollectionPaisa, false),
            formatPaisaToNpr(bal.netPaidPaisa, false),
            formatPaisaToNpr(bal.pendingPaisa, false),
            docStr,
            refs,
          ];
        });
      }
    } else if (activeReport === 'payment_history') {
      title = 'Client Payment History with Reference Codes';
      headers = [
        'Payment Date',
        'Reference Code',
        'Client Name',
        'Employee',
        'Method',
        'Account Holder',
        'Amount (NPR)',
      ];
      rows = paymentRows.map((p) => [
        p.paymentDate,
        p.referenceCode,
        p.clientName,
        `${p.employeeId} - ${p.employeeName}`,
        p.paymentMethod,
        p.accountHolderName || '—',
        formatPaisaToNpr(p.amountPaisa),
      ]);
    } else {
      title = 'Missing / Incomplete Document Report';
      headers = [
        'File Date',
        'Client Name',
        'Passport (Masked)',
        'Employee',
        'Required Slots Uploaded',
      ];
      rows = missingDocRows.map((c) => [
        c.fileDate,
        c.clientName,
        maskPassportNumber(c.passportNumber),
        `${c.employeeId} - ${c.employeeName}`,
        `${c.requiredDocsCount}/4`,
      ]);
    }

    if (format === 'csv') {
      downloadCsv(`worklink_${activeReport}_${stamp}.csv`, headers, rows);
    } else {
      downloadPdf(title, `worklink_${activeReport}_${stamp}.pdf`, headers, rows);
    }

    await writeAuditLog({
      actorRole: role,
      action: `REPORT_EXPORTED_${format.toUpperCase()}`,
      targetType: 'report',
      targetId: activeReport,
      summary: `Exported ${title} (${format.toUpperCase()})`,
    }).catch(() => undefined);

    onToast('success', `Exported ${title} (${format.toUpperCase()}).`);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Financial &amp; Compliance Reports</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Role-scoped reports in NPR. Exports sanitize spreadsheet formulas and protect passport
            privacy by default.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => void handleExport('pdf')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
          >
            <Download className="w-4 h-4" />
            Export PDF
          </button>
        </div>
      </div>

      {/* Report Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        {(
          [
            ['employee_summary', 'Employee-Wise Summary'],
            ['date_summary', 'Date-Wise Summary'],
            ['client_details', 'Client Collection Details'],
            ['payment_history', 'Payment History & Refs'],
            ['missing_docs', 'Missing Documents'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setActiveReport(key)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
              activeReport === key
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Filters & Batch Document Export Bar for Client Collection Details */}
      {activeReport === 'client_details' && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <select
              value={empFilter}
              onChange={(e) => setEmpFilter(e.target.value)}
              aria-label="Filter by Employee"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="all">All Employees ({employeeOptions.length})</option>
              {employeeOptions.map((emp) => (
                <option key={emp.value} value={emp.value}>
                  {emp.employeeId} · {emp.employeeName}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={detailSearch}
                onChange={(e) => setDetailSearch(e.target.value)}
                placeholder="Search client, passport, phone..."
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>

            <select
              value={payStatusFilter}
              onChange={(e) => setPayStatusFilter(e.target.value as 'all' | PaymentStatus)}
              aria-label="Filter by Payment Status"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Payment Statuses</option>
              <option value="unpaid">Unpaid</option>
              <option value="partially_paid">Partially Paid</option>
              <option value="fully_paid">Fully Paid</option>
            </select>

            <select
              value={docStatusFilter}
              onChange={(e) => setDocStatusFilter(e.target.value as 'all' | 'complete' | 'incomplete')}
              aria-label="Filter by Document Status"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="all">All Document Statuses</option>
              <option value="complete">Complete (4/4)</option>
              <option value="incomplete">Incomplete</option>
            </select>

            <div className="flex items-center gap-2">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                aria-label="From date"
                className="w-full px-2 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
              />
              <span className="text-xs text-slate-400">–</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                aria-label="To date"
                className="w-full px-2 py-2 text-xs font-mono-tabular border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-600">
              <span>
                Files:{' '}
                <strong className="font-mono-tabular text-slate-900">
                  {filteredDetailClients.length}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                Total:{' '}
                <strong className="font-mono-tabular text-slate-900">
                  {formatPaisaToNpr(detailTotals.totalPaisa)}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                Paid:{' '}
                <strong className="font-mono-tabular text-emerald-700">
                  {formatPaisaToNpr(detailTotals.paidPaisa)}
                </strong>
              </span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span>
                Pending:{' '}
                <strong className="font-mono-tabular text-amber-700">
                  {formatPaisaToNpr(detailTotals.pendingPaisa)}
                </strong>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setRevealPassportsInReport((v) => !v)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
              >
                {revealPassportsInReport ? (
                  <>
                    <EyeOff className="w-3.5 h-3.5" />
                    Mask Passports
                  </>
                ) : (
                  <>
                    <Eye className="w-3.5 h-3.5" />
                    Include Full Passports
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={Boolean(batchExportingProgress) || filteredDetailClients.length === 0}
                onClick={() => void handleExportBatchEmployeeDocsPdf()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5" />
                {batchExportingProgress
                  ? batchExportingProgress
                  : `Export All Docs Bundle PDF (${Math.min(filteredDetailClients.length, 25)})`}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {activeReport === 'employee_summary' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Employee ID</th>
                  <th className="py-3 px-4">Employee Name</th>
                  <th className="py-3 px-4 text-right">Files</th>
                  <th className="py-3 px-4 text-right">Total Collection</th>
                  <th className="py-3 px-4 text-right">Total Paid</th>
                  <th className="py-3 px-4 text-right">Total Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {employeeSummaryRows.map((row) => (
                  <tr key={row.employeeId}>
                    <td className="py-3 px-4 font-mono-tabular font-semibold text-slate-900">
                      {row.employeeId}
                    </td>
                    <td className="py-3 px-4 text-slate-900">{row.employeeName}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular">{row.files}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular">
                      {formatPaisaToNpr(row.totalPaisa)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-emerald-700">
                      {formatPaisaToNpr(row.paidPaisa)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-amber-700">
                      {formatPaisaToNpr(row.pendingPaisa)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeReport === 'date_summary' && (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">File Date</th>
                  <th className="py-3 px-4 text-right">Files</th>
                  <th className="py-3 px-4 text-right">Total Collection</th>
                  <th className="py-3 px-4 text-right">Total Paid</th>
                  <th className="py-3 px-4 text-right">Total Pending</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {dateSummaryRows.map((row) => (
                  <tr key={row.date}>
                    <td className="py-3 px-4 font-mono-tabular text-slate-900">{row.date}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular">{row.files}</td>
                    <td className="py-3 px-4 text-right font-mono-tabular">
                      {formatPaisaToNpr(row.totalPaisa)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-emerald-700">
                      {formatPaisaToNpr(row.paidPaisa)}
                    </td>
                    <td className="py-3 px-4 text-right font-mono-tabular text-amber-700">
                      {formatPaisaToNpr(row.pendingPaisa)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {activeReport === 'client_details' && (
          <div className="overflow-x-auto">
            {filteredDetailClients.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No client collection records match the selected employee or filters.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">File Date</th>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Client &amp; Contact</th>
                    <th className="py-3 px-4">Passport</th>
                    <th className="py-3 px-4 text-right">Total (NPR)</th>
                    <th className="py-3 px-4 text-right">Paid (NPR)</th>
                    <th className="py-3 px-4 text-right">Pending (NPR)</th>
                    <th className="py-3 px-4">Documents &amp; Refs</th>
                    <th className="py-3 px-4 text-right">Docs PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredDetailClients.map((c) => {
                    const bal = calculateClientBalances(
                      c.totalCollectionPaisa,
                      c.confirmedPaidPaisa,
                      c.approvedAdjustmentPaisa,
                    );
                    const bundle = clientBundles[c.id];
                    const slots = getSlotSummary(bundle?.documents);
                    const refs =
                      bundle?.payments?.map((p) => p.referenceCode).join(', ') || '';

                    return (
                      <tr key={c.id} className="hover:bg-slate-50 align-top">
                        <td className="py-3 px-4 font-mono-tabular text-xs text-slate-700 whitespace-nowrap">
                          {c.fileDate}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                          <div className="font-mono-tabular font-semibold text-slate-900">
                            {c.employeeId}
                          </div>
                          <div>{c.employeeName}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-medium text-slate-900">{c.clientName}</div>
                          <div className="text-xs text-slate-600 font-mono-tabular">
                            {c.phoneNumber}
                          </div>
                          {c.email && (
                            <div className="text-xs text-slate-500 truncate max-w-[200px]">
                              {c.email}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-mono-tabular text-xs text-slate-700 whitespace-nowrap">
                          {revealPassportsInReport
                            ? c.passportNumber
                            : maskPassportNumber(c.passportNumber)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-slate-900 whitespace-nowrap">
                          {formatPaisaToNpr(bal.totalCollectionPaisa, false)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-emerald-700 whitespace-nowrap">
                          {formatPaisaToNpr(bal.netPaidPaisa, false)}
                        </td>
                        <td className="py-3 px-4 text-right font-mono-tabular text-amber-700 whitespace-nowrap">
                          <div>{formatPaisaToNpr(bal.pendingPaisa, false)}</div>
                          <div className="text-[11px] font-sans text-slate-500">
                            {formatPaymentStatus(bal.paymentStatus)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {loadingClientBundles && !bundle ? (
                            <span className="text-slate-400">Loading details...</span>
                          ) : (
                            <div className="space-y-0.5">
                              <div className="font-medium text-slate-800">
                                {c.requiredDocsCount}/4 Required · P:{slots.passport} · CF:
                                {slots.citzFront} · CB:{slots.citzBack} · Ph:{slots.photo}
                                {slots.otherCount > 0 ? ` · +${slots.otherCount} Other` : ''}
                              </div>
                              {refs && (
                                <div className="font-mono-tabular text-[11px] text-slate-500">
                                  Refs: {refs}
                                </div>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <button
                            type="button"
                            disabled={exportingDocsClientId === c.id}
                            onClick={() => void handleExportSingleClientDocsPdf(c)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                            {exportingDocsClientId === c.id ? 'Exporting...' : 'PDF'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeReport === 'payment_history' && (
          <div className="overflow-x-auto">
            {loadingPayments ? (
              <div className="p-8 text-center text-sm text-slate-500">Loading payment ledger...</div>
            ) : paymentRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                No payment transactions recorded yet.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Reference Code</th>
                    <th className="py-3 px-4">Client</th>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4">Account Holder</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {paymentRows.map((p) => (
                    <tr key={`${p.clientId}-${p.id}`}>
                      <td className="py-3 px-4 font-mono-tabular text-xs">{p.paymentDate}</td>
                      <td className="py-3 px-4 font-mono-tabular font-semibold text-slate-900">
                        {p.referenceCode}
                      </td>
                      <td className="py-3 px-4">{p.clientName}</td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {p.employeeId} · {p.employeeName}
                      </td>
                      <td className="py-3 px-4 text-xs capitalize">
                        {p.paymentMethod.replace('_', ' ')}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {p.accountHolderName || '—'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-emerald-700">
                        {formatPaisaToNpr(p.amountPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {activeReport === 'missing_docs' && (
          <div className="overflow-x-auto">
            {missingDocRows.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                <FileText className="w-7 h-7 text-slate-300 mx-auto mb-2" />
                All client files have completed their 4 required document uploads.
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">File Date</th>
                    <th className="py-3 px-4">Client Name</th>
                    <th className="py-3 px-4">Passport (Masked)</th>
                    <th className="py-3 px-4">Employee</th>
                    <th className="py-3 px-4 text-right">Uploaded Slots</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {missingDocRows.map((c) => (
                    <tr key={c.id}>
                      <td className="py-3 px-4 font-mono-tabular text-xs">{c.fileDate}</td>
                      <td className="py-3 px-4 font-medium">{c.clientName}</td>
                      <td className="py-3 px-4 font-mono-tabular text-xs text-slate-600">
                        {maskPassportNumber(c.passportNumber)}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-600">
                        {c.employeeId} · {c.employeeName}
                      </td>
                      <td className="py-3 px-4 text-right font-mono-tabular text-amber-700">
                        {c.requiredDocsCount} / 4
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
