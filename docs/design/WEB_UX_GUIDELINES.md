# Web User Experience & Interaction Guidelines

## 1. Web UX Principles

The web interface is optimized for **desktop productivity, high information density, and low cognitive overhead**.

---

## 2. Core Layout Architecture

```
+--------------------------------------------------------------------------+
| TOP BAR: Workspace Switcher | Search (Cmd+K) | Quick-Add (+) | Profile   |
+--------------------------------------------------------------------------+
| SIDEBAR         | MAIN WORKSPACE CANVAS                                  |
| - My Tasks      | +----------------------------------------------------+ |
| - Today         | | VIEW HEADER: Project Title | Views: List/Kanban/Gantt| |
| - Projects      | +----------------------------------------------------+ |
|   ├── Alpha     | |                                                    | |
|   └── Beta      | | TASK COLLECTION / VIRTUALIZED VIEW                 | |
| - Settings      | | [ ] Task Row 1 (Priority, Assignee, Due Date)     | |
|                 | | [ ] Task Row 2 (Priority, Assignee, Due Date)     | |
|                 | |                                                    | |
|                 | +----------------------------------------------------+ |
+-----------------+--------------------------------------------------------+
```

---

## 3. Keyboard-First Interaction Engine

Power users should be able to execute 90% of their daily workflows without touching the mouse:
- `Cmd + K` / `Ctrl + K`: Universal Command Palette (Jump to project, switch workspace, search tasks).
- `C`: Quick-create task modal.
- `J` / `K`: Move list cursor down / up.
- `Space`: Toggle task completion state.
- `E`: Open task details overlay.
- `Del` / `Backspace`: Move task to trash.
- `Esc`: Close open modal / overlay and return focus to main list.
