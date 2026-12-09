import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type QueryConstraint,
} from 'firebase/firestore';
import {
  calculateClientBalances,
  normalizeEmployeeId,
  normalizePassportNumber,
  type DocumentCategory,
  type DocumentReviewStatus,
  type PaymentMethod,
  type PaymentStatus,
  type UserRole,
} from './domain';
import { auth, db, handleFirestoreError, OperationType } from './firebase';

export async function getAccessToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export interface EmployeeInviteRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  email: string;
  role: 'employee';
  active: boolean;
  claimedUid: string | null;
  createdByUid: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface EmployeeRecord {
  uid: string;
  employeeId: string;
  employeeName: string;
  email: string;
  authUid: string;
  inviteId: string;
  role: 'employee';
  active: boolean;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface SessionUser {
  uid: string;
  email: string;
  role: UserRole;
  employeeProfile: EmployeeRecord | null;
}

export interface ClientRecord {
  id: string;
  employeeUid: string;
  employeeId: string;
  employeeName: string;
  fileDate: string;
  clientName: string;
  passportNumber: string;
  email: string;
  phoneNumber: string;
  totalCollectionPaisa: number;
  confirmedPaidPaisa: number;
  approvedAdjustmentPaisa: number;
  currency: 'NPR';
  paymentStatus: PaymentStatus;
  documentStatus: 'incomplete' | 'complete';
  requiredDocsCount: number;
  lastPaymentId: string;
  createdByUid: string;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface PaymentRecord {
  id: string;
  clientId: string;
  employeeUid: string;
  amountPaisa: number;
  currency: 'NPR';
  paymentDate: string;
  referenceCode: string;
  paymentMethod: PaymentMethod;
  accountHolderName?: string;
  status: 'confirmed' | 'pending' | 'rejected';
  remarks: string;
  createdByUid: string;
  createdAt: string | null;
}

export interface AdjustmentRecord {
  id: string;
  clientId: string;
  employeeUid: string;
  type: 'refund' | 'correction';
  direction: 'deduct' | 'credit';
  amountPaisa: number;
  referenceCode: string;
  reason: string;
  createdByUid: string;
  approvedByUid: string;
  createdAt: string | null;
}

export interface ClientDocumentRecord {
  id: string;
  clientId: string;
  employeeUid: string;
  category: DocumentCategory;
  storagePath: string;
  displayName: string;
  contentType: string;
  sizeBytes: number;
  uploadedByUid: string;
  uploadedAt: string | null;
  reviewStatus: DocumentReviewStatus;
  reviewedByUid: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

export interface AuditLogRecord {
  id: string;
  actorUid: string;
  actorRole: UserRole;
  action: string;
  targetType: 'auth' | 'employee' | 'client' | 'payment' | 'adjustment' | 'document' | 'report';
  targetId: string;
  summary: string;
  createdAt: string | null;
}

function generateValidId(prefix: string): string {
  const raw =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${raw.slice(0, 22)}`;
}

function toIsoString(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return null;
}

function mapInviteDoc(id: string, data: Record<string, unknown>): EmployeeInviteRecord {
  return {
    id,
    employeeId: String(data.employeeId || ''),
    employeeName: String(data.employeeName || ''),
    email: String(data.email || ''),
    role: 'employee',
    active: Boolean(data.active),
    claimedUid: typeof data.claimedUid === 'string' && data.claimedUid ? data.claimedUid : null,
    createdByUid: String(data.createdByUid || ''),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapClientDoc(id: string, data: Record<string, unknown>): ClientRecord {
  return {
    id,
    employeeUid: String(data.employeeUid || ''),
    employeeId: String(data.employeeId || ''),
    employeeName: String(data.employeeName || ''),
    fileDate: String(data.fileDate || ''),
    clientName: String(data.clientName || ''),
    passportNumber: String(data.passportNumber || ''),
    email: String(data.email || ''),
    phoneNumber: String(data.phoneNumber || ''),
    totalCollectionPaisa: Number(data.totalCollectionPaisa || 0),
    confirmedPaidPaisa: Number(data.confirmedPaidPaisa || 0),
    approvedAdjustmentPaisa: Number(data.approvedAdjustmentPaisa || 0),
    currency: 'NPR',
    paymentStatus: (data.paymentStatus as PaymentStatus) || 'unpaid',
    documentStatus: data.documentStatus === 'complete' ? 'complete' : 'incomplete',
    requiredDocsCount: Number(data.requiredDocsCount || 0),
    lastPaymentId: String(data.lastPaymentId || ''),
    createdByUid: String(data.createdByUid || ''),
    createdAt: toIsoString(data.createdAt),
    updatedAt: toIsoString(data.updatedAt),
  };
}

function mapPaymentDoc(
  clientId: string,
  id: string,
  data: Record<string, unknown>,
): PaymentRecord {
  return {
    id,
    clientId,
    employeeUid: String(data.employeeUid || ''),
    amountPaisa: Number(data.amountPaisa || 0),
    currency: 'NPR',
    paymentDate: String(data.paymentDate || ''),
    referenceCode: String(data.referenceCode || ''),
    paymentMethod: (data.paymentMethod as PaymentMethod) || 'bank_transfer',
    accountHolderName: typeof data.accountHolderName === 'string' ? data.accountHolderName : '',
    status: (data.status as PaymentRecord['status']) || 'confirmed',
    remarks: String(data.remarks || ''),
    createdByUid: String(data.createdByUid || ''),
    createdAt: toIsoString(data.createdAt),
  };
}

function mapAdjustmentDoc(
  clientId: string,
  id: string,
  data: Record<string, unknown>,
): AdjustmentRecord {
  return {
    id,
    clientId,
    employeeUid: String(data.employeeUid || ''),
    type: data.type === 'correction' ? 'correction' : 'refund',
    direction: data.direction === 'credit' ? 'credit' : 'deduct',
    amountPaisa: Number(data.amountPaisa || 0),
    referenceCode: String(data.referenceCode || ''),
    reason: String(data.reason || ''),
    createdByUid: String(data.createdByUid || ''),
    approvedByUid: String(data.approvedByUid || ''),
    createdAt: toIsoString(data.createdAt),
  };
}

function mapDocumentRecord(
  clientId: string,
  id: string,
  data: Record<string, unknown>,
): ClientDocumentRecord {
  return {
    id,
    clientId,
    employeeUid: String(data.employeeUid || ''),
    category: (data.category as DocumentCategory) || 'other',
    storagePath: String(data.storagePath || ''),
    displayName: String(data.displayName || ''),
    contentType: String(data.contentType || 'application/pdf'),
    sizeBytes: Number(data.sizeBytes || 0),
    uploadedByUid: String(data.uploadedByUid || ''),
    uploadedAt: toIsoString(data.uploadedAt),
    reviewStatus: (data.reviewStatus as DocumentReviewStatus) || 'pending',
    reviewedByUid: typeof data.reviewedByUid === 'string' ? data.reviewedByUid : null,
    reviewedAt: toIsoString(data.reviewedAt),
    reviewNote: typeof data.reviewNote === 'string' ? data.reviewNote : null,
  };
}

function requireSignedInUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Authentication required. Please sign in.');
  }
  return uid;
}

// -----------------------------------------------------------------------------
// Portal Data APIs (Firebase Cloud Firestore)
// -----------------------------------------------------------------------------

export async function writeAuditLog(params: {
  actorRole: UserRole;
  action: string;
  targetType: AuditLogRecord['targetType'];
  targetId: string;
  summary: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const logId = generateValidId('log');
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      actorUid: uid,
      actorRole: params.actorRole,
      action: params.action.slice(0, 80),
      targetType: params.targetType,
      targetId: (params.targetId || 'portal').slice(0, 128),
      summary: params.summary.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function fetchEmployeeInvites(): Promise<EmployeeInviteRecord[]> {
  const path = 'employeeInvites';
  try {
    const q = query(collection(db, path), orderBy('employeeId', 'asc'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapInviteDoc(d.id, d.data()));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createEmployeeInvite(params: {
  employeeId: string;
  employeeName: string;
  email: string;
}): Promise<string> {
  const uid = requireSignedInUid();
  const normalizedId = normalizeEmployeeId(params.employeeId);
  const cleanName = params.employeeName.trim().slice(0, 120);
  const cleanEmail = params.email.trim().toLowerCase().slice(0, 200);

  const existingInvites = await fetchEmployeeInvites();
  if (existingInvites.some((i) => i.employeeId === normalizedId)) {
    throw new Error(`Employee ID ${normalizedId} already exists.`);
  }
  if (existingInvites.some((i) => i.email.toLowerCase() === cleanEmail)) {
    throw new Error(`An employee record already exists for ${cleanEmail}.`);
  }

  const inviteId = generateValidId('inv');
  const path = `employeeInvites/${inviteId}`;
  try {
    await setDoc(doc(db, 'employeeInvites', inviteId), {
      employeeId: normalizedId,
      employeeName: cleanName,
      email: cleanEmail,
      role: 'employee',
      active: true,
      claimedUid: null,
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  await writeAuditLog({
    actorRole: 'admin',
    action: 'EMPLOYEE_PROVISIONED',
    targetType: 'employee',
    targetId: inviteId,
    summary: `Provisioned employee ${normalizedId} (${cleanName}) for ${cleanEmail}`,
  }).catch(() => undefined);

  return inviteId;
}

export async function updateEmployeeProfileAndStatus(params: {
  inviteId: string;
  claimedUid: string | null;
  employeeId: string;
  employeeName: string;
  email: string;
  active: boolean;
  reasonSummary: string;
}): Promise<void> {
  requireSignedInUid();
  const normalizedId = normalizeEmployeeId(params.employeeId);
  const cleanName = params.employeeName.trim().slice(0, 120);
  const cleanEmail = params.email.trim().toLowerCase().slice(0, 200);

  const batch = writeBatch(db);
  batch.update(doc(db, 'employeeInvites', params.inviteId), {
    employeeId: normalizedId,
    employeeName: cleanName,
    email: cleanEmail,
    active: params.active,
    updatedAt: serverTimestamp(),
  });

  if (params.claimedUid) {
    batch.update(doc(db, 'employees', params.claimedUid), {
      employeeId: normalizedId,
      employeeName: cleanName,
      email: cleanEmail,
      active: params.active,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `employeeInvites/${params.inviteId}`);
  }

  await writeAuditLog({
    actorRole: 'admin',
    action: params.active ? 'EMPLOYEE_UPDATED' : 'EMPLOYEE_DEACTIVATED',
    targetType: 'employee',
    targetId: params.inviteId,
    summary: params.reasonSummary.slice(0, 300),
  }).catch(() => undefined);
}

export async function fetchClients(role: UserRole, uid: string): Promise<ClientRecord[]> {
  const path = 'clients';
  try {
    const constraints: QueryConstraint[] =
      role === 'admin'
        ? [orderBy('fileDate', 'desc'), limit(250)]
        : [where('employeeUid', '==', uid), limit(250)];
    const q = query(collection(db, path), ...constraints);
    const snap = await getDocs(q);
    const list = snap.docs.map((d) => mapClientDoc(d.id, d.data()));
    return list.sort((a, b) => b.fileDate.localeCompare(a.fileDate));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchClientById(clientId: string): Promise<ClientRecord | null> {
  const path = `clients/${clientId}`;
  try {
    const snap = await getDoc(doc(db, 'clients', clientId));
    if (!snap.exists()) return null;
    return mapClientDoc(snap.id, snap.data());
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
  }
}

export async function createClientRecord(params: {
  actorRole: UserRole;
  ownerUid: string;
  ownerEmployeeId: string;
  ownerEmployeeName: string;
  fileDate: string;
  clientName: string;
  passportNumber: string;
  email: string;
  phoneNumber: string;
  totalCollectionPaisa: number;
}): Promise<string> {
  const actorUid = requireSignedInUid();
  const clientId = generateValidId('cl');
  const cleanName = params.clientName.trim().slice(0, 120);
  const cleanPassport = normalizePassportNumber(params.passportNumber);
  const cleanEmail = params.email.trim().toLowerCase().slice(0, 200);
  const cleanPhone = params.phoneNumber.trim().slice(0, 24);
  const totalPaisa = Math.round(params.totalCollectionPaisa);

  const path = `clients/${clientId}`;
  try {
    await setDoc(doc(db, 'clients', clientId), {
      employeeUid: params.ownerUid,
      employeeId: normalizeEmployeeId(params.ownerEmployeeId),
      employeeName: params.ownerEmployeeName.trim().slice(0, 120),
      fileDate: params.fileDate,
      clientName: cleanName,
      passportNumber: cleanPassport,
      email: cleanEmail,
      phoneNumber: cleanPhone,
      totalCollectionPaisa: totalPaisa,
      confirmedPaidPaisa: 0,
      approvedAdjustmentPaisa: 0,
      currency: 'NPR',
      paymentStatus: 'unpaid',
      documentStatus: 'incomplete',
      requiredDocsCount: 0,
      lastPaymentId: '',
      createdByUid: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  await writeAuditLog({
    actorRole: params.actorRole,
    action: 'CLIENT_CREATED',
    targetType: 'client',
    targetId: clientId,
    summary: `Created client file ${cleanName} (${cleanPassport}) under ${params.ownerEmployeeId}`,
  }).catch(() => undefined);

  return clientId;
}

export async function updateClientRecord(params: {
  actorRole: UserRole;
  client: ClientRecord;
  fileDate: string;
  clientName: string;
  passportNumber: string;
  email: string;
  phoneNumber: string;
  totalCollectionPaisa: number;
  reassignOwner?: {
    employeeUid: string;
    employeeId: string;
    employeeName: string;
  };
}): Promise<void> {
  requireSignedInUid();
  const totalPaisa = Math.round(params.totalCollectionPaisa);
  const balances = calculateClientBalances(
    totalPaisa,
    params.client.confirmedPaidPaisa,
    params.client.approvedAdjustmentPaisa,
  );

  if (params.actorRole === 'employee' && totalPaisa < balances.netPaidPaisa) {
    throw new Error('Total collection cannot be reduced below net paid amount.');
  }

  const updatePayload: Record<string, unknown> = {
    fileDate: params.fileDate,
    clientName: params.clientName.trim().slice(0, 120),
    passportNumber: normalizePassportNumber(params.passportNumber),
    email: params.email.trim().toLowerCase().slice(0, 200),
    phoneNumber: params.phoneNumber.trim().slice(0, 24),
    totalCollectionPaisa: totalPaisa,
    paymentStatus: balances.paymentStatus,
    updatedAt: serverTimestamp(),
  };

  if (params.actorRole === 'admin' && params.reassignOwner) {
    updatePayload.employeeUid = params.reassignOwner.employeeUid;
    updatePayload.employeeId = normalizeEmployeeId(params.reassignOwner.employeeId);
    updatePayload.employeeName = params.reassignOwner.employeeName.trim().slice(0, 120);
  }

  const path = `clients/${params.client.id}`;
  try {
    await updateDoc(doc(db, 'clients', params.client.id), updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  await writeAuditLog({
    actorRole: params.actorRole,
    action: 'CLIENT_UPDATED',
    targetType: 'client',
    targetId: params.client.id,
    summary: `Updated client file ${params.clientName.trim()}`,
  }).catch(() => undefined);
}

export async function fetchClientPayments(
  clientId: string,
  role: UserRole = 'admin',
  uid?: string,
): Promise<PaymentRecord[]> {
  const path = `clients/${clientId}/payments`;
  try {
    const ownerUid = uid || auth.currentUser?.uid || '';
    const constraints: QueryConstraint[] =
      role === 'admin'
        ? [orderBy('paymentDate', 'desc'), limit(200)]
        : [where('employeeUid', '==', ownerUid), limit(200)];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    return snap.docs
      .map((d) => mapPaymentDoc(clientId, d.id, d.data()))
      .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addClientPayment(params: {
  actorRole: UserRole;
  client: ClientRecord;
  amountPaisa: number;
  paymentDate: string;
  referenceCode: string;
  paymentMethod: PaymentMethod;
  accountHolderName?: string;
  remarks: string;
}): Promise<string> {
  const actorUid = requireSignedInUid();
  const isBankTransfer = params.paymentMethod === 'bank_transfer';
  const cleanRef =
    params.referenceCode.trim().slice(0, 80) ||
    (isBankTransfer
      ? ''
      : `${params.paymentMethod === 'cash' ? 'CASH' : 'OTHER'}-${params.paymentDate.replace(/-/g, '')}`);
  const cleanHolder = isBankTransfer ? (params.accountHolderName || '').trim().slice(0, 120) : '';

  if (cleanRef.length < 2) {
    throw new Error('Reference Code is required (minimum 2 characters).');
  }
  if (isBankTransfer && cleanHolder.length < 2) {
    throw new Error('Account Holder Name is required for bank transfers (minimum 2 characters).');
  }
  const amountPaisa = Math.round(params.amountPaisa);
  if (amountPaisa <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  const nextConfirmedPaid = params.client.confirmedPaidPaisa + amountPaisa;
  if (
    params.actorRole === 'employee' &&
    nextConfirmedPaid - params.client.approvedAdjustmentPaisa > params.client.totalCollectionPaisa
  ) {
    throw new Error('Payment exceeds pending collection balance.');
  }

  const nextBalances = calculateClientBalances(
    params.client.totalCollectionPaisa,
    nextConfirmedPaid,
    params.client.approvedAdjustmentPaisa,
  );

  const paymentId = generateValidId('pay');
  const batch = writeBatch(db);

  batch.set(doc(db, 'clients', params.client.id, 'payments', paymentId), {
    employeeUid: params.client.employeeUid,
    amountPaisa,
    currency: 'NPR',
    paymentDate: params.paymentDate,
    referenceCode: cleanRef,
    paymentMethod: params.paymentMethod,
    accountHolderName: cleanHolder,
    status: 'confirmed',
    remarks: params.remarks.trim().slice(0, 300),
    createdByUid: actorUid,
    createdAt: serverTimestamp(),
  });

  batch.update(doc(db, 'clients', params.client.id), {
    confirmedPaidPaisa: nextConfirmedPaid,
    paymentStatus: nextBalances.paymentStatus,
    lastPaymentId: paymentId,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `clients/${params.client.id}/payments/${paymentId}`);
  }

  await writeAuditLog({
    actorRole: params.actorRole,
    action: 'PAYMENT_RECORDED',
    targetType: 'payment',
    targetId: paymentId,
    summary: `Recorded NPR ${(amountPaisa / 100).toFixed(2)} (${cleanRef}) for ${params.client.clientName}`,
  }).catch(() => undefined);

  return paymentId;
}

export async function fetchClientAdjustments(
  clientId: string,
  role: UserRole = 'admin',
  uid?: string,
): Promise<AdjustmentRecord[]> {
  const path = `clients/${clientId}/adjustments`;
  try {
    const ownerUid = uid || auth.currentUser?.uid || '';
    const constraints: QueryConstraint[] =
      role === 'admin'
        ? [orderBy('createdAt', 'desc'), limit(100)]
        : [where('employeeUid', '==', ownerUid), limit(100)];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    return snap.docs.map((d) => mapAdjustmentDoc(clientId, d.id, d.data()));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function addAdminAdjustment(params: {
  client: ClientRecord;
  type: 'refund' | 'correction';
  direction: 'deduct' | 'credit';
  amountPaisa: number;
  referenceCode: string;
  reason: string;
}): Promise<string> {
  const actorUid = requireSignedInUid();
  const cleanRef = params.referenceCode.trim().slice(0, 80);
  const cleanReason = params.reason.trim().slice(0, 500);
  const amountPaisa = Math.round(params.amountPaisa);

  if (cleanRef.length < 2) throw new Error('Reference Code is required.');
  if (cleanReason.length < 5) throw new Error('A detailed reason (at least 5 characters) is required.');
  if (amountPaisa <= 0) throw new Error('Adjustment amount must be greater than zero.');

  const delta = params.direction === 'deduct' ? amountPaisa : -amountPaisa;
  const nextApprovedAdjustment = params.client.approvedAdjustmentPaisa + delta;
  const nextBalances = calculateClientBalances(
    params.client.totalCollectionPaisa,
    params.client.confirmedPaidPaisa,
    nextApprovedAdjustment,
  );

  const adjustmentId = generateValidId('adj');
  const batch = writeBatch(db);

  batch.set(doc(db, 'clients', params.client.id, 'adjustments', adjustmentId), {
    employeeUid: params.client.employeeUid,
    type: params.type,
    direction: params.direction,
    amountPaisa,
    referenceCode: cleanRef,
    reason: cleanReason,
    createdByUid: actorUid,
    approvedByUid: actorUid,
    createdAt: serverTimestamp(),
  });

  batch.update(doc(db, 'clients', params.client.id), {
    approvedAdjustmentPaisa: nextApprovedAdjustment,
    paymentStatus: nextBalances.paymentStatus,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.WRITE,
      `clients/${params.client.id}/adjustments/${adjustmentId}`,
    );
  }

  await writeAuditLog({
    actorRole: 'admin',
    action: 'ADJUSTMENT_APPROVED',
    targetType: 'adjustment',
    targetId: adjustmentId,
    summary: `${params.type} (${params.direction}) NPR ${(amountPaisa / 100).toFixed(2)} [${cleanRef}] for ${params.client.clientName}`,
  }).catch(() => undefined);

  return adjustmentId;
}

export async function fetchClientDocuments(
  clientId: string,
  role: UserRole = 'admin',
  uid?: string,
): Promise<ClientDocumentRecord[]> {
  const path = `clients/${clientId}/documents`;
  try {
    const ownerUid = uid || auth.currentUser?.uid || '';
    const constraints: QueryConstraint[] =
      role === 'admin'
        ? [limit(100)]
        : [where('employeeUid', '==', ownerUid), limit(100)];
    const snap = await getDocs(query(collection(db, path), ...constraints));
    return snap.docs.map((d) => mapDocumentRecord(clientId, d.id, d.data()));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function saveUploadedClientDocument(params: {
  actorRole: UserRole;
  client: ClientRecord;
  existingDocs: ClientDocumentRecord[];
  category: DocumentCategory;
  storagePath: string;
  displayName: string;
  contentType: string;
  sizeBytes: number;
}): Promise<{ documentId: string; replacedOldPath?: string }> {
  const actorUid = requireSignedInUid();
  const isSingleSlot = params.category !== 'other';
  const existingSlotDoc = isSingleSlot
    ? params.existingDocs.find((d) => d.category === params.category)
    : undefined;

  const docId = existingSlotDoc ? existingSlotDoc.id : generateValidId('doc');
  const replacedOldPath = existingSlotDoc ? existingSlotDoc.storagePath : undefined;

  const nextRequiredCategories = new Set(
    params.existingDocs.map((d) => d.category).filter((c) => c !== 'other'),
  );
  if (params.category !== 'other') {
    nextRequiredCategories.add(params.category);
  }
  const requiredDocsCount = Math.min(4, nextRequiredCategories.size);
  const documentStatus = requiredDocsCount >= 4 ? 'complete' : 'incomplete';

  const batch = writeBatch(db);
  const docRef = doc(db, 'clients', params.client.id, 'documents', docId);

  if (existingSlotDoc) {
    batch.update(docRef, {
      storagePath: params.storagePath,
      displayName: params.displayName.slice(0, 180),
      contentType: params.contentType,
      sizeBytes: Math.round(params.sizeBytes),
      uploadedByUid: actorUid,
      uploadedAt: serverTimestamp(),
      reviewStatus: 'pending',
      reviewedByUid: null,
      reviewedAt: null,
      reviewNote: null,
    });
  } else {
    batch.set(docRef, {
      employeeUid: params.client.employeeUid,
      category: params.category,
      storagePath: params.storagePath,
      displayName: params.displayName.slice(0, 180),
      contentType: params.contentType,
      sizeBytes: Math.round(params.sizeBytes),
      uploadedByUid: actorUid,
      uploadedAt: serverTimestamp(),
      reviewStatus: 'pending',
      reviewedByUid: null,
      reviewedAt: null,
      reviewNote: null,
    });
  }

  batch.update(doc(db, 'clients', params.client.id), {
    requiredDocsCount,
    documentStatus,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `clients/${params.client.id}/documents/${docId}`);
  }

  await writeAuditLog({
    actorRole: params.actorRole,
    action: existingSlotDoc ? 'DOCUMENT_REPLACED' : 'DOCUMENT_UPLOADED',
    targetType: 'document',
    targetId: docId,
    summary: `${existingSlotDoc ? 'Replaced' : 'Uploaded'} ${params.category} (${params.displayName}) for ${params.client.clientName}`,
  }).catch(() => undefined);

  return { documentId: docId, replacedOldPath };
}

export async function reviewClientDocument(params: {
  clientId: string;
  documentId: string;
  category: DocumentCategory;
  reviewStatus: DocumentReviewStatus;
  reviewNote: string;
}): Promise<void> {
  const actorUid = requireSignedInUid();
  const path = `clients/${params.clientId}/documents/${params.documentId}`;
  try {
    await updateDoc(doc(db, 'clients', params.clientId, 'documents', params.documentId), {
      reviewStatus: params.reviewStatus,
      reviewedByUid: actorUid,
      reviewedAt: serverTimestamp(),
      reviewNote: params.reviewNote.trim().slice(0, 300),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }

  await writeAuditLog({
    actorRole: 'admin',
    action: 'DOCUMENT_REVIEWED',
    targetType: 'document',
    targetId: params.documentId,
    summary: `Marked ${params.category} as ${params.reviewStatus}${params.reviewNote.trim() ? `: ${params.reviewNote.trim()}` : ''}`,
  }).catch(() => undefined);
}

export async function fetchAuditLogs(maxCount = 200): Promise<AuditLogRecord[]> {
  const path = 'auditLogs';
  try {
    const q = query(
      collection(db, path),
      orderBy('createdAt', 'desc'),
      limit(Math.min(500, Math.max(1, maxCount))),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        actorUid: String(data.actorUid || ''),
        actorRole: data.actorRole === 'admin' ? 'admin' : 'employee',
        action: String(data.action || ''),
        targetType: (data.targetType as AuditLogRecord['targetType']) || 'auth',
        targetId: String(data.targetId || ''),
        summary: String(data.summary || ''),
        createdAt: toIsoString(data.createdAt),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}
