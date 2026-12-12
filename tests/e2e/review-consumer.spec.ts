import { expect, test, type Page } from '@playwright/test';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';
import { createTeamApp } from '../../apps/team-server/src/server';
import type { RuntimeFrame, WorkspaceCatalog } from '../../packages/protocol/src/index';
import type { TeamProject, TeamProjectDetail, TeamVersionReview } from '../../packages/team-protocol/src/index';
import { reviewBoardPath, type ReviewBoard } from '../../packages/team-protocol/src/review-board';
import { baseURL, BridgeClient } from './bridge-client';

const runNode = promisify(execFile);
const ownerEmail = 'owner@review.test';
const viewerEmail = 'viewer@review.test';
const reviewerEmail = 'reviewer@review.test';
const password = 'Isolated-RDesign-Review-2026';
const imageHash = (data: string) => createHash('sha256').update(Buffer.from(data.split(',')[1], 'base64')).digest('hex');

async function openTeamProject(page: Page, origin: string, email: string, project: string) {
  await page.goto(`${origin}/design/team`);
  await page.getByTestId('team-login-email').fill(email);
  await page.getByTestId('team-login-password').fill(password);
  await page.getByTestId('team-login-submit').click();
  await page.getByRole('button', { name: project, exact: true }).first().click();
  await expect(page.getByTestId('team-project-title')).toHaveText(project);
}

test('Bridge and Team review can be read and decided externally while the workbench is closed', async ({ browser, page, request }, testInfo) => {
  const bridge = await new BridgeClient(request).connect();
  const { project } = await bridge.live();
  await page.goto(baseURL);
  await page.getByTestId(`open-project-${project.id}`).click();
  const captured = page.waitForResponse(response => response.url().endsWith('/api/snapshots') && response.request().method() === 'POST');
  await page.getByTestId('freeze-frame').click();
  const snapshot: RuntimeFrame = await (await captured).json();
  const exported = page.waitForEvent('download');
  await page.getByTestId('export-review-board').click();
  const download = await exported;
  expect(download.suggestedFilename()).toBe('board.rdesign-review.json');
  const file = testInfo.outputPath(download.suggestedFilename());
  await download.saveAs(file);
  const evidence: ReviewBoard = JSON.parse(await readFile(file, 'utf8'));
  expect(evidence).toMatchObject({ project: { id: project.id }, board: { id: snapshot.id, codeRevision: snapshot.codeRevision, imageDataUrl: snapshot.image } });
  expect(evidence.board.layers.length).toBeGreaterThan(0);
  expect(evidence.board.layers[0]).not.toHaveProperty('binding');
  await page.close();

  const pair = await bridge.post('/pairing/code', await bridge.envelope());
  const paired = await request.post(`${baseURL}/api/pairing/redeem`, { data: { code: (await pair.json()).code, name: 'Independent review test' } });
  expect(paired.ok()).toBe(true);
  const { token } = await paired.json();
  const catalog: WorkspaceCatalog = await (await request.get(`${baseURL}/api/projects`, { headers: bridge.headers })).json();
  const another = await bridge.post('/projects', { name: 'Bridge scope control', template: 'blank', expectedRevision: catalog.revision, operationId: randomUUID() });
  const outsideBridge: { project: { id: string }; catalogRevision: number } = await another.json();
  await bridge.post(`/projects/${outsideBridge.project.id}/open`, { expectedRevision: outsideBridge.catalogRevision, operationId: randomUUID() });
  const boardURL = `${baseURL}/api${reviewBoardPath(project.id, snapshot.id)}`;
  const pairedHeaders = { Authorization: `Bearer ${token}` };
  expect((await request.get(boardURL)).status()).toBe(401);
  const wrongBridge = await request.get(`${baseURL}/api${reviewBoardPath(outsideBridge.project.id, snapshot.id)}`, { headers: pairedHeaders });
  expect(wrongBridge.status()).toBe(403);
  expect((await wrongBridge.json()).error.code).toBe('PROJECT_SCOPE');
  expect(await (await request.get(boardURL, { headers: pairedHeaders })).json()).toEqual(evidence);
  const missingBoard = await request.get(`${baseURL}/api${reviewBoardPath(project.id, 'missing')}`, { headers: pairedHeaders });
  expect(missingBoard.status()).toBe(404);
  expect((await missingBoard.json()).error.code).toBe('REVIEW_BOARD_NOT_FOUND');
  expect((await bridge.state()).project.id).toBe(outsideBridge.project.id);

  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const teamBase = `${origin}/design`;
  const api = '/api/team';
  const v1 = `${api}/v1`;
  const dataDirectory = testInfo.outputPath('team-db');
  let teamService: ReturnType<typeof createTeamApp> | undefined;
  function mountTeam(staticDirectory: string) {
    if (teamService) {
      server.off('request', teamService.app);
      teamService.close();
    }
    teamService = createTeamApp({ dataDirectory, publicOrigin: origin, basePath: '/design', staticDirectory, adminEmail: ownerEmail, adminPassword: password });
    server.on('request', teamService.app);
  }
  async function teamRequest<T>(route: string, cookie = '', body?: unknown, status = 200) {
    const response = await fetch(`${teamBase}${route}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    expect(response.status, route).toBe(status);
    return { data: await response.json() as T, cookie: response.headers.getSetCookie()[0]?.split(';')[0] ?? '' };
  }
  const login = async (email: string) => (await teamRequest(`${api}/auth/login`, '', { email, password })).cookie;
  async function consumer(args: string[], email = viewerEmail) {
    const { stdout } = await runNode(process.execPath, ['examples/review-consumer.mjs', ...args], {
      env: { ...process.env, RDESIGN_BRIDGE_URL: baseURL, RDESIGN_BRIDGE_TOKEN: token,
        RDESIGN_TEAM_URL: teamBase, RDESIGN_TEAM_COOKIE: '', RDESIGN_TEAM_EMAIL: email, RDESIGN_TEAM_PASSWORD: password },
    });
    return JSON.parse(stdout);
  }

  try {
    mountTeam(path.resolve('dist/workbench'));
    const owner = await login(ownerEmail);
    const projectName = 'UI 分离 · 冻结画板评审';
    const create = (name: string) => teamRequest<{ project: TeamProject }>(`${v1}/projects`, owner, { name, operationId: randomUUID() }, 201);
    const { id: teamId } = (await create(projectName)).data.project;
    const { id: outsideTeamId } = (await create('独立消费者发布验收')).data.project;
    for (const [email, role] of [[viewerEmail, 'viewer'], [reviewerEmail, 'reviewer']] as const) {
      await teamRequest(`${api}/users`, owner, { email, name: role, password, operationId: randomUUID() }, 201);
      await teamRequest(`${api}/projects/${teamId}/members`, owner, { email, role, operationId: randomUUID() });
    }

    const designer = await browser.newPage();
    await openTeamProject(designer, origin, ownerEmail, projectName);
    await designer.getByTestId('team-upload-version').click();
    await designer.getByTestId('team-version-file').setInputFiles(file);
    await expect(designer.getByAltText('待上传的设计预览')).toBeVisible();
    await designer.getByTestId('team-version-submit').click();
    const submitting = designer.waitForResponse(response => response.url().includes(`${v1}/projects/${teamId}/versions/`) && response.url().endsWith('/submit'));
    await designer.getByTestId('team-submit-review').click();
    const submitted = await submitting;
    expect(submitted.ok()).toBe(true);
    const { version } = await submitted.json() as Pick<TeamVersionReview, 'version'>;
    expect(version).toMatchObject({ projectId: teamId, number: 1, status: 'in_review', imageDataUrl: evidence.board.imageDataUrl, layers: evidence.board.layers });
    expect(version.contentHash).toMatch(/^[a-f0-9]{64}$/);
    await designer.close();

    const board = await consumer(['board', project.id, snapshot.id]);
    const read = await consumer(['read', teamId, version.id]);
    expect(read).toMatchObject({ projectId: teamId, versionId: version.id, version: 1, contentHash: version.contentHash, status: 'in_review', role: 'viewer' });
    expect(board.imageSha256).toBe(imageHash(snapshot.image));
    expect(read.imageSha256).toBe(board.imageSha256);
    const publish = ['publish', project.id, snapshot.id, outsideTeamId, randomUUID()];
    const published = await consumer(publish, ownerEmail);
    expect(await consumer(publish, ownerEmail)).toEqual(published);
    const publishedDetail = await teamRequest<TeamProjectDetail>(`${v1}/projects/${outsideTeamId}`, owner);
    expect(publishedDetail.data.versions.map(item => item.id)).toEqual([published.versionId]);
    expect(published.imageSha256).toBe(board.imageSha256);

    const viewer = await login(viewerEmail);
    const reviewer = await login(reviewerEmail);
    const versionPath = `/projects/${teamId}/versions/${version.id}`;
    expect((await teamRequest<{ error: { code: string } }>(`${v1}${versionPath}`, '', undefined, 401)).data.error.code).toBe('UNAUTHENTICATED');
    expect((await teamRequest<{ error: { code: string } }>(`${v1}/projects/${outsideTeamId}/versions/${published.versionId}`, viewer, undefined, 403)).data.error.code).toBe('FORBIDDEN');
    expect((await teamRequest<{ error: { code: string } }>(`${v1}/projects/${teamId}/versions/${published.versionId}`, viewer, undefined, 404)).data.error.code).toBe('NOT_FOUND');
    const decision = { operationId: randomUUID(), expectedHash: version.contentHash, decision: 'approved' };
    expect((await teamRequest<{ error: { code: string } }>(`${v1}${versionPath}/decision`, viewer, decision, 403)).data.error.code).toBe('FORBIDDEN');
    expect((await teamRequest<{ error: { code: string } }>(`${v1}${versionPath}/decision`, owner, decision, 403)).data.error.code).toBe('SELF_REVIEW_FORBIDDEN');
    expect((await teamRequest<{ error: { code: string } }>(`${v1}${versionPath}/decision`, reviewer, { ...decision, expectedHash: '0'.repeat(64) }, 409)).data.error.code).toBe('HASH_CONFLICT');
    const approved = await teamRequest<Pick<TeamVersionReview, 'version'>>(`${v1}${versionPath}/decision`, reviewer, decision);
    const replay = await teamRequest<Pick<TeamVersionReview, 'version'>>(`${api}${versionPath}/decision`, reviewer, decision);
    expect(replay.data).toEqual(approved.data);
    const legacy = await teamRequest<TeamProjectDetail>(`${api}/projects/${teamId}`, viewer);
    expect(legacy.data.activity.filter(item => item.action === 'version.approved')).toHaveLength(1);
    expect(legacy.data.versions[0].contentHash).toBe(version.contentHash);

    async function expectReopened(reviewPage: Page) {
      await openTeamProject(reviewPage, origin, viewerEmail, projectName);
      await expect(reviewPage.locator('.team-hash')).toHaveText(version.contentHash);
      await expect(reviewPage.locator('.team-artboard img')).toHaveAttribute('src', snapshot.image);
      await expect(reviewPage.locator('.team-status').first()).toHaveText('已通过');
    }
    const reopened = await browser.newPage();
    await expectReopened(reopened);
    await reopened.close();

    const localReopened = await browser.newPage();
    await localReopened.goto(baseURL);
    await localReopened.getByTestId(`open-project-${project.id}`).click();
    await localReopened.locator('.sidebar').getByRole('button', { name: /^冻结快照/ }).first().click();
    await expect(localReopened.getByTestId('canvas-surface').locator('img')).toHaveAttribute('src', snapshot.image);
    await localReopened.close();

    mountTeam(path.resolve('dist/review-web'));
    const portable = await browser.newPage();
    const portableErrors: string[] = [];
    const portablePaths: string[] = [];
    portable.on('pageerror', error => portableErrors.push(error.message));
    portable.on('request', http => portablePaths.push(new URL(http.url()).pathname));
    await expectReopened(portable);
    await portable.getByRole('button', { name: '放大画布' }).click();
    expect(portablePaths).toContain(`/design${v1}/projects/${teamId}`);
    expect(portablePaths.every(route => /^(\/design\/(team|assets\/|api\/team\/))/.test(route))).toBe(true);
    expect(portableErrors).toEqual([]);
    await portable.screenshot({ path: testInfo.outputPath('portable-review.png') });
    await portable.close();
    const approvedRead = await consumer(['read', teamId, version.id]);
    expect(approvedRead).toEqual({ ...read, status: 'approved' });
    await writeFile(testInfo.outputPath('review-consumer-result.json'), JSON.stringify({
      bridge: board, whileClosed: read, reopened: approvedRead, publishReplay: published,
      denied: { bridgeUnauthenticated: 401, bridgeOtherProject: 403, missingBoard: 404, teamUnauthenticated: 401, teamOtherProject: 403, wrongVersion: 404, viewerDecision: 403, selfReview: 403, wrongHash: 409 },
      bridgeReopened: true, originalTeamReopened: true, portablePaths: [...new Set(portablePaths)], portableErrors,
    }, null, 2));
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    teamService?.close();
  }
});
