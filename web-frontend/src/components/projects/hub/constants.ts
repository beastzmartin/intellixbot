/** Shared by the Projects page parts. */
export type ProjectsViewMode = 'grid' | 'list' | 'table' | 'kanban' | 'timeline' | 'archived';

export const PRIMARY_TABS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'All Projects' },
  { id: 'my', label: 'My Projects' },
  { id: 'managed', label: 'Managed by Me' },
  { id: 'favorites', label: 'Favorites' },
  { id: 'active', label: 'Active' },
  { id: 'clients', label: 'Client Projects' },
];
