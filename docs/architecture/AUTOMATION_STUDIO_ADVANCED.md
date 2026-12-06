# Automation Studio — Part 4: advanced builder and workflow lifecycle

Status: **IMPLEMENTED**, 2026-12-05, branch `feat/automation-studio-runtime` (worktree `/Users/muzammil/Documents/tms-automation-runtime`, on top of Parts 1–3, uncommitted). Read with `AUTOMATION_STUDIO_RUNTIME.md` (Part 2) and `AUTOMATION_STUDIO_BUILDER.md` (Part 3). Decisions DEC-237–240; known issues §62.

The advanced builder edits the same schema v1 definition as the simple builder and the worker. Nothing new runs workflows: the Part 2 runtime executes them, the Part 1 validator plus the new graph analysis checks them, pricing stays in `CentralWalletService`.

## 1. Web

| Route | Screen |
| :--- | :--- |
| `/automations/[ruleId]/advanced` | Canvas editor for a rule (read-only without `automation.manage`, or for classic rules) |
| `/automations/new/advanced` | Canvas editor for a new rule (created on first save) |
| `/automations/[ruleId]` | Simple builder (Part 3) — now links to the canvas: "Advanced builder" for linear rules, "Open in the advanced builder" when it shows an advanced graph read-only |

Layout: palette (searchable; Triggers replace the trigger, Branches, Flow, Actions; unavailable capabilities disabled with the server's reasons) · canvas (SVG edges, positioned step buttons, port chips under each step, dashed edges for `no` / `timed out` / `rejected` / `failed` / `if funds short`, labels on non-`next` exits, minimap) · inspector (selected step: label, typed config fields with the value picker, nested condition editor, schedule editor, sub-workflow picker with pinned version, step policy — attempts, timeout, join, funds policy — and connections per exit; selected edge: exit and remove; nothing selected: scope, failure policy, notes) · checks list · cost per run.

Files: `web-frontend/src/components/automations/AdvancedBuilder.tsx`, `src/lib/automations/graph.ts` (pure model, unit-tested), `src/lib/api/automation-studio.api.ts` (new calls), routes under `src/app/automations/`. Shared editors (`FieldInput`, `ConditionRow`, `ScheduleEditor`, cost labels) are exported from `AutomationBuilder.tsx` instead of duplicated.

Editing:
- **Add**: palette button (after the selected step's first free exit, or at the view centre); a port chip (press it, then pick a step: added below and connected from that exit).
- **Move**: drag a step; arrow keys move the focused step 8 px (Shift 40 px). Consecutive moves of one step are one undo entry.
- **Connect**: drag from a port chip onto a step; or the inspector's "Connect to…" list per exit (keyboard: **C** on a focused step opens it). Self-loops, cycles, edges into the trigger and duplicates are refused with a spoken message.
- **Remove**: Delete/Backspace on a focused step, the toolbar, or the inspector; edges from the inspector or by selecting them.
- **View**: Ctrl/Cmd + wheel or pinch zooms at the pointer, wheel and background drag pan, **+**/**−**, **F** fit, minimap click centres. **L** / "Arrange" runs a layered auto-layout (positions only).
- **Undo/redo**: Ctrl/Cmd+Z, Ctrl/Cmd+Shift+Z or Ctrl+Y; 100 entries.
- **Save**: Ctrl/Cmd+S or "Save draft" (draft revision CAS; a conflict offers "Load their version" / "Keep mine"). The current viewport is saved in `presentation.viewport`.
- **Check**: runs every publish check on the server without publishing (`POST /automations/:id/publish-check`) and places each issue on its step, field, step policy or edge; clicking an issue centres the step and focuses the field.
- **Recovery**: unsaved edits are copied to `localStorage` (`intellix.automation.advanced.<workspace>.<rule|new>`, guarded by try/catch) 0.6 s after each change and removed on save, publish or rollback. Reopening offers "Restore them" / "Discard"; a restored copy keeps the revision it was based on, so saving over a newer draft raises the normal conflict. The browser also warns before leaving with unsaved changes.
- **History**: side panel with every version (live, restored-from, note, author, step count, runs and open runs), compare any two of draft/versions, roll back with a note and, when needed, explicit consent to replace an unpublished draft.

Layout never changes semantics: positions, names, viewport and notes are excluded from the semantic hash (§3).

## 2. API (all JWT, under `/api/v1`)

| Method | Path | Permission | Notes |
| :--- | :--- | :--- | :--- |
| POST | `/automations/{id}/publish-check` `{definition?}` | automation.manage | Dry run of publish on the given definition or the saved draft: `{valid, issues[], cost, definitionHash}` (`cost` only with billing.view) |
| GET | `/automations/{id}/versions` | automation.read | Newest first: `versionId, version, publishedAt, publishedBy, isActive, restoredFromVersion, changeNote, semanticHash, nodes, edges, runs{total, open}`; `draft{revision, semanticHash, differsFromActive}` |
| GET | `/automations/{id}/versions/{version}` | automation.read | One version's definition |
| GET | `/automations/{id}/versions/compare?from=&to=` | automation.read | `from`/`to` = version number or `draft`; see §4 |
| POST | `/automations/{id}/rollback` `{version, expectedActiveVersion, discardDraft?, note?}` | automation.manage | Re-publishes an earlier version as a new one after full revalidation; §4 |
| POST | `/workspaces/{ws}/automations/estimate` | automation.read | Now also `steps[].reach` and `range` (§6) |

Errors keep the Part 3 shape. New codes: `AUTOMATION_VERSION_CONFLICT` (409, a newer version was published), `AUTOMATION_ROLLBACK_TO_ACTIVE` (409), `AUTOMATION_DRAFT_UNPUBLISHED` (409, rollback would discard unpublished draft edits), `AUTOMATION_VERSION_NOT_FOUND` (404), `AUTOMATION_VERSION_INVALID` (400), and inside `AUTOMATION_DEFINITION_INVALID.fieldIssues`: the validation codes in §3 and §5–6.

Migration `20261231000000_automation_version_lineage` (additive): `automation_rule_versions.restored_from_version INT NULL` (CHECK `>= 1 AND < version`), `change_note TEXT NULL`. Rollback script `backend/prisma/rollbacks/20261231000000_automation_version_lineage.down.sql`. Applied only to `task_management_automation_rt_test`.

## 3. Graph semantics and validation contract

Module `backend/src/modules/automations/foundation/graph-analysis.ts` (pure). For every node it computes, in topological order:
- `required(n)`: the run-time choices (`node:port`) every path to `n` needs. An edge is a choice when it leaves a condition, leaves through a port other than `next`, or leaves a node that has other exits (waits: `rejected`/`timeout`; sub-workflow: `failed`/`timeout`; paid step under a FALLBACK policy: `fallback`). ANY join → intersection over inputs; ALL join → union. Empty = the node runs on every run whose earlier steps succeed (**ALWAYS**), else **CONDITIONAL**.
- `guaranteed(n)`: nodes certainly finished (with outputs) whenever `n` runs. ANY → intersection of `{source} ∪ guaranteed(source)` over inputs; ALL → union.
- `exclusiveInputs(n)`: pairs of incoming edges whose requirements contradict (need different exits of one node) and so never both arrive.

**Join policy** (`node.runtime.join`, new, default `ANY`; not in simple mode). A join waits until every incoming source has finished. Then:

| Inputs when all have finished | `ANY` | `ALL` |
| :--- | :--- | :--- |
| all arrived (source SUCCEEDED/SKIPPED-by-policy and left through this edge's port) | runs once | runs once |
| some arrived, others on a branch not taken (source SKIPPED as dead path, or left through another port) | runs once | SKIPPED |
| some arrived, another input FAILED/DEAD_LETTER, policy `CONTINUE_INDEPENDENT` | runs once; run ends FAILED | SKIPPED; run ends FAILED |
| any input FAILED/DEAD_LETTER, policy `STOP_ON_FAILURE` | open steps CANCELLED (`RUN_FAILED`); run FAILED | same (an ALL join already decided SKIPPED stays SKIPPED) |
| run cancelled | open steps cancelled; a step whose provider may have acted keeps billing in REVIEW (Part 2) | same |
| none arrived | SKIPPED (dead path) | SKIPPED |

Run status fix found by the Part 4 suite: a run whose only active work is a wait, with later steps still PENDING behind it, was reported `RUNNING`; it is now `WAITING` (`AutomationRuntimeService.advance`).

Validation additions (`definition-validator.ts`, every mode; paths as in Part 1):

| Code | Severity | Path | Meaning |
| :--- | :--- | :--- | :--- |
| `VARIABLE_NOT_ON_ALL_PATHS` | ERROR | `nodes[i].config.<field>` | `{{nodes.X.out}}` where X is upstream on some paths only (output may be missing) |
| `JOIN_ALL_UNSATISFIABLE` | ERROR | `nodes[i].runtime.join` | ALL join over inputs that can never both arrive |
| `JOIN_POLICY_UNUSED` | WARNING | `nodes[i].runtime.join` | join set on a node with one input |
| `TIMEOUT_PATH_MISSING` | WARNING | `nodes[i]` | wait/sub-workflow without a `timeout` path: a timeout fails the run |
| `RUNTIME_POLICY_INVALID` | ERROR | `nodes[i].runtime.join` | join not ANY/ALL |

Unchanged and still enforced (Part 1–3): one trigger, at least one action, unknown/duplicate ids, `EDGE_FROM_UNKNOWN`/`EDGE_TO_UNKNOWN` (`edges[i].from|to`), `EDGE_PORT_INVALID` (port not declared by the capability), `EDGE_SELF_LOOP`, `EDGE_INTO_TRIGGER`, `EDGE_DUPLICATE`, `GRAPH_CYCLE`, `NODE_UNREACHABLE`, required/typed config, variables only from upstream declared outputs, capability permission/availability (PUBLISH: errors), `REFERENCE_NOT_IN_WORKSPACE`, `FAN_OUT_TOO_WIDE` (> 10), `SCHEDULE_HAS_NO_FUTURE_RUN`, `FALLBACK_EXIT_MISSING`.

**Semantic hash** (`definitionHash`, DEC-238): canonical JSON of scope, policy, nodes sorted by id (`id, kind, capability, config`, and `runtime` when present) and edges as sorted `from>to:port` strings. Positions, names, edge ids, list order, viewport and notes do not change it; joins, step policies, ports and config do. Versions published before Part 4 keep the hash stored then; history and compare recompute with the new formula on both sides.

## 4. Versions, history, compare, rollback

- Publishing writes a new immutable `automation_rule_versions` row (CAS on `activeVersion`); runs pin `versionId` at start and never move. Schedules follow the newest version.
- **Compare** (`foundation/definition-diff.ts`): `semanticChange`, `layoutOnly`, `scopeChanged`, `policyChanged`, `nodes.added|removed` (`id, kind, capability, name`), `nodes.changed` (`fields` ⊂ capability/kind/config/runtime/name/position, changed `configKeys`), `edges.added|removed` (`from, to, port`).
- **Rollback** = publish an earlier version's definition as version N+1 with `restored_from_version` and `change_note`. Order: permission (`automation.manage`, live) → engine is Studio → `expectedActiveVersion` matches (else 409) → target ≠ live → unpublished draft guard (draft hash ≠ live hash and no `discardDraft` → 409 `AUTOMATION_DRAFT_UNPUBLISHED`) → **full publish checks under current policies** (same `publishChecks` as publish: fresh entitlements, capability state for this person, references, fan-out, sub-workflow chain, schedule, spending policy) → active-rule limit → write version and set the draft to the restored definition in one transaction (draft revision CAS, so a concurrent editor gets `AUTOMATION_DRAFT_CONFLICT`). Rejections are audited (`automation.rollback_rejected` with codes), success as `automation.rolled_back` (from/to versions, hash, note).
- Running instances keep their version: a run waiting on v1 when v2 is published and v1 is restored as v3 continues on v1 (tested, §8).

## 5. Sub-workflows

`flow.subworkflow` pins `{ruleId, version}`. Publish/rollback checks (`AutomationStudioService.runtimeIssues`): the pinned version exists in this workspace on a Studio rule (`SUBWORKFLOW_VERSION_MISSING`, also for another workspace's rule), it starts on demand (`SUBWORKFLOW_TRIGGER`), not itself (`SUBWORKFLOW_SELF`), **inputs**: a child whose manual trigger runs for a task needs a parent that has a task (task triggers, or manual with `resourceType: TASK`) (`SUBWORKFLOW_INPUT_MISMATCH`); **outputs**: `childRunId`, `status` and the `failed`/`timeout` exits, checked like any capability output. Because pinned versions are immutable, the whole call chain is walked at publish: a rule appearing twice → `SUBWORKFLOW_RECURSION`; more than `RUNTIME_LIMITS.maxSubworkflowDepth` (3) levels below the rule → `SUBWORKFLOW_TOO_DEEP`. The runtime still enforces depth at execution (Part 2).

## 6. Costs and limits

`AutomationCatalogService.costBounds(ws, def)` (billing.view only in responses):
- `minMinor`: paid steps reached on every run, at today's quote (included allowance counts 0).
- `maxMinor`: every reachable paid step — parallel and alternative branches added together — at full unit price (as if the allowance were used up). Deliberately conservative.
- `unknownSteps` (no verified billing contract or no price), `conditionalPaidSteps`, `exact`.

Estimate adds `steps[].reach` (`ALWAYS`/`CONDITIONAL`) and `range`. Publish and rollback refuse when a monthly automation budget is set and `maxMinor` exceeds it (`ESTIMATE_EXCEEDS_BUDGET`, path `policy.budget`): a lower current budget cannot be bypassed by rolling back to an older, costlier version. Spending pause, zero budget and unknown prices stay warnings (`SPEND_PAUSED`, `BUDGET_ZERO`, `COST_UNKNOWN`). Live limits are rechecked when each step runs (Part 2: reserve under wallet locks with pause/budget/funds); the suite shows a paused budget holding a run and resuming with exactly one charge.

## 7. Simple ↔ advanced and mobile

- Simple mode rules are unchanged (Part 3 §3). A linear graph edited on the canvas (moved, renamed, re-arranged, saved) opens in simple mode again and round-trips byte-equal; the server reports `layoutOnly` for such edits.
- Any graph simple mode cannot express (now including any `runtime.join`) opens read-only there with the reasons and a link to the canvas; simple mode never writes it.
- Mobile: `mobile-frontend/src/features/automations/types/studioDefinition.ts` — `basicEditBlockers(def)` (same rules as web simple mode) and `outlineDefinition(def)` (read-only depth-first outline of any graph: every step once, "if yes / if it times out / …", joins referenced not repeated, disconnected draft steps listed). No mobile Studio screens yet; generated API types include the new endpoints.

## 8. Fixtures and sample histories (for Part 5)

`backend/test/fixtures/automation-graph.fixtures.ts`: `linearFixture`, `approvalJoinFixture(tag)` (branch → two parallel steps → ALL-join approval wait with timeout escalation → final step; false branch comment), `unsatisfiableJoinFixture`, `branchOutputMisuseFixture`, `cycleFixture`, `badReferenceFixture`, `callerFixture(ruleId, version)`, `paidParallelFixture(paidKey)`, builders `gNode`/`gEdge`/`gDef`. The web and mobile unit tests carry the same approval graph inline.

Sample history (rule "Approval graph", `automation-advanced-builder-postgres` test 1 plus the browser walk on `task_management_automation_rt_test`):

| Version | Origin | Semantic hash vs v1 | Runs |
| :--- | :--- | :--- | :--- |
| v1 | publish | — | 1 (waited for approval through v2/v3, released twice, continued once on v1) |
| v2 | publish ("v2:" texts) | different | 0 |
| v3 | rollback to v1, note "v2 posts the wrong text" | equal | 1 (started after the rollback, waiting) |
| v4 | browser: rejected-path step added and published | different | 0 |
| v5 | browser: rollback to v3 | equal | 0 |

Budget sample ("Paid parallel", sandbox meter 10 minor/unit): estimate min 10 / max 40; v1 published under budget 100; v2 (one paid step) published; budget lowered to 30 → rollback to v1 refused `ESTIMATE_EXCEEDS_BUDGET`, v2 stays live, rejection audited.

## 9. Keyboard and accessibility evidence (browser, 2026-12-05)

Isolated API :4106 and web :3106 from this worktree on `task_management_automation_rt_test`, signed in as the fixture owner (test OTP):
- Tab to a step, ArrowRight + Shift+ArrowRight moved it 8 + 40 px; one Ctrl+Z restored it (coalesced), Ctrl+Shift+Z re-applied.
- Enter on the approval step's "rejected" port chip focused the palette ("After Wait for approval · rejected"); choosing "Add comment" added and connected it, focus moved to the new step, the live region announced it.
- "Check" placed `CONFIG_FIELD_REQUIRED` on the new step (red outline, count, "Checks" list); clicking the issue focused `adv-add_comment-1-content`. The value picker listed trigger outputs plus outputs of the guaranteed steps (incl. the ALL-joined parallel steps).
- Ctrl+S saved ("Draft saved", recovery copy cleared); after a reload with unsaved edits the recovery banner offered Restore/Discard.
- Publish → v4; History → compare v3→v4 (+ step, + edge on rejected); roll back to v3 with a note → v5 live.
- Mouse: drag from a port chip onto a step connected them; "Arrange" laid the graph out in rows; dark mode checked.
- Simple ↔ advanced: linear rule → canvas → Shift+ArrowLeft move → Ctrl+S → "Simple mode" → editable, compare live→draft `layoutOnly: true`. The approval graph opens read-only in simple mode with "Open in the advanced builder".
- Defects found and fixed during the walk: port chips misaligned with edge starts; repeated arrow keys read a stale position; a plain click (screen-reader activation) did not select a step; same-named steps were indistinguishable in "Connect to…".

## 10. Verification

| Check | Exit | Result |
| :--- | :--- | :--- |
| backend tsc | 0 | 0 errors |
| backend eslint (12 changed/new files) | 0 | 0 problems |
| backend unit + integration | 0 | 70/70 suites, 650/650 (new 7/7) |
| PG `automation-advanced-builder-postgres` | 0 | 7/7 |
| PG regression: runtime, builder, foundation, rehearsal, prompt4, team-access, cross-tenant, saas-platform | 0 (after fix) | 15/15, 7/7, 8/8, 3/3, 3/3, 14/14, 11/11, 56/56; first run found the lease-recovery race (fixed, AUTO-ADV-007) and a load timeout (AUTO-ADV-008) |
| OpenAPI export | 0 | +5 paths, additions only |
| web unit (`npm test`) | 0 | 218/218 (new 9/9) |
| web tsc | 2 | only 11 pre-existing errors in `src/app/notifications/page.tsx` |
| mobile drift / tsc / jest | 0 | OK / 0 / 1052 passed, 72 skipped (new 3/3) |
| `next build` | — | BLOCKED by `src/app/notifications/page.tsx` (AUTO-UI-003) |

Commands and the full record: `.ai/PROGRESS.md` (Part 4 entry).

## 11. Handoff to Part 5

- Contracts: validation codes and paths (§3, §5, §6), join semantics table (§3), version/rollback/compare semantics (§4), sub-workflow pinning (§5), fixtures (§8).
- Domain dependencies still open: "task becomes overdue" trigger (AUTO-UI-001); approval waits key on `approval.approved/rejected` events with `data.taskId` — new domains that want waits must emit events with a resource id the wait can match; for-each iteration (AUTO-RT-004).
- Runtime dependencies: paid production capabilities need Part 6 provider executors and verified chargeability policies; DEC-230 still awaits the owner.
