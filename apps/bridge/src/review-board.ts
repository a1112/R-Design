import { DocumentStore, DomainError } from '../../../packages/document-core/src/index.js';
import type { ProjectWorkspace } from '../../../packages/project-workspace/src/index.js';
import { REVIEW_BOARD_FORMAT, reviewLayers, type ReviewBoard } from '../../../packages/team-protocol/src/review-board.js';

export async function readReviewBoard(projects: ProjectWorkspace, projectId: string, boardId: string): Promise<ReviewBoard> {
  const entry = await projects.validate(projectId);
  const project = await DocumentStore.readProject(entry.dataDirectory);
  if (project.id !== projectId) throw new DomainError('PROJECT_MANIFEST_MISMATCH', '工程清单与设计文档身份不一致');
  const frame = project.snapshots.find(item => item.id === boardId && item.kind === 'snapshot' && ['frozen', 'stale'].includes(item.status));
  if (!frame) throw new DomainError('REVIEW_BOARD_NOT_FOUND', '该工程没有这张已保存的冻结快照', 404);
  if (typeof frame.image !== 'string' || !/^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/.test(frame.image)
    || !Number.isSafeInteger(frame.width) || !Number.isSafeInteger(frame.height) || frame.width < 1 || frame.height < 1) {
    throw new DomainError('REVIEW_BOARD_INVALID', '冻结快照的图像或尺寸无效', 422);
  }
  return {
    format: REVIEW_BOARD_FORMAT,
    schemaVersion: 1,
    project: { id: projectId, name: entry.summary.name },
    board: {
      id: frame.id, capturedAt: frame.timestamp, codeRevision: frame.codeRevision,
      width: frame.width, height: frame.height, imageDataUrl: frame.image, layers: reviewLayers(frame.nodes),
      title: `${entry.summary.name.slice(0, 145)} · 冻结快照`,
      summary: `Bridge 工程 ${projectId}\n冻结画板 ${frame.id}\n源码版本 ${frame.codeRevision}\n捕获时间 ${frame.timestamp}`,
    },
  };
}
