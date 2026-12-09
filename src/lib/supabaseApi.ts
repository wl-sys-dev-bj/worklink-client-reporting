import { supabase } from './supabase';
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

function generateId(prefix: string): string {
  const random = crypto.randomUUID().replace(/-/g, '').slice(0, 18);
  return `${prefix}_${random}`;
}

export function formatSupabaseError(error: unknown, fallback = 'Database operation failed.'): Error {
  const errObj = error as { code?: string; message?: string; details?: string } | null;
  const code = errObj?.code || '';
  const msg = errObj?.message || '';

  if (code === 'PGRST205' || code === '42P01' || msg.includes('schema cache')) {
    return new Error(
      'Supabase database tables are not set up yet. Run supabase/schema.sql in Supabase Dashboard → SQL Editor.',
    );
  }
  if (code === '42501' || msg.toLowerCase().includes('row-level security') || msg.toLowerCase().includes('permission denied')) {
    return new Error('Permission denied by database security policy.');
  }
  if (msg) {
    return new Error(msg);
  }
  return new Error(fallback);
}

interface InviteRow {
  id: string;
  employee_id: string;
  employee_name: string;
  email: string;
  role: 'employee';
  active: boolean;
  claimed_uid: string | null;
  created_by_uid: string;
  created_at: string | null;
  updated_at: string | null;
}

export interface EmployeeRow {
  uid: string;
  employee_id: string;
  employee_name: string;
  email: string;
  auth_uid: string;
  invite_id: string;
  role: 'employee';
  active: boolean;
  created_at: string | null;
  updated_at: string | null;
}

interface ClientRow {
  id: string;
  employee_uid: string;
  employee_id: string;
  employee_name: string;
  file_date: string;
  client_name: string;
  passport_number: string;
  email: string;
  phone_number: string;
  total_collection_paisa: number;
  confirmed_paid_paisa: number;
  approved_adjustment_paisa: number;
  currency: 'NPR';
  payment_status: PaymentStatus;
  document_status: 'incomplete' | 'complete';
  required_docs_count: number;
  last_payment_id: string;
  created_by_uid: string;
  created_at: string | null;
  updated_at: string | null;
}

interface PaymentRow {
  id: string;
  client_id: string;
  employee_uid: string;
  amount_paisa: number;
  currency: 'NPR';
  payment_date: string;
  reference_code: string;
  payment_method: PaymentMethod;
  account_holder_name: string;
  status: 'confirmed' | 'pending' | 'rejected';
  remarks: string;
  created_by_uid: string;
  created_at: string | null;
}

interface AdjustmentRow {
  id: string;
  client_id: string;
  employee_uid: string;
  type: 'refund' | 'correction';
  direction: 'deduct' | 'credit';
  amount_paisa: number;
  reference_code: string;
  reason: string;
  created_by_uid: string;
  approved_by_uid: string;
  created_at: string | null;
}

interface DocumentRow {
  id: string;
  client_id: string;
  employee_uid: string;
  category: DocumentCategory;
  storage_path: string;
  display_name: string;
  content_type: string;
  size_bytes: number;
  uploaded_by_uid: string;
  uploaded_at: string | null;
  review_status: DocumentReviewStatus;
  reviewed_by_uid: string | null;
  reviewed_at: string | null;
  review_note: string | null;
}

interface AuditLogRow {
  id: string;
  actor_uid: string;
  actor_role: UserRole;
  action: string;
  target_type: AuditLogRecord['targetType'];
  target_id: string;
  summary: string;
  created_at: string | null;
}

function mapInviteRow(row: InviteRow): EmployeeInviteRecord {
  return {
    id: row.id,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    email: row.email,
    role: row.role,
    active: row.active,
    claimedUid: row.claimed_uid,
    createdByUid: row.created_by_uid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function mapEmployeeRow(row: EmployeeRow): EmployeeRecord {
  return {
    uid: row.uid,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    email: row.email,
    authUid: row.auth_uid,
    inviteId: row.invite_id,
    role: row.role,
    active: row.active,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapClientRow(row: ClientRow): ClientRecord {
  return {
    id: row.id,
    employeeUid: row.employee_uid,
    employeeId: row.employee_id,
    employeeName: row.employee_name,
    fileDate: row.file_date,
    clientName: row.client_name,
    passportNumber: row.passport_number,
    email: row.email,
    phoneNumber: row.phone_number,
    totalCollectionPaisa: Number(row.total_collection_paisa),
    confirmedPaidPaisa: Number(row.confirmed_paid_paisa),
    approvedAdjustmentPaisa: Number(row.approved_adjustment_paisa),
    currency: row.currency,
    paymentStatus: row.payment_status,
    documentStatus: row.document_status,
    requiredDocsCount: Number(row.required_docs_count),
    lastPaymentId: row.last_payment_id,
    createdByUid: row.created_by_uid,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapPaymentRow(row: PaymentRow): PaymentRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    employeeUid: row.employee_uid,
    amountPaisa: Number(row.amount_paisa),
    currency: row.currency,
    paymentDate: row.payment_date,
    referenceCode: row.reference_code,
    paymentMethod: row.payment_method,
    accountHolderName: row.account_holder_name || undefined,
    status: row.status,
    remarks: row.remarks,
    createdByUid: row.created_by_uid,
    createdAt: row.created_at,
  };
}

function mapAdjustmentRow(row: AdjustmentRow): AdjustmentRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    employeeUid: row.employee_uid,
    type: row.type,
    direction: row.direction,
    amountPaisa: Number(row.amount_paisa),
    referenceCode: row.reference_code,
    reason: row.reason,
    createdByUid: row.created_by_uid,
    approvedByUid: row.approved_by_uid,
    createdAt: row.created_at,
  };
}

function mapDocumentRow(row: DocumentRow): ClientDocumentRecord {
  return {
    id: row.id,
    clientId: row.client_id,
    employeeUid: row.employee_uid,
    category: row.category,
    storagePath: row.storage_path,
    displayName: row.display_name,
    contentType: row.content_type,
    sizeBytes: Number(row.size_bytes),
    uploadedByUid: row.uploaded_by_uid,
    uploadedAt: row.uploaded_at,
    reviewStatus: row.review_status,
    reviewedByUid: row.reviewed_by_uid,
    reviewedAt: row.reviewed_at,
    reviewNote: row.review_note,
  };
}

function mapAuditRow(row: AuditLogRow): AuditLogRecord {
  return {
    id: row.id,
    actorUid: row.actor_uid,
    actorRole: row.actor_role,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    summary: row.summary,
    createdAt: row.created_at,
  };
}

async function requireCurrentUserId(): Promise<string> {
  const { data } = await supabase.auth.getUser();
  if (!data.user?.id) {
    throw new Error('Authentication required.');
  }
  return data.user.id;
}

export async function writeAuditLog(params: {
  actorRole: UserRole;
  action: string;
  targetType: AuditLogRecord['targetType'];
  targetId: string;
  summary: string;
}): Promise<void> {
  const { data } = await supabase.auth.getUser();
  const uid = data.user?.id;
  if (!uid) return;

  const logId = generateId('log');
  const { error } = await supabase.from('audit_logs').insert({
    id: logId,
    actor_uid: uid,
    actor_role: params.actorRole,
    action: params.action.slice(0, 80),
    target_type: params.targetType,
    target_id: params.targetId.slice(0, 128),
    summary: params.summary.slice(0, 300),
  });
  if (error) {
    throw formatSupabaseError(error, 'Failed to write audit log.');
  }
}

export async function fetchEmployeeInvites(): Promise<EmployeeInviteRecord[]> {
  const { data, error } = await supabase
    .from('employee_invites')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);

  if (error) throw formatSupabaseError(error, 'Unable to load employee directory.');
  return ((data || []) as InviteRow[]).map(mapInviteRow);
}

export async function fetchEmployees(): Promise<EmployeeRecord[]> {
  const { data, error } = await supabase
    .from('employees')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(200);

  if (error) throw formatSupabaseError(error, 'Unable to load employees.');
  return ((data || []) as EmployeeRow[]).map(mapEmployeeRow);
}

export async function createEmployeeInvite(params: {
  employeeId: string;
  employeeName: string;
  email: string;
}): Promise<string> {
  const adminUid = await requireCurrentUserId();
  const normalizedId = normalizeEmployeeId(params.employeeId);
  const normalizedEmail = params.email.trim().toLowerCase();
  const cleanName = params.employeeName.trim();

  const existingInvites = await fetchEmployeeInvites();
  if (existingInvites.some((e) => e.employeeId === normalizedId)) {
    throw new Error(`Employee ID "${normalizedId}" already exists.`);
  }
  if (existingInvites.some((e) => e.email.toLowerCase() === normalizedEmail)) {
    throw new Error(`Login email "${normalizedEmail}" is already assigned to another employee.`);
  }

  const inviteId = generateId('inv');
  const { error } = await supabase.from('employee_invites').insert({
    id: inviteId,
    employee_id: normalizedId,
    employee_name: cleanName,
    email: normalizedEmail,
    role: 'employee',
    active: true,
    claimed_uid: null,
    created_by_uid: adminUid,
  });

  if (error) throw formatSupabaseError(error, 'Unable to provision employee.');

  await writeAuditLog({
    actorRole: 'admin',
    action: 'EMPLOYEE_PROVISIONED',
    targetType: 'employee',
    targetId: inviteId,
    summary: `Provisioned employee ${normalizedId} (${cleanName})`,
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
  await requireCurrentUserId();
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

  const nowIso = new Date().toISOString();
  const { error: invError } = await supabase
    .from('employee_invites')
    .update({
      employee_id: normalizedId,
      employee_name: cleanName,
      email: normalizedEmail,
      active: params.active,
      updated_at: nowIso,
    })
    .eq('id', params.inviteId);

  if (invError) throw formatSupabaseError(invError, 'Unable to update employee invite.');

  if (params.claimedUid) {
    const { error: empError } = await supabase
      .from('employees')
      .update({
        employee_id: normalizedId,
        employee_name: cleanName,
        email: normalizedEmail,
        active: params.active,
        updated_at: nowIso,
      })
      .eq('uid', params.claimedUid);

    if (empError) throw formatSupabaseError(empError, 'Unable to update employee profile.');
  }

  await writeAuditLog({
    actorRole: 'admin',
    action: params.active ? 'EMPLOYEE_UPDATED' : 'EMPLOYEE_DEACTIVATED',
    targetType: 'employee',
    targetId: params.claimedUid || params.inviteId,
    summary: params.reasonSummary.slice(0, 300),
  }).catch(() => undefined);
}

export async function fetchClients(role: UserRole, uid: string): Promise<ClientRecord[]> {
  let req = supabase
    .from('clients')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(300);

  if (role !== 'admin') {
    req = req.eq('employee_uid', uid);
  }

  const { data, error } = await req;
  if (error) throw formatSupabaseError(error, 'Unable to load client collection records.');
  return ((data || []) as ClientRow[]).map(mapClientRow);
}

export async function fetchClientById(clientId: string): Promise<ClientRecord | null> {
  const { data, error } = await supabase
    .from('clients')
    .select('*')
    .eq('id', clientId)
    .maybeSingle();

  if (error) throw formatSupabaseError(error, 'Unable to load client record.');
  if (!data) return null;
  return mapClientRow(data as ClientRow);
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
  const actorUid = await requireCurrentUserId();
  const clientId = generateId('cli');
  const normPassport = normalizePassportNumber(params.passportNumber);

  const { error } = await supabase.from('clients').insert({
    id: clientId,
    employee_uid: params.ownerUid,
    employee_id: params.ownerEmployeeId,
    employee_name: params.ownerEmployeeName,
    file_date: params.fileDate,
    client_name: params.clientName.trim(),
    passport_number: normPassport,
    email: params.email.trim().toLowerCase(),
    phone_number: params.phoneNumber.trim(),
    total_collection_paisa: params.totalCollectionPaisa,
    confirmed_paid_paisa: 0,
    approved_adjustment_paisa: 0,
    currency: 'NPR',
    payment_status: 'unpaid',
    document_status: 'incomplete',
    required_docs_count: 0,
    last_payment_id: '',
    created_by_uid: actorUid,
  });

  if (error) throw formatSupabaseError(error, 'Unable to create client record.');

  await writeAuditLog({
    actorRole: params.actorRole,
    action: 'CLIENT_CREATED',
    targetType: 'client',
    targetId: clientId,
    summary: `Created client file for ${params.clientName.trim()} under ${params.ownerEmployeeId}`,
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
  await requireCurrentUserId();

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
  const updatePayload: Record<string, unknown> = {
    file_date: params.fileDate,
    client_name: params.clientName.trim(),
    passport_number: normPassport,
    email: params.email.trim().toLowerCase(),
    phone_number: params.phoneNumber.trim(),
    total_collection_paisa: params.totalCollectionPaisa,
    payment_status: balances.paymentStatus,
    updated_at: new Date().toISOString(),
  };

  if (params.actorRole === 'admin' && params.reassignOwner) {
    updatePayload.employee_uid = params.reassignOwner.employeeUid;
    updatePayload.employee_id = params.reassignOwner.employeeId;
    updatePayload.employee_name = params.reassignOwner.employeeName;
  }

  const { error } = await supabase
    .from('clients')
    .update(updatePayload)
    .eq('id', params.client.id);

  if (error) throw formatSupabaseError(error, 'Unable to update client record.');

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
  let req = supabase
    .from('client_payments')
    .select('*')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
    .limit(200);

  if (role !== 'admin' && uid) {
    req = req.eq('employee_uid', uid);
  }

  const { data, error } = await req;
  if (error) throw formatSupabaseError(error, 'Unable to load client payments.');
  return ((data || []) as PaymentRow[]).map(mapPaymentRow);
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
  await requireCurrentUserId();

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

  const { data, error } = await supabase.rpc('record_client_payment', {
    p_client_id: params.client.id,
    p_amount_paisa: params.amountPaisa,
    p_payment_date: params.paymentDate,
    p_reference_code: cleanRef,
    p_payment_method: params.paymentMethod,
    p_account_holder_name: cleanHolder,
    p_remarks: params.remarks.trim().slice(0, 300),
  });

  if (error) throw formatSupabaseError(error, 'Unable to record payment.');
  return String(data);
}

export async function fetchClientAdjustments(
  clientId: string,
  role: UserRole = 'admin',
  uid?: string,
): Promise<AdjustmentRecord[]> {
  let req = supabase
    .from('client_adjustments')
    .select('*')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (role !== 'admin' && uid) {
    req = req.eq('employee_uid', uid);
  }

  const { data, error } = await req;
  if (error) throw formatSupabaseError(error, 'Unable to load adjustments.');
  return ((data || []) as AdjustmentRow[]).map(mapAdjustmentRow);
}

export async function addAdminAdjustment(params: {
  client: ClientRecord;
  type: 'refund' | 'correction';
  direction: 'deduct' | 'credit';
  amountPaisa: number;
  referenceCode: string;
  reason: string;
}): Promise<string> {
  await requireCurrentUserId();

  const cleanRef = params.referenceCode.trim();
  const cleanReason = params.reason.trim();
  if (cleanRef.length < 2) throw new Error('Reference Code is required.');
  if (cleanReason.length < 5) throw new Error('A detailed reason (at least 5 characters) is required.');
  if (params.amountPaisa <= 0) throw new Error('Adjustment amount must be greater than zero.');

  const { data, error } = await supabase.rpc('record_admin_adjustment', {
    p_client_id: params.client.id,
    p_type: params.type,
    p_direction: params.direction,
    p_amount_paisa: params.amountPaisa,
    p_reference_code: cleanRef,
    p_reason: cleanReason,
  });

  if (error) throw formatSupabaseError(error, 'Unable to save adjustment.');
  return String(data);
}

export async function fetchClientDocuments(
  clientId: string,
  role: UserRole = 'admin',
  uid?: string,
): Promise<ClientDocumentRecord[]> {
  let req = supabase
    .from('client_documents')
    .select('*')
    .eq('client_id', clientId)
    .order('uploaded_at', { ascending: false })
    .limit(100);

  if (role !== 'admin' && uid) {
    req = req.eq('employee_uid', uid);
  }

  const { data, error } = await req;
  if (error) throw formatSupabaseError(error, 'Unable to load client documents.');
  return ((data || []) as DocumentRow[]).map(mapDocumentRow);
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
  await requireCurrentUserId();

  const { data, error } = await supabase.rpc('save_uploaded_client_document', {
    p_client_id: params.client.id,
    p_category: params.category,
    p_storage_path: params.storagePath,
    p_display_name: params.displayName,
    p_content_type: params.contentType,
    p_size_bytes: params.sizeBytes,
  });

  if (error) throw formatSupabaseError(error, 'Unable to save document metadata.');

  const rows = (data || []) as Array<{
    document_id: string;
    replaced_old_path: string | null;
  }>;
  const first = rows[0];
  if (!first?.document_id) {
    throw new Error('Document save did not return a document ID.');
  }

  return {
    documentId: first.document_id,
    replacedOldPath: first.replaced_old_path || undefined,
  };
}

export async function reviewClientDocument(params: {
  clientId: string;
  documentId: string;
  category: DocumentCategory;
  reviewStatus: DocumentReviewStatus;
  reviewNote: string;
}): Promise<void> {
  const adminUid = await requireCurrentUserId();

  const { error } = await supabase
    .from('client_documents')
    .update({
      review_status: params.reviewStatus,
      reviewed_by_uid: adminUid,
      reviewed_at: new Date().toISOString(),
      review_note: params.reviewNote.trim().slice(0, 300) || null,
    })
    .eq('id', params.documentId)
    .eq('client_id', params.clientId);

  if (error) throw formatSupabaseError(error, 'Unable to save document review.');

  await writeAuditLog({
    actorRole: 'admin',
    action: 'DOCUMENT_REVIEWED',
    targetType: 'document',
    targetId: params.documentId,
    summary: `Marked ${params.category} as ${params.reviewStatus} for client ${params.clientId}`,
  }).catch(() => undefined);
}

export async function fetchAuditLogs(maxCount = 200): Promise<AuditLogRecord[]> {
  const { data, error } = await supabase
    .from('audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(maxCount);

  if (error) throw formatSupabaseError(error, 'Unable to load audit logs.');
  return ((data || []) as AuditLogRow[]).map(mapAuditRow);
}

export async function updateEmployeeInviteOnly(inviteId: string, active: boolean): Promise<void> {
  const { error } = await supabase
    .from('employee_invites')
    .update({
      active,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inviteId);

  if (error) throw formatSupabaseError(error, 'Unable to update employee status.');
}
