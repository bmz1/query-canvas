import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function exportRowsToCsv(
  filename: string,
  columns: Array<{ key: string; label: string }>,
  rows: Record<string, unknown>[],
) {
  const escape = (val: unknown) => {
    let str = '';
    if (val !== null && val !== undefined) {
      str = typeof val === 'object' ? JSON.stringify(val) : String(val);
    }
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const header = columns.map((c) => escape(c.label)).join(',');
  const lines = rows.map((row) => columns.map((c) => escape(row[c.key])).join(','));
  const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportRowsToJson(filename: string, rows: Record<string, unknown>[]) {
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function groupConversationsByDate<T extends { updatedAt: string }>(items: T[]) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const dayMs = 86_400_000;
  const groups: Record<'Today' | 'Yesterday' | 'Previous 7 days' | 'Older', T[]> = {
    Today: [],
    Yesterday: [],
    'Previous 7 days': [],
    Older: [],
  };
  for (const item of items) {
    const t = new Date(item.updatedAt).getTime();
    if (t >= startOfToday) groups.Today.push(item);
    else if (t >= startOfToday - dayMs) groups.Yesterday.push(item);
    else if (t >= startOfToday - 7 * dayMs) groups['Previous 7 days'].push(item);
    else groups.Older.push(item);
  }
  return Object.entries(groups).filter(([, list]) => list.length > 0) as Array<[string, T[]]>;
}
