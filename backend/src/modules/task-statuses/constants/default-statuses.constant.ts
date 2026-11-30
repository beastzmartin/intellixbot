export const DEFAULT_STATUSES = [
  { name: 'Backlog', category: 'NOT_STARTED', color: '#6b7280', sortOrder: 10, isDefault: false, isSystem: true },
  { name: 'To Do', category: 'NOT_STARTED', color: '#3b82f6', sortOrder: 20, isDefault: true, isSystem: true },
  { name: 'In Progress', category: 'ACTIVE', color: '#f59e0b', sortOrder: 30, isDefault: false, isSystem: true },
  { name: 'In Review', category: 'ACTIVE', color: '#8b5cf6', sortOrder: 40, isDefault: false, isSystem: true },
  { name: 'Done', category: 'DONE', color: '#10b981', sortOrder: 50, isDefault: false, isSystem: true },
  { name: 'Cancelled', category: 'CANCELLED', color: '#ef4444', sortOrder: 60, isDefault: false, isSystem: true },
];
