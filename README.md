# Batanda Junior School Alumni — Class Leader Nominations

A Node.js + SQLite application for class-year registration, nomination, voting, and admin confirmation.

- **Member portal:** `/` — register, sign in, nominate a classmate, and cast or change one vote within the member's class year.
- **Admin portal:** `/admin` — approve members, review nominations and votes, confirm a class leader, remove records, and export confirmed leaders as CSV.
- **Health check:** `/healthz`.
- Class years default to 2008–2026. Set `CLASS_YEARS=2008-2026` to change the range.

## Election rules

- Registrations remain pending until approved by an administrator.
- Only approved members can nominate or vote, and only within their own class year.
- A member has one active vote per class and can change or withdraw it.
- The administrator confirms the class leader from the valid nominees. The system displays vote totals to support that decision; any tie or exception should be documented by the administrator before confirmation.

## Run locally

```bash
npm install
cp .env.example .env
# Edit .env with a strong ADMIN_PASSWORD and SESSION_SECRET.
npm start
```

Open `http://localhost:3000` for members and `http://localhost:3000/admin` for administrators.

## Deploy on Render

This repository includes a `render.yaml` Blueprint. In Render, create a new Blueprint and select this repository. Configure the two secret environment variables when prompted:

- `ADMIN_PASSWORD`: a unique, strong administrator password.
- `SESSION_SECRET`: a random secret of at least 32 characters.

The Blueprint mounts a persistent disk at `/var/data` and stores SQLite at `/var/data/data.db`. Do not remove the disk or change `DB_FILE` to an ephemeral path: doing so can lose member registrations, nominations, and votes.

## Important deployment notes

- GitHub stores the source code and triggers deployments; GitHub Pages cannot run this Node.js API or host the SQLite database. Serve the member and admin pages from the Node.js service.
- Keep the repository free of `.env`, `data.db`, backups, and real member data. Set secrets in the hosting provider's environment settings.
- Back up the persistent database regularly and restrict access to the admin password.
- This project has not been independently security-audited. Test the complete registration, approval, nomination, voting, leader-confirmation, and export workflow with test data before conducting a real election.
