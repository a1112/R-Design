import type { TeamLayer } from './index.js';

export const BRIDGE_REVIEW_PROJECTS = '/interop/v2/projects';
export const REVIEW_BOARD_FORMAT = 'rdesign.review-board';

export interface ReviewBoard {
  format: typeof REVIEW_BOARD_FORMAT;
  schemaVersion: 1;
  project: { id: string; name: string };
  board: {
    id: string;
    capturedAt: string;
    codeRevision: string;
    width: number;
    height: number;
    title: string;
    summary: string;
    imageDataUrl: string;
    layers: TeamLayer[];
  };
}

export function reviewBoardPath(projectId: string, boardId: string) {
  return `${BRIDGE_REVIEW_PROJECTS}/${encodeURIComponent(projectId)}/review-boards/${encodeURIComponent(boardId)}`;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function label(value: unknown, limit: number) {
  return typeof value === 'string' ? value.trim().slice(0, limit).trimEnd() : '';
}

/** Project observed nodes into the same bounded layer shape used by review imports. */
export function reviewLayers(value: unknown): TeamLayer[] {
  if (!Array.isArray(value)) return [];
  const layers: TeamLayer[] = [];
  const seen = new Set<string>();
  for (const item of value.slice(0, 500)) {
    const node = record(item);
    const { x, y, w, h } = record(node.bounds);
    const id = label(node.runtimeNodeId || node.id, 128);
    if (!id || seen.has(id) || typeof x !== 'number' || typeof y !== 'number' || typeof w !== 'number' || typeof h !== 'number'
      || ![x, y, w, h].every(n => Number.isFinite(n) && Math.abs(n) <= 1e7) || w < 0 || h < 0) continue;
    const name = label(node.text || node.name || node.sourceNodeId || node.tag, 160) || id;
    layers.push({ id, name, bounds: { x, y, w, h } });
    seen.add(id);
  }
  return layers;
}
