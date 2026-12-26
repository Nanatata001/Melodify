/** In-memory IndexedDB with only what the app's storage code uses. `beforePut` may throw to fail a write (disk full). */
export function memoryIndexedDb(files: Map<IDBValidKey, unknown>, beforePut?: (value: unknown) => void) {
  const request = <T,>(run: () => T) => {
    const req = {} as IDBRequest<T>;
    void Promise.resolve().then(() => {
      Object.defineProperty(req, 'result', { value: run(), configurable: true });
      req.onsuccess?.(new Event('success'));
    });
    return req;
  };
  const db = {
    close() {},
    transaction() {
      const tx = {
        error: null as unknown,
        oncomplete: () => {},
        onabort: () => {},
        objectStore: () => {
          const done = <T,>(req: IDBRequest<T>) => {
            void Promise.resolve().then(() => tx.oncomplete());
            return req;
          };
          return {
            put: (value: unknown, key: IDBValidKey) => {
              try {
                beforePut?.(value);
              } catch (error) {
                tx.error = error;
                void Promise.resolve().then(() => tx.onabort());
                return {} as IDBRequest<IDBValidKey>;
              }
              return done(request(() => files.set(key, value) && key));
            },
            get: (key: IDBValidKey) => done(request(() => files.get(key))),
            delete: (key: IDBValidKey) => done(request(() => files.delete(key))),
            getAllKeys: () => done(request(() => [...files.keys()])),
            openCursor() {
              const keys = [...files.keys()];
              let index = 0;
              const advance = (): void => {
                const key = keys[index++];
                Object.defineProperty(cursor, 'result', {
                  value: key === undefined ? null : { key, delete: () => files.delete(key), continue: advance },
                  configurable: true,
                });
                void Promise.resolve().then(() => {
                  cursor.onsuccess?.(new Event('success'));
                  if (key === undefined) tx.oncomplete();
                });
              };
              const cursor = {} as IDBRequest;
              advance();
              return cursor;
            },
          };
        },
      };
      return tx;
    },
  };
  return { open: () => request(() => db) };
}
