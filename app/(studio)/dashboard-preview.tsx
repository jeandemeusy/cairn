'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';

import { api } from './api';
import { VisualizationWidget } from './dashboards/visualization-widget';
import { loadPreview, type Preview } from './preview';

type Candidates = Parameters<typeof loadPreview>[0];

/**
 * The preview of the first candidate with something to draw: `undefined` while
 * it is read, `null` when there is none or it cannot be read.
 */
export function usePreview(
  candidates: Candidates,
): Preview | null | undefined {
  const [loaded, setLoaded] = useState<{
    candidates: Candidates;
    preview: Preview | null;
  }>();
  useEffect(() => {
    if (!candidates.length) return;
    let live = true;
    void loadPreview(candidates, api)
      .catch(() => null)
      .then((preview) => live && setLoaded({ candidates, preview }));
    return () => {
      live = false;
    };
  }, [candidates]);
  if (!candidates.length) return null;
  return loaded?.candidates === candidates ? loaded.preview : undefined;
}

/** The first tiles of one dashboard, read only. */
export function DashboardPreview({ preview }: { preview: Preview }) {
  const { slug, title } = preview;
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <section className="landing-section">
      <div className="landing-section-head">
        <h2>
          <Link href={`/dashboards/${slug}`}>{title}</Link>
        </h2>
        <Link className="landing-more" href={`/dashboards/${slug}`}>
          Open dashboard <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
      <div className="tile-grid">
        {preview.tiles.map(({ widget, payload }) => {
          const number = widget.visualization?.type === 'number';
          const height = widget.height + (number ? 80 : 200);
          return (
            <div
              key={widget.id}
              className={`dashboard-cell span-${widget.width}${height < 180 ? ' is-compact' : ''}`}
              style={
                {
                  '--cell-height': `${widget.height}px`,
                  '--tile-height': `${height}px`,
                } as React.CSSProperties
              }
            >
              <VisualizationWidget
                widget={widget}
                payload={payload}
                network={preview.network}
                vars={preview.vars}
                expanded={expanded}
                onExpand={setExpanded}
              />
            </div>
          );
        })}
      </div>
    </section>
  );
}
