import React, { useEffect, useState } from 'react';
import { FileCheck, Paperclip, Trash2, Upload, X } from 'lucide-react';
import { auth } from '../lib/firebase';
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  calculateClientBalances,
  DOCUMENT_SLOTS,
  formatPaisaToNpr,
  isValidDateYmd,
  isValidOptionalEmail,
  isValidPassportNumber,
  isValidPhoneNumber,
  paisaToDecimalInput,
  parseNprToPaisa,
  type DocumentCategory,
  type PaymentMethod,
  type UserRole,
} from '../lib/domain';
import {
  addClientPayment,
  createClientRecord,
  fetchClientById,
  fetchClientDocuments,
  saveUploadedClientDocument,
  updateClientRecord,
  type ClientDocumentRecord,
  type ClientRecord,
  type EmployeeInviteRecord,
  type EmployeeRecord,
} from '../lib/firestoreApi';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

function validateSelectedFile(file: File): string | null {
  if (!(ALLOWED_DOCUMENT_MIME_TYPES as readonly string[]).includes(file.type)) {
    return `${file.name}: unsupported format. Only JPEG, PNG, WebP, or PDF are accepted.`;
  }
  if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
    return `${file.name}: file size must be between 1 byte and 10 MB.`;
  }
  return null;
}

async function uploadSinglePrivateFile(
  clientId: string,
  category: DocumentCategory,
  file: File,
  token: string,
): Promise<{
  storagePath: string;
  displayName: string;
  contentType: string;
  sizeBytes: number;
}> {
  const formData = new FormData();
  formData.append('clientId', clientId);
  formData.append('category', category);
  formData.append('file', file);

  const response = await fetch('/api/documents/upload', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
    },
    body: formData,
  });

  const data = (await response.json().catch(() => ({}))) as {
    error?: string;
    storagePath?: string;
    displayName?: string;
    contentType?: string;
    sizeBytes?: number;
  };

  if (!response.ok || !data.storagePath) {
    throw new Error(data.error || `Failed to upload ${file.name}.`);
  }

  return {
    storagePath: data.storagePath,
    displayName: data.displayName || file.name,
    contentType: data.contentType || file.type,
    sizeBytes: data.sizeBytes || file.size,
  };
}

export function ClientFormModal({
  open,
  role,
  employeeProfile,
  invites,
  editingClient,
  onClose,
  onSaved,
  onToast,
}: {
  open: boolean;
  role: UserRole;
  employeeProfile: EmployeeRecord | null;
  invites: EmployeeInviteRecord[];
  editingClient: ClientRecord | null;
  onClose: () => void;
  onSaved: (clientId: string) => Promise<void>;
  onToast: (type: 'success' | 'error', message: string) => void;
}) {
  const today = new Date().toISOString().slice(0, 10);

  const [fileDate, setFileDate] = useState(editingClient?.fileDate || today);
  const [clientName, setClientName] = useState(editingClient?.clientName || '');
  const [passportNumber, setPassportNumber] = useState(editingClient?.passportNumber || '');
  const [email, setEmail] = useState(editingClient?.email || '');
  const [phoneNumber, setPhoneNumber] = useState(editingClient?.phoneNumber || '');
  const [totalCollectionInput, setTotalCollectionInput] = useState(
    editingClient ? paisaToDecimalInput(editingClient.totalCollectionPaisa) : '',
  );

  // Initial payment fields (create mode)
  const [initialPaidInput, setInitialPaidInput] = useState('');
  const [initialPayRef, setInitialPayRef] = useState('');
  const [initialPayDate, setInitialPayDate] = useState(today);
  const [initialPayMethod, setInitialPayMethod] = useState<PaymentMethod>('bank_transfer');
  const [initialAccountHolderName, setInitialAccountHolderName] = useState('');

  // Document media files staged for upload
  const [stagedSingleFiles, setStagedSingleFiles] = useState<
    Partial<Record<Exclude<DocumentCategory, 'other'>, File>>
  >({});
  const [stagedOtherFiles, setStagedOtherFiles] = useState<File[]>([]);
  const [existingDocs, setExistingDocs] = useState<ClientDocumentRecord[]>([]);

  const activeClaimedEmployees = invites.filter((i) => i.active && i.claimedUid);
  const [selectedOwnerUid, setSelectedOwnerUid] = useState<string>(
    editingClient?.employeeUid || activeClaimedEmployees[0]?.claimedUid || '',
  );

  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savingProgressText, setSavingProgressText] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !editingClient) {
      setExistingDocs([]);
      return;
    }
    let mounted = true;
    fetchClientDocuments(editingClient.id, role)
      .then((docs) => {
        if (mounted) setExistingDocs(docs);
      })
      .catch(() => {
        if (mounted) setExistingDocs([]);
      });
    return () => {
      mounted = false;
    };
  }, [open, editingClient, role]);

  if (!open) return null;

  // Live financial preview
  const parsedCollectionPreview = parseNprToPaisa(totalCollectionInput || '0') ?? 0;
  const parsedInitialPaidPreview = editingClient
    ? 0
    : parseNprToPaisa(initialPaidInput.trim() ? initialPaidInput : '0') ?? 0;

  const liveBalances = editingClient
    ? calculateClientBalances(
        parsedCollectionPreview,
        editingClient.confirmedPaidPaisa,
        editingClient.approvedAdjustmentPaisa,
      )
    : calculateClientBalances(parsedCollectionPreview, parsedInitialPaidPreview, 0);

  const hasInitialPayment = !editingClient && initialPaidInput.trim() !== '' && parsedInitialPaidPreview > 0;

  const handleStageSingleFile = (category: Exclude<DocumentCategory, 'other'>, file: File | null) => {
    setError(null);
    if (!file) return;
    const validationErr = validateSelectedFile(file);
    if (validationErr) {
      setError(validationErr);
      return;
    }
    setStagedSingleFiles((prev) => ({ ...prev, [category]: file }));
  };

  const handleStageOtherFiles = (files: FileList | null) => {
    setError(null);
    if (!files || files.length === 0) return;
    const accepted: File[] = [];
    for (const f of Array.from(files)) {
      const validationErr = validateSelectedFile(f);
      if (validationErr) {
        setError(validationErr);
        return;
      }
      accepted.push(f);
    }
    setStagedOtherFiles((prev) => [...prev, ...accepted]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!isValidDateYmd(fileDate)) {
      setError('Enter a valid File Date (YYYY-MM-DD).');
      return;
    }
    if (clientName.trim().length < 2 || clientName.trim().length > 120) {
      setError('Client Name must be between 2 and 120 characters.');
      return;
    }
    if (!isValidPassportNumber(passportNumber)) {
      setError('Passport Number must be 4–24 alphanumeric characters (hyphens allowed).');
      return;
    }
    if (!isValidOptionalEmail(email)) {
      setError('Enter a valid email address or leave it blank.');
      return;
    }
    if (!isValidPhoneNumber(phoneNumber)) {
      setError('Enter a valid Nepal or international phone number (7–15 digits).');
      return;
    }

    const parsedTotalPaisa = parseNprToPaisa(totalCollectionInput);
    if (parsedTotalPaisa === null || parsedTotalPaisa < 0) {
      setError('Enter a valid non-negative Total Collection amount in NPR (up to 2 decimal places).');
      return;
    }

    // Validate initial payment if provided during creation
    let initialPaidPaisa = 0;
    if (!editingClient && initialPaidInput.trim() !== '') {
      const parsedPaid = parseNprToPaisa(initialPaidInput);
      if (parsedPaid === null || parsedPaid < 0) {
        setError('Enter a valid non-negative Paid Payment amount in NPR.');
        return;
      }
      if (parsedPaid > parsedTotalPaisa) {
        setError('Paid Payment cannot exceed Total Collection Amount.');
        return;
      }
      initialPaidPaisa = parsedPaid;
      if (initialPaidPaisa > 0) {
        if (!isValidDateYmd(initialPayDate)) {
          setError('Enter a valid Payment Date (YYYY-MM-DD).');
          return;
        }
        if (initialPayMethod === 'bank_transfer') {
          if (initialPayRef.trim().length < 2 || initialPayRef.trim().length > 80) {
            setError('Reference Code is required for bank transfers (2–80 characters).');
            return;
          }
          if (
            initialAccountHolderName.trim().length < 2 ||
            initialAccountHolderName.trim().length > 120
          ) {
            setError('Account Holder Name is required for bank transfers (2–120 characters).');
            return;
          }
        }
      }
    }

    let ownerUid = employeeProfile?.uid || '';
    let ownerEmployeeId = employeeProfile?.employeeId || '';
    let ownerEmployeeName = employeeProfile?.employeeName || '';

    if (role === 'admin') {
      const target = activeClaimedEmployees.find((i) => i.claimedUid === selectedOwnerUid);
      if (!target || !target.claimedUid) {
        if (editingClient && selectedOwnerUid === editingClient.employeeUid) {
          ownerUid = editingClient.employeeUid;
          ownerEmployeeId = editingClient.employeeId;
          ownerEmployeeName = editingClient.employeeName;
        } else {
          setError(
            'Select an active employee who has signed into the portal to assign this client record.',
          );
          return;
        }
      } else {
        ownerUid = target.claimedUid;
        ownerEmployeeId = target.employeeId;
        ownerEmployeeName = target.employeeName;
      }
    }

    if (!ownerUid || !ownerEmployeeId) {
      setError('Employee ownership could not be verified.');
      return;
    }

    // Prepare staged files queue
    const uploadQueue: Array<{ category: DocumentCategory; file: File }> = [];
    for (const slot of DOCUMENT_SLOTS) {
      if (slot.category !== 'other') {
        const f = stagedSingleFiles[slot.category];
        if (f) uploadQueue.push({ category: slot.category, file: f });
      }
    }
    for (const f of stagedOtherFiles) {
      uploadQueue.push({ category: 'other', file: f });
    }

    const token = uploadQueue.length > 0 ? await auth.currentUser?.getIdToken() : undefined;
    if (uploadQueue.length > 0 && !token) {
      setError('Authentication session expired. Please sign in again before uploading files.');
      return;
    }

    setSaving(true);
    setSavingProgressText('Saving client record...');

    try {
      let targetClientId: string;

      if (editingClient) {
        await updateClientRecord({
          actorRole: role,
          client: editingClient,
          fileDate,
          clientName,
          passportNumber,
          email,
          phoneNumber,
          totalCollectionPaisa: parsedTotalPaisa,
          reassignOwner:
            role === 'admin' && ownerUid !== editingClient.employeeUid
              ? {
                  employeeUid: ownerUid,
                  employeeId: ownerEmployeeId,
                  employeeName: ownerEmployeeName,
                }
              : undefined,
        });
        targetClientId = editingClient.id;
      } else {
        targetClientId = await createClientRecord({
          actorRole: role,
          ownerUid,
          ownerEmployeeId,
          ownerEmployeeName,
          fileDate,
          clientName,
          passportNumber,
          email,
          phoneNumber,
          totalCollectionPaisa: parsedTotalPaisa,
        });

        if (initialPaidPaisa > 0) {
          setSavingProgressText('Recording initial payment...');
          const createdClient = await fetchClientById(targetClientId);
          if (createdClient) {
            await addClientPayment({
              actorRole: role,
              client: createdClient,
              amountPaisa: initialPaidPaisa,
              paymentDate: initialPayDate,
              referenceCode: initialPayMethod === 'bank_transfer' ? initialPayRef : '',
              paymentMethod: initialPayMethod,
              accountHolderName:
                initialPayMethod === 'bank_transfer' ? initialAccountHolderName : '',
              remarks: 'Initial payment recorded with client file',
            });
          }
        }
      }

      // Upload staged documents sequentially with accurate cumulative document counts
      if (uploadQueue.length > 0 && token) {
        const currentClient = await fetchClientById(targetClientId);
        let cumulativeDocs = editingClient ? [...existingDocs] : [];

        for (let i = 0; i < uploadQueue.length; i++) {
          const item = uploadQueue[i];
          setSavingProgressText(
            `Uploading ${item.file.name} (${i + 1}/${uploadQueue.length})...`,
          );

          const uploadedMeta = await uploadSinglePrivateFile(
            targetClientId,
            item.category,
            item.file,
            token,
          );

          const latestClient = currentClient
            ? {
                ...currentClient,
                requiredDocsCount: new Set(
                  cumulativeDocs
                    .map((d) => d.category)
                    .filter((c) => c !== 'other'),
                ).size,
              }
            : null;

          if (latestClient) {
            const savedDoc = await saveUploadedClientDocument({
              actorRole: role,
              client: latestClient,
              existingDocs: cumulativeDocs,
              category: item.category,
              storagePath: uploadedMeta.storagePath,
              displayName: uploadedMeta.displayName,
              contentType: uploadedMeta.contentType,
              sizeBytes: uploadedMeta.sizeBytes,
            });

            if (savedDoc.replacedOldPath) {
              await fetch('/api/documents/cleanup-replaced', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  clientId: targetClientId,
                  oldStoragePath: savedDoc.replacedOldPath,
                }),
              }).catch(() => undefined);
            }

            // Update local cumulative list for subsequent slots
            cumulativeDocs = [
              ...cumulativeDocs.filter(
                (d) => item.category === 'other' || d.category !== item.category,
              ),
              {
                id: savedDoc.documentId,
                clientId: targetClientId,
                employeeUid: latestClient.employeeUid,
                category: item.category,
                storagePath: uploadedMeta.storagePath,
                displayName: uploadedMeta.displayName,
                contentType: uploadedMeta.contentType,
                sizeBytes: uploadedMeta.sizeBytes,
                uploadedByUid: auth.currentUser?.uid || latestClient.employeeUid,
                uploadedAt: null,
                reviewStatus: 'pending',
                reviewedByUid: null,
                reviewedAt: null,
                reviewNote: null,
              },
            ];
          }
        }
      }

      onToast(
        'success',
        editingClient
          ? 'Client collection record updated.'
          : 'Client collection record, payment, and documents saved.',
      );
      await onSaved(targetClientId);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save client record.');
    } finally {
      setSaving(false);
      setSavingProgressText(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 overflow-y-auto"
    >
      <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full p-6 space-y-5 my-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {editingClient ? 'Edit Client Collection Record' : 'New Client Collection Record'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              All monetary values are stored in exact integer paisa (NPR). Documents are stored
              privately.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="text-slate-400 hover:text-slate-700"
            aria-label="Close form"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          {role === 'admin' ? (
            <div>
              <label htmlFor="cli-owner" className="block text-sm font-medium text-slate-700 mb-1">
                Assigned Employee *
              </label>
              <select
                id="cli-owner"
                value={selectedOwnerUid}
                onChange={(e) => setSelectedOwnerUid(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600 bg-white"
              >
                {activeClaimedEmployees.length === 0 && !editingClient && (
                  <option value="">No active signed-in employees available</option>
                )}
                {editingClient &&
                  !activeClaimedEmployees.some((e) => e.claimedUid === editingClient.employeeUid) && (
                    <option value={editingClient.employeeUid}>
                      {editingClient.employeeId} · {editingClient.employeeName} (Current Owner)
                    </option>
                  )}
                {activeClaimedEmployees.map((emp) => (
                  <option key={emp.id} value={emp.claimedUid || ''}>
                    {emp.employeeId} · {emp.employeeName}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs text-slate-700">
              <span className="text-slate-500">Record Owner:</span>{' '}
              <span className="font-semibold text-slate-900">
                {employeeProfile?.employeeId} · {employeeProfile?.employeeName}
              </span>
            </div>
          )}

          {/* Client Details */}
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="cli-date" className="block text-sm font-medium text-slate-700 mb-1">
                  File Date *
                </label>
                <input
                  id="cli-date"
                  type="date"
                  value={fileDate}
                  onChange={(e) => setFileDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="cli-passport"
                  className="block text-sm font-medium text-slate-700 mb-1"
                >
                  Passport Number *
                </label>
                <input
                  id="cli-passport"
                  type="text"
                  value={passportNumber}
                  onChange={(e) => setPassportNumber(e.target.value.toUpperCase())}
                  placeholder="PA1234567"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  required
                />
              </div>
            </div>

            <div>
              <label htmlFor="cli-name" className="block text-sm font-medium text-slate-700 mb-1">
                Client Full Name *
              </label>
              <input
                id="cli-name"
                type="text"
                value={clientName}
                onChange={(e) => setClientName(e.target.value)}
                placeholder="Candidate full name as per passport"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                required
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="cli-phone" className="block text-sm font-medium text-slate-700 mb-1">
                  Phone Number *
                </label>
                <input
                  id="cli-phone"
                  type="tel"
                  value={phoneNumber}
                  onChange={(e) => setPhoneNumber(e.target.value)}
                  placeholder="+977 98XXXXXXXX"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  required
                />
              </div>

              <div>
                <label htmlFor="cli-email" className="block text-sm font-medium text-slate-700 mb-1">
                  Email (Optional)
                </label>
                <input
                  id="cli-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="client@example.com"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>
            </div>
          </div>

          {/* Collection & Payment Summary */}
          <div className="pt-4 border-t border-slate-200 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              Collection &amp; Payment Amounts (NPR)
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="cli-total" className="block text-xs font-medium text-slate-700 mb-1">
                  Total Collection (NPR) *
                </label>
                <input
                  id="cli-total"
                  type="text"
                  inputMode="decimal"
                  value={totalCollectionInput}
                  onChange={(e) => setTotalCollectionInput(e.target.value)}
                  placeholder="150000.00"
                  className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  required
                />
              </div>

              {editingClient ? (
                <div>
                  <div className="block text-xs font-medium text-slate-700 mb-1">
                    Paid Payment (Derived)
                  </div>
                  <div className="px-3 py-2 text-sm font-mono-tabular font-semibold text-emerald-700 bg-slate-50 border border-slate-200 rounded-lg">
                    {formatPaisaToNpr(liveBalances.netPaidPaisa, false)}
                  </div>
                </div>
              ) : (
                <div>
                  <label
                    htmlFor="cli-paid"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Paid Payment (NPR)
                  </label>
                  <input
                    id="cli-paid"
                    type="text"
                    inputMode="decimal"
                    value={initialPaidInput}
                    onChange={(e) => setInitialPaidInput(e.target.value)}
                    placeholder="0.00"
                    className="w-full px-3 py-2 text-sm font-mono-tabular border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              )}

              <div>
                <div className="block text-xs font-medium text-slate-700 mb-1">
                  Pending Payment (Auto)
                </div>
                <div className="px-3 py-2 text-sm font-mono-tabular font-semibold text-amber-700 bg-slate-50 border border-slate-200 rounded-lg">
                  {formatPaisaToNpr(liveBalances.pendingPaisa, false)}
                </div>
              </div>
            </div>

            {!editingClient && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-slate-50 border border-slate-200 rounded-lg">
                <div>
                  <label
                    htmlFor="cli-pay-date"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Payment Date {hasInitialPayment ? '*' : ''}
                  </label>
                  <input
                    id="cli-pay-date"
                    type="date"
                    value={initialPayDate}
                    onChange={(e) => setInitialPayDate(e.target.value)}
                    className="w-full px-3 py-1.5 text-sm font-mono-tabular border border-slate-300 rounded-lg bg-white"
                    required={hasInitialPayment}
                  />
                </div>
                <div>
                  <label
                    htmlFor="cli-pay-method"
                    className="block text-xs font-medium text-slate-700 mb-1"
                  >
                    Payment Method
                  </label>
                  <select
                    id="cli-pay-method"
                    value={initialPayMethod}
                    onChange={(e) => setInitialPayMethod(e.target.value as PaymentMethod)}
                    className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="cash">Cash</option>
                    <option value="other">Other</option>
                  </select>
                </div>
                {initialPayMethod === 'bank_transfer' && (
                  <>
                    <div>
                      <label
                        htmlFor="cli-pay-ref"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Reference Code {hasInitialPayment ? '*' : ''}
                      </label>
                      <input
                        id="cli-pay-ref"
                        type="text"
                        value={initialPayRef}
                        onChange={(e) => setInitialPayRef(e.target.value)}
                        placeholder="BANK-TXN-88412"
                        maxLength={80}
                        className="w-full px-3 py-1.5 text-sm font-mono-tabular border border-slate-300 rounded-lg bg-white"
                        required={hasInitialPayment}
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="cli-pay-holder"
                        className="block text-xs font-medium text-slate-700 mb-1"
                      >
                        Account Holder Name {hasInitialPayment ? '*' : ''}
                      </label>
                      <input
                        id="cli-pay-holder"
                        type="text"
                        value={initialAccountHolderName}
                        onChange={(e) => setInitialAccountHolderName(e.target.value)}
                        placeholder="Full name on bank account"
                        maxLength={120}
                        className="w-full px-3 py-1.5 text-sm border border-slate-300 rounded-lg bg-white"
                        required={hasInitialPayment}
                      />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          {/* Media & Identity Document Slots */}
          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                Identity &amp; Supporting Documents
              </h3>
              <span className="text-xs text-slate-500">JPEG, PNG, WebP, PDF · Max 10 MB</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {DOCUMENT_SLOTS.filter((s) => s.category !== 'other').map((slot) => {
                const cat = slot.category as Exclude<DocumentCategory, 'other'>;
                const stagedFile = stagedSingleFiles[cat];
                const existingDoc = existingDocs.find((d) => d.category === cat);

                return (
                  <div
                    key={cat}
                    className="p-3 border border-slate-200 rounded-lg bg-slate-50/70 space-y-2"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900">{slot.label}</div>
                        <div className="text-[11px] text-slate-500">Required slot</div>
                      </div>
                      <label className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer shrink-0">
                        <Upload className="w-3 h-3" />
                        {stagedFile || existingDoc ? 'Replace' : 'Choose'}
                        <input
                          type="file"
                          className="sr-only"
                          accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                          onChange={(e) => {
                            const f = e.target.files?.[0] || null;
                            e.target.value = '';
                            handleStageSingleFile(cat, f);
                          }}
                        />
                      </label>
                    </div>

                    {stagedFile ? (
                      <div className="flex items-center justify-between gap-2 text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded px-2.5 py-1.5">
                        <span className="truncate font-medium">{stagedFile.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setStagedSingleFiles((prev) => {
                              const next = { ...prev };
                              delete next[cat];
                              return next;
                            })
                          }
                          aria-label={`Remove ${slot.label}`}
                          className="text-blue-700 hover:text-blue-900 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : existingDoc ? (
                      <div className="flex items-center gap-1.5 text-xs text-emerald-700">
                        <FileCheck className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{existingDoc.displayName}</span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-400">No file selected yet</div>
                    )}
                  </div>
                );
              })}

              {/* Other Documents (Multiple Allowed) */}
              <div className="sm:col-span-2 p-3 border border-slate-200 rounded-lg bg-slate-50/70 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      Other Documents (Optional)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      PPC, medical reports, or supporting papers (multiple files allowed)
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-100 cursor-pointer shrink-0">
                    <Paperclip className="w-3 h-3" />
                    Add Files
                    <input
                      type="file"
                      multiple
                      className="sr-only"
                      accept=".jpg,.jpeg,.png,.webp,.pdf,image/jpeg,image/png,image/webp,application/pdf"
                      onChange={(e) => {
                        const list = e.target.files;
                        handleStageOtherFiles(list);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>

                {stagedOtherFiles.length > 0 && (
                  <div className="space-y-1.5">
                    {stagedOtherFiles.map((f, idx) => (
                      <div
                        key={`${f.name}-${idx}`}
                        className="flex items-center justify-between gap-2 text-xs text-blue-700 bg-blue-50 border border-blue-200 rounded px-2.5 py-1.5"
                      >
                        <span className="truncate">{f.name}</span>
                        <button
                          type="button"
                          onClick={() =>
                            setStagedOtherFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          aria-label={`Remove ${f.name}`}
                          className="text-blue-700 hover:text-blue-900 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>

          {savingProgressText && (
            <div className="p-3 rounded-lg bg-blue-50 border border-blue-200 text-xs text-blue-800 font-medium">
              {savingProgressText}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-60"
            >
              {saving
                ? 'Saving...'
                : editingClient
                  ? 'Save Changes'
                  : 'Create Client File'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
