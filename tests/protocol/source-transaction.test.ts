import { afterEach, expect, it } from 'vitest';
import { mkdtemp,mkdir,readFile,writeFile,rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { ChangeEngine } from '../../packages/change-engine/src/index';
import { DocumentStore,digest } from '../../packages/document-core/src/index';
import { codeHash, indexSources } from '../../packages/source-binding/src/index';
import type { BrowserRuntime } from '../../apps/bridge/src/runtime';
import type { ChangeSet } from '../../packages/protocol/src/index';
const roots:string[]=[];afterEach(async()=>{await Promise.all(roots.splice(0).map(root=>rm(root,{recursive:true,force:true})));});
it('commits accepted/reverted source before runtime work so a reload failure cannot roll back document identity',async()=>{
  const root=await mkdtemp(path.join(os.tmpdir(),'rd-source-'));roots.push(root);await mkdir(path.join(root,'src'));const before='export const View=()=> <button data-rdesign-id="start" style={{ borderRadius: 8 }}>开始</button>;\n';const after=before.replace('borderRadius: 8','borderRadius: 12');await writeFile(path.join(root,'src/App.tsx'),before);const store=await new DocumentStore(path.join(root,'.rdesign')).load(await codeHash(root));let runtimeCalls=0;const runtime={root,serial:()=>{runtimeCalls++;throw new Error('runtime build failed');}} as unknown as BrowserRuntime;const engine=new ChangeEngine(store,runtime,root);const id=`change_${randomUUID()}`;const candidate=engine.candidateRoot(id);await mkdir(path.join(candidate,'src'),{recursive:true});await writeFile(path.join(candidate,'src/App.tsx'),after);await mkdir(path.dirname(engine.metadataFile(id)),{recursive:true});await writeFile(engine.metadataFile(id),JSON.stringify({sourceNodeId:'start',file:'src/App.tsx',mutations:[{property:'borderRadius',before:8,after:12}],candidateHash:await codeHash(candidate),candidateFiles:{'src/App.tsx':digest(after)}}));const patches=[{file:'src/App.tsx',before,after,beforeHash:digest(before),afterHash:digest(after)}];const change:ChangeSet={id,projectId:store.project.id,operationId:'prepare-operation',expectedRevision:1,status:'verified',intent:'圆角12',createdAt:new Date().toISOString(),baseCodeRevision:store.project.codeRevision,diffHash:digest(JSON.stringify(patches)),patches,evidence:[{name:'candidate build',passed:true,detail:'passed'}]};store.changes.push(change);
  await store.write({projectId:store.project.id,expectedRevision:1,operationId:'accept-operation'},'accept',()=>engine.apply(id,change.diffHash));expect(store.changes[0].status).toBe('accepted');expect(await readFile(path.join(root,'src/App.tsx'),'utf8')).toBe(after);expect(runtimeCalls).toBe(0);
  await store.write({projectId:store.project.id,expectedRevision:2,operationId:'revert-operation'},'revert',()=>engine.revert(id));expect(store.changes[0].status).toBe('reverted');expect(await readFile(path.join(root,'src/App.tsx'),'utf8')).toBe(before);expect(runtimeCalls).toBe(0);
});

async function acceptHeading(dataInsideSource = false) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rd-source-'));
  roots.push(directory);
  const root = path.join(directory, 'source');
  await mkdir(path.join(root, 'src'), { recursive: true });
  const file = path.join(root, 'src/App.tsx');
  const before = 'export const Title = () => <h1 data-rdesign-id="heading">设备与显示器</h1>;\n';
  await writeFile(file, before);
  const codeRevision = await codeHash(root);
  const data = dataInsideSource ? path.join(root, '.rdesign') : path.join(directory, 'data');
  const store = await new DocumentStore(data).load(codeRevision);
  const entry = (await indexSources(root)).get('heading')![0];
  const runtime = { root, resolve: async () => ({ entry }), viewContext: async () => undefined } as unknown as BrowserRuntime;
  const engine = new ChangeEngine(store, runtime, root);
  const change = await engine.prepare({
    projectId: store.project.id, expectedRevision: 1, operationId: 'prepare-heading',
    nodeId: 'runtime-heading', sourceNodeId: 'heading',
    version: { codeRevision, runtimeSessionId: 'test', surfaceId: 'test', epoch: 1, treeRevision: 1, viewportRevision: 1, geometryRevision: 1 },
    intent: '修改标题', properties: { text: '设备与屏幕' }, scope: 'instance',
  });
  change.status = 'verified';
  change.evidence = [{ name: 'fixture verification', passed: true, detail: 'source transaction' }];
  await engine.apply(change.id, change.diffHash);
  return { root, file, before, codeRevision, store, engine, change };
}

it('restores the original JSX text bytes and code revision for an untouched accepted file', async () => {
  const { file, before, codeRevision, store, engine, change } = await acceptHeading();
  await engine.revert(change.id);
  expect(await readFile(file, 'utf8')).toBe(before);
  expect(store.project.codeRevision).toBe(codeRevision);
});

it('prepares a candidate with a project-local data directory and skips that directory', async () => {
  const { engine, change } = await acceptHeading(true);
  const candidate = engine.candidateRoot(change.id);
  expect(await readFile(path.join(candidate, 'src/App.tsx'), 'utf8')).toContain('设备与屏幕');
  await expect(readFile(path.join(candidate, '.rdesign/project.json'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('refuses rollback when the target ID moved to another file', async () => {
  const { root, file, engine, change } = await acceptHeading();
  const newFile = path.join(root, 'src/Moved.tsx');
  const accepted = await readFile(file, 'utf8');
  const unrelated = 'export const Other = () => <p>Unrelated</p>;\n';
  await writeFile(newFile, accepted);
  await writeFile(file, unrelated);
  await expect(engine.revert(change.id)).rejects.toMatchObject({ code: 'REVERT_CONFLICT' });
  expect(change.status).toBe('accepted');
  expect(await readFile(file, 'utf8')).toBe(unrelated);
  expect(await readFile(newFile, 'utf8')).toBe(accepted);
});

it('keeps independent changes in the original file and rejects overlapping edits', async () => {
  const { file, engine, change } = await acceptHeading();
  const accepted = await readFile(file, 'utf8');
  const overlap = accepted.replace('设备与屏幕', '新的标题');
  await writeFile(file, overlap);
  await expect(engine.revert(change.id)).rejects.toMatchObject({ code: 'REVERT_CONFLICT' });
  expect(await readFile(file, 'utf8')).toBe(overlap);
  const append = '\nexport const Next = "independent";\n';
  await writeFile(file, accepted + append);
  await engine.revert(change.id);
  expect(await readFile(file, 'utf8')).toBe(accepted.replace('设备与屏幕', '设备与显示器') + append);
});
