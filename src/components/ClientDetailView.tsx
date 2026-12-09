import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Edit2,
  Eye,
  EyeOff,
  FileCheck,
  FileDown,
  FileWarning,
  Plus,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  calculateClientBalances,
  DOCUMENT_SLOTS,
  formatDateTime,
  formatPaisaToNpr,
  isValidDateYmd,
  maskPassportNumber,
  parseNprToPaisa,
  type DocumentCategory,
  type DocumentReviewStatus,
  type PaymentMethod,
  type UserRole,
} from '../lib/domain';
import {
  addAdminAdjustment,
  addClientPayment,
  fetchClientAdjustments,
  fetchClientById,
  fetchClientDocuments,
  fetchClientPayments,
  reviewClientDocument,
  saveUploadedClientDocument,
  writeAuditLog,
  type AdjustmentRecord,
  type ClientDocumentRecord,
  type ClientRecord,
  type PaymentRecord,
} from '../lib/firestoreApi';
import {
  buildClientBundlePdfBytes,
  sortDocumentsForBundle,
  triggerPdfDownload,
} from '../lib/pdfBundleExport';

interface PreviewState {
  title: string;
  contentType: string;
  blobUrl: string;
}

export function ClientDetailView({
  clientId,
  role,
  initialTab = 'payments',
  onBack,
  onEditClient,
  onRefreshParentList,
  onToast,
}: {
  clientId: string;
  role: UserRole;
  initialTab?: 'payments' | 'documents' | 'export';
  onBack: () => void;
  onEditClient: (client: ClientRecord) => void;
  onRefreshParentList: () => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const [client, setClient] = useState<ClientRecord | null>(null);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [adjustments, setAdjustments] = useState<AdjustmentRecord[]>([]);
  const [documents, setDocuments] = useState<ClientDocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [accessDenied, setAccessDenied] = useState(false);

  const [activeTab, setActiveTab] = useState<'payments' | 'documents' | 'export'>(initialTab);
  const [revealPassport, setRevealPassport] = useState(false);

  // Payment form state
  const today = new Date().toISOString().slice(0, 10);
  const [payDate, setPayDate] = useState(today);
  const [payAmount, setPayAmount] = useState('');
  const [payRef, setPayRef] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('bank_transfer');
  const [payAccountHolderName, setPayAccountHolderName] = useState('');
  const [payRemarks, setPayRemarks] = useState('');
  const [payError, setPayError] = useState<string | null>(null);
  const [paySubmitting, setPaySubmitting] = useState(false);

  // Admin adjustment form state
  const [adjOpen, setAdjOpen] = useState(false);
  const [adjType, setAdjType] = useState<'refund' | 'correction'>('refund');
  const [adjDirection, setAdjDirection] = useState<'deduct' | 'credit'>('deduct');
  const [adjAmount, setAdjAmount] = useState('');
  const [adjRef, setAdjRef] = useState('');
  const [adjReason, setAdjReason] = useState('');
  const [adjError, setAdjError] = useState<string | null>(null);
  const [adjSubmitting, setAdjSubmitting] = useState(false);

  // Upload progress per slot
  const [uploadingSlot, setUploadingSlot] = useState<DocumentCategory | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);

  // Document preview state (in-memory Blob URL only, revoked on close)
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [loadingDocId, setLoadingDocId] = useState<string | null>(null);

  // Admin document review modal
  const [reviewTarget, setReviewTarget] = useState<ClientDocumentRecord | null>(null);
  const [reviewStatus, setReviewStatus] = useState<DocumentReviewStatus>('verified');
  const [reviewNote, setReviewNote] = useState('');
  const [reviewSubmitting, setReviewSubmitting] = useState(false);

  // Export documents to PDF bundle state
  const [selectedExportIds, setSelectedExportIds] = useState<string[]>([]);
  const [includeCoverSummary, setIncludeCoverSummary] = useState(false);
  const [includeUnmaskedPassportOnExport, setIncludeUnmaskedPassportOnExport] = useState(true);
  const [pairCitizenshipSides, setPairCitizenshipSides] = useState(true);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [exportProgressText, setExportProgressText] = useState<string | null>(null);

  const loadAll = async () => {
    setLoading(true);
    setAccessDenied(false);
    try {
      const c = await fetchClientById(clientId);
      if (!c) {
        setClient(null);
        setAccessDenied(true);
        return;
      }
      const [payList, adjList, docList] = await Promise.all([
        fetchClientPayments(clientId, role),
        fetchClientAdjustments(clientId, role),
        fetchClientDocuments(clientId, role),
      ]);
      setClient(c);
      setPayments(payList);
      setAdjustments(adjList);
      setDocuments(docList);
      setSelectedExportIds(sortDocumentsForBundle(docList).map((d) => d.id));
    } catch {
      setClient(null);
      setAccessDenied(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAll();
  }, [clientId]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    return () => {
      if (preview?.blobUrl) {
        URL.revokeObjectURL(preview.blobUrl);
      }
    };
  }, [preview]);

  const handleAddPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setPayError(null);

    if (!isValidDateYmd(payDate)) {
      setPayError('Enter a valid Payment Date (YYYY-MM-DD).');
      return;
    }
    const paisa = parseNprToPaisa(payAmount);
    if (paisa === null || paisa <= 0) {
      setPayError('Payment Amount must be greater than zero.');
      return;
    }
    if (payMethod === 'bank_transfer') {
      if (payRef.trim().length < 2 || payRef.trim().length > 80) {
        setPayError('Reference Code is required for bank transfers (2–80 characters).');
        return;
      }
      if (payAccountHolderName.trim().length < 2 || payAccountHolderName.trim().length > 120) {
        setPayError('Account Holder Name is required for bank transfers (2–120 characters).');
        return;
      }
    }

    setPaySubmitting(true);
    try {
      await addClientPayment({
        actorRole: role,
        client,
        amountPaisa: paisa,
        paymentDate: payDate,
        referenceCode: payMethod === 'bank_transfer' ? payRef : '',
        paymentMethod: payMethod,
        accountHolderName: payMethod === 'bank_transfer' ? payAccountHolderName : '',
        remarks: payRemarks,
      });
      setPayAmount('');
      setPayRef('');
      setPayAccountHolderName('');
      setPayRemarks('');
      onToast('success', 'Payment recorded and balance recalculated.');
      await loadAll();
      await onRefreshParentList();
    } catch (err) {
      setPayError(err instanceof Error ? err.message : 'Unable to record payment.');
    } finally {
      setPaySubmitting(false);
    }
  };

  const handleAddAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!client) return;
    setAdjError(null);

    const paisa = parseNprToPaisa(adjAmount);
    if (paisa === null || paisa <= 0) {
      setAdjError('Adjustment amount must be greater than zero.');
      return;
    }
    if (adjRef.trim().length < 2) {
      setAdjError('Reference Code is required.');
      return;
    }
    if (adjReason.trim().length < 5) {
      setAdjError('Provide an internal reason (minimum 5 characters).');
      return;
    }

    setAdjSubmitting(true);
    try {
      await addAdminAdjustment({
        client,
        type: adjType,
        direction: adjDirection,
        amountPaisa: paisa,
        referenceCode: adjRef,
        reason: adjReason,
      });
      setAdjOpen(false);
      setAdjAmount('');
      setAdjRef('');
      setAdjReason('');
      onToast('success', 'Adjustment recorded and audited.');
      await loadAll();
      await onRefreshParentList();
    } catch (err) {
      setAdjError(err instanceof Error ? err.message : 'Unable to save adjustment.');
    } finally {
      setAdjSubmitting(false);
    }
  };

  const handleFileUpload = async (category: DocumentCategory, file: File | null) => {
    if (!file || !client) return;

    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      onToast('error', 'Unsupported file type. Only JPEG, PNG, WebP, and PDF files are accepted.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      onToast('error', 'File exceeds the 10 MB maximum limit.');
      return;
    }

    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      onToast('error', 'Authentication expired. Please sign in again.');
      return;
    }

    setUploadingSlot(category);
    setUploadProgress(5);

    try {
      const formData = new FormData();
      formData.append('clientId', client.id);
      formData.append('category', category);
      formData.append('file', file);

      const uploadRes = await new Promise<{
        storagePath: string;
        displayName: string;
        contentType: string;
        sizeBytes: number;
      }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/documents/upload');
        xhr.setRequestHeader('Authorization', `Bearer ${token}`);

        xhr.upload.onprogress = (evt) => {
          if (evt.lengthComputable) {
            const pct = Math.min(95, Math.round((evt.loaded / evt.total) * 100));
            setUploadProgress(pct);
          }
        };

        xhr.onload = () => {
          try {
            const parsed = JSON.parse(xhr.responseText || '{}') as {
              error?: string;
              storagePath?: string;
              displayName?: string;
              contentType?: string;
              sizeBytes?: number;
            };
            if (xhr.status >= 200 && xhr.status < 300 && parsed.storagePath) {
              resolve({
                storagePath: parsed.storagePath,
                displayName: parsed.displayName || file.name,
                contentType: parsed.contentType || file.type,
                sizeBytes: parsed.sizeBytes || file.size,
              });
            } else {
              reject(new Error(parsed.error || `Upload failed (${xhr.status}).`));
            }
          } catch {
            reject(new Error('Invalid server response during upload.'));
          }
        };

        xhr.onerror = () => reject(new Error('Network error while uploading file.'));
        xhr.send(formData);
      });

      const saved = await saveUploadedClientDocument({
        actorRole: role,
        client,
        existingDocs: documents,
        category,
        storagePath: uploadRes.storagePath,
        displayName: uploadRes.displayName,
        contentType: uploadRes.contentType,
        sizeBytes: uploadRes.sizeBytes,
      });

      if (saved.replacedOldPath) {
        await fetch('/api/documents/cleanup-replaced', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            clientId: client.id,
            oldStoragePath: saved.replacedOldPath,
          }),
        }).catch(() => undefined);
      }

      setUploadProgress(100);
      onToast('success', 'Document uploaded privately and linked to client file.');
      await loadAll();
      await onRefreshParentList();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Document upload failed.');
    } finally {
      setUploadingSlot(null);
      setUploadProgress(0);
    }
  };

  const handleOpenDocument = async (
    docRec: ClientDocumentRecord,
    mode: 'preview' | 'download',
  ) => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      onToast('error', 'Sign in required.');
      return;
    }
    setLoadingDocId(docRec.id);
    try {
      const resp = await fetch(
        `/api/documents/download?clientId=${encodeURIComponent(
          docRec.clientId,
        )}&documentId=${encodeURIComponent(docRec.id)}&disposition=${
          mode === 'download' ? 'attachment' : 'inline'
        }`,
        {
          headers: { Authorization: `Bearer ${token}` },
        },
      );

      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || 'Unable to access document.');
      }

      const blob = await resp.blob();
      const blobUrl = URL.createObjectURL(blob);

      if (mode === 'download') {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = docRec.displayName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(blobUrl), 10000);
      } else {
        if (preview?.blobUrl) {
          URL.revokeObjectURL(preview.blobUrl);
        }
        setPreview({
          title: docRec.displayName,
          contentType: docRec.contentType,
          blobUrl,
        });
      }
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to retrieve document.');
    } finally {
      setLoadingDocId(null);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget || !client) return;
    if (reviewStatus === 'needs_reupload' && reviewNote.trim().length < 3) {
      onToast('error', 'Please enter a short reason explaining why re-upload is needed.');
      return;
    }

    setReviewSubmitting(true);
    try {
      await reviewClientDocument({
        clientId: client.id,
        documentId: reviewTarget.id,
        category: reviewTarget.category,
        reviewStatus,
        reviewNote,
      });
      onToast('success', 'Document review status updated.');
      setReviewTarget(null);
      setReviewNote('');
      await loadAll();
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Failed to save review.');
    } finally {
      setReviewSubmitting(false);
    }
  };

  const toggleExportDocId = (docId: string) => {
    setSelectedExportIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  };

  const handleExportSelectedPdf = async () => {
    if (!client) return;
    const selectedDocs = sortDocumentsForBundle(
      documents.filter((d) => selectedExportIds.includes(d.id)),
    );
    if (selectedDocs.length === 0 && !includeCoverSummary) {
      onToast('error', 'Select at least one document or enable the collection summary cover page.');
      return;
    }

    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      onToast('error', 'Authentication expired. Please sign in again.');
      return;
    }

    setExportingPdf(true);
    setExportProgressText('Preparing PDF bundle...');
    try {
      const { bytes, filename } = await buildClientBundlePdfBytes({
        client,
        documents: selectedDocs,
        payments,
        includeCoverSummary,
        pairCitizenshipSides,
        includeUnmaskedPassportOnCover: includeUnmaskedPassportOnExport,
        token,
        onProgress: (msg) => setExportProgressText(msg),
      });
      triggerPdfDownload(bytes, filename);

      await writeAuditLog({
        actorRole: role,
        action: 'DOCUMENT_BUNDLE_EXPORTED_PDF',
        targetType: 'document',
        targetId: client.id,
        summary: `Exported ${selectedDocs.length} client documents to single PDF for ${client.clientName}`,
      }).catch(() => undefined);

      onToast(
        'success',
        `Exported ${selectedDocs.length} ${selectedDocs.length === 1 ? 'document' : 'documents'} to ${filename}.`,
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Unable to generate PDF export.');
    } finally {
      setExportingPdf(false);
      setExportProgressText(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-48 bg-slate-200 rounded" />
        <div className="h-40 bg-white border border-slate-200 rounded-xl" />
        <div className="h-72 bg-white border border-slate-200 rounded-xl" />
      </div>
    );
  }

  if (accessDenied || !client) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center space-y-4 max-w-lg mx-auto mt-8">
        <FileWarning className="w-8 h-8 text-red-600 mx-auto" />
        <h2 className="text-base font-semibold text-slate-900">
          Client Record Unavailable
        </h2>
        <p className="text-sm text-slate-600">
          This client record does not exist or belongs to another employee account.
        </p>
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Collection List
        </button>
      </div>
    );
  }

  const balances = calculateClientBalances(
    client.totalCollectionPaisa,
    client.confirmedPaidPaisa,
    client.approvedAdjustmentPaisa,
  );

  const reviewLabel = (status: DocumentReviewStatus) => {
    if (status === 'verified') {
      return { text: 'Verified', cls: 'text-emerald-700', icon: CheckCircle2 };
    }
    if (status === 'needs_reupload') {
      return { text: 'Needs Re-upload', cls: 'text-red-700', icon: FileWarning };
    }
    return { text: 'Pending Review', cls: 'text-amber-700', icon: Clock };
  };

  return (
    <div className="space-y-6">
      {/* Top Breadcrumb + Actions */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Collection List
          </button>
          <h1 className="text-xl font-bold text-slate-900">{client.clientName}</h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            <span className="font-mono-tabular">File Date: {client.fileDate}</span>
            <span aria-hidden="true">·</span>
            <span>
              Owner: {client.employeeId} · {client.employeeName}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular inline-flex items-center gap-1.5">
              Passport:{' '}
              {revealPassport
                ? client.passportNumber
                : maskPassportNumber(client.passportNumber)}
              <button
                type="button"
                onClick={() => setRevealPassport((v) => !v)}
                className="text-blue-700 hover:underline inline-flex items-center gap-0.5"
              >
                {revealPassport ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                {revealPassport ? 'Mask' : 'Reveal'}
              </button>
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={() => onEditClient(client)}
          className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Edit2 className="w-4 h-4" />
          Edit Client Info
        </button>
      </div>

      {/* Contact & Balance Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Contact Details</div>
          <div className="mt-1 text-sm font-medium text-slate-900 font-mono-tabular">
            {client.phoneNumber}
          </div>
          <div className="text-xs text-slate-500 truncate mt-0.5">
            {client.email || 'No email supplied'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Total Collection</div>
          <div className="mt-1 text-lg font-bold text-slate-900 font-mono-tabular">
            {formatPaisaToNpr(balances.totalCollectionPaisa)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">Currency: NPR</div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Net Paid Amount</div>
          <div className="mt-1 text-lg font-bold text-emerald-700 font-mono-tabular">
            {formatPaisaToNpr(balances.netPaidPaisa)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {payments.length} {payments.length === 1 ? 'payment' : 'payments'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Pending Balance</div>
          <div className="mt-1 text-lg font-bold text-amber-700 font-mono-tabular">
            {formatPaisaToNpr(balances.pendingPaisa)}
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {balances.paymentStatus === 'fully_paid'
              ? 'Fully Paid'
              : balances.paymentStatus === 'partially_paid'
                ? 'Partially Paid'
                : 'Unpaid'}
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <div className="text-xs text-slate-500">Documents</div>
          <div
            className={`mt-1 text-lg font-bold ${
              client.documentStatus === 'complete' ? 'text-emerald-700' : 'text-amber-700'
            }`}
          >
            {client.requiredDocsCount} / 4 Required
          </div>
          <div className="text-xs text-slate-500 mt-0.5">
            {client.documentStatus === 'complete' ? 'All slots uploaded' : 'Missing required files'}
          </div>
        </div>
      </div>

      {/* Section Segmented Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
        <button
          type="button"
          onClick={() => setActiveTab('payments')}
          className={`px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
            activeTab === 'payments'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Payments &amp; Ledger ({payments.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('documents')}
          className={`px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
            activeTab === 'documents'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Documents &amp; Review ({documents.length})
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('export')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
            activeTab === 'export'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FileDown className="w-4 h-4" />
          Export Documents ({documents.length})
        </button>
      </div>

      {activeTab === 'payments' ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Add Payment Form */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Record Payment Transaction</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Append-only entry. Reference Code and Account Holder Name are required for bank
                transfers.
              </p>
            </div>

            {payError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {payError}
              </div>
            )}

            <form onSubmit={handleAddPayment} className="space-y-3">
              <div>
                <label htmlFor="pay-date" className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Date *
                </label>
                <input
                  id="pay-date"
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  required
                />
              </div>

              <div>
                <label htmlFor="pay-amt" className="block text-xs font-medium text-slate-700 mb-1">
                  Amount (NPR) *
                </label>
                <input
                  id="pay-amt"
                  type="text"
                  inputMode="decimal"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  placeholder="25000.00"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  required
                />
              </div>

              <div>
                <label htmlFor="pay-method" className="block text-xs font-medium text-slate-700 mb-1">
                  Payment Method
                </label>
                <select
                  id="pay-method"
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="cash">Cash</option>
                  <option value="other">Other</option>
                </select>
              </div>

              {payMethod === 'bank_transfer' && (
                <>
                  <div>
                    <label htmlFor="pay-ref" className="block text-xs font-medium text-slate-700 mb-1">
                      Reference Code *
                    </label>
                    <input
                      id="pay-ref"
                      type="text"
                      value={payRef}
                      onChange={(e) => setPayRef(e.target.value)}
                      placeholder="BANK-TXN-88412"
                      maxLength={80}
                      className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                      required
                    />
                  </div>

                  <div>
                    <label
                      htmlFor="pay-holder"
                      className="block text-xs font-medium text-slate-700 mb-1"
                    >
                      Account Holder Name *
                    </label>
                    <input
                      id="pay-holder"
                      type="text"
                      value={payAccountHolderName}
                      onChange={(e) => setPayAccountHolderName(e.target.value)}
                      placeholder="Full name on bank account"
                      maxLength={120}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      required
                    />
                  </div>
                </>
              )}

              <div>
                <label htmlFor="pay-remarks" className="block text-xs font-medium text-slate-700 mb-1">
                  Remarks (Optional)
                </label>
                <textarea
                  id="pay-remarks"
                  rows={2}
                  value={payRemarks}
                  onChange={(e) => setPayRemarks(e.target.value)}
                  placeholder="Installment notes..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <button
                type="submit"
                disabled={paySubmitting || balances.pendingPaisa === 0}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                {paySubmitting
                  ? 'Recording...'
                  : balances.pendingPaisa === 0
                    ? 'Fully Paid'
                    : 'Record Payment'}
              </button>
            </form>

            {role === 'admin' && (
              <div className="pt-4 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAdjOpen(true)}
                  className="w-full px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200"
                >
                  Admin: Record Refund / Adjustment
                </button>
              </div>
            )}
          </div>

          {/* Payment History & Adjustments Ledger */}
          <div className="lg:col-span-2 space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">Payment History</h2>
                <span className="text-xs text-slate-500">Append-only transaction ledger</span>
              </div>
              {payments.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500">
                  No payment transactions recorded for this client yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                        <th className="py-2.5 px-4">Payment Date</th>
                        <th className="py-2.5 px-4">Reference Code</th>
                        <th className="py-2.5 px-4">Method</th>
                        <th className="py-2.5 px-4">Account Holder</th>
                        <th className="py-2.5 px-4 text-right">Amount (NPR)</th>
                        <th className="py-2.5 px-4">Remarks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {payments.map((p) => (
                        <tr key={p.id}>
                          <td className="py-3 px-4 text-xs font-mono-tabular text-slate-700 whitespace-nowrap">
                            <div>{p.paymentDate}</div>
                            <div className="text-[11px] text-slate-400">
                              {formatDateTime(p.createdAt)}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono-tabular font-semibold text-slate-900 whitespace-nowrap">
                            {p.referenceCode}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600 capitalize whitespace-nowrap">
                            {p.paymentMethod.replace('_', ' ')}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-700">
                            {p.accountHolderName || '—'}
                          </td>
                          <td className="py-3 px-4 text-right font-mono-tabular font-medium text-emerald-700 whitespace-nowrap">
                            {formatPaisaToNpr(p.amountPaisa, false)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">
                            {p.remarks || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {adjustments.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-200">
                  <h2 className="text-sm font-semibold text-slate-900">
                    Admin-Authorized Refunds &amp; Adjustments
                  </h2>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                        <th className="py-2.5 px-4">Type</th>
                        <th className="py-2.5 px-4">Reference Code</th>
                        <th className="py-2.5 px-4 text-right">Amount (NPR)</th>
                        <th className="py-2.5 px-4">Reason</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-sm">
                      {adjustments.map((adj) => (
                        <tr key={adj.id}>
                          <td className="py-3 px-4 text-xs font-medium capitalize text-slate-900 whitespace-nowrap">
                            {adj.type} ({adj.direction})
                          </td>
                          <td className="py-3 px-4 font-mono-tabular text-xs text-slate-700 whitespace-nowrap">
                            {adj.referenceCode}
                          </td>
                          <td
                            className={`py-3 px-4 text-right font-mono-tabular whitespace-nowrap ${
                              adj.direction === 'deduct' ? 'text-red-700' : 'text-emerald-700'
                            }`}
                          >
                            {adj.direction === 'deduct' ? '-' : '+'}
                            {formatPaisaToNpr(adj.amountPaisa, false)}
                          </td>
                          <td className="py-3 px-4 text-xs text-slate-600">{adj.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      ) : activeTab === 'documents' ? (
        /* Documents & Review Tab */
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-slate-600">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-slate-700 shrink-0" />
              <span>
                Files are stored privately with server-side magic-byte verification. Public URLs are
                never generated.
              </span>
            </div>
            <span className="font-mono-tabular text-slate-500">
              Allowed: JPEG, PNG, WebP, PDF · Max 10 MB/file
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {DOCUMENT_SLOTS.map((slot) => {
              const slotDocs = documents.filter((d) => d.category === slot.category);
              const isUploadingThis = uploadingSlot === slot.category;

              return (
                <div
                  key={slot.category}
                  className={`bg-white border border-slate-200 rounded-xl p-5 space-y-4 ${
                    slot.multiple ? 'md:col-span-2' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900">{slot.label}</h3>
                        <span
                          className={`text-xs font-medium ${
                            slot.required ? 'text-slate-600' : 'text-slate-400'
                          }`}
                        >
                          {slot.required ? '· Required' : '· Optional (Multiple)'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-0.5">{slot.description}</p>
                    </div>

                    <label
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                        slotDocs.length > 0 && !slot.multiple
                          ? 'text-slate-700 bg-white border-slate-300 hover:bg-slate-50'
                          : 'text-white bg-slate-900 border-slate-900 hover:bg-slate-800'
                      }`}
                    >
                      {slotDocs.length > 0 && !slot.multiple ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5" />
                          Replace
                        </>
                      ) : (
                        <>
                          <Upload className="w-3.5 h-3.5" />
                          Upload File
                        </>
                      )}
                      <input
                        type="file"
                        className="sr-only"
                        accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                        disabled={Boolean(uploadingSlot)}
                        onChange={(e) => {
                          const file = e.target.files?.[0] || null;
                          e.target.value = '';
                          void handleFileUpload(slot.category, file);
                        }}
                      />
                    </label>
                  </div>

                  {isUploadingThis && (
                    <div className="space-y-1">
                      <div className="flex justify-between text-xs text-slate-600">
                        <span>Validating &amp; encrypting upload...</span>
                        <span className="font-mono-tabular">{uploadProgress}%</span>
                      </div>
                      <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                        <div
                          className="h-full bg-blue-600 transition-all"
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {slotDocs.length === 0 ? (
                    <div className="p-4 border border-dashed border-slate-200 rounded-lg text-xs text-slate-500">
                      {slot.required
                        ? 'No document uploaded in this required slot yet.'
                        : 'No additional supporting files uploaded.'}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg">
                      {slotDocs.map((docRec) => {
                        const rMeta = reviewLabel(docRec.reviewStatus);
                        const StatusIcon = rMeta.icon;
                        return (
                          <div
                            key={docRec.id}
                            className="p-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex items-center gap-2">
                                <FileCheck className="w-4 h-4 text-slate-500 shrink-0" />
                                <span className="text-sm font-medium text-slate-900 truncate">
                                  {docRec.displayName}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono-tabular">
                                <span>{(docRec.sizeBytes / 1024).toFixed(1)} KB</span>
                                <span aria-hidden="true">·</span>
                                <span>{formatDateTime(docRec.uploadedAt)}</span>
                                <span aria-hidden="true">·</span>
                                <span className={`inline-flex items-center gap-1 font-sans font-medium ${rMeta.cls}`}>
                                  <StatusIcon className="w-3.5 h-3.5" />
                                  {rMeta.text}
                                </span>
                              </div>
                              {docRec.reviewNote && (
                                <div className="text-xs text-slate-600">
                                  Review note: {docRec.reviewNote}
                                </div>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={loadingDocId === docRec.id}
                                onClick={() => handleOpenDocument(docRec, 'preview')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
                              >
                                <Eye className="w-3.5 h-3.5" />
                                Preview
                              </button>
                              <button
                                type="button"
                                disabled={loadingDocId === docRec.id}
                                onClick={() => handleOpenDocument(docRec, 'download')}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5" />
                                Download
                              </button>
                              {role === 'admin' && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReviewTarget(docRec);
                                    setReviewStatus(docRec.reviewStatus);
                                    setReviewNote(docRec.reviewNote || '');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md hover:bg-blue-100"
                                >
                                  Review
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        /* Export Documents to Single PDF Tab */
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Select Documents for Combined PDF Export
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Choose Passport, Citizenship Front &amp; Back, Passport-Size Photo, and supporting
                  files to combine into one PDF.
                </p>
              </div>
              {documents.length > 0 && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setSelectedExportIds(sortDocumentsForBundle(documents).map((d) => d.id))}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                  >
                    Select All
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedExportIds(
                        sortDocumentsForBundle(
                          documents.filter((d) => d.category !== 'other'),
                        ).map((d) => d.id),
                      )
                    }
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                  >
                    Required Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedExportIds([])}
                    className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                  >
                    Clear
                  </button>
                </div>
              )}
            </div>

            {documents.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <FileWarning className="w-8 h-8 text-slate-300 mx-auto" />
                <div className="text-sm font-medium text-slate-900">No documents uploaded yet</div>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Upload Passport, Citizenship Front/Back, or Passport-Size Photo in the Documents
                  &amp; Review tab before exporting a document PDF.
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('documents')}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800"
                >
                  Go to Documents &amp; Review
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {DOCUMENT_SLOTS.map((slot) => {
                  const slotDocs = documents.filter((d) => d.category === slot.category);
                  if (slotDocs.length === 0) {
                    return (
                      <div
                        key={slot.category}
                        className="px-5 py-3.5 flex items-center justify-between gap-4 bg-slate-50/50"
                      >
                        <div>
                          <div className="text-xs font-medium text-slate-500">{slot.label}</div>
                          <div className="text-xs text-slate-400">
                            {slot.required ? 'Required slot — not uploaded yet' : 'Optional — none uploaded'}
                          </div>
                        </div>
                        {slot.required && (
                          <button
                            type="button"
                            onClick={() => setActiveTab('documents')}
                            className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                          >
                            Upload
                          </button>
                        )}
                      </div>
                    );
                  }

                  return slotDocs.map((docRec) => {
                    const checked = selectedExportIds.includes(docRec.id);
                    const rMeta = reviewLabel(docRec.reviewStatus);
                    const formatLabel =
                      docRec.contentType.split('/')[1]?.toUpperCase() || docRec.contentType;
                    return (
                      <label
                        key={docRec.id}
                        className="px-5 py-3.5 flex items-start gap-3.5 hover:bg-slate-50 cursor-pointer transition-colors"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleExportDocId(docRec.id)}
                          className="mt-1 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-blue-600"
                        />
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-slate-900">
                              {slot.label}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">·</span>
                            <span className="text-xs text-slate-700 truncate">{docRec.displayName}</span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 font-mono-tabular">
                            <span>{formatLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span>{(docRec.sizeBytes / 1024).toFixed(1)} KB</span>
                            <span aria-hidden="true">·</span>
                            <span>{formatDateTime(docRec.uploadedAt)}</span>
                            <span aria-hidden="true">·</span>
                            <span className={`font-sans font-medium ${rMeta.cls}`}>{rMeta.text}</span>
                          </div>
                        </div>
                      </label>
                    );
                  });
                })}
              </div>
            )}
          </div>

          {/* Export Configuration & Trigger */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4 h-fit">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">PDF Bundle Options</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                All selected images and PDFs are merged into a single A4 PDF.
              </p>
            </div>

            <div className="space-y-3 text-sm">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeCoverSummary}
                  onChange={(e) => setIncludeCoverSummary(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-blue-600"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <span className="font-medium text-slate-900 block">
                    Include Client &amp; Collection Summary Cover
                  </span>
                  Adds client contact info, collection totals, payment references, and document
                  checklist on Page 1.
                </span>
              </label>

              {includeCoverSummary && (
                <label className="flex items-start gap-2.5 pl-6 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeUnmaskedPassportOnExport}
                    onChange={(e) => setIncludeUnmaskedPassportOnExport(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-blue-600"
                  />
                  <span className="text-xs text-slate-700">
                    Show full Passport Number on Cover Page
                  </span>
                </label>
              )}

              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={pairCitizenshipSides}
                  onChange={(e) => setPairCitizenshipSides(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-slate-900 focus:ring-blue-600"
                />
                <span className="text-xs text-slate-700 leading-relaxed">
                  <span className="font-medium text-slate-900 block">
                    Combine Citizenship Front &amp; Back on 1 Page
                  </span>
                  Places both citizenship image sides together on a single printable A4 sheet when
                  both are selected.
                </span>
              </label>
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>Selected files</span>
                <span className="font-mono-tabular font-semibold text-slate-900">
                  {selectedExportIds.length} of {documents.length}
                </span>
              </div>

              {exportProgressText && (
                <div className="p-2.5 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-800">
                  {exportProgressText}
                </div>
              )}

              <button
                type="button"
                disabled={
                  exportingPdf || (selectedExportIds.length === 0 && !includeCoverSummary)
                }
                onClick={() => void handleExportSelectedPdf()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap"
              >
                <FileDown className="w-4 h-4" />
                {exportingPdf
                  ? 'Building PDF...'
                  : `Export All in One PDF (${selectedExportIds.length})`}
              </button>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                Generated directly in your authorized session from private server files. Never
                creates public download links.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Admin Adjustment Modal */}
      {adjOpen && role === 'admin' && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">
                Record Refund / Payment Adjustment
              </h2>
              <button
                type="button"
                onClick={() => setAdjOpen(false)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {adjError && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                {adjError}
              </div>
            )}
            <form onSubmit={handleAddAdjustment} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Type</label>
                  <select
                    value={adjType}
                    onChange={(e) => setAdjType(e.target.value as 'refund' | 'correction')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="refund">Refund</option>
                    <option value="correction">Correction</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Effect</label>
                  <select
                    value={adjDirection}
                    onChange={(e) => setAdjDirection(e.target.value as 'deduct' | 'credit')}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="deduct">Deduct from Paid</option>
                    <option value="credit">Credit to Paid</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Amount (NPR) *
                </label>
                <input
                  type="text"
                  inputMode="decimal"
                  value={adjAmount}
                  onChange={(e) => setAdjAmount(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reference Code *
                </label>
                <input
                  type="text"
                  value={adjRef}
                  onChange={(e) => setAdjRef(e.target.value)}
                  placeholder="ADJ-2026-01"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Reason (Required for Audit) *
                </label>
                <textarea
                  rows={3}
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  required
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAdjOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={adjSubmitting}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  {adjSubmitting ? 'Saving...' : 'Approve Adjustment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admin Document Review Modal */}
      {reviewTarget && role === 'admin' && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Review Uploaded Document</h2>
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 truncate">File: {reviewTarget.displayName}</p>
            <form onSubmit={handleSubmitReview} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Review Status
                </label>
                <select
                  value={reviewStatus}
                  onChange={(e) => setReviewStatus(e.target.value as DocumentReviewStatus)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="verified">Verified</option>
                  <option value="needs_reupload">Needs Re-upload</option>
                  <option value="pending">Pending Review</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Internal / Employee Feedback Note
                </label>
                <textarea
                  rows={3}
                  value={reviewNote}
                  onChange={(e) => setReviewNote(e.target.value)}
                  placeholder="Optional verification note, or required reason if requesting re-upload..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setReviewTarget(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={reviewSubmitting}
                  className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
                >
                  {reviewSubmitting ? 'Saving...' : 'Save Review'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Private Document Preview Modal */}
      {preview && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4"
        >
          <div className="bg-white border border-slate-200 rounded-xl max-w-4xl w-full h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="text-sm font-semibold text-slate-900 truncate">{preview.title}</div>
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(preview.blobUrl);
                  setPreview(null);
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Close Preview
              </button>
            </div>
            <div className="flex-1 bg-slate-100 flex items-center justify-center p-4 overflow-auto">
              {preview.contentType === 'application/pdf' ? (
                <iframe
                  title={preview.title}
                  src={preview.blobUrl}
                  className="w-full h-full bg-white rounded border border-slate-200"
                />
              ) : (
                <img
                  src={preview.blobUrl}
                  alt={preview.title}
                  referrerPolicy="no-referrer"
                  className="max-w-full max-h-full object-contain rounded border border-slate-200 bg-white"
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
