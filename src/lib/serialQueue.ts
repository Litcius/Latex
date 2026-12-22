/** Runs tasks sharing a key strictly one after another. */
export function createSerialQueue<K>() {
  const tails = new Map<K, Promise<unknown>>();
  return {
    run<T>(key: K, task: () => Promise<T>): Promise<T> {
      const result = (tails.get(key) ?? Promise.resolve()).then(task, task);
      const tail = result.catch(() => undefined);
      tails.set(key, tail);
      void tail.then(() => {
        if (tails.get(key) === tail) tails.delete(key);
      });
      return result;
    },
    idle(key: K): Promise<unknown> {
      return tails.get(key) ?? Promise.resolve();
    },
  };
}
