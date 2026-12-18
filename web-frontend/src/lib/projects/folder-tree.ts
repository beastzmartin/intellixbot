export const MAX_FOLDER_DEPTH = 5;

export interface FolderLike {
  id: string;
  projectId: string;
  parentFolderId?: string | null;
  name: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  status: 'ACTIVE' | 'ARCHIVED' | string;
  sortOrder?: number;
  _count?: {
    subFolders?: number;
    taskLists?: number;
  };
}

export interface FolderTreeNode<T extends FolderLike = FolderLike> {
  folder: T;
  depth: number;
  subtreeHeight: number;
  descendantIds: Set<string>;
  children: Array<FolderTreeNode<T>>;
}

export function buildFolderTree<T extends FolderLike>(folders: T[]): {
  roots: Array<FolderTreeNode<T>>;
  byId: Map<string, FolderTreeNode<T>>;
} {
  const nodeMap = new Map<string, FolderTreeNode<T>>();
  for (const f of folders) {
    nodeMap.set(f.id, {
      folder: f,
      depth: 1,
      subtreeHeight: 1,
      descendantIds: new Set<string>(),
      children: [],
    });
  }

  const roots: Array<FolderTreeNode<T>> = [];
  for (const f of folders) {
    const node = nodeMap.get(f.id)!;
    const parentId = f.parentFolderId;
    if (parentId && parentId !== f.id && nodeMap.has(parentId)) {
      nodeMap.get(parentId)!.children.push(node);
    } else {
      roots.push(node);
    }
  }

  const assignMetrics = (node: FolderTreeNode<T>, depth: number, visiting: Set<string>): number => {
    node.depth = depth;
    if (visiting.has(node.folder.id)) return 1;
    visiting.add(node.folder.id);
    let maxChildHeight = 0;
    for (const child of node.children) {
      const h = assignMetrics(child, depth + 1, visiting);
      if (h > maxChildHeight) maxChildHeight = h;
      node.descendantIds.add(child.folder.id);
      child.descendantIds.forEach((d) => node.descendantIds.add(d));
    }
    visiting.delete(node.folder.id);
    node.subtreeHeight = 1 + maxChildHeight;
    return node.subtreeHeight;
  };

  for (const r of roots) {
    assignMetrics(r, 1, new Set());
  }

  return { roots, byId: nodeMap };
}

export function getFolderBreadcrumbs<T extends FolderLike>(
  byId: Map<string, FolderTreeNode<T>>,
  folderId: string | null,
): T[] {
  if (!folderId) return [];
  const trail: T[] = [];
  const seen = new Set<string>();
  let currId: string | null | undefined = folderId;
  while (currId && !seen.has(currId)) {
    seen.add(currId);
    const node = byId.get(currId);
    if (!node) break;
    trail.unshift(node.folder);
    currId = node.folder.parentFolderId;
  }
  return trail;
}

export function collectSubtreeFolderIds<T extends FolderLike>(
  byId: Map<string, FolderTreeNode<T>>,
  folderId: string,
): Set<string> {
  const result = new Set<string>([folderId]);
  const node = byId.get(folderId);
  if (node) {
    node.descendantIds.forEach((id) => result.add(id));
  }
  return result;
}

export function canCreateChildFolder<T extends FolderLike>(
  byId: Map<string, FolderTreeNode<T>>,
  parentFolderId: string | null,
): { allowed: boolean; reason?: string } {
  if (!parentFolderId) return { allowed: true };
  const parent = byId.get(parentFolderId);
  if (!parent) return { allowed: false, reason: 'Parent folder was not found.' };
  if (parent.folder.status === 'ARCHIVED') {
    return { allowed: false, reason: 'Cannot create subfolders inside an archived folder.' };
  }
  if (parent.depth + 1 > MAX_FOLDER_DEPTH) {
    return {
      allowed: false,
      reason: `Folder hierarchy nesting cannot exceed ${MAX_FOLDER_DEPTH} levels.`,
    };
  }
  return { allowed: true };
}

export function validateFolderMove<T extends FolderLike>(params: {
  byId: Map<string, FolderTreeNode<T>>;
  folderId: string;
  sourceProjectId: string;
  targetProjectId: string;
  targetParentFolderId: string | null;
}): { valid: boolean; reason?: string } {
  const { byId, folderId, sourceProjectId, targetProjectId, targetParentFolderId } = params;
  const node = byId.get(folderId);
  if (!node) return { valid: false, reason: 'Folder not found.' };

  if (targetProjectId === sourceProjectId) {
    if (targetParentFolderId === folderId) {
      return { valid: false, reason: 'A folder cannot be moved inside itself.' };
    }
    if (targetParentFolderId && node.descendantIds.has(targetParentFolderId)) {
      return { valid: false, reason: 'Cannot move a folder into one of its own subfolders (circular nesting).' };
    }
    const currentParent = node.folder.parentFolderId ?? null;
    if (currentParent === targetParentFolderId) {
      return { valid: false, reason: 'Folder is already in this location.' };
    }
  } else if (targetParentFolderId) {
    // Target parent belongs to another project; when not loaded into byId we rely on caller-passed depth or backend verification
    return { valid: true };
  }

  if (targetParentFolderId) {
    const targetParent = byId.get(targetParentFolderId);
    if (!targetParent) {
      return { valid: false, reason: 'Selected parent folder does not belong to this project.' };
    }
    if (targetParent.folder.status === 'ARCHIVED') {
      return { valid: false, reason: 'Cannot move a folder into an archived parent folder.' };
    }
    if (targetParent.depth + node.subtreeHeight > MAX_FOLDER_DEPTH) {
      return {
        valid: false,
        reason: `Moving this folder here would exceed the maximum ${MAX_FOLDER_DEPTH}-level folder depth.`,
      };
    }
  }

  return { valid: true };
}
