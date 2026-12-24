# Toll backend (shared API)

One backend and one PostgreSQL database serve all three apps. A copy of this folder ships inside every zip so each app can be started on its own.
**Run only ONE backend per database.** If you unzip all three packages, start the backend from just one of them.

## Run
```
docker compose up -d          # PostgreSQL (or point DATABASE_URL at any Postgres 14+)
cp .env.example .env          # set JWT_SECRET and DATABASE_URL
npm install
npm run migrate               # creates tables
npm run seed                  # super admin + plans (+ demo merchant when SEED_DEMO=true)
npm run dev                   # http://localhost:4000   (health: /health)
npm test                      # 10 integration tests, needs the database
```
Default super admin: `superadmin` / `ChangeMe@12345` (change `SEED_SUPER_ADMIN_PASSWORD` before seeding in production).
Demo logins (only when `SEED_DEMO=true`): merchant `demo.merchant` / `Merchant@12345`, employee `demo.employee` / `Employee@12345`.

## What is enforced on the server
- Tenant isolation: merchant id always comes from the signed-in user, never from the request.
- Subscription expiry / suspension, booth deactivation and merchant suspension block collections using the **database clock**.
- Idempotency keys, 2-minute duplicate-vehicle guard, online PAID needs a payment reference, money is `numeric(12,2)`.
- Successful transactions are immutable and undeletable (database trigger). Reprint only increments a counter.
- Permissions: Super Admin everything; other admins get granular permissions. Admin management is Super Admin only.
- Web sessions use HttpOnly cookies (`tp_admin`, `tp_merchant`); the Windows app uses a bearer token kept in OS secure storage. Logout revokes all of that user's sessions.

## CORS note
CORS currently reflects every requesting origin (`origin: true`) with credentials enabled so local apps and different domains can connect during integration. This is intentionally permissive and temporary. Before public production launch, replace it with an explicit allowlist of trusted frontend origins. CORS is not authentication; keep JWT, RBAC and tenant isolation enabled.

## Production
Set `NODE_ENV=production`, a long random `JWT_SECRET`, and `COOKIE_DOMAIN=.example.com`. Serve behind HTTPS (nginx/Caddy). Before launch, restrict CORS to the exact HTTPS admin and merchant domains. Back up with `pg_dump -Fc toll > toll.dump`, restore with `pg_restore -d toll toll.dump`.
