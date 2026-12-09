import fs from 'node:fs';
import path from 'node:path';
import { getApps, initializeApp, getApp } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';

export interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
}

export function loadFirebaseConfig(): FirebaseAppletConfig {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

export function getFirebaseAdminAuth() {
  const config = loadFirebaseConfig();
  const app = getApps().length ? getApp() : initializeApp({ projectId: config.projectId });
  return getAuth(app);
}

export async function verifyBearerToken(authHeader: string | undefined): Promise<{
  decoded: DecodedIdToken;
  rawToken: string;
}> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('Missing or malformed Authorization header.');
  }
  const rawToken = authHeader.slice('Bearer '.length).trim();
  if (!rawToken) {
    throw new Error('Empty Bearer token.');
  }
  const decoded = await getFirebaseAdminAuth().verifyIdToken(rawToken);
  if (!decoded.email_verified) {
    throw new Error('Verified email address is required.');
  }
  return { decoded, rawToken };
}

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

interface FirestoreRestDoc {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

function unwrapFirestoreFields(fields: Record<string, FirestoreValue> | undefined): Record<string, unknown> {
  if (!fields) return {};
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    if ('stringValue' in v) result[k] = v.stringValue;
    else if ('integerValue' in v) result[k] = Number(v.integerValue);
    else if ('booleanValue' in v) result[k] = v.booleanValue;
    else if ('nullValue' in v) result[k] = null;
    else if ('timestampValue' in v) result[k] = v.timestampValue;
    else if ('mapValue' in v) result[k] = unwrapFirestoreFields(v.mapValue.fields);
  }
  return result;
}

/**
 * Fetches a Firestore document via REST API using the caller's own verified ID token.
 * Because the caller's token is forwarded, Firestore Security Rules enforce access control directly.
 */
export async function fetchAuthorizedFirestoreDoc(
  docPath: string,
  callerIdToken: string,
): Promise<Record<string, unknown> | null> {
  const config = loadFirebaseConfig();
  const dbId = config.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId,
  )}/databases/${encodeURIComponent(dbId)}/documents/${docPath}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${callerIdToken}`,
    },
  });

  if (response.status === 404) {
    return null;
  }
  if (response.status === 403 || response.status === 401) {
    const err = new Error('Forbidden by Firestore access policy.');
    (err as Error & { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (!response.ok) {
    throw new Error(`Firestore verification failed (${response.status}).`);
  }

  const json = (await response.json()) as FirestoreRestDoc;
  return unwrapFirestoreFields(json.fields);
}
