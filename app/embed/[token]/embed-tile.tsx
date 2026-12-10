'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import { WidgetTile, type WidgetPayload } from '../../viz/widget-tile';

/** How often the figure is read again: stored results change at most hourly. */
const REFRESH_MS = 60_000;
const MIN_HEIGHT = 120;

type Spec = Parameters<typeof WidgetTile>[0]['spec'];

/**
 * The tile, filling the frame it is shown in.
 *
 * It is drawn `plain`: nothing that reaches back into the app. It follows the
 * frame's height, and asks the server for fresh data once a minute while it is
 * visible.
 */
export function EmbedTile({
  id,
  title,
  note,
  spec,
  payload,
}: {
  id: string;
  title: string;
  note?: string;
  spec: Spec;
  payload: WidgetPayload;
}) {
  const router = useRouter();
  const frame = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(360);

  useEffect(() => {
    const node = frame.current;
    if (!node) return;
    const measure = () => setHeight(Math.max(MIN_HEIGHT, node.clientHeight));
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') router.refresh();
    };
    const timer = setInterval(refresh, REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  return (
    <div className="embed-frame" ref={frame}>
      <WidgetTile
        id={id}
        title={title}
        spec={spec}
        payload={payload}
        width={12}
        // The tile's own chrome (title, footer) takes some of the frame.
        height={Math.max(MIN_HEIGHT, height - 150)}
        note={note}
        plain
        expanded={null}
        onExpand={() => undefined}
      />
    </div>
  );
}
