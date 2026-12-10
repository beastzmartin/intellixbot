# Semantic Design Tokens Specification

> **Scope: web frontend.** Mobile tokens are defined only in [`.ai/MOBILE_DESIGN_SYSTEM.md`](../../.ai/MOBILE_DESIGN_SYSTEM.md) and implemented in `mobile-frontend/src/design/tokens.ts` (`DEC-326`).

The TaskFlow design system uses semantic CSS custom properties defined in `:root` and `.dark` (`[data-theme='dark']`) ensuring cohesive contrast across all viewports.

## 1. Color Palette Tokens

| Token | Light Mode Value | Dark Mode Value | Semantic Role |
| :--- | :--- | :--- | :--- |
| `--background` | `#f8fafc` | `#090d16` | Main application canvas background |
| `--foreground` | `#0f172a` | `#f8fafc` | Primary body typography and headers |
| `--surface` | `#ffffff` | `#0f172a` | Card and container background |
| `--surface-hover`| `#f1f5f9` | `#1e293b` | Interactive hover states |
| `--surface-active`| `#e2e8f0` | `#334155` | Clicked / active container states |
| `--sidebar` | `#ffffff` | `#0b0f19` | Application navigation sidebar |
| `--sidebar-border`| `#e2e8f0` | `#1e293b` | Sidebar divider lines |
| `--sidebar-active`| `#eef2ff` | `#1e1b4b` | Active navigation item background |
| `--primary` | `#4f46e5` | `#6366f1` | Primary brand accent and CTAs |
| `--primary-hover`| `#4338ca` | `#4f46e5` | Hover state for primary actions |
| `--border` | `#e2e8f0` | `#1e293b` | Subtle divider and component borders |
| `--border-strong`| `#cbd5e1` | `#334155` | Strong input and table borders |
| `--ring` | `rgba(79, 70, 229, 0.35)` | `rgba(99, 102, 241, 0.45)` | Visible accessibility focus rings |
| `--success` | `#10b981` | `#10b981` | Completed tasks, active statuses |
| `--warning` | `#f59e0b` | `#f59e0b` | Pending tasks, high priority |
| `--destructive` | `#ef4444` | `#f43f5e` | Overdue tasks, urgent priority, delete actions |
| `--info` | `#3b82f6` | `#38bdf8` | Informational badges and links |

## 2. Typography Tokens
- **Font Sans**: `'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif`
- **Font Mono**: `'JetBrains Mono', monospace`
- **Scale**:
  - Page Title: `text-2xl` (24px / font-extrabold)
  - Section Heading: `text-base` / `text-lg` (16–18px / font-bold)
  - Component Heading: `text-sm` (14px / font-semibold)
  - Body Text: `text-xs` / `text-sm` (12–14px / font-medium)
  - Metadata / Badges: `text-[10px]` / `text-[11px]` (10–11px / font-mono)
