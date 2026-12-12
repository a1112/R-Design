import { createHash } from 'node:crypto';

function instance(name) {
  const configured = process.env[name];
  if (!configured) throw new Error(`Set ${name} to the authorized instance URL`);
  const url = new URL(configured);
  const loopback = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname);
  if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) || url.username || url.password || url.search || url.hash) {
    throw new Error(`${name} must use HTTPS or loopback HTTP and must not contain credentials, a query or a fragment`);
  }
  return url.href.replace(/\/$/, '');
}

async function request(base, path, { headers, body } = {}) {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? 'GET' : 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: { Accept: 'application/json', ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${response.status} ${data?.error?.code ?? 'REQUEST_FAILED'}`);
  if (!data) throw new Error('Server returned an invalid JSON response');
  return { data, response };
}

async function bridgeBoard(projectId, boardId) {
  const token = process.env.RDESIGN_BRIDGE_TOKEN;
  if (!token) throw new Error('Set RDESIGN_BRIDGE_TOKEN to a locally authorized Bridge token');
  const base = instance('RDESIGN_BRIDGE_URL');
  const { data } = await request(base, `/api/interop/v2/projects/${encodeURIComponent(projectId)}/review-boards/${encodeURIComponent(boardId)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (data.format !== 'rdesign.review-board' || data.schemaVersion !== 1 || data.project?.id !== projectId || data.board?.id !== boardId) {
    throw new Error('Bridge returned a different project or board');
  }
  return data;
}

async function teamSession(base) {
  if (process.env.RDESIGN_TEAM_COOKIE) return process.env.RDESIGN_TEAM_COOKIE;
  const { RDESIGN_TEAM_EMAIL: email, RDESIGN_TEAM_PASSWORD: password } = process.env;
  if (!email || !password) throw new Error('Set an authorized Team session or local-mode account credentials');
  const { response } = await request(base, '/api/team/auth/login', { body: { email, password } });
  const cookie = response.headers.getSetCookie().map(item => item.split(';', 1)[0]).find(item => item.startsWith('rd_team_session='));
  if (!cookie) throw new Error('Team login did not return a session');
  return cookie;
}

function boardContent(board) {
  const bytes = Buffer.from(board.imageDataUrl.split(',', 2)[1], 'base64');
  return { width: board.width, height: board.height, layerCount: board.layers.length, imageSha256: createHash('sha256').update(bytes).digest('hex') };
}

function describeVersion(projectId, version) {
  if (version.projectId !== projectId) throw new Error('Team returned a version from a different project');
  return { projectId, versionId: version.id, version: version.number, contentHash: version.contentHash, status: version.status, ...boardContent(version) };
}

async function main([command, first, second, third, fourth, ...extra]) {
  if (!extra.length && first && second && !third && command === 'board') {
    const { project, board } = await bridgeBoard(first, second);
    return { projectId: project.id, boardId: board.id, codeRevision: board.codeRevision, ...boardContent(board) };
  }
  if (!extra.length && first && second && !third && command === 'read') {
    const base = instance('RDESIGN_TEAM_URL');
    const headers = { Cookie: await teamSession(base) };
    const path = `/api/team/v1/projects/${encodeURIComponent(first)}/versions/${encodeURIComponent(second)}`;
    const { data } = await request(base, path, { headers });
    if (data.project.id !== first || data.version.id !== second) throw new Error('Team returned a different project or version');
    return { ...describeVersion(first, data.version), projectName: data.project.name, role: data.project.role };
  }
  if (!extra.length && first && second && third && fourth && command === 'publish') {
    const { project, board } = await bridgeBoard(first, second);
    const base = instance('RDESIGN_TEAM_URL');
    const headers = { Cookie: await teamSession(base) };
    const { title, summary, imageDataUrl, layers } = board;
    const path = `/api/team/v1/projects/${encodeURIComponent(third)}/versions`;
    const { data } = await request(base, path, { headers, body: { operationId: fourth, title, summary, imageDataUrl, layers } });
    return { ...describeVersion(third, data.version), bridgeProjectId: project.id, boardId: board.id };
  }
  throw new Error('Usage: review-consumer.mjs board BRIDGE_PROJECT BOARD | read TEAM_PROJECT VERSION | publish BRIDGE_PROJECT BOARD TEAM_PROJECT OPERATION_ID');
}

try {
  console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
