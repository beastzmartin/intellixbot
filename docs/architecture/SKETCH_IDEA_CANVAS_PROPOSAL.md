# Sketch Idea Canvas — Visual Idea-to-Execution System Proposal (Sections 14 & 22)

> **Status**: `PROPOSED (DESIGN ONLY — NOT IMPLEMENTED)`  
> **Scope Boundary**: No UI components, database migrations, canvas dependencies, AI infrastructure, or collaboration services have been added during Parts 02–03B. Implementation requires explicit product owner sign-off on licensing, library selection, and payload quotas per `AGENTS.md` and `DEC-073`.

---

## 1. Executive Summary & Product Fit

IntellixBot already has a server-authoritative **Ideas & Innovation** module (`backend/src/modules/ideas/`, `docs/architecture/IDEAS_MODULE.md`, `web-frontend/src/app/ideas/page.tsx`) backing:
- `WorkspaceIdea` records with `PRIVATE`, `WORKSPACE`, and `DEPARTMENTS` visibility enforced uniformly via `ideaVisibilityWhere` / `canViewIdea`.
- Workflow stages (`IdeaStage`), voting (`IdeaVote`), threaded feedback (`IdeaComment`), and review approvals (`ApprovalRequest` with `module = 'IDEA'`).
- Conversion from approved ideas into actionable tasks via `IdeaConversionService.execute()`, which already clones `StoredFileAsset` rows (`entityType = 'IDEA_ATTACHMENT'`) onto created tasks.

Adding a **Sketch Idea Canvas** extends `WorkspaceIdea` with visual ideation (infinite whiteboard, freehand drawing, mind maps, sticky notes, flowcharts) inside the existing workspace isolation, idea approval, and task/project conversion flow — while keeping future AI-assisted idea organization strictly deferred (`DEC-048` / `IDEA-001`) until an owner-approved AI provider exists.

### Conceptual Interface Sketch

```text
+----------------------------------------------------------------+
| INTELLIXBOT / IDEAS / VISUAL CANVAS                             |
| Idea: Launch New Product                                       |
| Draft | Saved | Version History | Share | Submit for Approval  |
+---------+--------------------------------------+---------------+
| TOOLS   |                                      | IDEA DETAILS  |
|         |          [NEW PRODUCT]               |               |
| Select  |                |                     | Owner         |
| Pen     |      +---------+---------+           | Department    |
| Text    |      |                   |           | Priority      |
| Sticky  |  [MARKETING]         [PRODUCT]       | Category      |
| Shapes  |      |                   |           | Tags          |
| Arrows  |  [Campaigns]         [Development]   | Due Date      |
| Images  |      |                   |           | Collaborators |
| Eraser  |  [Assign Team]       [QA Testing]    |               |
| Undo    |      |                   |           | Comments      |
| Redo    |      +---------+---------+           | Attachments   |
|         |                |                     |               |
|         |        [PROJECT LAUNCH]              | [Create Task] |
|         |                                      | [New Project] |
+---------+--------------------------------------+---------------+
| Autosave Status      Zoom Controls       Canvas Navigation     |
+----------------------------------------------------------------+
```

### Proposed End-to-End Workflow

```text
Capture Idea -> Visual Brainstorming -> Team Collaboration -> Submit for Approval
-> Authorized Approval -> Select Actionable Canvas Elements -> Convert to Tasks / Projects
-> Assign Employees -> Track Deadlines & Progress -> Measure Business Outcomes
```

---

## 2. Canvas Engine & Dependency Options

Per `AGENTS.md` ("No Silent Tech Adoption"), any client dependency requires explicit approval before installation:

| Option | License | Bundle Impact (Client-Only Dynamic Import) | Pros | Cons / Risks |
| :--- | :--- | :--- | :--- | :--- |
| **A. `@excalidraw/excalidraw` (Recommended MVP)** | MIT | ~1.4 MB gzipped (lazy-loaded on canvas open only) | Permissive MIT license; mature touch/pen/mouse ergonomics; JSON scene format; built-in light/dark palette & SVG/PNG export | Styles/toolbar require CSS scoping so Graphite design tokens remain clean |
| **B. `tldraw`** | Commercial / Source-available (watermark or enterprise license required) | Heavy + strict license restriction | Polished infinite canvas & built-in multiplayer primitives | **License blocker**: requires paid commercial license to remove "Made with tldraw" watermark in commercial SaaS |
| **C. Custom HTML5 `<canvas>` / SVG Engine** | Internal (Zero new deps) | Minimal (< 40 KB) | Complete Graphite visual integration; zero third-party license risk | High engineering cost for undo/redo, pan/zoom, arrow binding, text editing, touch pressure, and responsive mobile parity |

**Recommendation**: Adopt **Option A (`@excalidraw/excalidraw`)** loaded via `next/dynamic(..., { ssr: false })` inside the Sketch tab/drawer ONLY after owner approval, paired with **internal Graph/PostgreSQL persistence + Cloudflare R2 asset offloading** instead of any external cloud storage service.

---

## 3. Data Model, Storage & Scaling Limits

Never store embedded base64 images inside PostgreSQL JSON columns. Split lightweight vector scene geometry from binary media assets:

1. **Vector Scene Record (`idea_sketches` — additive Prisma model)**:
   - `id`, `workspace_id`, `idea_id` (indexed `(workspace_id, idea_id)`), `title`
   - `revision` (`Int`, monotonically incremented; guarded via `expectedRevision` -> `409 Conflict` matching Dashboard Layout & Task OCC patterns)
   - `scene_json` (`Json`): vector elements, element bounding boxes, viewport state, and references (`fileId`) to `StoredFileAsset` objects rather than inline data URLs
   - `preview_file_id` (`String?`): FK to `StoredFileAsset` (`entityType = 'IDEA_SKETCH_PREVIEW'`) storing a pre-rendered PNG snapshot for instant cards, hover previews, PDF embeds, and mobile thumbnails
   - `updated_by_id`, `created_at`, `updated_at`, `deleted_at`
2. **Binary Assets (`StoredFileAsset` + R2 Streaming)**:
   - Inserted raster images or stamped assets inside a sketch upload through existing authenticated workspace file APIs (`entityType = 'IDEA_SKETCH_ASSET'`) backed by streaming Cloudflare R2 (`unsignedPayload` / `fs.createReadStream`) so multi-megabyte uploads never inflate Node heap or PostgreSQL WAL logs.
3. **Hard Payload & Element Quotas (Server-Validated)**:
   - Max `scene_json` compressed/serialized size: **2 MB** per sketch (`413 Payload Too Large` / `400 Bad Request` on overflow).
   - Max elements per sketch: **5,000 objects**; max embedded image assets per sketch: **25** (max 5 MB each).
   - Max sketches per idea (if multi-board enabled later): **10**.

---

## 4. Security, Multi-Tenant Isolation & Authorization

- **Visibility Inheritance**: Every sketch read/write/export/asset route MUST first call `canViewIdea(actor, ideaId, workspaceId)`. Hidden `PRIVATE` or `DEPARTMENTS` ideas MUST continue returning `404` (`DEC-050` / `IDEAS_MODULE.md` parity).
- **RBAC Reuse**:
  - View sketch & preview: `idea.read`
  - Create/edit own idea sketch: `idea.create`
  - Edit shared/other user's idea sketch: `idea.manage`
  - Annotate/comment on shared idea sketch: `idea.collaborate`
  - `GUEST` and `EXTERNAL_CLIENT` portal users retain zero access unless future explicit portal opt-in is designed separately.
- **XSS & Export Safety**:
  - Do NOT inline untrusted user SVG directly into the DOM. Render interactive editing exclusively through the React/Canvas element tree and store exports as raster **PNG** (plus sanitized `scene_json`) via existing safe download headers (`Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`).
  - Pre-rendered PNG previews also enable safe inclusion in printable idea summaries and future Report Center attachments without running headless Chromium server-side.

---

## 5. Idea -> Task / Project Conversion, Version History & Real-Time Architecture

1. **Relationship Tracking & Bulk Element Conversion**:
   - Store optional `sourceIdeaId`, `sourceSketchId`, and `sourceElementId` linkage metadata (e.g. inside `idea_sketch_conversions`) when converting individual or bulk-selected sticky notes/shapes/nodes into `Task` or `Project` entities, assigning employees and due dates through existing unified creation services without bypassing project/approval/entitlement policies.
   - When `IdeaConversionService.execute()` promotes an idea to a task or project, automatically clone `preview_file_id` (`PNG` snapshot) onto created task/project attachments alongside `IDEA_ATTACHMENT` files.
2. **Version History, Autosave & Conflict Resolution**:
   - **Autosave**: Debounced (`1.5s` idle + explicit Save) carrying `expectedRevision`. Concurrent edits return `409 SKETCH_REVISION_CONFLICT` with a non-destructive diff/reload prompt rather than silent overwrites.
   - **Version Snapshots (`idea_sketch_versions`)**: Explicit named checkpoints, approval submission snapshots (immutable when `ApprovalRequest` enters `PENDING`/`APPROVED`), and safe restore creating a new monotonic `revision`.
3. **Concurrent Editing & Future Mobile Compatibility**:
   - **Real-Time Transport**: Reuse existing Socket.IO `/realtime` gateway + Redis pub/sub (`workspace:${wsId}:idea:${ideaId}` verified via `canViewIdea()` at subscribe and revoked on permission/visibility changes).
   - **Mobile Readiness**: Vector JSON scenes + server-generated `preview_file_id` PNG thumbnails let future `mobile-frontend/` (`ISSUE-002`) screens preview and comment before full touch drawing support is built.
4. **Deferred AI Organization (`DEC-048` / `IDEA-001`)**:
   - Auto-clustering sticky notes or generating subtasks from canvas nodes MUST wait until an owner-approved AI provider configuration exists.

---

## 6. Phased Rollout Estimate (Pending Owner Approval)

1. **Phase A — Schema & Storage Foundation**: Add `idea_sketches` migration, Zod/class-validator `sceneJson` sanitizer (stripping inline `data:` blobs), `IDEA_SKETCH_ASSET` / `IDEA_SKETCH_PREVIEW` upload limits, and `IdeaConversionService` snapshot copy.
2. **Phase B — Web Canvas Workspace (`web-frontend/`)**: Dynamic-loaded MIT canvas inside `WorkspaceIdea` drawer/detail tab, Graphite light/dark token bridge, `expectedRevision` conflict handler, and PNG download.
3. **Phase C — Real-Time Co-Editing & Mobile View**: Socket.IO ephemeral pointer/delta relay (optional Redis pub/sub) and read/annotate mobile viewer once `mobile-frontend/` (`ISSUE-002`) is unblocked.
