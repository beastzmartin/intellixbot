# Design System Specification & Visual Foundations

> **Scope: web frontend.** The values below (indigo `#4f46e5`, Inter, slate neutrals) are the Phase 0 web draft and do **not** apply to the mobile app. Mobile is governed by [`.ai/MOBILE_DESIGN_SYSTEM.md`](../../.ai/MOBILE_DESIGN_SYSTEM.md) (`DEC-326`).

## 1. Visual Identity & Brand Foundations

The platform's visual design embodies **modern, professional, distraction-free productivity**, mirroring the polish and crisp typography of Linear and Raycast.

---

## 2. Design Tokens & Theme Foundations

```css
:root {
  /* Color Palette - Neutral Surface Foundations (Light Mode) */
  --bg-canvas: #ffffff;
  --bg-surface: #f8fafc;
  --bg-subtle: #f1f5f9;
  --border-subtle: #e2e8f0;
  --border-strong: #cbd5e1;
  --text-primary: #0f172a;
  --text-secondary: #475569;
  --text-muted: #94a3b8;

  /* Accent & Interactive Tokens */
  --primary: #4f46e5;
  --primary-hover: #4338ca;
  --primary-contrast: #ffffff;
  --focus-ring: rgba(79, 70, 229, 0.35);

  /* Semantic Status Colors */
  --status-urgent: #ef4444;
  --status-high: #f97316;
  --status-medium: #eab308;
  --status-low: #3b82f6;
  --status-done: #10b981;

  /* Typography */
  --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  --font-mono: 'JetBrains Mono', monospace;

  /* Elevation Shadows */
  --shadow-sm: 0 1px 2px 0 rgb(0 0 0 / 0.05);
  --shadow-md: 0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1);
  --shadow-lg: 0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1);
}

[data-theme='dark'] {
  /* Dark Mode Foundations */
  --bg-canvas: #090d16;
  --bg-surface: #0f172a;
  --bg-subtle: #1e293b;
  --border-subtle: #334155;
  --border-strong: #475569;
  --text-primary: #f8fafc;
  --text-secondary: #94a3b8;
  --text-muted: #64748b;

  --primary: #6366f1;
  --primary-hover: #4f46e5;
  --primary-contrast: #ffffff;
  --focus-ring: rgba(99, 102, 241, 0.45);
}
```

---

## 3. UI Component States & Accessibility Standards

- **Component States**: Every interactive element (Button, TaskCard, Input, Dropdown) must explicitly define Default, Hover, Focus-Visible, Active, Disabled, and Loading states.
- **Accessibility (a11y)**:
  - Strict compliance with **WCAG 2.1 AA** guidelines.
  - Minimum color contrast ratio of 4.5:1 for body text and 3:1 for large text / graphical controls.
  - Full keyboard accessibility: every interaction reachable via `Tab`, `Enter`, `Escape`, or custom hotkeys.
  - `prefers-reduced-motion` respected by disabling layout animations and card glide transitions for sensitive users.
- **Skeleton Loaders**: Avoid jarring layout shifts (CLS < 0.1) by using pulsing skeleton loaders matching exact task row dimensions during initial fetch.
