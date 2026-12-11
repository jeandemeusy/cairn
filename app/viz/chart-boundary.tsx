'use client';

import { Component, type ReactNode } from 'react';

/**
 * Catches a chart that fails to render, most often because its code chunk
 * could not be fetched (offline, or a deploy replaced the chunk), so the rest
 * of the page stays up. Retry clears the failure and asks `onRetry` to
 * request the chunk again.
 */
export class ChartBoundary extends Component<
  { height: number; onRetry: () => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        className="viz-missing"
        role="alert"
        style={{ minHeight: this.props.height }}
      >
        <p>Could not load the chart.</p>
        <button
          type="button"
          className="viz-retry"
          onClick={() => {
            this.props.onRetry();
            this.setState({ failed: false });
          }}
        >
          Retry
        </button>
      </div>
    );
  }
}
