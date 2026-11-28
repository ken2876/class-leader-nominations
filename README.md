# Class Leader Nominations

Members register with their class year, nominate a classmate, and back one nominee. The admin approves members, confirms leaders and exports the results.

- **Member app:** `/` (register, log in, nominate, vote)
- **Admin app:** `/admin` (approve members, confirm leaders, remove nominations, export CSV)
- Class years default to 2008 to 2026 (set `CLASS_YEARS=2008-2026` to change).

## Run locally
```bash
npm install
cp .env.example .env        # then edit the values
export $(grep -v '^#' .env | xargs)
npm start                   # http://localhost:3000  (admin: /admin)
```

## Rules built in
- Members can only nominate and vote inside their own class year, and only after the admin approves them.
- One vote per member per class (tap another nominee to switch).
- PINs are hashed with scrypt, sessions are signed HttpOnly cookies, and logins are rate limited.

## Deploy
Any Node host works (Render, Railway, Fly.io). Set `ADMIN_PASSWORD`, `SESSION_SECRET` and `NODE_ENV=production`. SQLite lives in `data.db`, so keep it on a persistent disk.
