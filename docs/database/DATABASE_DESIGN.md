# Database Architecture & Schema Design

## 1. Relational Database Strategy

The platform utilizes **PostgreSQL 16+** as its authoritative relational store. It leverages ACID compliance, robust indexing (B-Tree, GIN, GiST), Recursive Common Table Expressions (CTEs), and JSONB support for custom field attributes.

---

## 2. Core Entity Definitions

### 2.1 Identity & Tenancy Entities
- `users`: Core identity record (`id`, `phone` [E.164, unique], `display_name`, `avatar_url`, `timezone`, `locale`, `is_active`, `created_at`, `updated_at`).
- `user_sessions`: Active client sessions (`id`, `user_id`, `refresh_token_hash`, `device_id`, `device_type`, `os_info`, `ip_address`, `expires_at`, `revoked_at`).
- `organizations`: Enterprise organization container (`id`, `name`, `slug`, `billing_tier`, `created_at`).
- `workspaces`: Tenant operational workspace (`id`, `organization_id`, `name`, `slug`, `is_personal`, `created_at`).
- `workspace_members`: Membership join table (`id`, `workspace_id`, `user_id`, `role` [OWNER, ADMIN, MEMBER, GUEST], `joined_at`).
- `teams`: Sub-groups within workspaces (`id`, `workspace_id`, `name`, `description`).
- `team_members`: User assignments to teams (`id`, `team_id`, `user_id`).

### 2.2 Task Hierarchy Entities
- `projects`: Project containers (`id`, `workspace_id`, `name`, `description`, `color`, `icon`, `is_archived`, `created_at`).
- `folders`: Optional organizational grouping within projects (`id`, `project_id`, `name`, `order_index`).
- `task_lists`: Lists of tasks within projects/folders (`id`, `project_id`, `folder_id`, `name`, `order_index`).
- `tasks`: Core task entity (`id`, `workspace_id`, `project_id`, `task_list_id`, `parent_task_id` [nullable for subtasks], `title`, `description` [markdown/JSON], `status` [TODO, IN_PROGRESS, REVIEW, DONE, CANCELLED], `priority` [URGENT, HIGH, MEDIUM, LOW, NONE], `start_date`, `due_date`, `estimated_minutes`, `actual_minutes`, `version` [integer optimistic lock], `order_index` [LexoRank / float], `created_by`, `deleted_at`, `created_at`, `updated_at`).
- `task_assignees`: Many-to-many user assignments (`task_id`, `user_id`, `assigned_at`).
- `task_watchers`: Many-to-many task subscribers (`task_id`, `user_id`, `subscribed_at`).
- `task_tags`: Many-to-many labels (`id`, `workspace_id`, `name`, `color`).
- `task_tag_mappings`: (`task_id`, `tag_id`).
- `task_dependencies`: Directional task graph (`id`, `blocking_task_id`, `dependent_task_id`, `dependency_type` [BLOCKING, RELATES_TO]).

### 2.3 Custom Fields, Collaboration & Audit
- `custom_field_definitions`: Schema definition (`id`, `workspace_id`, `project_id`, `name`, `field_type` [TEXT, NUMBER, DROPDOWN, DATE, CHECKBOX], `options_config` [JSONB]).
- `custom_field_values`: Task field values (`id`, `task_id`, `field_definition_id`, `value_text`, `value_numeric`, `value_date`, `value_json`).
- `comments`: Task discussions (`id`, `task_id`, `user_id`, `parent_comment_id` [threading], `content`, `created_at`, `updated_at`, `deleted_at`).
- `attachments`: File metadata (`id`, `workspace_id`, `task_id`, `comment_id`, `file_name`, `file_size`, `mime_type`, `s3_key`, `uploaded_by`, `created_at`).
- `task_activity_logs`: Immutable entity history (`id`, `workspace_id`, `task_id`, `user_id`, `action_type`, `field_changed`, `old_value`, `new_value`, `created_at`).
- `audit_events`: Workspace-level security events (`id`, `workspace_id`, `user_id`, `action`, `resource_type`, `resource_id`, `ip_address`, `user_agent`, `created_at`).

---

## 3. High-Performance Indexing Strategy

1. **Multi-Tenant Filter Indexes**: Composite indexes prefixing `workspace_id` to ensure instantaneous partition scanning:
   - `CREATE INDEX idx_tasks_ws_proj_status ON tasks(workspace_id, project_id, status) WHERE deleted_at IS NULL;`
   - `CREATE INDEX idx_tasks_ws_due_date ON tasks(workspace_id, due_date) WHERE deleted_at IS NULL;`
2. **Subtask Hierarchy Index**:
   - `CREATE INDEX idx_tasks_parent ON tasks(parent_task_id) WHERE parent_task_id IS NOT NULL AND deleted_at IS NULL;`
3. **Optimistic Locking Support**:
   - `CREATE UNIQUE INDEX idx_tasks_id_version ON tasks(id, version);`
4. **Full-Text Search Index**:
   - `CREATE INDEX idx_tasks_title_fts ON tasks USING gin(to_tsvector('english', title));`
