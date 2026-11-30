# Web Frontend Architecture Blueprint

## 1. Web Application Principles

The web frontend is designed for **extreme performance, low interaction latency, and keyboard-first productivity**. It aims to deliver the desktop-grade responsiveness championed by tools like Linear and Superhuman.

---

## 2. Architectural Blueprint & Directory Layout

```
web-frontend/
├── public/                     # Static assets, fonts, icons
├── src/
│   ├── app/                    # Next.js App Router (Layouts & Pages)
│   │   ├── (auth)/             # Unauthenticated routes (Login, OTP Verify, Onboarding)
│   │   ├── (dashboard)/        # Authenticated application workspace
│   │   │   ├── [workspaceId]/  # Active workspace dynamic route
│   │   │   │   ├── my-tasks/   # Personal task view
│   │   │   │   ├── projects/   # Project container views
│   │   │   │   ├── calendar/   # Calendar scheduling view
│   │   │   │   ├── analytics/  # Productivity reporting
│   │   │   │   └── settings/   # Workspace & Account configuration
│   │   │   └── layout.tsx      # Main application shell layout
│   │   ├── layout.tsx          # Root HTML, font, and theme provider layout
│   │   └── globals.css         # Tailwind directives and CSS variables
│   │
│   ├── components/             # Reusable UI Component Library
│   │   ├── ui/                 # Headless atom primitives (Button, Dialog, Input, Dropdown)
│   │   ├── layout/             # Sidebar, Header, WorkspaceSwitcher, CommandPalette
│   │   ├── task/               # TaskRow, TaskCard, TaskDetailModal, TaskAssigneePicker
│   │   ├── views/              # View implementations (ListView, KanbanView, TableView)
│   │   └── editor/             # Tiptap rich-text description editor
│   │
│   ├── hooks/                  # Custom React hooks (useTask, useAuth, useHotkeys)
│   ├── stores/                 # Client UI state stores (Zustand: sidebar, active views)
│   ├── services/               # API clients generated from contracts/
│   ├── lib/                    # Utilities, date formatting, analytics, cn() helper
│   └── types/                  # Local TypeScript type declarations
```

---

## 3. State Management Architecture

State is cleanly bifurcated into **Server State** and **Client UI State**:

```
+--------------------------------------------------------------------------+
|                            WEB APPLICATION                               |
+--------------------------------------------------------------------------+
                     |                                    |
                     v                                    v
+-----------------------------------------+  +-----------------------------+
| SERVER CACHE (TanStack Query v5)        |  | CLIENT UI STATE (Zustand)   |
| - Tasks, Projects, Workspaces, Comments |  | - Collapsible sidebar state |
| - Stale-while-revalidate caching        |  | - Active view mode (List/KB)|
| - Optimistic UI mutation rollbacks      |  | - Command palette visibility|
| - Automatic background re-fetching      |  | - Drag-and-drop active card |
+-----------------------------------------+  +-----------------------------+
                     |
                     v
+-----------------------------------------+
| REAL-TIME SYNC ENGINE (WebSocket Client)|
| - Listens for server entity events      |
| - Directly patches TanStack Query cache |
+-----------------------------------------+
```

---

## 4. Performance & High-Density Views

1. **Virtualization**: Any task collection exceeding 50 items is rendered via DOM virtualization (`@tanstack/react-virtual`). Only items visible in the viewport (+ small buffer) exist in the DOM, keeping memory usage constant regardless of task volume (10,000+ items).
2. **Keyboard-First Navigation**:
   - `Cmd+K` / `Ctrl+K`: Opens the universal Command Palette.
   - `C`: Create task from anywhere.
   - `J` / `K` or `Up` / `Down`: Move focus up and down task lists.
   - `Space`: Mark selected task complete.
   - `X`: Select multiple tasks for bulk operations.
3. **Route Interception for Task Modals**: Clicking a task in a list opens the task details in an overlay modal while updating the browser URL (`/[workspaceId]/tasks/[taskId]`). Direct URL visits render a clean full-page view without breaking navigation history.
