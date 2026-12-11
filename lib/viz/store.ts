import 'server-only';

/**
 * Visualizations, dashboards and their widgets. The code lives in
 * visualizations.ts, variables.ts, dashboards.ts and widgets.ts; this file
 * keeps the one import path the rest of the app uses.
 */
export * from './dashboard-types';
export {
  archiveVisualization,
  createVisualization,
  getVisualization,
  listVisualizations,
  updateVisualization,
  type Visualization,
} from './visualizations';
export * from './variables';
export * from './dashboards';
export * from './widgets';
