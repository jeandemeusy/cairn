'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';

import { api, type DashboardRecord, type Network } from './api';
import { VisualizationWidget } from './dashboards/visualization-widget';
import { previewOf, type Preview } from './preview';

/**
 * The preview of a dashboard: `undefined` while it is read, `null` when there
 * is none to draw. `reader` makes it read again for someone else.
 */
export function usePreview(
  slug: string | undefined,
  reader: string,
): Preview | null | undefined {
  const [loaded, setLoaded] = useState<{
    key: string;
    preview: Preview | null;
  }>();
  const key = `${reader}|${slug}`;
  useEffect(() => {
    if (!slug) return;
    let live = true;
    Promise.all([
      api<{ dashboard: DashboardRecord }>(`/api/v1/dashboards/${slug}`),
      api<{ networks: Network[] }>('/api/v1/networks'),
    ])
      .then(([{ dashboard }, { networks }]) => {
        if (!live) return;
        const preview = previewOf(
          dashboard,
          networks.map((network) => network.id),
        );
        setLoaded({ key, preview: preview.widgets.length ? preview : null });
      })
      .catch(() => live && setLoaded({ key, preview: null }));
    return () => {
      live = false;
    };
  }, [slug, key]);
  if (!slug) return null;
  return loaded?.key === key ? loaded.preview : undefined;
}

/** The first tiles of one dashboard, read only; each reads its own data. */
export function DashboardPreview({
  slug,
  title,
  preview,
}: {
  slug: string;
  title: string;
  preview: Preview;
}) {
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
        {preview.widgets.map((widget) => {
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
                payload={null}
                network={preview.network}
                sources={preview.sources}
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
