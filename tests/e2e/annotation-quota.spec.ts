import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import type { RuntimeFrame, Stroke, WorkspaceCatalog } from '../../packages/protocol/src/index';
import { QUEUE_KEY } from '../../packages/annotation-core/src/index';
import { annotationStorage } from './annotation-storage';
import { BridgeClient, baseURL } from './bridge-client';

const notes = (page: Page) => page.getByTestId('annotation-text');
const save = (page: Page) => page.getByTestId('save-annotation');
const storageError = (page: Page) => page.getByTestId('annotation-storage-error');

async function openNotes(page: Page) {
  if (!await notes(page).isVisible()) await page.locator('.inspector-tabs').getByRole('button', { name: /^批注/ }).click();
  await expect(notes(page)).toBeEnabled();
}

async function draw(page: Page, offset = 0) {
  await page.getByTestId('mode-annotate').click();
  await expect(page.getByTestId('mode-annotate')).toHaveClass(/active/);
  await openNotes(page);
  const surface = page.getByTestId('canvas-surface');
  await expect(surface).toBeVisible();
  const bounds = (await surface.boundingBox())!;
  await page.mouse.move(bounds.x + bounds.width * 0.32 + offset, bounds.y + bounds.height * 0.34);
  await page.mouse.down();
  await page.mouse.move(bounds.x + bounds.width * 0.42 + offset, bounds.y + bounds.height * 0.42, { steps: 6 });
  await page.mouse.up();
}

async function catalog(bridge: BridgeClient): Promise<WorkspaceCatalog> {
  const response = await bridge.request.get(`${baseURL}/api/projects`, { headers: bridge.headers });
  expect(response.ok(), await response.text()).toBe(true);
  return response.json();
}

async function createProject(bridge: BridgeClient, name: string): Promise<string> {
  const { revision } = await catalog(bridge);
  const response = await bridge.post('/projects', { expectedRevision: revision, operationId: randomUUID(), name, template: 'react-monitor' });
  return (await response.json()).project.id;
}

async function expectCheckpoint(page: Page, text: string, strokes: number) {
  await expect(page.getByTestId('annotation-draft-status')).toContainText('完整草稿已保存在本机');
  const { draft } = await annotationStorage(page);
  expect(draft?.text).toBe(text);
  expect(draft?.strokes).toHaveLength(strokes);
  return draft!;
}

async function enableFaults(page: Page) {
  await page.addInitScript(() => {
    const staged = new WeakSet<IDBTransaction>();
    const add = IDBObjectStore.prototype.add;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.add = function(value, key?) {
      const request = add.call(this, value, key);
      if (this.name === 'outbox') staged.add(this.transaction);
      return request;
    };
    IDBObjectStore.prototype.put = function(value, key?) {
      const project = location.pathname.split('/')[2];
      const phase = sessionStorage.getItem('test-annotation-quota');
      if (this.name === 'projects' && value.projectId === project &&
        ((phase === 'checkpoint' && value.draft) || (phase === 'queue' && staged.has(this.transaction) && !value.draft))) {
        const attempts = Number(sessionStorage.getItem('test-quota-attempts') || '0');
        sessionStorage.setItem('test-quota-attempts', String(attempts + 1));
        throw new DOMException('Reproducible quota interruption', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  });
}

test('preserves a mixed note and ink through quota rollback, real offline refresh, reopen and a lost Bridge reply', async ({ page, context, request }, testInfo) => {
  const bridge = await new BridgeClient(request).connect();
  await bridge.live();
  const projectB = await createProject(bridge, '配额验证 B');
  const projectA = await createProject(bridge, '配额验证 A');
  const errors: string[] = [];
  context.on('page', tab => tab.on('pageerror', error => errors.push(error.message)));
  page.on('pageerror', error => errors.push(error.message));
  let offline = false;
  const sockets: WebSocketRoute[] = [];
  await context.routeWebSocket(/\/ws\?token=/, route => { if (offline) route.close(); else { sockets.push(route); route.connectToServer(); } });
  await enableFaults(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const goto = (id: string) => page.goto(`${baseURL}/project/${id}`);
  await goto(projectB);
  await expect(page.locator('.connection')).toContainText('已连接');
  await page.getByTestId('freeze-frame').click();
  await expect(page.locator('.canvas-header h1')).toContainText('冻结快照');
  await draw(page);
  await notes(page).fill('B 的原始笔迹和截图');
  const b = await expectCheckpoint(page, 'B 的原始笔迹和截图', 1);

  await goto(projectA);
  await expect(page.locator('.connection')).toContainText('已连接');
  await page.getByTestId('freeze-frame').click();
  await expect(page.locator('.canvas-header h1')).toContainText('冻结快照');
  await draw(page);
  const text = 'A 的第一条批注：请调整截图中的按钮';
  await notes(page).fill(text);
  const a = await expectCheckpoint(page, text, 1);
  expect(a.frame?.id).not.toBe(b.frame?.id);
  expect(a.strokes[0].points.length).toBeGreaterThan(4);

  await expect.poll(() => page.evaluate(async () => Boolean(navigator.serviceWorker.controller && await caches.match('/')))).toBe(true);
  await page.reload();
  await openNotes(page);
  await expect(notes(page)).toHaveValue(text);
  expect((await annotationStorage(page)).draft).toEqual(a);
  await expect(page.locator('.connection')).toContainText('已连接');
  offline = true;
  await context.setOffline(true);
  sockets.at(-1)?.close({ code: 1001, reason: 'Disconnect the test browser from the local Bridge' });
  await expect(page.locator('.connection')).toContainText('离线');
  await page.evaluate(() => sessionStorage.setItem('test-annotation-quota', 'queue'));
  await save(page).click();
  await expect(storageError(page)).toContainText('完整草稿仍在本机，批注尚未加入同步队列');
  await expect(storageError(page)).toContainText('本机存储空间不足');
  await expect(save(page)).toHaveText('重试保存批注');
  expect((await annotationStorage(page)).draft).toEqual(a);
  expect((await annotationStorage(page)).outbox).toEqual([]);
  expect((await annotationStorage(page, projectB)).draft).toEqual(b);
  await testInfo.attach('quota-with-complete-draft', { body: await page.screenshot(), contentType: 'image/png' });

  // The browser is still disconnected. The service worker must reopen the original route.
  await page.reload();
  await expect(page.locator('.connection')).toContainText('离线');
  await expect(notes(page)).toHaveValue(text);
  expect((await annotationStorage(page)).draft).toEqual(a);
  await save(page).click();
  await expect(storageError(page)).toContainText('本机存储空间不足');
  expect(await page.evaluate(() => sessionStorage.getItem('test-quota-attempts'))).toBe('2');
  await page.evaluate(() => sessionStorage.removeItem('test-annotation-quota'));
  await save(page).click();
  await expect(page.getByTestId('annotation-outbox')).toContainText(text);
  await expect(page.getByTestId('annotation-outbox')).toContainText('已保存在本机，等待同步');
  await expect(notes(page)).toHaveValue('');
  const { draft, outbox: [pending] } = await annotationStorage(page);
  expect(draft).toBeNull();
  expect(pending.operationId).toBe(a.operationId);
  expect(pending.annotation).toMatchObject({ id: a.annotationId, projectId: projectA, text, strokes: a.strokes, anchor: { frameId: a.frame?.id } });
  expect(pending.frozenFrame).toEqual(a.frame);

  await draw(page, 25);
  await notes(page).fill('A 的第二条批注仍是草稿');
  const next = await expectCheckpoint(page, 'A 的第二条批注仍是草稿', 1);
  expect(next.operationId).not.toBe(pending.operationId);
  await page.reload();
  await expect(notes(page)).toHaveValue(next.text);
  expect((await annotationStorage(page)).draft).toEqual(next);
  expect((await annotationStorage(page)).outbox).toEqual([pending]);
  await page.close();

  const reopened = await context.newPage();
  await reopened.setViewportSize({ width: 1440, height: 1000 });
  await reopened.goto(baseURL);
  await reopened.getByRole('button', { name: '配额验证 B' }).click();
  await expect(notes(reopened)).toHaveValue(b.text);
  expect((await annotationStorage(reopened)).draft).toEqual(b);
  await expect(reopened.getByTestId('annotation-outbox')).toHaveCount(0);
  await reopened.getByTestId('home-return').click();
  await reopened.getByRole('button', { name: '配额验证 A' }).click();
  await expect(notes(reopened)).toHaveValue(next.text);
  await expect(reopened.getByTestId('annotation-outbox')).toContainText(text);
  expect((await annotationStorage(reopened)).outbox).toEqual([pending]);
  await testInfo.attach('reopened-draft-and-outbox', { body: await reopened.screenshot(), contentType: 'image/png' });

  const submissions: unknown[] = [];
  await reopened.route('**/api/annotations', async route => {
    const { expectedRevision: _, ...payload } = route.request().postDataJSON();
    submissions.push(payload);
    if (submissions.length === 1) {
      const committed = await route.fetch();
      expect(committed.ok(), await committed.text()).toBe(true);
      await route.abort('failed');
    } else await route.continue();
  });
  offline = false;
  await context.setOffline(false);
  await expect(reopened.locator('.connection')).toContainText('已连接');
  await expect(reopened.getByRole('button', { name: '重试同步' })).toBeVisible();
  const once = (await bridge.state()).project;
  expect(once.annotations.filter(annotation => annotation.id === a.annotationId)).toHaveLength(1);
  await reopened.getByRole('button', { name: '重试同步' }).click();
  await expect(reopened.getByTestId('annotation-outbox')).toHaveCount(0);
  expect(submissions).toHaveLength(2);
  expect(submissions[0]).toEqual(submissions[1]);
  const after = (await bridge.state()).project;
  expect(after.revision).toBe(once.revision);
  const persisted = after.annotations.filter(annotation => annotation.id === a.annotationId);
  expect(persisted).toHaveLength(1);
  expect(persisted[0]).toMatchObject({ projectId: projectA, text, strokes: a.strokes });
  expect(after.snapshots.find(snapshot => snapshot.id === persisted[0].anchor.frameId)?.image).toBe(a.frame?.image);
  expect((await annotationStorage(reopened)).draft).toEqual(next);
  expect((await annotationStorage(reopened, projectB)).draft).toEqual(b);
  expect(after.annotations.some(annotation => annotation.id === next.annotationId)).toBe(false);
  expect(errors).toEqual([]);
});

test('shows edits that cannot be checkpointed and restores the last whole draft after a confirmed refresh', async ({ page, request }) => {
  const bridge = await new BridgeClient(request).connect();
  const project = await createProject(bridge, '草稿写盘恢复');
  await enableFaults(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${baseURL}/project/${project}`);
  await expect(page.locator('.connection')).toContainText('已连接');
  await draw(page);
  await notes(page).fill('上一次已写入的版本');
  const initial = await expectCheckpoint(page, '上一次已写入的版本', 1);
  await page.evaluate(() => sessionStorage.setItem('test-annotation-quota', 'checkpoint'));
  await draw(page, 20);
  await notes(page).fill('当前页面还没写入的版本');
  await expect(storageError(page)).toContainText('本次修改仅保留在当前页面');
  await expect(storageError(page)).toContainText('上一次已写入的版本');
  await expect(page.locator('.note-tools')).toContainText('2 条本地笔迹');
  expect((await annotationStorage(page)).draft).toEqual(initial);
  await page.getByTestId('home-return').click();
  await expect(page).toHaveURL(`${baseURL}/project/${project}`);
  const leaving = page.waitForEvent('dialog');
  const reload = page.reload();
  const dialog = await leaving;
  expect(dialog.type()).toBe('beforeunload');
  await dialog.accept();
  await reload;
  await openNotes(page);
  await expect(notes(page)).toHaveValue(initial.text);
  expect((await annotationStorage(page)).draft).toEqual(initial);
  await notes(page).fill('容量恢复后重试这次修改');
  await expect(storageError(page)).toContainText('本机存储空间不足');
  await page.evaluate(() => sessionStorage.removeItem('test-annotation-quota'));
  await page.getByRole('button', { name: '重试保存草稿' }).click();
  const latest = await expectCheckpoint(page, '容量恢复后重试这次修改', 1);
  expect(latest).toEqual({ ...initial, text: '容量恢复后重试这次修改' });
});

test('migrates unscoped and project-scoped legacy keys without crossing projects or replaying acknowledged jobs', async ({ page, request }) => {
  const bridge = await new BridgeClient(request).connect();
  const projects = await catalog(bridge);
  const linked = projects.projects.find(project => project.kind === 'linked')!.id;
  const other = await createProject(bridge, '旧键隔离');
  const receipt = randomUUID();
  const annotationId = randomUUID();
  const origin = await bridge.live();
  const frame: RuntimeFrame = { ...origin.frame, kind: 'snapshot', status: 'frozen' };
  const stroke: Stroke = { id: 'legacy-stroke', color: '#e58b43', width: 3, points: [{ x: 10, y: 20, pressure: 0.5, time: 1 }] };
  await page.addInitScript(({ linked, other, frame, stroke, receipt, annotationId, queueKey }) => {
    if (sessionStorage.getItem('test-legacy-seeded')) return;
    sessionStorage.setItem('test-legacy-seeded', '1');
    for (const [field, value] of Object.entries({ note: '原来的无工程前缀草稿', strokes: JSON.stringify([stroke]), frame: JSON.stringify(frame) })) {
      localStorage.setItem(`rd-draft-${field}`, value);
      localStorage.setItem(`rdesign.project.${other}.${field}`, field === 'note' ? '其他工程的旧草稿' : value);
    }
    localStorage.setItem(queueKey, JSON.stringify([{ operationId: receipt, annotation: { id: annotationId, projectId: linked, revision: 1,
      createdAt: new Date().toISOString(), text: '旧队列中的批注', strokes: [stroke], status: 'comment',
      anchor: { type: 'snapshot', frameId: frame.id, bounds: { x: 0, y: 0, w: 20, h: 20 }, version: frame } }, frozenFrame: frame }]));
  }, { linked, other, frame, stroke, receipt, annotationId, queueKey: QUEUE_KEY });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${baseURL}/project/${other}`);
  await openNotes(page);
  await expect(notes(page)).toHaveValue('其他工程的旧草稿');
  const savedOther = (await annotationStorage(page)).draft;
  expect(savedOther?.strokes).toEqual([stroke]);
  await page.goto(`${baseURL}/project/${linked}`);
  await openNotes(page);
  await expect(notes(page)).toHaveValue('原来的无工程前缀草稿');
  const saved = (await annotationStorage(page)).draft;
  expect(saved?.frame?.image).toBe(frame.image);
  await expect.poll(async () => (await bridge.state()).project.annotations.filter(a => a.id === annotationId)).toHaveLength(1);
  await expect.poll(async () => (await annotationStorage(page)).outbox.length).toBe(0);
  const revision = (await bridge.state()).project.revision;
  await page.reload();
  await openNotes(page);
  await expect(notes(page)).toHaveValue('原来的无工程前缀草稿');
  expect((await annotationStorage(page)).draft).toEqual(saved);
  expect((await annotationStorage(page, other)).draft).toEqual(savedOther);
  await expect(page.locator('.connection')).toContainText('已连接');
  expect((await annotationStorage(page)).outbox).toEqual([]);
  expect((await bridge.state()).project.revision).toBe(revision);
});
