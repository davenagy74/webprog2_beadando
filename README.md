# Construction Project Management

A Hungarian-language university web development project for managing construction projects and related operational records.

## Features
- Project budgets, deadlines, tasks and comments
- Calendar, events, appointments and availability checks
- Financial overview, inventory and subcontractor records
- Registration, login and notifications

## Architecture
Node.js and Express serve Pug templates and static assets. JSON files provide local persistence. bcryptjs handles password hashing and express-session manages sessions.

| Path | Purpose |
| --- | --- |
| `server.js` | Routes, business logic and authentication |
| `views/` | Pug templates |
| `public/` | Client assets |
| `package.json` | Dependencies and scripts |

## Local development
Requires a supported Node.js version and npm. Use a disposable isolated copy with synthetic records only.

```sh
npm ci
npm start
```

Open http://localhost:3000 in that isolated environment. The development command is `npm run dev`.

## Limitations
Academic prototype, not production-ready. JSON storage is not a transactional database; authorization, session configuration, default credentials and data handling need further review. Do not deploy publicly or reuse real accounts or contact information. Existing tracked data files and dependencies require a separate cleanup review.

[Portfolio case study](https://statikepkft.davenagy74.workers.dev/szoftverfejlesztes/epitoipari-projektmenedzsment/)
