# TaskFlow Web Frontend

Enterprise-grade, high-performance web client for the Advanced Task Management Platform (ATMP).

## 1. Architectural Highlights
- **Framework**: Next.js 14 App Router, React 18, TypeScript 5.7.
- **Design System**: Semantic design tokens, Tailwind CSS, Lucide SVG icons, zero-flicker dark/light/system theme provider.
- **State & API Layer**: Typed centralized API client (`src/lib/api/`) mapped directly to backend OpenAPI specifications (`contracts/api/openapi.json`), supporting RFC 7807 problem details, JWT session rotation, and request cancellation.
- **Authentication**: Passwordless WhatsApp OTP authentication via backend IntellixAPI integration with country code selection, 6-digit auto-advancing input, resend cooldown timers, and first-time user onboarding.
- **Productivity & Navigation**: Collapsible sidebar (~250px / ~64px), global header with search, Command Palette (`Cmd+K` / `Ctrl+K`), quick task capture (`C` key), personal dashboard, My Tasks, Projects, Departments module, People management, and Settings.

## 2. Directory Structure
```
web-frontend/
├── public/                 # Static assets, fonts, icons
├── src/
│   ├── app/
│   │   ├── (auth)/         # /login, /verify-otp
│   │   ├── (onboarding)/   # /onboarding
│   │   ├── dashboard/      # Personal home dashboard
│   │   ├── my-tasks/       # Priority task feed & filters
│   │   ├── projects/       # Projects container views
│   │   ├── departments/    # Complete departments & team module
│   │   ├── people/         # Workspace member roster & invitations
│   │   ├── settings/       # Profile, appearance, security sessions
│   │   ├── layout.tsx      # Root layout with ThemeProvider and AuthProvider
│   │   └── globals.css     # CSS variables & Tailwind directives
│   ├── components/
│   │   ├── layout/         # AppShell, Sidebar, Header, MobileNav, CommandPalette
│   │   ├── ui/             # Button, Input, Badge, Card, Dialog, Skeleton, Avatar
│   │   ├── departments/    # DepartmentCard, DepartmentModals
│   │   ├── tasks/          # QuickCreateTaskModal
│   │   ├── theme/          # ThemeProvider and useTheme hook
│   │   └── auth/           # ProtectedRoute guard
│   ├── lib/
│   │   ├── api/            # client, config, errors, and domain API clients
│   │   ├── auth/           # AuthContext and session state
│   │   └── utils.ts        # cn helper, formatTimeAgo
│   └── types/              # TypeScript models
├── tests/                  # Automated unit and validation tests
├── package.json
└── tsconfig.json
```

## 3. Development Commands
```bash
# Install dependencies
npm install

# Start local dev server (http://localhost:3000)
npm run dev

# Run automated tests
npm test

# Typecheck TypeScript
npm run typecheck

# Production build
npm run build

# Start production server
npm start
```
