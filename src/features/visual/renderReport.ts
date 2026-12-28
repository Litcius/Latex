/** Reports to the QA status what a component has drawn, for as long as it is on screen. */
import { useContext, useEffect, useId, useLayoutEffect, useRef } from 'react';
import { type RenderState, reportRender } from '../../qa/renders';
import { SourceContext } from './api';

/** The 1-based line of an offset. */
export function lineAt(source: string, offset: number): number {
  let line = 1;
  for (let i = source.indexOf('\n'); i >= 0 && i < offset; i = source.indexOf('\n', i + 1)) line++;
  return line;
}

export type Drawn = Pick<RenderState, 'kind' | 'state' | 'reason' | 'message' | 'source'>;

/**
 * `what` is asked after each render, when the effects declared before it have run;
 * `from` is where the thing starts in the source.
 */
export function useRenderReport(from: number, what: () => Drawn | null): void {
  const key = useId();
  const source = useContext(SourceContext);
  const place = useRef({ source, from });
  useLayoutEffect(() => {
    place.current = { source, from };
  });
  useEffect(() => {
    const now = what();
    reportRender(key, now && { ...now, get line() { return lineAt(place.current.source, place.current.from); } });
  });
  useEffect(() => () => reportRender(key, null), [key]);
}
