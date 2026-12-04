let preparing = false;

export function prepareOfflineShell() {
  if (preparing || !navigator.serviceWorker) return;
  preparing = true;
  async function prepare() {
    try {
      await navigator.serviceWorker.register('/workbench-offline.js');
      const registration = await navigator.serviceWorker.ready;
      registration.active?.postMessage({
        type: 'prepare-workbench-shell', resources: performance.getEntriesByType('resource').map(entry => entry.name),
      });
    } catch { /* The open Workbench can still save drafts if shell caching is unavailable. */ }
  }
  if (document.readyState === 'complete') void prepare();
  else window.addEventListener('load', () => { void prepare(); }, { once: true });
}
