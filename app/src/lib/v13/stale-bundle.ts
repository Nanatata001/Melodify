// A tab left open across a deploy runs the old bundle and asks for chunks or module ids that are gone.
const RELOAD_KEY = 'melodify_chunk_reload_at';
const RELOAD_GAP_MS = 30_000;

export function isStaleBundleError(err: Error): boolean {
  return (
    err.name === 'AsyncRequireError' ||
    err.name === 'ChunkLoadError' ||
    /Requiring unknown module|Loading chunk|Loading module.*failed|did not finish registering its modules|ChunkLoadError|Failed to fetch dynamically imported module/i.test(err.message)
  );
}

// True at most once per gap, so a reload that does not help cannot loop.
export function claimAutoReload(storage: Pick<Storage, 'getItem' | 'setItem'>, now: number): boolean {
  if (now - Number(storage.getItem(RELOAD_KEY) || '0') <= RELOAD_GAP_MS) return false;
  storage.setItem(RELOAD_KEY, String(now));
  return true;
}
