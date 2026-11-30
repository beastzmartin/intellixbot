# Entity Relationships & Data Model Diagrams

## 1. Conceptual Entity Relationship Diagram (ERD)

```mermaid
erDiagram
    ORGANIZATION ||--o{ WORKSPACE : contains
    WORKSPACE ||--o{ WORKSPACE_MEMBER : has
    USER ||--o{ WORKSPACE_MEMBER : belongs_to
    USER ||--o{ USER_SESSION : opens
    
    WORKSPACE ||--o{ PROJECT : contains
    PROJECT ||--o{ TASK_LIST : organizes
    TASK_LIST ||--o{ TASK : groups
    
    TASK ||--o{ TASK : has_subtask
    TASK ||--o{ TASK_ASSIGNEE : assigned_to
    USER ||--o{ TASK_ASSIGNEE : works_on
    
    TASK ||--o{ TASK_DEPENDENCY : blocks
    TASK ||--o{ COMMENT : has
    USER ||--o{ COMMENT : writes
    
    TASK ||--o{ CUSTOM_FIELD_VALUE : has
    CUSTOM_FIELD_DEFINITION ||--o{ CUSTOM_FIELD_VALUE : defines
    WORKSPACE ||--o{ CUSTOM_FIELD_DEFINITION : defines
    
    TASK ||--o{ ATTACHMENT : contains
    TASK ||--o{ TASK_ACTIVITY_LOG : records

    ORGANIZATION {
        uuid id PK
        string name
        string slug
        timestamp created_at
    }

    WORKSPACE {
        uuid id PK
        uuid organization_id FK
        string name
        boolean is_personal
    }

    USER {
        uuid id PK
        string phone UK
        string display_name
        string avatar_url
        string timezone
    }

    PROJECT {
        uuid id PK
        uuid workspace_id FK
        string name
        string color
        boolean is_archived
    }

    TASK_LIST {
        uuid id PK
        uuid project_id FK
        string name
        float order_index
    }

    TASK {
        uuid id PK
        uuid workspace_id FK
        uuid project_id FK
        uuid task_list_id FK
        uuid parent_task_id FK
        string title
        text description
        string status
        string priority
        date due_date
        integer version
        float order_index
        timestamp deleted_at
    }

    TASK_DEPENDENCY {
        uuid id PK
        uuid blocking_task_id FK
        uuid dependent_task_id FK
        string dependency_type
    }

    COMMENT {
        uuid id PK
        uuid task_id FK
        uuid user_id FK
        text content
        timestamp created_at
    }

    CUSTOM_FIELD_DEFINITION {
        uuid id PK
        uuid workspace_id FK
        string name
        string field_type
        jsonb options_config
    }

    CUSTOM_FIELD_VALUE {
        uuid id PK
        uuid task_id FK
        uuid field_definition_id FK
        text value_text
        numeric value_numeric
    }
```

---

## 2. Recursive Hierarchy Resolution (Subtasks)

To retrieve a complete task tree with nested subtasks of arbitrary depth, the system executes recursive SQL Common Table Expressions (CTEs):

```sql
WITH RECURSIVE task_tree AS (
    -- Anchor member: Root tasks in list
    SELECT id, workspace_id, project_id, title, status, parent_task_id, 1 as depth
    FROM tasks
    WHERE task_list_id = :list_id AND parent_task_id IS NULL AND deleted_at IS NULL
    
    UNION ALL
    
    -- Recursive member: Subtasks of parents
    SELECT t.id, t.workspace_id, t.project_id, t.title, t.status, t.parent_task_id, tt.depth + 1
    FROM tasks t
    INNER JOIN task_tree tt ON t.parent_task_id = tt.id
    WHERE t.deleted_at IS NULL AND tt.depth < 10 -- Protect against circular loops
)
SELECT * FROM task_tree ORDER BY depth, id;
```
