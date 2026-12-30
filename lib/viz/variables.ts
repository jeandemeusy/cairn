import { badRequest } from '../api/errors';
import type { Variable, VariableSource, VariableType } from './dashboard-types';
import { SLUG, VAR_NAME } from './fields';
import { asText } from './text';

function parseVariableSource(
  raw: unknown,
  where: string,
): VariableSource {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    throw badRequest(`${where} must be an object`);
  const entry = raw as Record<string, unknown>;
  const field = (key: string, required: boolean): string | undefined => {
    const value = entry[key];
    if (value === undefined || value === null || value === '') {
      if (required) throw badRequest(`${where}.${key} is required`);
      return undefined;
    }
    if (typeof value !== 'string' || !value.trim() || value.length > 100)
      throw badRequest(`${where}.${key} must be a short text`);
    return value.trim();
  };
  const query = field('query', true)!;
  if (!SLUG.test(query))
    throw badRequest(`${where}.query must be a query slug`);
  const source: VariableSource = { query, value: field('value', true)! };
  const label = field('label', false);
  if (label) source.label = label;
  return source;
}

export function parseVariables(input: unknown): Variable[] {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) throw badRequest('variables must be a list');
  const seen = new Set<string>();
  return input.map((raw, index) => {
    const where = `variables[${index}]`;
    if (typeof raw !== 'object' || raw === null)
      throw badRequest(`${where} must be an object`);
    const entry = raw as Record<string, unknown>;
    const name = asText(entry.name ?? '');
    if (!VAR_NAME.test(name))
      throw badRequest(`${where}.name must be lowercase letters, digits or _`);
    if (seen.has(name))
      throw badRequest(`Variable "${name}" is declared twice`);
    seen.add(name);
    const type = entry.type as VariableType;
    if (!['range', 'network', 'text', 'select'].includes(type)) {
      throw badRequest(`${where}.type must be range, network, text or select`);
    }
    const variable: Variable = {
      name,
      label:
        typeof entry.label === 'string' && entry.label.trim()
          ? entry.label.trim().slice(0, 60)
          : name,
      type,
    };
    if (entry.showLabel !== undefined && typeof entry.showLabel !== 'boolean')
      throw badRequest(`${where}.showLabel must be a boolean`);
    if (entry.showLabel === false) variable.showLabel = false;
    if (entry.hidden !== undefined && typeof entry.hidden !== 'boolean')
      throw badRequest(`${where}.hidden must be a boolean`);
    if (entry.hidden === true) variable.hidden = true;
    if (entry.lowercase !== undefined && typeof entry.lowercase !== 'boolean')
      throw badRequest(`${where}.lowercase must be a boolean`);
    if (entry.lowercase === true) {
      if (type !== 'text')
        throw badRequest(
          `${where}.lowercase is only available for text variables`,
        );
      variable.lowercase = true;
    }
    if (entry.multiple !== undefined && typeof entry.multiple !== 'boolean')
      throw badRequest(`${where}.multiple must be a boolean`);
    if (entry.multiple === true) {
      if (type !== 'text' && type !== 'select')
        throw badRequest(
          `${where}.multiple is only available for text and select variables`,
        );
      variable.multiple = true;
    }
    if (entry.source !== undefined && entry.source !== null) {
      if (type !== 'text')
        throw badRequest(
          `${where}.source is only available for text variables`,
        );
      variable.source = parseVariableSource(entry.source, `${where}.source`);
    }
    if (
      entry.default !== undefined &&
      entry.default !== null &&
      entry.default !== ''
    ) {
      variable.default = asText(entry.default).slice(0, 200);
    }
    if (type === 'network' && entry.stack === false) variable.stack = false;
    if (type === 'network' && entry.networks !== undefined) {
      if (
        !Array.isArray(entry.networks) ||
        !entry.networks.length ||
        entry.networks.length > 100 ||
        entry.networks.some(
          (id) => typeof id !== 'string' || !id.trim() || id === 'all',
        )
      )
        throw badRequest(
          `${where}.networks must contain at least one data-source ID`,
        );
      variable.networks = [
        ...new Set(entry.networks.map((id: string) => id.trim())),
      ];
      if (
        variable.default &&
        variable.default !== 'all' &&
        !variable.networks.includes(variable.default)
      )
        throw badRequest(
          `${where}.default must be one of its allowed data sources`,
        );
    }
    if (type === 'network' && entry.fixed === true) {
      if (!variable.default || variable.default === 'all')
        throw badRequest(`${where}.default must name a data source when fixed`);
      variable.fixed = true;
    }
    if (type === 'range' || type === 'select') {
      const options = Array.isArray(entry.options)
        ? entry.options.map(String).filter(Boolean)
        : type === 'range'
          ? ['7d', '30d', '90d', 'all']
          : [];
      if (!options.length)
        throw badRequest(`${where}.options are required for a select`);
      if (variable.multiple && options.some((option) => option.includes(',')))
        throw badRequest(
          `${where}.options cannot hold a comma when several can be chosen`,
        );
      variable.options = options.slice(0, 20);
      if (typeof entry.labels === 'object' && entry.labels !== null) {
        const labels: Record<string, string> = {};
        for (const [option, label] of Object.entries(
          entry.labels as Record<string, unknown>,
        )) {
          if (variable.options.includes(option) && typeof label === 'string')
            if (label.trim()) labels[option] = label.trim().slice(0, 40);
        }
        if (Object.keys(labels).length) variable.labels = labels;
      }
    }
    return variable;
  });
}
