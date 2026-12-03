import { getFirebaseConfig } from './firebaseConfig.ts';

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export interface FirestoreDocument {
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

export interface FirestoreWrite {
  update?: {
    name: string;
    fields: Record<string, FirestoreValue>;
  };
  delete?: string;
  updateMask?: {
    fieldPaths: string[];
  };
  updateTransforms?: Array<{
    fieldPath: string;
    setToServerValue: 'REQUEST_TIME';
  }>;
  currentDocument?: {
    exists?: boolean;
    updateTime?: string;
  };
}

// Per-service-point async mutex to serialize concurrent requests inside the server process
const queueLocks = new Map<string, Promise<void>>();

export async function withQueueLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const previous = queueLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const tail = previous.then(() => current);
  queueLocks.set(key, tail);

  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (queueLocks.get(key) === tail) {
      queueLocks.delete(key);
    }
  }
}

export function getFirestoreBasePath(): { baseUrl: string; docPrefix: string } {
  const cfg = getFirebaseConfig();
  const dbId = cfg.firestoreDatabaseId || '(default)';
  const docPrefix = `projects/${cfg.projectId}/databases/${dbId}/documents`;
  const baseUrl = `https://firestore.googleapis.com/v1/${docPrefix}`;
  return { baseUrl, docPrefix };
}

export function fullDocName(collectionPath: string, docId?: string): string {
  const { docPrefix } = getFirestoreBasePath();
  return docId ? `${docPrefix}/${collectionPath}/${docId}` : `${docPrefix}/${collectionPath}`;
}

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

export function toFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFirestoreValue(v);
    }
  }
  return fields;
}

export function fromFirestoreValue(val: FirestoreValue): unknown {
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('arrayValue' in val) {
    return (val.arrayValue.values ?? []).map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue.fields ?? {});
  }
  return null;
}

export function fromFirestoreFields(fields: Record<string, FirestoreValue>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fields)) {
    result[k] = fromFirestoreValue(v);
  }
  return result;
}

export function decodeDocument<T>(doc: FirestoreDocument): T & { _docPath: string; _id: string } {
  const data = fromFirestoreFields(doc.fields ?? {}) as T;
  const parts = doc.name.split('/');
  const _id = parts[parts.length - 1];
  return { ...data, _docPath: doc.name, _id };
}

async function firestoreFetch<T>(
  url: string,
  idToken: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
      ...(options.headers ?? {}),
    },
  });

  if (!res.ok) {
    const text = await res.text();
    let message = `Firestore error (${res.status})`;
    try {
      const parsed = JSON.parse(text);
      message = parsed?.error?.message || parsed?.[0]?.error?.message || message;
    } catch {
      if (text) message = text;
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

export interface FirestoreDocWithMeta {
  data: Record<string, unknown>;
  updateTime?: string;
}

export async function batchGetWithMeta(
  idToken: string,
  docPaths: string[]
): Promise<Map<string, FirestoreDocWithMeta | null>> {
  const { baseUrl, docPrefix } = getFirestoreBasePath();
  const fullNames = docPaths.map((p) => (p.startsWith('projects/') ? p : `${docPrefix}/${p}`));
  const res = await fetch(`${baseUrl}:batchGet`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      documents: fullNames,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    let message = `Firestore batchGet failed (${res.status})`;
    try {
      const parsed = JSON.parse(text);
      message = parsed?.error?.message || parsed?.[0]?.error?.message || message;
    } catch {
      if (text) message = text;
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const rows = (await res.json()) as Array<{ found?: FirestoreDocument; missing?: string }>;
  const map = new Map<string, FirestoreDocWithMeta | null>();
  for (const row of rows) {
    if (row.found) {
      const rel = row.found.name.replace(`${docPrefix}/`, '');
      map.set(rel, {
        data: fromFirestoreFields(row.found.fields ?? {}),
        updateTime: row.found.updateTime,
      });
    } else if (row.missing) {
      const rel = row.missing.replace(`${docPrefix}/`, '');
      map.set(rel, null);
    }
  }
  return map;
}

export async function batchGet(
  idToken: string,
  docPaths: string[]
): Promise<Map<string, Record<string, unknown> | null>> {
  const metaMap = await batchGetWithMeta(idToken, docPaths);
  const map = new Map<string, Record<string, unknown> | null>();
  for (const [k, v] of metaMap.entries()) {
    map.set(k, v ? v.data : null);
  }
  return map;
}

export interface SimpleFilter {
  field: string;
  op: 'EQUAL' | 'IN' | 'ARRAY_CONTAINS';
  value: unknown;
}

export async function runCollectionQuery<T>(
  idToken: string,
  collectionId: string,
  filters: SimpleFilter[],
  orderByField?: string,
  direction: 'ASCENDING' | 'DESCENDING' = 'ASCENDING',
  limit?: number
): Promise<Array<T & { _id: string }>> {
  const { baseUrl } = getFirestoreBasePath();

  const fieldFilters = filters.map((f) => ({
    fieldFilter: {
      field: { fieldPath: f.field },
      op: f.op,
      value: toFirestoreValue(f.value),
    },
  }));

  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId }],
  };

  if (fieldFilters.length === 1) {
    structuredQuery.where = fieldFilters[0];
  } else if (fieldFilters.length > 1) {
    structuredQuery.where = {
      compositeFilter: {
        op: 'AND',
        filters: fieldFilters,
      },
    };
  }

  if (orderByField) {
    structuredQuery.orderBy = [{ field: { fieldPath: orderByField }, direction }];
  }

  if (limit) {
    structuredQuery.limit = limit;
  }

  const res = await firestoreFetch<Array<{ document?: FirestoreDocument }>>(
    `${baseUrl}:runQuery`,
    idToken,
    {
      method: 'POST',
      body: JSON.stringify({ structuredQuery }),
    }
  );

  const items: Array<T & { _id: string }> = [];
  for (const entry of res) {
    if (entry.document) {
      const decoded = decodeDocument<T>(entry.document);
      items.push(decoded);
    }
  }
  return items;
}

export async function commitTransaction(
  idToken: string,
  writes: FirestoreWrite[],
  transaction?: string
): Promise<void> {
  const { baseUrl } = getFirestoreBasePath();
  await firestoreFetch(`${baseUrl}:commit`, idToken, {
    method: 'POST',
    body: JSON.stringify({
      writes,
      ...(transaction ? { transaction } : {}),
    }),
  });
}
