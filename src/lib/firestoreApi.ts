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
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  calculateClientBalances,
  countUploadedRequiredCategories,
  normalizeEmployeeId,
  normalizePassportNumber,
  type DocumentCategory,
  type DocumentReviewStatus,
  type PaymentMethod,
  type PaymentStatus,
  type UserRole,
} from './domain';

export interface EmployeeInviteRecord {
  id: string;
  employeeId: string;
  employeeName: string;
  email: string;
  role: 'employee';
  active: boolean;
  claimedUid: string | null;
  createdByUid: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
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
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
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
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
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
  createdAt: Timestamp | null;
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
  createdAt: Timestamp | null;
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
  uploadedAt: Timestamp | null;
  reviewStatus: DocumentReviewStatus;
  reviewedByUid: string | null;
  reviewedAt: Timestamp | null;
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
  createdAt: Timestamp | null;
}

function generateId(prefix: string): string {
  const random = crypto.randomUUID().replace(/-/g, '').slice(0, 18);
  return `${prefix}_${random}`;
}

export async function writeAuditLog(params: {
  actorRole: UserRole;
  action: string;
  targetType: AuditLogRecord['targetType'];
  targetId: string;
  summary: string;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const logId = generateId('log');
  const path = `auditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      actorUid: uid,
      actorRole: params.actorRole,
      action: params.action.slice(0, 80),
      targetType: params.targetType,
      targetId: params.targetId.slice(0, 128),
      summary: params.summary.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function fetchEmployeeInvites(): Promise<EmployeeInviteRecord[]> {
  const path = 'employeeInvites';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<EmployeeInviteRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchEmployees(): Promise<EmployeeRecord[]> {
  const path = 'employees';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      uid: d.id,
      ...(d.data() as Omit<EmployeeRecord, 'uid'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createEmployeeInvite(params: {
  employeeId: string;
  employeeName: string;
  email: string;
}): Promise<string> {
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) throw new Error('Authentication required.');

  const normalizedId = normalizeEmployeeId(params.employeeId);
  const normalizedEmail = params.email.trim().toLowerCase();
  const cleanName = params.employeeName.trim();

  // Check uniqueness of Employee ID and Email
  const existingInvites = await fetchEmployeeInvites();
  if (existingInvites.some((e) => e.employeeId === normalizedId)) {
    throw new Error(`Employee ID "${normalizedId}" already exists.`);
  }
  if (existingInvites.some((e) => e.email.toLowerCase() === normalizedEmail)) {
    throw new Error(`Login email "${normalizedEmail}" is already assigned to another employee.`);
  }

  const inviteId = generateId('inv');
  const batch = writeBatch(db);
  batch.set(doc(db, 'employeeInvites', inviteId), {
    employeeId: normalizedId,
    employeeName: cleanName,
    email: normalizedEmail,
    role: 'employee',
    active: true,
    claimedUid: null,
    createdByUid: adminUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const logId = generateId('log');
  batch.set(doc(db, 'auditLogs', logId), {
    actorUid: adminUid,
    actorRole: 'admin',
    action: 'EMPLOYEE_PROVISIONED',
    targetType: 'employee',
    targetId: inviteId,
    summary: `Provisioned employee ${normalizedId} (${cleanName})`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return inviteId;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `employeeInvites/${inviteId}`);
  }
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
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) throw new Error('Authentication required.');

  const normalizedId = normalizeEmployeeId(params.employeeId);
  const normalizedEmail = params.email.trim().toLowerCase();
  const cleanName = params.employeeName.trim();

  const existingInvites = await fetchEmployeeInvites();
  if (existingInvites.some((e) => e.id !== params.inviteId && e.employeeId === normalizedId)) {
    throw new Error(`Employee ID "${normalizedId}" is already assigned to another employee.`);
  }
  if (existingInvites.some((e) => e.id !== params.inviteId && e.email.toLowerCase() === normalizedEmail)) {
    throw new Error(`Email "${normalizedEmail}" is already assigned to another employee.`);
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'employeeInvites', params.inviteId), {
    employeeId: normalizedId,
    employeeName: cleanName,
    email: normalizedEmail,
    active: params.active,
    updatedAt: serverTimestamp(),
  });

  if (params.claimedUid) {
    batch.update(doc(db, 'employees', params.claimedUid), {
      employeeId: normalizedId,
      employeeName: cleanName,
      email: normalizedEmail,
      active: params.active,
      updatedAt: serverTimestamp(),
    });
  }

  const logId = generateId('log');
  batch.set(doc(db, 'auditLogs', logId), {
    actorUid: adminUid,
    actorRole: 'admin',
    action: params.active ? 'EMPLOYEE_UPDATED' : 'EMPLOYEE_DEACTIVATED',
    targetType: 'employee',
    targetId: params.claimedUid || params.inviteId,
    summary: params.reasonSummary.slice(0, 300),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `employeeInvites/${params.inviteId}`);
  }
}

export async function fetchClients(role: UserRole, uid: string): Promise<ClientRecord[]> {
  const path = 'clients';
  try {
    const q =
      role === 'admin'
        ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(300))
        : query(collection(db, path), where('employeeUid', '==', uid), limit(300));
    const snap = await getDocs(q);
    const records = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<ClientRecord, 'id'>),
    }));
    if (role !== 'admin') {
      records.sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
    }
    return records;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchClientById(clientId: string): Promise<ClientRecord | null> {
  const path = `clients/${clientId}`;
  try {
    const snap = await getDoc(doc(db, 'clients', clientId));
    if (!snap.exists()) return null;
    return {
      id: snap.id,
      ...(snap.data() as Omit<ClientRecord, 'id'>),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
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
  const actorUid = auth.currentUser?.uid;
  if (!actorUid) throw new Error('Authentication required.');

  const clientId = generateId('cli');
  const normPassport = normalizePassportNumber(params.passportNumber);
  const batch = writeBatch(db);

  batch.set(doc(db, 'clients', clientId), {
    employeeUid: params.ownerUid,
    employeeId: params.ownerEmployeeId,
    employeeName: params.ownerEmployeeName,
    fileDate: params.fileDate,
    clientName: params.clientName.trim(),
    passportNumber: normPassport,
    email: params.email.trim().toLowerCase(),
    phoneNumber: params.phoneNumber.trim(),
    totalCollectionPaisa: params.totalCollectionPaisa,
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

  const logId = generateId('log');
  batch.set(doc(db, 'auditLogs', logId), {
    actorUid,
    actorRole: params.actorRole,
    action: 'CLIENT_CREATED',
    targetType: 'client',
    targetId: clientId,
    summary: `Created client file for ${params.clientName.trim()} under ${params.ownerEmployeeId}`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return clientId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `clients/${clientId}`);
  }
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
  const actorUid = auth.currentUser?.uid;
  if (!actorUid) throw new Error('Authentication required.');

  const balances = calculateClientBalances(
    params.totalCollectionPaisa,
    params.client.confirmedPaidPaisa,
    params.client.approvedAdjustmentPaisa,
  );

  if (
    params.actorRole === 'employee' &&
    params.totalCollectionPaisa < balances.netPaidPaisa
  ) {
    throw new Error('Total collection cannot be reduced below net paid amount.');
  }

  const normPassport = normalizePassportNumber(params.passportNumber);
  const batch = writeBatch(db);
  const clientRef = doc(db, 'clients', params.client.id);

  const updatePayload: Record<string, unknown> = {
    fileDate: params.fileDate,
    clientName: params.clientName.trim(),
    passportNumber: normPassport,
    email: params.email.trim().toLowerCase(),
    phoneNumber: params.phoneNumber.trim(),
    totalCollectionPaisa: params.totalCollectionPaisa,
    paymentStatus: balances.paymentStatus,
    updatedAt: serverTimestamp(),
  };

  if (params.actorRole === 'admin' && params.reassignOwner) {
    updatePayload.employeeUid = params.reassignOwner.employeeUid;
    updatePayload.employeeId = params.reassignOwner.employeeId;
    updatePayload.employeeName = params.reassignOwner.employeeName;
  }

  batch.update(clientRef, updatePayload);

  const logId = generateId('log');
  batch.set(doc(db, 'auditLogs', logId), {
    actorUid,
    actorRole: params.actorRole,
    action: 'CLIENT_UPDATED',
    targetType: 'client',
    targetId: params.client.id,
    summary: `Updated client file ${params.clientName.trim()}`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `clients/${params.client.id}`);
  }
}

export async function fetchClientPayments(
  clientId: string,
  role: UserRole = 'admin',
  uid?: string,
): Promise<PaymentRecord[]> {
  const path = `clients/${clientId}/payments`;
  const ownerUid = uid || auth.currentUser?.uid;
  try {
    const q =
      role === 'admin'
        ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(200))
        : query(collection(db, path), where('employeeUid', '==', ownerUid || ''), limit(200));
    const snap = await getDocs(q);
    const records = snap.docs.map((d) => ({
      id: d.id,
      clientId,
      ...(d.data() as Omit<PaymentRecord, 'id' | 'clientId'>),
    }));
    if (role !== 'admin') {
      records.sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
    }
    return records;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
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
  const actorUid = auth.currentUser?.uid;
  if (!actorUid) throw new Error('Authentication required.');

  const isBankTransfer = params.paymentMethod === 'bank_transfer';
  const paymentId = generateId('pay');
  const cleanRef = isBankTransfer
    ? params.referenceCode.trim()
    : params.referenceCode.trim() ||
      `${params.paymentMethod.toUpperCase()}-${params.paymentDate.replace(/-/g, '')}-${paymentId.slice(-6).toUpperCase()}`;
  const cleanHolder = isBankTransfer ? (params.accountHolderName || '').trim().slice(0, 120) : '';

  if (isBankTransfer && cleanRef.length < 2) {
    throw new Error('Reference Code is required for bank transfers (minimum 2 characters).');
  }
  if (isBankTransfer && cleanHolder.length < 2) {
    throw new Error('Account Holder Name is required for bank transfers (minimum 2 characters).');
  }
  if (params.amountPaisa <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }

  const nextConfirmedPaid = params.client.confirmedPaidPaisa + params.amountPaisa;
  const nextBalances = calculateClientBalances(
    params.client.totalCollectionPaisa,
    nextConfirmedPaid,
    params.client.approvedAdjustmentPaisa,
  );

  if (nextBalances.netPaidPaisa > params.client.totalCollectionPaisa) {
    throw new Error(
      'Payment exceeds remaining pending collection balance. Contact an administrator for adjustments.',
    );
  }

  const batch = writeBatch(db);

  batch.set(doc(db, 'clients', params.client.id, 'payments', paymentId), {
    employeeUid: params.client.employeeUid,
    amountPaisa: params.amountPaisa,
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

  const logId = generateId('log');
  batch.set(doc(db, 'auditLogs', logId), {
    actorUid,
    actorRole: params.actorRole,
    action: 'PAYMENT_RECORDED',
    targetType: 'payment',
    targetId: paymentId,
    summary: `Recorded ${params.paymentMethod} payment of ${params.amountPaisa} paisa (Ref: ${cleanRef}) for client ${params.client.id}`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return paymentId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `clients/${params.client.id}/payments/${paymentId}`);
  }
}

export async function fetchClientAdjustments(
  clientId: string,
  role: UserRole = 'admin',
  uid?: string,
): Promise<AdjustmentRecord[]> {
  const path = `clients/${clientId}/adjustments`;
  const ownerUid = uid || auth.currentUser?.uid;
  try {
    const q =
      role === 'admin'
        ? query(collection(db, path), orderBy('createdAt', 'desc'), limit(100))
        : query(collection(db, path), where('employeeUid', '==', ownerUid || ''), limit(100));
    const snap = await getDocs(q);
    const records = snap.docs.map((d) => ({
      id: d.id,
      clientId,
      ...(d.data() as Omit<AdjustmentRecord, 'id' | 'clientId'>),
    }));
    if (role !== 'admin') {
      records.sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0));
    }
    return records;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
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
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) throw new Error('Authentication required.');

  const cleanRef = params.referenceCode.trim();
  const cleanReason = params.reason.trim();
  if (cleanRef.length < 2) throw new Error('Reference Code is required.');
  if (cleanReason.length < 5) throw new Error('A detailed reason (at least 5 characters) is required.');
  if (params.amountPaisa <= 0) throw new Error('Adjustment amount must be greater than zero.');

  // 'deduct' (e.g. refund) increases approvedAdjustmentPaisa so netPaid = confirmedPaid - approvedAdjustment decreases.
  // 'credit' decreases approvedAdjustmentPaisa so netPaid increases.
  const delta = params.direction === 'deduct' ? params.amountPaisa : -params.amountPaisa;
  const nextAdjustment = params.client.approvedAdjustmentPaisa + delta;
  const nextBalances = calculateClientBalances(
    params.client.totalCollectionPaisa,
    params.client.confirmedPaidPaisa,
    nextAdjustment,
  );

  const adjustmentId = generateId('adj');
  const batch = writeBatch(db);

  batch.set(doc(db, 'clients', params.client.id, 'adjustments', adjustmentId), {
    employeeUid: params.client.employeeUid,
    type: params.type,
    direction: params.direction,
    amountPaisa: params.amountPaisa,
    referenceCode: cleanRef,
    reason: cleanReason,
    createdByUid: adminUid,
    approvedByUid: adminUid,
    createdAt: serverTimestamp(),
  });

  batch.update(doc(db, 'clients', params.client.id), {
    approvedAdjustmentPaisa: nextAdjustment,
    paymentStatus: nextBalances.paymentStatus,
    updatedAt: serverTimestamp(),
  });

  const logId = generateId('log');
  batch.set(doc(db, 'auditLogs', logId), {
    actorUid: adminUid,
    actorRole: 'admin',
    action: 'ADJUSTMENT_APPROVED',
    targetType: 'adjustment',
    targetId: adjustmentId,
    summary: `Admin ${params.type} (${params.direction}) ${params.amountPaisa} paisa (Ref: ${cleanRef}) for client ${params.client.id}`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return adjustmentId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `clients/${params.client.id}/adjustments/${adjustmentId}`);
  }
}

export async function fetchClientDocuments(
  clientId: string,
  role: UserRole = 'admin',
  uid?: string,
): Promise<ClientDocumentRecord[]> {
  const path = `clients/${clientId}/documents`;
  const ownerUid = uid || auth.currentUser?.uid;
  try {
    const q =
      role === 'admin'
        ? query(collection(db, path), orderBy('uploadedAt', 'desc'), limit(100))
        : query(collection(db, path), where('employeeUid', '==', ownerUid || ''), limit(100));
    const snap = await getDocs(q);
    const records = snap.docs.map((d) => ({
      id: d.id,
      clientId,
      ...(d.data() as Omit<ClientDocumentRecord, 'id' | 'clientId'>),
    }));
    if (role !== 'admin') {
      records.sort((a, b) => (b.uploadedAt?.seconds ?? 0) - (a.uploadedAt?.seconds ?? 0));
    }
    return records;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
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
  const actorUid = auth.currentUser?.uid;
  if (!actorUid) throw new Error('Authentication required.');

  const isSingleSlot = params.category !== 'other';
  const existingSlotDoc = isSingleSlot
    ? params.existingDocs.find((d) => d.category === params.category)
    : undefined;

  const documentId = existingSlotDoc
    ? existingSlotDoc.id
    : isSingleSlot
      ? `slot_${params.category}`
      : generateId('doc');

  const nextCategories = new Set<DocumentCategory>(params.existingDocs.map((d) => d.category));
  nextCategories.add(params.category);
  const nextRequiredCount = countUploadedRequiredCategories(nextCategories);
  const nextDocStatus = nextRequiredCount === 4 ? 'complete' : 'incomplete';

  const batch = writeBatch(db);
  const docRef = doc(db, 'clients', params.client.id, 'documents', documentId);

  if (existingSlotDoc) {
    batch.update(docRef, {
      storagePath: params.storagePath,
      displayName: params.displayName,
      contentType: params.contentType,
      sizeBytes: params.sizeBytes,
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
      displayName: params.displayName,
      contentType: params.contentType,
      sizeBytes: params.sizeBytes,
      uploadedByUid: actorUid,
      uploadedAt: serverTimestamp(),
      reviewStatus: 'pending',
      reviewedByUid: null,
      reviewedAt: null,
      reviewNote: null,
    });
  }

  batch.update(doc(db, 'clients', params.client.id), {
    requiredDocsCount: nextRequiredCount,
    documentStatus: nextDocStatus,
    updatedAt: serverTimestamp(),
  });

  const logId = generateId('log');
  batch.set(doc(db, 'auditLogs', logId), {
    actorUid,
    actorRole: params.actorRole,
    action: existingSlotDoc ? 'DOCUMENT_REPLACED' : 'DOCUMENT_UPLOADED',
    targetType: 'document',
    targetId: documentId,
    summary: `${existingSlotDoc ? 'Replaced' : 'Uploaded'} ${params.category} document (${params.displayName}) for client ${params.client.id}`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    return {
      documentId,
      replacedOldPath: existingSlotDoc?.storagePath,
    };
  } catch (error) {
    handleFirestoreError(
      error,
      existingSlotDoc ? OperationType.UPDATE : OperationType.CREATE,
      `clients/${params.client.id}/documents/${documentId}`,
    );
  }
}

export async function reviewClientDocument(params: {
  clientId: string;
  documentId: string;
  category: DocumentCategory;
  reviewStatus: DocumentReviewStatus;
  reviewNote: string;
}): Promise<void> {
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) throw new Error('Authentication required.');

  const batch = writeBatch(db);
  batch.update(doc(db, 'clients', params.clientId, 'documents', params.documentId), {
    reviewStatus: params.reviewStatus,
    reviewedByUid: adminUid,
    reviewedAt: serverTimestamp(),
    reviewNote: params.reviewNote.trim().slice(0, 300) || null,
  });

  const logId = generateId('log');
  batch.set(doc(db, 'auditLogs', logId), {
    actorUid: adminUid,
    actorRole: 'admin',
    action: 'DOCUMENT_REVIEWED',
    targetType: 'document',
    targetId: params.documentId,
    summary: `Marked ${params.category} as ${params.reviewStatus} for client ${params.clientId}`,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `clients/${params.clientId}/documents/${params.documentId}`,
    );
  }
}

export async function fetchAuditLogs(maxCount = 200): Promise<AuditLogRecord[]> {
  const path = 'auditLogs';
  try {
    const q = query(collection(db, path), orderBy('createdAt', 'desc'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<AuditLogRecord, 'id'>),
    }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateEmployeeInviteOnly(inviteId: string, active: boolean): Promise<void> {
  const path = `employeeInvites/${inviteId}`;
  try {
    await updateDoc(doc(db, 'employeeInvites', inviteId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
