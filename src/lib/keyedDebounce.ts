export function createKeyedDebounce<K>() {
  const timers = new Map<K, ReturnType<typeof setTimeout>>();
  const cancel = (key: K) => {
    clearTimeout(timers.get(key));
    timers.delete(key);
  };
  return {
    schedule(key: K, ms: number, task: () => void) {
      cancel(key);
      timers.set(key, setTimeout(() => {
        timers.delete(key);
        task();
      }, ms));
    },
    /** Like schedule, but keeps an already pending run (throttle-like). */
    ensure(key: K, ms: number, task: () => void) {
      if (!timers.has(key)) this.schedule(key, ms, task);
    },
    cancel,
    clear() {
      for (const key of [...timers.keys()]) cancel(key);
    },
  };
}
