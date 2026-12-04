import { readOutbox, type PendingAnnotation } from '../../../packages/annotation-core/src/index';
import type { RuntimeFrame, Stroke } from '../../../packages/protocol/src/index';
import { readBrowserKey, projectStorageKey, acceptsUnscopedDraft } from './projectStorage';

export interface AnnotationDraft {
  operationId: string;
  annotationId: string;
  createdAt: string;
  text: string;
  strokes: Stroke[];
  frame: RuntimeFrame | null;
  runtimeNodeId?: string;
}

export interface LocalAnnotationProject {
  projectId: string;
  name: string;
  revision: number;
  draft: AnnotationDraft | null;
}

interface OutboxEntry extends PendingAnnotation { projectId: string }
const projectsStore = 'projects';
const outboxStore = 'outbox';
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  if (!database) {
    database = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('rdesign-annotations', 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(projectsStore, { keyPath: 'projectId' });
        request.result.createObjectStore(outboxStore, { keyPath: ['projectId', 'operationId'] }).createIndex('projectId', 'projectId');
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = db.onclose = () => { db.close(); database = undefined; };
        resolve(db);
      };
    }).catch(error => { database = undefined; throw error; });
  }
  return database;
}

function result<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction<T>(stores: string[], mode: IDBTransactionMode, run: (tx: IDBTransaction) => Promise<T>) {
  const db = await openDatabase();
  const tx = db.transaction(stores, mode);
  const completion = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new DOMException('Annotation transaction aborted', 'AbortError'));
  });
  void completion.catch(() => {});
  try {
    const value = await run(tx);
    await completion;
    return value;
  } catch (error) {
    // A synchronous put failure must abort earlier writes staged by the same transaction.
    try { tx.abort(); } catch { /* The browser may already have aborted the transaction. */ }
    await completion.catch(() => {});
    throw error;
  }
}

function parseLegacy<T>(value: string | null, fallback: T): T {
  try { return value === null ? fallback : JSON.parse(value) as T; } catch { return fallback; }
}

function legacyDraft(projectId: string, linked: boolean) {
  const fields = ['note', 'strokes', 'frame'] as const;
  const scoped = fields.map(field => [projectStorageKey(projectId, field), readBrowserKey(projectStorageKey(projectId, field))] as const);
  const unscoped = linked && acceptsUnscopedDraft(projectId)
    ? fields.map(field => [`rd-draft-${field}`, readBrowserKey(`rd-draft-${field}`)] as const) : null;
  for (const source of [scoped, unscoped]) {
    if (!source) continue;
    const text = source[0][1] ?? '';
    const strokes = parseLegacy<Stroke[]>(source[1][1], []);
    const ink = Array.isArray(strokes) ? strokes : [];
    if (!text.trim() && !ink.length) continue;
    const parsed = parseLegacy<RuntimeFrame | null>(source[2][1], null);
    const frame = parsed?.image?.startsWith('data:image/png;base64,') && Array.isArray(parsed.nodes) ? parsed : null;
    if (!frame && source === scoped && unscoped && scoped.every(([, value], index) => value === null || value === unscoped[index][1])) continue;
    return { draft: { operationId: crypto.randomUUID(), annotationId: crypto.randomUUID(), createdAt: new Date().toISOString(), text, strokes: ink, frame }, keys: source };
  }
  return { draft: null, keys: [] };
}

export async function loadAnnotationProject(projectId: string, name: string, linked: boolean) {
  const loaded = await transaction([projectsStore, outboxStore], 'readwrite', async tx => {
    const projects = tx.objectStore(projectsStore);
    const existing = await result<LocalAnnotationProject | undefined>(projects.get(projectId));
    if (existing) return { project: existing, keys: [] };
    const { draft, keys } = legacyDraft(projectId, linked);
    const project: LocalAnnotationProject = { projectId, name, revision: 0, draft };
    const outbox = tx.objectStore(outboxStore);
    // The shared v1 queue stays untouched. Each project imports its own entries once.
    for (const entry of readOutbox({ getItem: readBrowserKey })) {
      if (entry.annotation.projectId === projectId) outbox.put({ ...entry, projectId } satisfies OutboxEntry);
    }
    projects.put(project);
    return { project, keys };
  });
  try {
    for (const [key, value] of loaded.keys) if (value !== null && readBrowserKey(key) === value) localStorage.removeItem(key);
  } catch { /* The committed IndexedDB record takes precedence on the next launch. */ }
  return loaded.project;
}

function checkedProject(project: LocalAnnotationProject | undefined, revision: number): LocalAnnotationProject {
  if (!project || project.revision !== revision) throw new DOMException('Annotation draft changed in another tab', 'DraftConflictError');
  return project;
}

export function checkpointDraft(projectId: string, revision: number, name: string, draft: AnnotationDraft | null) {
  return transaction([projectsStore], 'readwrite', async tx => {
    const projects = tx.objectStore(projectsStore);
    const project = checkedProject(await result(projects.get(projectId)), revision);
    const saved = { ...project, name, revision: revision + 1, draft };
    projects.put(saved);
    return saved;
  });
}

export function queueDraft(projectId: string, revision: number, pending: PendingAnnotation) {
  return transaction([projectsStore, outboxStore], 'readwrite', async tx => {
    const projects = tx.objectStore(projectsStore);
    const project = checkedProject(await result(projects.get(projectId)), revision);
    if (project.draft?.operationId !== pending.operationId || pending.annotation.projectId !== projectId) {
      throw new DOMException('Annotation draft identity changed', 'DraftConflictError');
    }
    const saved = { ...project, revision: revision + 1, draft: null };
    tx.objectStore(outboxStore).add({ ...pending, projectId } satisfies OutboxEntry);
    projects.put(saved);
    return saved;
  });
}

export function readProjectOutbox(projectId: string): Promise<PendingAnnotation[]> {
  return transaction([outboxStore], 'readonly', async tx => {
    const entries: OutboxEntry[] = await result(tx.objectStore(outboxStore).index('projectId').getAll(projectId));
    return entries.sort((a, b) => a.annotation.createdAt.localeCompare(b.annotation.createdAt))
      .map(({ annotation, operationId, frozenFrame }) => ({ annotation, operationId, frozenFrame }));
  });
}

export function acknowledgeAnnotation(projectId: string, operationId: string) {
  return transaction([outboxStore], 'readwrite', async tx => { tx.objectStore(outboxStore).delete([projectId, operationId]); });
}

export function localAnnotationProjects() {
  return transaction([projectsStore, outboxStore], 'readonly', async tx => {
    const [projects, jobs]: [LocalAnnotationProject[], IDBValidKey[]] = await Promise.all([
      result(tx.objectStore(projectsStore).getAll()), result(tx.objectStore(outboxStore).getAllKeys()),
    ]);
    const queued = new Set(jobs.map(key => Array.isArray(key) ? key[0] : key));
    return projects.filter(project => project.draft || queued.has(project.projectId))
      .map(({ projectId, name }) => ({ projectId, name }));
  });
}
