/**
 * Drop everything the service worker (scripts/sw-template.js) has cached, so
 * the next person on a shared browser cannot read the last one's notes offline.
 */
export async function clearServiceWorkerCaches(): Promise<void> {
  if (typeof window === 'undefined' || !('caches' in window)) return;
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('ykpao-')).map((k) => caches.delete(k)));
  } catch {
    // Best-effort: never block signing out.
  }
}
