/** Keys used by the earlier Workbench and the independent agent-run UI. */
export function projectStorageKey(projectId: string, field: 'note' | 'frame' | 'strokes' | 'agent-run') {
  return `rdesign.project.${projectId}.${field}`;
}

export function readBrowserKey(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

const activeProjectKey = 'rdesign.last-project.v1';
export const lastLocalProject = () => readBrowserKey(activeProjectKey);
export function rememberLocalProject(id: string) {
  try { localStorage.setItem(activeProjectKey, id); } catch { /* The explicit project route and local catalog still work. */ }
}

export function acceptsUnscopedDraft(projectId: string) {
  const previous = readBrowserKey('rdesign.legacy-drafts-migrated.v1');
  return !previous || previous === projectId;
}

export function migrateLegacyAgentRun(projectId: string) {
  if (!acceptsUnscopedDraft(projectId)) return;
  const old = readBrowserKey('rd-agent-run');
  const key = projectStorageKey(projectId, 'agent-run');
  if (!old || readBrowserKey(key)) return;
  try {
    localStorage.setItem(key, old);
    localStorage.removeItem('rd-agent-run');
  } catch { /* Preserve the legacy value if it could not be copied. */ }
}
