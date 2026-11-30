// E2E suites are offline by default so they can never touch the development database.
// Suites that need PostgreSQL opt in with their own *_test database.
process.env.DATABASE_URL = 'postgresql://x:x@127.0.0.1:1/none?connect_timeout=1';
