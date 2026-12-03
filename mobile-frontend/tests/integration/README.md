# Integration tests

`live-contract.test.ts` signs in as a native client against a real backend and
validates every Part 3 response with the same runtime schemas the app uses.
It is skipped unless `MOBILE_API_URL`, `MOBILE_QA_PHONE` and `MOBILE_QA_OTP` are set.

Local QA backend (disposable `task_management_test` database, port 4310):

```bash
bash mobile-frontend/scripts/qa-backend.sh
```

Then, from `mobile-frontend/`:

```bash
MOBILE_API_URL=http://localhost:4310 MOBILE_QA_PHONE=+91XXXXXXXXXX MOBILE_QA_OTP=<test otp> npm run test:integration
```

Staging: point `MOBILE_API_URL` at the staging origin and use an approved QA
account. Delivery tests (invitation WhatsApp/email) use designated staging
recipients only; they are not automated here.

Status (2026-12-03): not run. No staging origin or QA accounts were supplied,
and the local QA backend could not be started from this session (macOS denied
the launcher access to the project folder).
