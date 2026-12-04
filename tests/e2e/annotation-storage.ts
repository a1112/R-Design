import type { Page } from '@playwright/test';
import type { PendingAnnotation } from '../../packages/annotation-core/src/index';
import type { LocalAnnotationProject } from '../../apps/workbench-web/src/annotationStorage';

export function annotationStorage(page: Page, projectId?: string) {
  return page.evaluate(async requestedProject => {
    const id = requestedProject ?? location.pathname.split('/')[2];
    function result<T>(req: IDBRequest<T>) {
      return new Promise<T>((resolve, reject) => {
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    const db = await result(indexedDB.open('rdesign-annotations', 1));
    try {
      const tx = db.transaction(['projects', 'outbox']);
      const [project, outbox]: [LocalAnnotationProject | undefined, PendingAnnotation[]] = await Promise.all([
        result(tx.objectStore('projects').get(id)), result(tx.objectStore('outbox').index('projectId').getAll(id)),
      ]);
      return { project, draft: project?.draft ?? null, outbox };
    } finally { db.close(); }
  }, projectId);
}
