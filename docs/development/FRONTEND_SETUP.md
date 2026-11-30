# Frontend Setup & Local Execution Guide

## 1. Prerequisites
- Node.js v18+ (tested on Node.js v22.23.1)
- npm v9+

## 2. Environment Configuration
Create `web-frontend/.env.local`:
```bash
NEXT_PUBLIC_APP_NAME=TaskFlow
NEXT_PUBLIC_API_BASE_URL=http://localhost:4000/api/v1
```

## 3. Development Workflow
```bash
# 1. Start the Centralized Backend
cd backend
npm run start:dev

# 2. In a separate terminal, start the Web Frontend
cd web-frontend
npm install
npm run dev
```
Open `http://localhost:3000` in your browser.

## 4. Test Credentials
- Default Test WhatsApp Number: `+919876543210`
- Default Test OTP: `123456`
