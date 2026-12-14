export interface ProjectActionPermissionMap {
  view?: boolean;
  edit_project?: boolean;
  canEditProject?: boolean;
  manage_members?: boolean;
  canManageMembers?: boolean;
  canManageDepartments?: boolean;
  manage_settings?: boolean;
  canManageAccess?: boolean;
  view_reports?: boolean;
  canExportReports?: boolean;
  archive_project?: boolean;
  canArchiveProject?: boolean;
  delete_project?: boolean;
  canDeleteProject?: boolean;
  create_edit_tasks?: boolean;
  assign_tasks?: boolean;
  manage_groups?: boolean;
  manage_files?: boolean;
  manage_milestones?: boolean;
  view_project?: boolean;
}

export interface ResolvedProjectActionPermissions {
  canEdit: boolean;
  canManageMembers: boolean;
  canManageDepartments: boolean;
  canChangeOwner: boolean;
  canManageAccess: boolean;
  canManageSettings: boolean;
  canExport: boolean;
  canArchive: boolean;
  canDelete: boolean;
  canCreateEditTasks: boolean;
  canAssignTasks: boolean;
  canManageGroups: boolean;
  canManageFiles: boolean;
  canManageMilestones: boolean;
  canComment: boolean;
}

/**
 * Fail-closed resolver for project-level actions.
 * Missing or partial `currentUserPermissions` never defaults to true.
 */
export function resolveProjectActionPermissions(
  project?: {
    currentUserPermissions?: ProjectActionPermissionMap | null;
    currentUserRole?: string | null;
  } | null,
): ResolvedProjectActionPermissions {
  const perms = project?.currentUserPermissions;
  if (!perms) {
    return {
      canEdit: false,
      canManageMembers: false,
      canManageDepartments: false,
      canChangeOwner: false,
      canManageAccess: false,
      canManageSettings: false,
      canExport: false,
      canArchive: false,
      canDelete: false,
      canCreateEditTasks: false,
      canAssignTasks: false,
      canManageGroups: false,
      canManageFiles: false,
      canManageMilestones: false,
      canComment: false,
    };
  }

  const isOwner = project?.currentUserRole === 'OWNER';
  const canEdit = Boolean(perms.edit_project ?? perms.canEditProject);
  const canManageMembers = Boolean(perms.manage_members ?? perms.canManageMembers);
  const canManageDepartments = Boolean(perms.canManageDepartments ?? perms.manage_members ?? perms.canManageMembers);
  const canManageSettings = Boolean(perms.manage_settings ?? perms.canManageAccess);
  const canChangeOwner = Boolean(perms.manage_settings ?? perms.canManageAccess ?? (isOwner && canEdit));
  const canManageAccess = Boolean(perms.manage_settings ?? perms.canManageAccess);
  const canExport = Boolean(perms.view_reports ?? perms.canExportReports);
  const canArchive = Boolean(perms.archive_project ?? perms.canArchiveProject);
  const canDelete = Boolean(perms.delete_project ?? perms.canDeleteProject);

  return {
    canEdit,
    canManageMembers,
    canManageDepartments,
    canChangeOwner,
    canManageAccess,
    canManageSettings,
    canExport,
    canArchive,
    canDelete,
    canCreateEditTasks: Boolean(perms.create_edit_tasks),
    canAssignTasks: Boolean(perms.assign_tasks),
    canManageGroups: Boolean(perms.manage_groups),
    canManageFiles: Boolean(perms.manage_files),
    canManageMilestones: Boolean(perms.manage_milestones),
    canComment: Boolean(perms.view ?? perms.view_project),
  };
}
