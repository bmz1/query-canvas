import type { A2uiComponent, PathRef, ValueFormat } from './schema.js';

export function isPathRef(value: unknown): value is PathRef {
  return (
    typeof value === 'object' &&
    value !== null &&
    '@path' in value &&
    typeof (value as Record<string, unknown>)['@path'] === 'string'
  );
}

function decodeToken(token: string): string {
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** Resolve an RFC 6901 JSON Pointer (e.g. "/query/rows") against a dataModel object. */
export function resolvePointer(root: Record<string, unknown>, pointer: string): unknown {
  if (!pointer || pointer === '/') return root;
  const normalized = pointer.startsWith('/') ? pointer.slice(1) : pointer;
  const parts = normalized.split('/').map(decodeToken);
  let current: unknown = root;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return undefined;
      current = current[idx];
    } else if (typeof current === 'object') {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
}

/** Immutably set a value at an RFC 6901 JSON Pointer path in a dataModel clone. */
export function setPointer(
  root: Record<string, unknown>,
  pointer: string,
  value: unknown,
): Record<string, unknown> {
  if (!pointer || pointer === '/') {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return { ...(value as Record<string, unknown>) };
    }
    return { ...root };
  }
  const normalized = pointer.startsWith('/') ? pointer.slice(1) : pointer;
  const parts = normalized.split('/').map(decodeToken);
  const clone: Record<string, unknown> = structuredClone(root);
  let cursor: Record<string, unknown> = clone;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]!;
    const existing = cursor[key];
    if (typeof existing !== 'object' || existing === null || Array.isArray(existing)) {
      cursor[key] = {};
    }
    cursor = cursor[key] as Record<string, unknown>;
  }
  const leaf = parts[parts.length - 1]!;
  cursor[leaf] = value;
  return clone;
}

export function resolveDynamic<T>(
  value: T | PathRef | undefined,
  dataModel: Record<string, unknown>,
): T | undefined {
  if (value === undefined) return undefined;
  if (isPathRef(value)) {
    return resolvePointer(dataModel, value['@path']) as T | undefined;
  }
  return value;
}

/** Format scalar values consistently across KPI cards, charts, and tables. */
export function formatValue(
  value: unknown,
  format: ValueFormat = 'text',
  currency = 'USD',
): string {
  if (value === null || value === undefined || value === '') return '—';

  if (format === 'boolean') {
    return value ? 'Yes' : 'No';
  }

  if (format === 'date' || format === 'datetime') {
    const raw = String(value);
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    if (format === 'date') {
      // Preserve YYYY-MM month strings nicely
      if (/^\d{4}-\d{2}$/.test(raw)) {
        return new Intl.DateTimeFormat('en-US', {
          month: 'short',
          year: 'numeric',
          timeZone: 'UTC',
        }).format(new Date(`${raw}-01T00:00:00Z`));
      }
      return new Intl.DateTimeFormat('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(parsed);
    }
    return new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(parsed);
  }

  const num = typeof value === 'number' ? value : Number(String(value).replace(/,/g, ''));
  const isNumeric = !Number.isNaN(num) && typeof value !== 'boolean';

  switch (format) {
    case 'currency':
      if (!isNumeric) return String(value);
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        maximumFractionDigits: Math.abs(num) >= 100 ? 0 : 2,
      }).format(num);
    case 'currency_cents':
      if (!isNumeric) return String(value);
      return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency,
        maximumFractionDigits: Math.abs(num / 100) >= 100 ? 0 : 2,
      }).format(num / 100);
    case 'compact':
      if (!isNumeric) return String(value);
      return new Intl.NumberFormat('en-US', {
        notation: 'compact',
        maximumFractionDigits: 1,
      }).format(num);
    case 'number':
      if (!isNumeric) return String(value);
      return new Intl.NumberFormat('en-US', {
        maximumFractionDigits: Number.isInteger(num) ? 0 : 2,
      }).format(num);
    case 'percent':
      if (!isNumeric) return String(value);
      return `${num.toFixed(1)}%`;
    case 'percent_ratio':
      if (!isNumeric) return String(value);
      return `${(num * 100).toFixed(1)}%`;
    default:
      if (typeof value === 'object') return JSON.stringify(value);
      return String(value);
  }
}

export function getChildIds(component: A2uiComponent): string[] {
  if ('children' in component && Array.isArray(component.children)) {
    return component.children;
  }
  if (component.component === 'Tabs') {
    return component.tabs.map((t) => t.childId);
  }
  if (component.component === 'Accordion') {
    return component.items.map((i) => i.childId).filter((id): id is string => Boolean(id));
  }
  return [];
}

export interface SurfaceValidationResult {
  ok: boolean;
  errors: string[];
}

/** Validate referential integrity of a flat A2UI component graph. */
export function validateSurfaceGraph(
  components: A2uiComponent[],
  rootId = 'root',
): SurfaceValidationResult {
  const errors: string[] = [];
  const byId = new Map<string, A2uiComponent>();

  for (const c of components) {
    if (byId.has(c.id)) {
      errors.push(`Duplicate component id "${c.id}"`);
    }
    byId.set(c.id, c);
  }

  if (!byId.has(rootId)) {
    errors.push(`Missing root component "${rootId}"`);
  }

  for (const c of components) {
    for (const childId of getChildIds(c)) {
      if (!byId.has(childId)) {
        errors.push(`Component "${c.id}" references missing child "${childId}"`);
      }
    }
  }

  // Detect simple cycles using DFS
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const dfs = (id: string) => {
    if (visiting.has(id)) {
      errors.push(`Cycle detected at component "${id}"`);
      return;
    }
    if (visited.has(id)) return;
    const node = byId.get(id);
    if (!node) return;
    visiting.add(id);
    for (const childId of getChildIds(node)) {
      dfs(childId);
    }
    visiting.delete(id);
    visited.add(id);
  };
  if (byId.has(rootId)) dfs(rootId);

  return { ok: errors.length === 0, errors };
}

/** Merge an incoming updateComponents payload onto an existing surface list by ID. */
export function mergeComponents(
  existing: A2uiComponent[],
  updates: A2uiComponent[],
): A2uiComponent[] {
  const next = [...existing];
  const indexById = new Map<string, number>();
  next.forEach((c, i) => indexById.set(c.id, i));
  for (const u of updates) {
    const idx = indexById.get(u.id);
    if (idx !== undefined) {
      next[idx] = u;
    } else {
      indexById.set(u.id, next.length);
      next.push(u);
    }
  }
  return next;
}
