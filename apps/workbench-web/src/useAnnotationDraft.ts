import { useEffect, useRef, useState } from 'react';
import type { PendingAnnotation } from '../../../packages/annotation-core/src/index';
import { strokeBounds, versionOf } from '../../../packages/canvas-core/src/index';
import type { RuntimeFrame } from '../../../packages/protocol/src/index';
import { checkpointDraft, loadAnnotationProject, queueDraft, readProjectOutbox, type AnnotationDraft, type LocalAnnotationProject } from './annotationStorage';

type SaveIssue = { step: 'load' | 'draft' | 'queue'; error: unknown };

export function useAnnotationDraft(projectId: string, name: string, linked: boolean) {
  const [draft, setDraft] = useState<AnnotationDraft | null>(null);
  const [savedDraft, setSavedDraft] = useState<AnnotationDraft | null>(null);
  const [ready, setReady] = useState(false);
  const [pending, setPending] = useState<PendingAnnotation[]>([]);
  const [issue, setIssue] = useState<SaveIssue | null>(null);
  const [loadAttempt, retryLoad] = useState(0);
  const current = useRef<AnnotationDraft | null>(null);
  const stored = useRef<LocalAnnotationProject | null>(null);
  const details = useRef({ name, linked });
  details.current = { name, linked };
  const mounted = useRef(false);
  const promoting = useRef(false);
  const lane = useRef<Promise<unknown>>(Promise.resolve());

  const hasUnstoredEdits = () => !!stored.current && stored.current.draft !== current.current;
  useEffect(() => {
    mounted.current = true;
    function warn(event: BeforeUnloadEvent) {
      if (!hasUnstoredEdits()) return;
      event.preventDefault();
      event.returnValue = '';
    }
    window.addEventListener('beforeunload', warn);
    return () => { mounted.current = false; window.removeEventListener('beforeunload', warn); };
  }, []);

  useEffect(() => {
    let disposed = false;
    const { name, linked } = details.current;
    void loadAnnotationProject(projectId, name, linked).then(async project => {
      const queue = await readProjectOutbox(projectId);
      if (disposed) return;
      stored.current = project;
      current.current = project.draft;
      setDraft(project.draft);
      setSavedDraft(project.draft);
      setPending(queue);
      setIssue(null);
      setReady(true);
    }).catch(error => { if (!disposed) setIssue({ step: 'load', error }); });
    return () => { disposed = true; };
  }, [projectId, loadAttempt]);

  function serialize<T>(action: () => Promise<T>): Promise<T> {
    const task = lane.current.then(action);
    lane.current = task.catch(() => {});
    return task;
  }

  function edit(frame: RuntimeFrame | null, runtimeNodeId: string | undefined, patch: (draft: AnnotationDraft) => Pick<AnnotationDraft, 'text' | 'strokes'>) {
    if (!stored.current || promoting.current || (!frame && !current.current)) return;
    const base = current.current ?? {
      annotationId: crypto.randomUUID(), operationId: crypto.randomUUID(), createdAt: new Date().toISOString(),
      text: '', strokes: [], frame: frame ? { ...frame, kind: 'snapshot' as const, status: 'frozen' as const } : null, runtimeNodeId,
    };
    const updated = { ...base, ...patch(base) };
    if (updated.text === base.text && updated.strokes === base.strokes) return;
    current.current = updated.text || updated.strokes.length ? updated : null;
    setDraft(current.current);
    setIssue(previous => previous?.step === 'queue' ? null : previous);
  }

  async function checkpoint() {
    const previous = stored.current;
    const requested = current.current;
    if (!previous) return null;
    if (previous.draft === requested) return previous;
    const saved = await checkpointDraft(projectId, previous.revision, details.current.name, requested);
    stored.current = saved;
    if (mounted.current) setSavedDraft(saved.draft);
    return saved;
  }

  function saveDraft() {
    return serialize(async () => {
      if (!mounted.current) return false;
      if (!hasUnstoredEdits()) return true;
      try {
        await checkpoint();
        if (mounted.current) setIssue(previous => previous?.step === 'draft' ? null : previous);
        return !hasUnstoredEdits();
      } catch (error) {
        if (mounted.current) setIssue({ step: 'draft', error });
        return false;
      }
    });
  }

  useEffect(() => {
    if (!ready || draft === savedDraft) return;
    const timer = setTimeout(() => { void saveDraft(); }, 140);
    return () => clearTimeout(timer);
  }, [draft, savedDraft, ready]);

  async function submitDraft() {
    if (promoting.current) return false;
    promoting.current = true;
    try {
      return await serialize(async () => {
        if (!mounted.current) return false;
        let step: SaveIssue['step'] = 'draft';
        try {
          const project = await checkpoint();
          const draft = project?.draft;
          const frame = draft?.frame;
          if (!project || !draft || !frame || (!draft.text.trim() && !draft.strokes.length)) return false;
          const object = frame.nodes.find(node => node.runtimeNodeId === draft.runtimeNodeId);
          const pending: PendingAnnotation = {
            operationId: draft.operationId, frozenFrame: frame,
            annotation: {
              id: draft.annotationId, projectId, revision: 1, createdAt: draft.createdAt,
              anchor: { type: object ? 'object' : 'snapshot', ...(object ? { runtimeNodeId: object.runtimeNodeId } : {}), frameId: frame.id,
                bounds: object?.bounds ?? strokeBounds(draft.strokes.flatMap(stroke => stroke.points)), version: versionOf(frame) },
              text: draft.text, strokes: draft.strokes, status: 'comment',
            },
          };
          step = 'queue';
          stored.current = await queueDraft(projectId, project.revision, pending);
          current.current = null;
          if (mounted.current) {
            setDraft(null);
            setSavedDraft(null);
            setPending(items => [...items.filter(item => item.operationId !== pending.operationId), pending]);
            setIssue(null);
          }
          return true;
        } catch (error) {
          if (mounted.current) setIssue({ step, error });
          return false;
        }
      });
    } finally { promoting.current = false; }
  }

  function removePending(operationId: string) {
    if (mounted.current) setPending(items => items.filter(item => item.operationId !== operationId));
  }

  async function refreshPending() {
    const queue = await readProjectOutbox(projectId);
    if (mounted.current) setPending(queue);
    return queue;
  }

  return { draft, savedDraft, ready, pending, issue, edit, saveDraft, submitDraft, hasUnstoredEdits, removePending, refreshPending,
    retryLoad: () => retryLoad(attempt => attempt + 1) };
}
