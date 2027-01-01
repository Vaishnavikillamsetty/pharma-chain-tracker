# Pharma Chain

Tracks medicine stock by batch, warns about low stock and expiry dates, and keeps a record that shows if anyone changed it.

![React](https://img.shields.io/badge/React-20232A?style=flat&logo=react&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-5FA04E?style=flat&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?style=flat&logo=express&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat&logo=sqlite&logoColor=white)

**Live demo:** https://vaishnavikillamsetty.github.io/pharma-chain-tracker/

The demo runs fully in your browser with sample stock. The server version adds staff sign-in and one shared database.

## How it works

```mermaid
flowchart LR
    UI["React shelf"] --> R["Shared rules<br/>stock, expiry, chain"]
    R --> D["Demo: saved in<br/>your browser"]
    R --> S["Server: sign-in<br/>and SQLite"]
    subgraph Chain["The chain"]
        direction LR
        A["Entry 1"] -- "hash" --> B["Entry 2"] -- "hash" --> C["Entry 3"]
    end
    D --> Chain
    S --> Chain
```

Every stock change is written as an entry that holds the SHA-256 hash of the entry before it. Editing an old entry changes its hash, so the chain no longer fits. Press **Try to change it** beside any entry to see this happen on a copy.

This is a hash-linked record in one database, not a distributed blockchain. Someone who controls the whole database could rebuild every hash, so keep a copy of the latest hash somewhere else if you need proof against that.

## Features

- Each batch is drawn as a blister pack that empties as stock is given out
- Alerts for expired, soon to expire, low and empty batches. One batch can have several
- Expired medicine can be discarded, but not given out
- Stock can never go below zero, even when many people change it at once
- Every entry records who made it, taken from their sign-in

## Run it locally

You need [Node.js](https://nodejs.org/) 22.13 or newer.

**Demo only**

```bash
git clone https://github.com/Vaishnavikillamsetty/pharma-chain-tracker.git
cd pharma-chain-tracker/frontend
npm install
npm run dev
```

**With the server.** In a second terminal:

```bash
cd pharma-chain-tracker/backend
npm install
cp .env.example .env
```

Set `ADMIN_PASSWORD` in `backend/.env`, then run `npm start`. Copy `frontend/.env.example` to `frontend/.env` and restart the website, which now asks you to sign in.

Add more staff with `npm run add-person -- asha`. Run the 12 server tests with `npm test`.

## API

Everything except the first two needs the token from `/api/login`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/health` | Check that the server is running |
| POST | `/api/login` | Sign in |
| GET | `/api/stock` | All batches and the full ledger |
| POST | `/api/batches` | Add a batch |
| POST | `/api/batches/:id/moves` | Receive, dispense or discard units |
| GET | `/api/ledger/check` | Check the whole chain |

## Host the server

Build the website with `VITE_API_URL=/api`, and the server will serve both from one address. SQLite saves to a file, so choose a host with a permanent disk and point `DB_PATH` at it.

Version 2 saves to a new file, `backend/data/pharma.db`. The old version did not store the exact time used in its hashes, so its entries cannot be checked and are not copied over. The old file is left alone.

## Author

Built by [Vaishnavi Killamsetty](https://github.com/Vaishnavikillamsetty).
