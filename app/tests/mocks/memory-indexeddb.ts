/**
 * In-memory IndexedDB with only what the app's storage code uses. Like the real one, transactions run one after
 * another and each ends when no request is open, those made in onsuccess included. `beforePut` may throw to fail a
 * write (disk full).
 */
export function memoryIndexedDb(files: Map<IDBValidKey, unknown>, beforePut?: (value: unknown) => void) {
  let lastEnd = Promise.resolve();
  const request = <T,>(run: () => T, turn = Promise.resolve()) => {
    const req = {} as IDBRequest<T>;
    void turn.then(() => {
      Object.defineProperty(req, 'result', { value: run(), configurable: true });
      req.onsuccess?.(new Event('success'));
    });
    return req;
  };
  const db = {
    close() {},
    transaction() {
      const turn = lastEnd;
      let end = () => {};
      lastEnd = new Promise<void>((resolve) => { end = resolve; });
      const tx = { error: null as unknown, oncomplete: () => {}, onabort: () => {}, objectStore: () => store };
      let open = 0;
      const done = <T,>(req: IDBRequest<T>) => {
        open += 1;
        void turn.then(() => {
          open -= 1;
          if (open || tx.error) return;
          end();
          tx.oncomplete();
        });
        return req;
      };
      const store = {
        put: (value: unknown, key: IDBValidKey) => {
          try {
            beforePut?.(value);
          } catch (error) {
            tx.error = error;
            void turn.then(() => { end(); tx.onabort(); });
            return {} as IDBRequest<IDBValidKey>;
          }
          return done(request(() => files.set(key, value) && key, turn));
        },
        get: (key: IDBValidKey) => done(request(() => files.get(key), turn)),
        delete: (key: IDBValidKey) => done(request(() => files.delete(key), turn)),
        getAllKeys: () => done(request(() => [...files.keys()], turn)),
        openCursor() {
          let keys: IDBValidKey[] | undefined;
          const cursor = {} as IDBRequest;
          const advance = (): void => {
            void turn.then(() => {
              keys ??= [...files.keys()];
              const key = keys.shift();
              Object.defineProperty(cursor, 'result', {
                value: key === undefined ? null : { key, delete: () => files.delete(key), continue: advance },
                configurable: true,
              });
              cursor.onsuccess?.(new Event('success'));
              if (key === undefined) { end(); tx.oncomplete(); }
            });
          };
          advance();
          return cursor;
        },
      };
      return tx;
    },
  };
  return { open: () => request(() => db) };
}
