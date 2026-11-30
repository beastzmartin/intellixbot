import { ListQuery } from './platform.dto';

export interface Page<T> {
  items: T[];
  meta: { total: number; page: number; limit: number; totalPages: number };
}

export const paging = (q: ListQuery) => {
  const page = q.page || 1;
  const limit = q.limit || 25;
  return { page, limit, skip: (page - 1) * limit, take: limit };
};

export function pageOf<T>(items: T[], total: number, q: ListQuery): Page<T> {
  const { page, limit } = paging(q);
  return { items, meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) } };
}

/** Only whitelisted columns can be sorted. */
export function sortOf<T extends string>(q: ListQuery, allowed: readonly T[], fallback: T) {
  const key = (allowed as readonly string[]).includes(q.sort || '') ? (q.sort as T) : fallback;
  return { [key]: q.order || 'desc' } as Record<T, 'asc' | 'desc'>;
}

export const range = (q: ListQuery) =>
  q.from || q.to
    ? { ...(q.from ? { gte: new Date(q.from) } : {}), ...(q.to ? { lte: new Date(q.to) } : {}) }
    : undefined;
