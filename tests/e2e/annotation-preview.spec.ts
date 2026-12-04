import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import type { PendingAnnotation } from '../../packages/annotation-core/src/index';
import type { RuntimeFrame, Stroke, WriteEnvelope } from '../../packages/protocol/src/index';
import { annotationStorage } from './annotation-storage';
import { baseURL, BridgeClient } from './bridge-client';

async function currentFrameId(page: Page) {
  return page.evaluate(() => (window as unknown as { __RDESIGN_WORKBENCH__?: { frame(): RuntimeFrame | null } }).__RDESIGN_WORKBENCH__?.frame()?.id);
}

async function freeze(page: Page) {
  const response = page.waitForResponse(result => result.url().endsWith('/api/snapshots') && result.request().method() === 'POST');
  await page.getByTestId('freeze-frame').click();
  const result = await response;
  expect(result.ok()).toBe(true);
  const frame: RuntimeFrame = await result.json();
  await expect.poll(() => currentFrameId(page)).toBe(frame.id);
  return frame;
}

async function drawNote(page: Page, text: string, steps: number, top: number) {
  await page.getByTestId('mode-annotate').click();
  await page.getByTestId('canvas-fit').click();
  const box = (await page.getByTestId('canvas-surface').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.31, box.y + box.height * top);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.68, box.y + box.height * (top + 0.06), { steps });
  await page.mouse.move(box.x + box.width * 0.36, box.y + box.height * (top + 0.13), { steps: 8 });
  await page.mouse.up();
  await page.getByTestId('annotation-text').fill(text);
  await expect(page.getByTestId('annotation-draft-status')).toContainText('完整草稿已保存在本机');
  const { draft } = await annotationStorage(page);
  expect(draft?.text).toBe(text);
  expect(draft?.strokes).toHaveLength(1);
  return draft!;
}

async function expectPreview(page: Page, frame: RuntimeFrame, strokes: Stroke[]) {
  const surface = page.getByTestId('canvas-surface');
  const overlay = surface.locator('svg.canvas-overlay');
  const lines = overlay.locator('polyline');
  await expect.poll(() => currentFrameId(page)).toBe(frame.id);
  await expect(surface.locator('.runtime-image')).toHaveAttribute('src', frame.image);
  await expect(overlay).toHaveAttribute('viewBox', `0 0 ${frame.width} ${frame.height}`);
  await expect(lines).toHaveCount(strokes.length);
  for (const [index, stroke] of strokes.entries()) {
    await expect(lines.nth(index)).toBeVisible();
    await expect(lines.nth(index)).toHaveAttribute('points', stroke.points.map(point => `${point.x},${point.y}`).join(' '));
  }
}

test('pending and synced snapshot buttons show the same ink without mixing frames, drafts or replayed receipts', async ({ page, context, request }) => {
  const client = await new BridgeClient(request).connect();
  const { project } = await client.live();
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let offline = false;
  let socket: WebSocketRoute | undefined;
  await page.routeWebSocket(/\/ws\?token=/, route => {
    if (offline) return route.close();
    socket = route;
    route.connectToServer();
  });

  await page.setViewportSize({ width: 1440, height: 980 });
  await page.goto(baseURL);
  await page.getByTestId(`open-project-${project.id}`).click();
  await expect(page).toHaveURL(`${baseURL}/project/${project.id}`);
  await expect(page.locator('.connection')).toContainText('已连接');
  const desktop = await freeze(page);
  await page.getByRole('button', { name: '窄屏', exact: true }).click();
  await expect.poll(async () => (await client.state()).frame?.width).toBe(390);
  const second = await freeze(page);
  const draftFrame = await freeze(page);
  const historical = page.locator('.sidebar').getByRole('button', { name: /^冻结快照/ });
  const annotationsTab = page.locator('.inspector-tabs').getByRole('button', { name: /^批注/ });
  await annotationsTab.click();

  offline = true;
  await context.setOffline(true);
  await socket!.close();
  await expect(page.locator('.connection')).toContainText('离线');
  const text = '验收合成批注：桌面画面中的 19 点笔迹。';
  await historical.nth(2).click();
  await expectPreview(page, desktop, []);
  const firstDraft = await drawNote(page, text, 10, 0.31);
  expect(firstDraft.strokes[0].points).toHaveLength(19);
  await expectPreview(page, desktop, firstDraft.strokes);
  await page.getByTestId('save-annotation').click();
  const pendingCard = (note: string) => page.getByTestId('annotation-outbox').locator('.annotation-card').filter({ hasText: note });
  await expect(pendingCard(text)).toContainText('1 条笔迹');

  const secondText = '验收合成批注：窄屏按钮上的笔迹。';
  await historical.nth(1).click();
  await expectPreview(page, second, []);
  await page.getByTestId('mode-design').click();
  await page.locator('.sidebar-tabs').getByRole('button', { name: '图层' }).click();
  await page.getByTestId('node-start-button').click();
  await annotationsTab.click();
  const secondDraft = await drawNote(page, secondText, 4, 0.52);
  await page.getByTestId('save-annotation').click();
  await expect(pendingCard(secondText)).toContainText('1 条笔迹');
  const { outbox } = await annotationStorage(page);
  expect(outbox).toHaveLength(2);
  const firstJob = outbox.find(job => job.operationId === firstDraft.operationId);
  const secondJob = outbox.find(job => job.operationId === secondDraft.operationId);
  if (!firstJob || !secondJob) throw new Error('Expected both saved drafts in the outbox');
  expect(secondJob.annotation.anchor.type).toBe('object');

  await page.locator('.sidebar-tabs').getByRole('button', { name: '页面' }).click();
  await historical.first().click();
  await expectPreview(page, draftFrame, []);
  const separateDraft = await drawNote(page, '仍在编辑的独立草稿。', 3, 0.25);
  await pendingCard(secondText).getByRole('button', { name: '查看待同步截图' }).click();
  await expectPreview(page, second, secondDraft.strokes);
  await pendingCard(text).getByRole('button', { name: '查看待同步截图' }).click();
  await expectPreview(page, desktop, firstDraft.strokes);

  const submissions: Array<PendingAnnotation & WriteEnvelope> = [];
  await page.route('**/api/annotations', async route => {
    submissions.push(route.request().postDataJSON());
    if (submissions.length > 1) return route.continue();
    const saved = await route.fetch();
    expect(saved.ok(), await saved.text()).toBe(true);
    await route.abort('failed');
  });
  offline = false;
  await context.setOffline(false);
  await page.getByRole('button', { name: '重试同步' }).click();
  await expect(page.getByTestId('annotation-outbox')).toHaveCount(0);
  await expectPreview(page, desktop, firstDraft.strokes);
  expect(submissions.map(item => item.operationId)).toEqual([firstJob.operationId, firstJob.operationId, secondJob.operationId]);
  expect(submissions[1].annotation).toEqual(submissions[0].annotation);
  expect(submissions[1].frozenFrame).toEqual(submissions[0].frozenFrame);

  const saved = (await client.state()).project;
  for (const [job, original] of [[firstJob, desktop], [secondJob, second]] as const) {
    const matches = saved.annotations.filter(item => item.id === job.annotation.id);
    expect(matches).toHaveLength(1);
    expect(matches[0].strokes).toEqual(job.annotation.strokes);
    const frame = saved.snapshots.find(item => item.id === matches[0].anchor.frameId)!;
    expect(frame.id).not.toBe(original.id);
    expect(frame.image).toBe(original.image);
    await page.locator('.annotation-card').filter({ hasText: job.annotation.text }).getByRole('button', { name: '查看锚定快照' }).click();
    await expectPreview(page, frame, job.annotation.strokes);
  }
  await page.getByRole('button', { name: '回到草稿的冻结截图' }).click();
  await expectPreview(page, draftFrame, separateDraft.strokes);
  await expect(page.getByTestId('annotation-text')).toHaveValue(separateDraft.text);
  expect((await annotationStorage(page)).draft).toEqual(separateDraft);
  expect(errors).toEqual([]);
});
