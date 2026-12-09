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

/**
 * Session Bearer Token held strictly in JS memory (never written to localStorage/sessionStorage).
 */
let memoryAccessToken: string | null = null;

export function setAccessToken(token: string | null): void {
  memoryAccessToken = token && token.trim() ? token.trim() : null;
}

export async function getAccessToken(): Promise<string | null> {
  return memoryAccessToken;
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

export interface AuthBootstrapStatus {
  needsAdminSetup: boolean;
  adminEmail: string;
  envBootstrapConfigured: boolean;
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

export class ApiRequestError extends Error {
  public readonly statusCode: number;
  public readonly deactivated?: boolean;

  constructor(message: string, statusCode: number, deactivated?: boolean) {
    super(message);
    this.statusCode = statusCode;
    this.deactivated = deactivated;
  }
}

async function apiFetch<T>(
  path: string,
  options: {
    method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
    body?: unknown;
    requireAuth?: boolean;
  } = {},
): Promise<T> {
  const { method = 'GET', body, requireAuth = true } = options;
  const headers: Record<string, string> = {};

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (requireAuth) {
    const token = memoryAccessToken;
    if (!token) {
      throw new ApiRequestError('Authentication required. Please sign in.', 401);
    }
    headers.Authorization = `Bearer ${token}`;
  } else if (memoryAccessToken) {
    headers.Authorization = `Bearer ${memoryAccessToken}`;
  }

  const resp = await fetch(path, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });

  const contentType = resp.headers.get('content-type') || '';
  const isJson = contentType.includes('application/json');
  const payload = isJson
    ? ((await resp.json().catch(() => ({}))) as T & {
        error?: string;
        deactivated?: boolean;
      })
    : ({} as T & { error?: string; deactivated?: boolean });

  if (!resp.ok) {
    if (resp.status === 404 && !payload?.error) {
      throw new ApiRequestError(
        'Node.js + SQLite backend API was not found (404). This portal cannot run on static-only hosting (such as Vercel); start the full Node.js server with "npm run build && npm start".',
        404,
      );
    }
    throw new ApiRequestError(
      payload?.error || `Request failed (${resp.status}).`,
      resp.status,
      payload?.deactivated,
    );
  }

  if (!isJson) {
    throw new ApiRequestError(
      'Backend API returned HTML instead of JSON. Ensure the Node.js Express server (server.ts) is serving this app.',
      502,
    );
  }

  return payload;
}

// -----------------------------------------------------------------------------
// Authentication APIs (Node.js Internal SQLite)
// -----------------------------------------------------------------------------

export async function fetchAuthBootstrapStatus(): Promise<AuthBootstrapStatus> {
  const data = await apiFetch<AuthBootstrapStatus>('/api/auth/bootstrap-status', {
    requireAuth: false,
  });
  if (typeof data?.needsAdminSetup !== 'boolean') {
    throw new ApiRequestError('Unexpected bootstrap response from server.', 502);
  }
  return data;
}

export async function setupAdminAccount(
  email: string,
  password: string,
): Promise<{ token: string; user: SessionUser }> {
  return apiFetch<{ token: string; user: SessionUser }>('/api/auth/setup-admin', {
    method: 'POST',
    body: { email, password },
    requireAuth: false,
  });
}

export async function activateEmployeeAccount(
  email: string,
  password: string,
): Promise<{ token: string; user: SessionUser }> {
  return apiFetch<{ token: string; user: SessionUser }>('/api/auth/activate-employee', {
    method: 'POST',
    body: { email, password },
    requireAuth: false,
  });
}

export async function loginAccount(
  email: string,
  password: string,
): Promise<{ token: string; user: SessionUser }> {
  return apiFetch<{ token: string; user: SessionUser }>('/api/auth/login', {
    method: 'POST',
    body: { email, password },
    requireAuth: false,
  });
}

export async function fetchCurrentSession(): Promise<{ user: SessionUser }> {
  return apiFetch<{ user: SessionUser }>('/api/auth/me', { requireAuth: true });
}

export async function logoutAccount(): Promise<void> {
  await apiFetch<{ ok: boolean }>('/api/auth/logout', {
    method: 'POST',
    requireAuth: false,
  }).catch(() => undefined);
}

// -----------------------------------------------------------------------------
// Portal Data APIs (Node.js Internal SQLite)
// -----------------------------------------------------------------------------

export async function writeAuditLog(params: {
  actorRole: UserRole;
  action: string;
  targetType: AuditLogRecord['targetType'];
  targetId: string;
  summary: string;
}): Promise<void> {
  if (!memoryAccessToken) return;
  await apiFetch('/api/audit-logs', {
    method: 'POST',
    body: {
      action: params.action.slice(0, 80),
      targetType: params.targetType,
      targetId: params.targetId.slice(0, 128),
      summary: params.summary.slice(0, 300),
    },
  });
}

export async function fetchEmployeeInvites(): Promise<EmployeeInviteRecord[]> {
  const data = await apiFetch<{ invites: EmployeeInviteRecord[] }>('/api/employees/invites');
  return data.invites || [];
}

export async function createEmployeeInvite(params: {
  employeeId: string;
  employeeName: string;
  email: string;
  initialPassword?: string;
}): Promise<string> {
  const data = await apiFetch<{ id: string }>('/api/employees/invites', {
    method: 'POST',
    body: {
      employeeId: normalizeEmployeeId(params.employeeId),
      employeeName: params.employeeName.trim(),
      email: params.email.trim().toLowerCase(),
      initialPassword: params.initialPassword?.trim() || undefined,
    },
  });
  return data.id;
}

export async function updateEmployeeProfileAndStatus(params: {
  inviteId: string;
  claimedUid: string | null;
  employeeId: string;
  employeeName: string;
  email: string;
  active: boolean;
  newPassword?: string;
  reasonSummary: string;
}): Promise<void> {
  await apiFetch(`/api/employees/invites/${encodeURIComponent(params.inviteId)}`, {
    method: 'PATCH',
    body: {
      employeeId: normalizeEmployeeId(params.employeeId),
      employeeName: params.employeeName.trim(),
      email: params.email.trim().toLowerCase(),
      active: params.active,
      newPassword: params.newPassword?.trim() || undefined,
      reasonSummary: params.reasonSummary,
    },
  });
}

export async function fetchClients(_role: UserRole, _uid: string): Promise<ClientRecord[]> {
  const data = await apiFetch<{ clients: ClientRecord[] }>('/api/clients');
  return data.clients || [];
}

export async function fetchClientById(clientId: string): Promise<ClientRecord | null> {
  try {
    const data = await apiFetch<{ client: ClientRecord }>(
      `/api/clients/${encodeURIComponent(clientId)}`,
    );
    return data.client || null;
  } catch (err) {
    if (err instanceof ApiRequestError && err.statusCode === 404) {
      return null;
    }
    throw err;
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
  const data = await apiFetch<{ id: string }>('/api/clients', {
    method: 'POST',
    body: {
      ownerUid: params.ownerUid,
      ownerEmployeeId: params.ownerEmployeeId,
      ownerEmployeeName: params.ownerEmployeeName,
      fileDate: params.fileDate,
      clientName: params.clientName.trim(),
      passportNumber: normalizePassportNumber(params.passportNumber),
      email: params.email.trim().toLowerCase(),
      phoneNumber: params.phoneNumber.trim(),
      totalCollectionPaisa: params.totalCollectionPaisa,
    },
  });
  return data.id;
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

  await apiFetch(`/api/clients/${encodeURIComponent(params.client.id)}`, {
    method: 'PATCH',
    body: {
      fileDate: params.fileDate,
      clientName: params.clientName.trim(),
      passportNumber: normalizePassportNumber(params.passportNumber),
      email: params.email.trim().toLowerCase(),
      phoneNumber: params.phoneNumber.trim(),
      totalCollectionPaisa: params.totalCollectionPaisa,
      reassignOwner: params.reassignOwner,
    },
  });
}

export async function fetchClientPayments(
  clientId: string,
  _role: UserRole = 'admin',
  _uid?: string,
): Promise<PaymentRecord[]> {
  const data = await apiFetch<{ payments: PaymentRecord[] }>(
    `/api/clients/${encodeURIComponent(clientId)}/payments`,
  );
  return data.payments || [];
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
  const isBankTransfer = params.paymentMethod === 'bank_transfer';
  const cleanRef = params.referenceCode.trim();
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

  const data = await apiFetch<{ id: string }>(
    `/api/clients/${encodeURIComponent(params.client.id)}/payments`,
    {
      method: 'POST',
      body: {
        amountPaisa: params.amountPaisa,
        paymentDate: params.paymentDate,
        referenceCode: cleanRef,
        paymentMethod: params.paymentMethod,
        accountHolderName: cleanHolder,
        remarks: params.remarks.trim().slice(0, 300),
      },
    },
  );
  return data.id;
}

export async function fetchClientAdjustments(
  clientId: string,
  _role: UserRole = 'admin',
  _uid?: string,
): Promise<AdjustmentRecord[]> {
  const data = await apiFetch<{ adjustments: AdjustmentRecord[] }>(
    `/api/clients/${encodeURIComponent(clientId)}/adjustments`,
  );
  return data.adjustments || [];
}

export async function addAdminAdjustment(params: {
  client: ClientRecord;
  type: 'refund' | 'correction';
  direction: 'deduct' | 'credit';
  amountPaisa: number;
  referenceCode: string;
  reason: string;
}): Promise<string> {
  const cleanRef = params.referenceCode.trim();
  const cleanReason = params.reason.trim();
  if (cleanRef.length < 2) throw new Error('Reference Code is required.');
  if (cleanReason.length < 5) throw new Error('A detailed reason (at least 5 characters) is required.');
  if (params.amountPaisa <= 0) throw new Error('Adjustment amount must be greater than zero.');

  const data = await apiFetch<{ id: string }>(
    `/api/clients/${encodeURIComponent(params.client.id)}/adjustments`,
    {
      method: 'POST',
      body: {
        type: params.type,
        direction: params.direction,
        amountPaisa: params.amountPaisa,
        referenceCode: cleanRef,
        reason: cleanReason,
      },
    },
  );
  return data.id;
}

export async function fetchClientDocuments(
  clientId: string,
  _role: UserRole = 'admin',
  _uid?: string,
): Promise<ClientDocumentRecord[]> {
  const data = await apiFetch<{ documents: ClientDocumentRecord[] }>(
    `/api/clients/${encodeURIComponent(clientId)}/documents`,
  );
  return data.documents || [];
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
  return apiFetch<{ documentId: string; replacedOldPath?: string }>(
    `/api/clients/${encodeURIComponent(params.client.id)}/documents`,
    {
      method: 'POST',
      body: {
        category: params.category,
        storagePath: params.storagePath,
        displayName: params.displayName,
        contentType: params.contentType,
        sizeBytes: params.sizeBytes,
      },
    },
  );
}

export async function reviewClientDocument(params: {
  clientId: string;
  documentId: string;
  category: DocumentCategory;
  reviewStatus: DocumentReviewStatus;
  reviewNote: string;
}): Promise<void> {
  await apiFetch(
    `/api/clients/${encodeURIComponent(params.clientId)}/documents/${encodeURIComponent(params.documentId)}/review`,
    {
      method: 'PATCH',
      body: {
        category: params.category,
        reviewStatus: params.reviewStatus,
        reviewNote: params.reviewNote,
      },
    },
  );
}

export async function fetchAuditLogs(maxCount = 200): Promise<AuditLogRecord[]> {
  const data = await apiFetch<{ logs: AuditLogRecord[] }>(
    `/api/audit-logs?limit=${encodeURIComponent(String(maxCount))}`,
  );
  return data.logs || [];
}
