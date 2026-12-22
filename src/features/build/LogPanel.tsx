import { useLayoutEffect, useRef } from 'react';
import { useBuild } from '../../state/build';

export function LogPanel() {
  const log = useBuild((s) => s.log);
  const running = useBuild((s) => s.running);
  const command = useBuild((s) => s.result?.command);
  const ref = useRef<HTMLPreElement>(null);
  const pinned = useRef(true);

  useLayoutEffect(() => {
    if (pinned.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [log]);

  return (
    <pre
      ref={ref} className="log" tabIndex={0} aria-label="Compiler log" data-testid="compiler-log"
      onScroll={(e) => {
        const node = e.currentTarget;
        pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < 24;
      }}
    >
      {command && !running && `$ ${command}\n\n`}
      {log || (running ? 'Waiting for the compiler…' : 'No compiler output yet.')}
    </pre>
  );
}
