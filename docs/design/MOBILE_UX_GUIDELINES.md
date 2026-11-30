# Mobile User Experience & Interaction Guidelines

## 1. Mobile UX Principles

The mobile interface is designed for **one-handed touch ergonomics, rapid task capture, and offline resilience**.

---

## 2. Touch Navigation & Layout Conventions

```
+-----------------------------------------------+
| STATUS BAR                                    |
+-----------------------------------------------+
| HEADER: Active Workspace | Notification Bell  |
+-----------------------------------------------+
| MAIN SCROLL VIEW:                             |
|                                               |
| - Today's Agenda (Card Carousel)             |
| - High Priority Tasks List                   |
| - Quick Actions (Swipe Left = Done)          |
|                                               |
|                                               |
|                                [ Floating + ] |
+-----------------------------------------------+
| BOTTOM NAVIGATION:                            |
| [Home]   [My Tasks]   [Projects]   [Profile]  |
+-----------------------------------------------+
```

---

## 3. Mobile Ergonomics & Gesture Patterns

1. **Thumb-Zone Accessibility**: Primary navigation resides in the bottom navigation bar; quick-add floating action button (FAB) rests in the lower right corner within natural thumb reach.
2. **Gesture Controls**:
   - **Swipe Right**: Complete task (green indicator with haptic feedback).
   - **Swipe Left**: Reschedule / Snooze due date (amber indicator).
   - **Pull-to-Refresh**: Triggers manual delta-sync with the backend.
3. **Bottom Sheets**: Task detail panels, assignee pickers, and filter menus render as draggable bottom sheets rather than blocking full-screen desktop modals.
4. **Haptic Feedback**: Subtle tactile haptics on task completion, swipe triggers, and drag-and-drop reordering.
