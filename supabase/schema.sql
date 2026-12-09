-- ============================================================================
-- WORK LINK INTERNATIONAL PVT. LTD. — Supabase PostgreSQL + RLS + Storage Setup
-- Run this entire script once in Supabase Dashboard -> SQL Editor -> New Query
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Tables
-- ----------------------------------------------------------------------------
create table if not exists public.admins (
  uid uuid primary key,
  email text not null,
  display_name text not null,
  created_by_uid uuid not null,
  created_at timestamptz not null default now()
);

create table if not exists public.employee_invites (
  id text primary key,
  employee_id text not null unique check (employee_id ~ '^[A-Z0-9_\-]{2,32}$'),
  employee_name text not null check (char_length(employee_name) between 2 and 120),
  email text not null unique check (char_length(email) between 5 and 200),
  role text not null default 'employee' check (role = 'employee'),
  active boolean not null default true,
  claimed_uid uuid unique,
  created_by_uid uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.employees (
  uid uuid primary key,
  employee_id text not null unique check (employee_id ~ '^[A-Z0-9_\-]{2,32}$'),
  employee_name text not null check (char_length(employee_name) between 2 and 120),
  email text not null unique check (char_length(email) between 5 and 200),
  auth_uid uuid not null unique,
  invite_id text not null references public.employee_invites(id),
  role text not null default 'employee' check (role = 'employee'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.clients (
  id text primary key,
  employee_uid uuid not null,
  employee_id text not null check (employee_id ~ '^[A-Z0-9_\-]{2,32}$'),
  employee_name text not null check (char_length(employee_name) between 2 and 120),
  file_date text not null check (file_date ~ '^\d{4}-\d{2}-\d{2}$'),
  client_name text not null check (char_length(client_name) between 2 and 120),
  passport_number text not null check (passport_number ~ '^[A-Z0-9\-]{4,24}$'),
  email text not null default '' check (char_length(email) <= 200),
  phone_number text not null check (phone_number ~ '^[+0-9\-\s()]{7,24}$'),
  total_collection_paisa bigint not null check (total_collection_paisa >= 0 and total_collection_paisa <= 100000000000),
  confirmed_paid_paisa bigint not null default 0 check (confirmed_paid_paisa >= 0 and confirmed_paid_paisa <= 100000000000),
  approved_adjustment_paisa bigint not null default 0 check (approved_adjustment_paisa between -100000000000 and 100000000000),
  currency text not null default 'NPR' check (currency = 'NPR'),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'partially_paid', 'fully_paid')),
  document_status text not null default 'incomplete' check (document_status in ('incomplete', 'complete')),
  required_docs_count integer not null default 0 check (required_docs_count between 0 and 4),
  last_payment_id text not null default '',
  created_by_uid uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_clients_employee_uid on public.clients (employee_uid);
create index if not exists idx_clients_created_at on public.clients (created_at desc);

create table if not exists public.client_payments (
  id text primary key,
  client_id text not null references public.clients(id) on delete cascade,
  employee_uid uuid not null,
  amount_paisa bigint not null check (amount_paisa > 0 and amount_paisa <= 100000000000),
  currency text not null default 'NPR' check (currency = 'NPR'),
  payment_date text not null check (payment_date ~ '^\d{4}-\d{2}-\d{2}$'),
  reference_code text not null check (char_length(reference_code) between 2 and 80),
  payment_method text not null check (payment_method in ('cash', 'bank_transfer', 'other')),
  account_holder_name text not null default '' check (char_length(account_holder_name) <= 120 and (payment_method <> 'bank_transfer' or char_length(trim(account_holder_name)) >= 2)),
  status text not null default 'confirmed' check (status in ('confirmed', 'pending', 'rejected')),
  remarks text not null default '' check (char_length(remarks) <= 300),
  created_by_uid uuid not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_client_payments_client_id on public.client_payments (client_id, created_at desc);

create table if not exists public.client_documents (
  id text primary key,
  client_id text not null references public.clients(id) on delete cascade,
  employee_uid uuid not null,
  category text not null check (category in ('passport', 'citizenship_front', 'citizenship_back', 'passport_size', 'other')),
  storage_path text not null check (char_length(storage_path) between 10 and 300),
  display_name text not null check (char_length(display_name) between 1 and 180),
  content_type text not null check (content_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 209715200),
  uploaded_by_uid uuid not null,
  uploaded_at timestamptz not null default now(),
  review_status text not null default 'pending' check (review_status in ('pending', 'verified', 'needs_reupload')),
  reviewed_by_uid uuid,
  reviewed_at timestamptz,
  review_note text check (review_note is null or char_length(review_note) <= 300)
);

create index if not exists idx_client_documents_client_id on public.client_documents (client_id, uploaded_at desc);

create table if not exists public.client_adjustments (
  id text primary key,
  client_id text not null references public.clients(id) on delete cascade,
  employee_uid uuid not null,
  type text not null check (type in ('refund', 'correction')),
  direction text not null check (direction in ('deduct', 'credit')),
  amount_paisa bigint not null check (amount_paisa > 0 and amount_paisa <= 100000000000),
  reference_code text not null check (char_length(reference_code) between 2 and 80),
  reason text not null check (char_length(reason) between 5 and 500),
  created_by_uid uuid not null,
  approved_by_uid uuid not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_client_adjustments_client_id on public.client_adjustments (client_id, created_at desc);

create table if not exists public.audit_logs (
  id text primary key,
  actor_uid uuid not null,
  actor_role text not null check (actor_role in ('admin', 'employee')),
  action text not null check (char_length(action) between 2 and 80),
  target_type text not null check (target_type in ('auth', 'employee', 'client', 'payment', 'adjustment', 'document', 'report')),
  target_id text not null check (char_length(target_id) between 1 and 128),
  summary text not null check (char_length(summary) between 2 and 300),
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_created_at on public.audit_logs (created_at desc);

-- ----------------------------------------------------------------------------
-- 2. Security Helper Functions
-- ----------------------------------------------------------------------------
create or replace function public.is_verified_user()
returns boolean
language sql
stable
security definer
set search_path = public, auth
as $$
  select auth.uid() is not null
    and exists (
      select 1
      from auth.users u
      where u.id = auth.uid()
        and coalesce(u.email_confirmed_at, u.confirmed_at) is not null
    );
$$;

create or replace function public.user_email_lower()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''));
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_verified_user()
    and (
      public.user_email_lower() = 'worklinkinternational41@gmail.com'
      or exists (select 1 from public.admins a where a.uid = auth.uid())
    );
$$;

create or replace function public.is_active_employee()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_verified_user()
    and exists (
      select 1
      from public.employees e
      where e.uid = auth.uid()
        and e.active = true
        and e.auth_uid = auth.uid()
    );
$$;

create or replace function public.compute_payment_status(
  total_collection_paisa bigint,
  confirmed_paid_paisa bigint,
  approved_adjustment_paisa bigint
)
returns text
language sql
immutable
as $$
  select case
    when (confirmed_paid_paisa - approved_adjustment_paisa) <= 0 then 'unpaid'
    when (confirmed_paid_paisa - approved_adjustment_paisa) >= total_collection_paisa then 'fully_paid'
    else 'partially_paid'
  end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Atomic RPC Workflows
-- ----------------------------------------------------------------------------
create or replace function public.claim_employee_invite()
returns public.employees
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := public.user_email_lower();
  v_emp public.employees;
  v_inv public.employee_invites;
begin
  if not public.is_verified_user() or v_email = '' then
    raise exception 'VERIFIED_EMAIL_REQUIRED';
  end if;

  select * into v_emp from public.employees where uid = v_uid;
  if found then
    return v_emp;
  end if;

  select * into v_inv
  from public.employee_invites
  where lower(email) = v_email
  for update;

  if not found then
    raise exception 'INVITE_NOT_FOUND';
  end if;

  if not v_inv.active then
    raise exception 'INVITE_DEACTIVATED';
  end if;

  if v_inv.claimed_uid is not null and v_inv.claimed_uid <> v_uid then
    raise exception 'INVITE_ALREADY_CLAIMED';
  end if;

  insert into public.employees (
    uid, employee_id, employee_name, email, auth_uid, invite_id, role, active, created_at, updated_at
  ) values (
    v_uid, v_inv.employee_id, v_inv.employee_name, v_inv.email, v_uid, v_inv.id, 'employee', true, now(), now()
  )
  returning * into v_emp;

  update public.employee_invites
  set claimed_uid = v_uid, updated_at = now()
  where id = v_inv.id;

  insert into public.audit_logs (
    id, actor_uid, actor_role, action, target_type, target_id, summary
  ) values (
    'log_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18),
    v_uid,
    'employee',
    'EMPLOYEE_ACCOUNT_LINKED',
    'auth',
    v_uid::text,
    'Linked provisioned employee ' || v_inv.employee_id || ' on first sign-in'
  );

  return v_emp;
end;
$$;

create or replace function public.record_client_payment(
  p_client_id text,
  p_amount_paisa bigint,
  p_payment_date text,
  p_reference_code text,
  p_payment_method text,
  p_account_holder_name text,
  p_remarks text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_is_admin boolean := public.is_admin();
  v_is_emp boolean := public.is_active_employee();
  v_client public.clients;
  v_payment_id text;
  v_clean_ref text;
  v_clean_holder text;
  v_next_paid bigint;
  v_next_net bigint;
  v_next_status text;
begin
  if not (v_is_admin or v_is_emp) then
    raise exception 'Authentication or active staff profile required.';
  end if;

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client record not found.';
  end if;

  if not v_is_admin and v_client.employee_uid <> v_uid then
    raise exception 'You do not have permission to record payments for this client.';
  end if;

  if p_amount_paisa <= 0 then
    raise exception 'Payment amount must be greater than zero.';
  end if;

  if p_payment_method not in ('cash', 'bank_transfer', 'other') then
    raise exception 'Invalid payment method.';
  end if;

  v_payment_id := 'pay_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18);

  if p_payment_method = 'bank_transfer' then
    v_clean_ref := trim(coalesce(p_reference_code, ''));
    v_clean_holder := left(trim(coalesce(p_account_holder_name, '')), 120);
    if char_length(v_clean_ref) < 2 then
      raise exception 'Reference Code is required for bank transfers (minimum 2 characters).';
    end if;
    if char_length(v_clean_holder) < 2 then
      raise exception 'Account Holder Name is required for bank transfers (minimum 2 characters).';
    end if;
  else
    v_clean_ref := coalesce(
      nullif(trim(coalesce(p_reference_code, '')), ''),
      upper(p_payment_method) || '-' || replace(p_payment_date, '-', '') || '-' || upper(right(v_payment_id, 6))
    );
    v_clean_holder := '';
  end if;

  v_next_paid := v_client.confirmed_paid_paisa + p_amount_paisa;
  v_next_net := v_next_paid - v_client.approved_adjustment_paisa;

  if v_next_net > v_client.total_collection_paisa then
    raise exception 'Payment exceeds remaining pending collection balance. Contact an administrator for adjustments.';
  end if;

  v_next_status := public.compute_payment_status(
    v_client.total_collection_paisa,
    v_next_paid,
    v_client.approved_adjustment_paisa
  );

  insert into public.client_payments (
    id, client_id, employee_uid, amount_paisa, currency, payment_date,
    reference_code, payment_method, account_holder_name, status, remarks, created_by_uid
  ) values (
    v_payment_id, v_client.id, v_client.employee_uid, p_amount_paisa, 'NPR', p_payment_date,
    v_clean_ref, p_payment_method, v_clean_holder, 'confirmed', left(trim(coalesce(p_remarks, '')), 300), v_uid
  );

  update public.clients
  set confirmed_paid_paisa = v_next_paid,
      payment_status = v_next_status,
      last_payment_id = v_payment_id,
      updated_at = now()
  where id = v_client.id;

  insert into public.audit_logs (
    id, actor_uid, actor_role, action, target_type, target_id, summary
  ) values (
    'log_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18),
    v_uid,
    case when v_is_admin then 'admin' else 'employee' end,
    'PAYMENT_RECORDED',
    'payment',
    v_payment_id,
    'Recorded ' || p_payment_method || ' payment of ' || p_amount_paisa || ' paisa (Ref: ' || v_clean_ref || ') for client ' || v_client.id
  );

  return v_payment_id;
end;
$$;

create or replace function public.record_admin_adjustment(
  p_client_id text,
  p_type text,
  p_direction text,
  p_amount_paisa bigint,
  p_reference_code text,
  p_reason text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_client public.clients;
  v_adj_id text;
  v_delta bigint;
  v_next_adj bigint;
  v_next_status text;
begin
  if not public.is_admin() then
    raise exception 'Administrator authorization required.';
  end if;

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client record not found.';
  end if;

  if p_amount_paisa <= 0 then
    raise exception 'Adjustment amount must be greater than zero.';
  end if;

  v_delta := case when p_direction = 'deduct' then p_amount_paisa else -p_amount_paisa end;
  v_next_adj := v_client.approved_adjustment_paisa + v_delta;
  v_next_status := public.compute_payment_status(
    v_client.total_collection_paisa,
    v_client.confirmed_paid_paisa,
    v_next_adj
  );

  v_adj_id := 'adj_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18);

  insert into public.client_adjustments (
    id, client_id, employee_uid, type, direction, amount_paisa,
    reference_code, reason, created_by_uid, approved_by_uid
  ) values (
    v_adj_id, v_client.id, v_client.employee_uid, p_type, p_direction, p_amount_paisa,
    trim(p_reference_code), trim(p_reason), v_uid, v_uid
  );

  update public.clients
  set approved_adjustment_paisa = v_next_adj,
      payment_status = v_next_status,
      updated_at = now()
  where id = v_client.id;

  insert into public.audit_logs (
    id, actor_uid, actor_role, action, target_type, target_id, summary
  ) values (
    'log_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18),
    v_uid,
    'admin',
    'ADJUSTMENT_APPROVED',
    'adjustment',
    v_adj_id,
    'Admin ' || p_type || ' (' || p_direction || ') ' || p_amount_paisa || ' paisa (Ref: ' || trim(p_reference_code) || ') for client ' || v_client.id
  );

  return v_adj_id;
end;
$$;

create or replace function public.save_uploaded_client_document(
  p_client_id text,
  p_category text,
  p_storage_path text,
  p_display_name text,
  p_content_type text,
  p_size_bytes bigint
)
returns table (document_id text, replaced_old_path text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_is_admin boolean := public.is_admin();
  v_is_emp boolean := public.is_active_employee();
  v_client public.clients;
  v_existing public.client_documents;
  v_doc_id text;
  v_old_path text := null;
  v_req_count integer;
begin
  if not (v_is_admin or v_is_emp) then
    raise exception 'Authentication or active staff profile required.';
  end if;

  select * into v_client from public.clients where id = p_client_id for update;
  if not found then
    raise exception 'Client record not found.';
  end if;

  if not v_is_admin and v_client.employee_uid <> v_uid then
    raise exception 'You do not have permission to upload documents for this client.';
  end if;

  if p_category <> 'other' then
    select * into v_existing
    from public.client_documents
    where client_id = v_client.id and category = p_category
    limit 1;
  end if;

  if found and p_category <> 'other' then
    v_doc_id := v_existing.id;
    v_old_path := v_existing.storage_path;

    update public.client_documents
    set storage_path = p_storage_path,
        display_name = p_display_name,
        content_type = p_content_type,
        size_bytes = p_size_bytes,
        uploaded_by_uid = v_uid,
        uploaded_at = now(),
        review_status = 'pending',
        reviewed_by_uid = null,
        reviewed_at = null,
        review_note = null
    where id = v_doc_id;
  else
    v_doc_id := case
      when p_category <> 'other' then v_client.id || '__slot_' || p_category
      else 'doc_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18)
    end;

    insert into public.client_documents (
      id, client_id, employee_uid, category, storage_path, display_name,
      content_type, size_bytes, uploaded_by_uid, review_status
    ) values (
      v_doc_id, v_client.id, v_client.employee_uid, p_category, p_storage_path,
      p_display_name, p_content_type, p_size_bytes, v_uid, 'pending'
    );
  end if;

  select count(distinct category)::integer into v_req_count
  from public.client_documents
  where client_id = v_client.id
    and category in ('passport', 'citizenship_front', 'citizenship_back', 'passport_size');

  update public.clients
  set required_docs_count = v_req_count,
      document_status = case when v_req_count = 4 then 'complete' else 'incomplete' end,
      updated_at = now()
  where id = v_client.id;

  insert into public.audit_logs (
    id, actor_uid, actor_role, action, target_type, target_id, summary
  ) values (
    'log_' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 18),
    v_uid,
    case when v_is_admin then 'admin' else 'employee' end,
    case when v_old_path is not null then 'DOCUMENT_REPLACED' else 'DOCUMENT_UPLOADED' end,
    'document',
    v_doc_id,
    case when v_old_path is not null then 'Replaced ' else 'Uploaded ' end || p_category || ' document (' || p_display_name || ') for client ' || v_client.id
  );

  return query select v_doc_id, v_old_path;
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. Row Level Security (RLS)
-- ----------------------------------------------------------------------------
alter table public.admins enable row level security;
alter table public.employee_invites enable row level security;
alter table public.employees enable row level security;
alter table public.clients enable row level security;
alter table public.client_payments enable row level security;
alter table public.client_documents enable row level security;
alter table public.client_adjustments enable row level security;
alter table public.audit_logs enable row level security;

-- Admins
drop policy if exists "admins_select" on public.admins;
create policy "admins_select" on public.admins
  for select using (public.is_admin() or (public.is_verified_user() and uid = auth.uid()));

drop policy if exists "admins_insert" on public.admins;
create policy "admins_insert" on public.admins
  for insert with check (public.is_admin() and created_by_uid = auth.uid());

-- Employee Invites
drop policy if exists "invites_select" on public.employee_invites;
create policy "invites_select" on public.employee_invites
  for select using (
    public.is_admin()
    or (public.is_verified_user() and lower(email) = public.user_email_lower())
  );

drop policy if exists "invites_admin_insert" on public.employee_invites;
create policy "invites_admin_insert" on public.employee_invites
  for insert with check (public.is_admin() and created_by_uid = auth.uid());

drop policy if exists "invites_admin_update" on public.employee_invites;
create policy "invites_admin_update" on public.employee_invites
  for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists "invites_admin_delete" on public.employee_invites;
create policy "invites_admin_delete" on public.employee_invites
  for delete using (public.is_admin());

-- Employees
drop policy if exists "employees_select" on public.employees;
create policy "employees_select" on public.employees
  for select using (public.is_admin() or (public.is_verified_user() and uid = auth.uid()));

drop policy if exists "employees_admin_update" on public.employees;
create policy "employees_admin_update" on public.employees
  for update using (public.is_admin()) with check (public.is_admin());

-- Clients
drop policy if exists "clients_select" on public.clients;
create policy "clients_select" on public.clients
  for select using (
    public.is_admin()
    or (public.is_active_employee() and employee_uid = auth.uid())
  );

drop policy if exists "clients_insert" on public.clients;
create policy "clients_insert" on public.clients
  for insert with check (
    public.is_verified_user()
    and confirmed_paid_paisa = 0
    and approved_adjustment_paisa = 0
    and payment_status = 'unpaid'
    and document_status = 'incomplete'
    and required_docs_count = 0
    and created_by_uid = auth.uid()
    and (
      public.is_admin()
      or (public.is_active_employee() and employee_uid = auth.uid())
    )
  );

drop policy if exists "clients_update" on public.clients;
create policy "clients_update" on public.clients
  for update
  using (
    public.is_admin()
    or (public.is_active_employee() and employee_uid = auth.uid())
  )
  with check (
    public.is_admin()
    or (public.is_active_employee() and employee_uid = auth.uid())
  );

drop policy if exists "clients_delete_admin" on public.clients;
create policy "clients_delete_admin" on public.clients
  for delete using (public.is_admin());

-- Client Payments
drop policy if exists "payments_select" on public.client_payments;
create policy "payments_select" on public.client_payments
  for select using (
    public.is_admin()
    or (
      public.is_active_employee()
      and employee_uid = auth.uid()
      and exists (select 1 from public.clients c where c.id = client_id and c.employee_uid = auth.uid())
    )
  );

drop policy if exists "payments_admin_update" on public.client_payments;
create policy "payments_admin_update" on public.client_payments
  for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists "payments_admin_delete" on public.client_payments;
create policy "payments_admin_delete" on public.client_payments
  for delete using (public.is_admin());

-- Client Documents
drop policy if exists "documents_select" on public.client_documents;
create policy "documents_select" on public.client_documents
  for select using (
    public.is_admin()
    or (
      public.is_active_employee()
      and employee_uid = auth.uid()
      and exists (select 1 from public.clients c where c.id = client_id and c.employee_uid = auth.uid())
    )
  );

drop policy if exists "documents_admin_update" on public.client_documents;
create policy "documents_admin_update" on public.client_documents
  for update using (public.is_admin()) with check (public.is_admin());

drop policy if exists "documents_admin_delete" on public.client_documents;
create policy "documents_admin_delete" on public.client_documents
  for delete using (public.is_admin());

-- Client Adjustments
drop policy if exists "adjustments_select" on public.client_adjustments;
create policy "adjustments_select" on public.client_adjustments
  for select using (
    public.is_admin()
    or (
      public.is_active_employee()
      and employee_uid = auth.uid()
      and exists (select 1 from public.clients c where c.id = client_id and c.employee_uid = auth.uid())
    )
  );

-- Audit Logs (Append-Only)
drop policy if exists "audit_logs_select_admin" on public.audit_logs;
create policy "audit_logs_select_admin" on public.audit_logs
  for select using (public.is_admin());

drop policy if exists "audit_logs_insert_staff" on public.audit_logs;
create policy "audit_logs_insert_staff" on public.audit_logs
  for insert with check (
    public.is_verified_user()
    and actor_uid = auth.uid()
    and (
      (actor_role = 'admin' and public.is_admin())
      or (actor_role = 'employee' and public.is_active_employee())
    )
  );

-- ----------------------------------------------------------------------------
-- 5. Private Storage Bucket + RLS Policies
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'wli-file-collection',
  'wli-file-collection',
  false,
  209715200,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 209715200,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "client_docs_storage_select" on storage.objects;
create policy "client_docs_storage_select" on storage.objects
  for select using (
    bucket_id = 'wli-file-collection'
    and (
      public.is_admin()
      or (
        public.is_active_employee()
        and (storage.foldername(name))[1] = 'employees'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

drop policy if exists "client_docs_storage_insert" on storage.objects;
create policy "client_docs_storage_insert" on storage.objects
  for insert with check (
    bucket_id = 'wli-file-collection'
    and (
      public.is_admin()
      or (
        public.is_active_employee()
        and (storage.foldername(name))[1] = 'employees'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

drop policy if exists "client_docs_storage_update" on storage.objects;
create policy "client_docs_storage_update" on storage.objects
  for update using (
    bucket_id = 'wli-file-collection'
    and (
      public.is_admin()
      or (
        public.is_active_employee()
        and (storage.foldername(name))[1] = 'employees'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );

drop policy if exists "client_docs_storage_delete" on storage.objects;
create policy "client_docs_storage_delete" on storage.objects
  for delete using (
    bucket_id = 'wli-file-collection'
    and (
      public.is_admin()
      or (
        public.is_active_employee()
        and (storage.foldername(name))[1] = 'employees'
        and (storage.foldername(name))[2] = auth.uid()::text
      )
    )
  );
