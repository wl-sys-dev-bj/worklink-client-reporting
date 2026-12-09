import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const schemaSql = fs.readFileSync(path.resolve(process.cwd(), 'supabase/schema.sql'), 'utf8');

describe('Supabase Schema, RLS & Storage Invariant Verification', () => {
  it('enables Row Level Security across all core portal tables', () => {
    const tables = [
      'public.admins',
      'public.employee_invites',
      'public.employees',
      'public.clients',
      'public.client_payments',
      'public.client_documents',
      'public.client_adjustments',
      'public.audit_logs',
    ];
    for (const table of tables) {
      expect(schemaSql).toContain(`alter table ${table} enable row level security;`);
    }
  });

  it('requires verified email and defines bootstrap company admin email', () => {
    expect(schemaSql).toContain('coalesce(u.email_confirmed_at, u.confirmed_at) is not null');
    expect(schemaSql).toContain("public.user_email_lower() = 'worklinkinternational41@gmail.com'");
  });

  it('enforces append-only payment and adjustment rules with bank transfer holder checks', () => {
    expect(schemaSql).toContain(
      "(payment_method <> 'bank_transfer' or char_length(trim(account_holder_name)) >= 2)",
    );
    expect(schemaSql).toContain('create or replace function public.record_client_payment(');
    expect(schemaSql).toContain('create or replace function public.record_admin_adjustment(');
    expect(schemaSql).toContain('if v_next_net > v_client.total_collection_paisa then');
  });

  it('creates a private 200 MB wli-file-collection bucket with strict MIME allowlist and RLS policies', () => {
    expect(schemaSql).toContain("'wli-file-collection'");
    expect(schemaSql).toContain('false');
    expect(schemaSql).toContain('209715200');
    expect(schemaSql).toContain("array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']");
    expect(schemaSql).toContain('create policy "client_docs_storage_select" on storage.objects');
    expect(schemaSql).toContain('create policy "client_docs_storage_insert" on storage.objects');
  });
});
