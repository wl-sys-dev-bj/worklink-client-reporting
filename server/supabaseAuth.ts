const SUPABASE_URL =
  process.env.VITE_SUPABASE_URL?.trim() ||
  process.env.SUPABASE_URL?.trim() ||
  'https://ljsdjhnuschjiozxirao.supabase.co';

const SUPABASE_ANON_KEY =
  process.env.VITE_SUPABASE_ANON_KEY?.trim() ||
  process.env.SUPABASE_ANON_KEY?.trim() ||
  'sb_publishable_TLcKDwtAPGV4un0PTZzuFw_5cU3YQM3';

export interface VerifiedSupabaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

/**
 * Cryptographically verifies the caller's Supabase access token against Supabase Auth (/auth/v1/user)
 * without needing a service-role secret key.
 */
export async function verifyBearerToken(authHeader: string | undefined): Promise<{
  decoded: VerifiedSupabaseUser;
  rawToken: string;
}> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing or malformed Authorization header.');
  }
  const rawToken = authHeader.slice('Bearer '.length).trim();
  if (!rawToken) {
    throw new Error('Empty Bearer token.');
  }

  const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: 'GET',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${rawToken}`,
    },
  });

  if (!resp.ok) {
    throw new Error('Invalid or expired Supabase session token.');
  }

  const user = (await resp.json()) as {
    id?: string;
    email?: string;
    email_confirmed_at?: string | null;
    confirmed_at?: string | null;
  };

  const isVerified = Boolean(user.email_confirmed_at || user.confirmed_at);
  if (!user.id || !user.email || !isVerified) {
    throw new Error('Verified email address is required.');
  }

  return {
    decoded: {
      uid: user.id,
      email: user.email,
      emailVerified: isVerified,
    },
    rawToken,
  };
}

/**
 * Queries a single client row through Supabase PostgREST forwarding the caller's Bearer token,
 * so PostgreSQL Row Level Security (RLS) enforces authorization directly.
 */
export async function fetchAuthorizedClientDoc(
  clientId: string,
  callerAccessToken: string,
): Promise<{ id: string; employeeUid: string } | null> {
  const url = `${SUPABASE_URL}/rest/v1/clients?id=eq.${encodeURIComponent(
    clientId,
  )}&select=id,employee_uid&limit=1`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${callerAccessToken}`,
      Accept: 'application/json',
    },
  });

  if (response.status === 401 || response.status === 403) {
    const err = new Error('Forbidden by database security policy.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (!response.ok) {
    throw new Error(`Database verification failed (${response.status}).`);
  }

  const rows = (await response.json()) as Array<{ id: string; employee_uid: string }>;
  if (!Array.isArray(rows) || rows.length === 0) {
    return null;
  }
  return {
    id: rows[0].id,
    employeeUid: rows[0].employee_uid,
  };
}

/**
 * Queries a single client document metadata row through Supabase PostgREST forwarding the caller's Bearer token.
 */
export async function fetchAuthorizedDocumentRecord(
  clientId: string,
  documentId: string,
  callerAccessToken: string,
): Promise<{
  storagePath: string;
  contentType: string;
  displayName: string;
} | null> {
  const url = `${SUPABASE_URL}/rest/v1/client_documents?id=eq.${encodeURIComponent(
    documentId,
  )}&client_id=eq.${encodeURIComponent(
    clientId,
  )}&select=storage_path,content_type,display_name&limit=1`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${callerAccessToken}`,
      Accept: 'application/json',
    },
  });

  if (response.status === 401 || response.status === 403) {
    const err = new Error('Forbidden by database security policy.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (!response.ok) {
    throw new Error(`Document verification failed (${response.status}).`);
  }

  const rows = (await response.json()) as Array<{
    storage_path: string;
    content_type: string;
    display_name: string;
  }>;

  if (!Array.isArray(rows) || rows.length === 0) {
    return null;
  }

  return {
    storagePath: rows[0].storage_path,
    contentType: rows[0].content_type,
    displayName: rows[0].display_name,
  };
}
