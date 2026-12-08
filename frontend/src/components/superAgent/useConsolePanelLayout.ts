import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

/** Console width below which the right panel stops taking space from the transcript. */
export const CONSOLE_DRAWER_MAX_WIDTH = 1200;
/** Console width below which both side panels overlay the transcript. */
export const CONSOLE_NARROW_MAX_WIDTH = 880;

export type SuperAgentConsoleLayout = 'wide' | 'drawer' | 'narrow';

interface PanelCollapseActions {
  monitor: () => void;
  history: () => void;
}

/**
 * Keeps the transcript readable when the assistant workspace is too narrow for
 * both side panels. A panel that would squeeze the conversation becomes an
 * overlay and collapses once; afterwards it stays under the operator's control.
 *
 * The layout is unmeasured (and therefore `wide`) until the row has a real
 * width, so non-layout hosts such as jsdom keep the side-by-side composition.
 */
export function useConsolePanelLayout(
  containerRef: RefObject<HTMLElement>,
  actions: PanelCollapseActions,
): SuperAgentConsoleLayout {
  const [width, setWidth] = useState(0);
  const actionsRef = useRef(actions);
  actionsRef.current = actions;
  const collapsedRef = useRef({ drawer: false, narrow: false });

  useLayoutEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const measure = () => {
      const next = Math.round(element.getBoundingClientRect().width);
      setWidth(current => (current === next ? current : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [containerRef]);

  const layout: SuperAgentConsoleLayout =
    width <= 0
      ? 'wide'
      : width < CONSOLE_NARROW_MAX_WIDTH
        ? 'narrow'
        : width < CONSOLE_DRAWER_MAX_WIDTH
          ? 'drawer'
          : 'wide';

  useLayoutEffect(() => {
    const collapsed = collapsedRef.current;
    if (layout === 'wide') {
      collapsed.drawer = false;
      collapsed.narrow = false;
      return;
    }
    if (!collapsed.drawer) {
      collapsed.drawer = true;
      actionsRef.current.monitor();
    }
    if (layout === 'narrow' && !collapsed.narrow) {
      collapsed.narrow = true;
      actionsRef.current.history();
    }
    if (layout !== 'narrow') collapsed.narrow = false;
  }, [layout]);

  return layout;
}
