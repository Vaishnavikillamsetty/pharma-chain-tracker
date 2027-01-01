# Pharma Chain Tracker

Tracks medicine stock by batch, warns about low stock and expiry dates, and keeps a tamper-evident record of every stock change.

![React](https://img.shields.io/badge/React-20232A?style=flat&logo=react&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-5FA04E?style=flat&logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-000000?style=flat&logo=express&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-003B57?style=flat&logo=sqlite&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=flat&logo=javascript&logoColor=black)

**Live demo:** not hosted yet. Follow the steps below to run it.

## How it works

```mermaid
flowchart LR
    UI["React dashboard"] <--> API["Express API"]
    API <--> DB[("SQLite")]
    subgraph Ledger["Transactions"]
        direction LR
        T1["Transaction 1"] -- "hash" --> T2["Transaction 2"] -- "hash" --> T3["Transaction 3"]
    end
    API -- "stock change" --> Ledger
```

Each transaction stores the SHA-256 hash of the one before it. Changing an old record breaks the chain, so edits can be detected. This is a hash-linked ledger in one database, not a distributed blockchain.

## Features

- Medicine list with batch number, quantity, price and expiry date
- Stock updates recorded as linked transactions
- Alerts for low stock and for medicines that expire within 30 days
- Sample data on first start

## Run it locally

You need [Node.js](https://nodejs.org/). Tested with version 22.

**1. Start the API** at http://localhost:5000

```bash
git clone https://github.com/Vaishnavikillamsetty/pharma-chain-tracker.git
cd pharma-chain-tracker/backend
npm install
npm start
```

**2. Start the website** in a second terminal, from the project folder. It opens at http://localhost:3000

```bash
cd frontend
cp .env.example .env
npm install
npm start
```

If the website cannot reach the API, it shows sample data and says so.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/drugs` | List medicines |
| POST | `/api/drugs` | Add a medicine |
| POST | `/api/drugs/:id/stock` | Record a stock change |
| GET | `/api/transactions` | List the ledger |
| GET | `/api/alerts` | Low stock and expiry alerts |
| GET | `/api/health` | Check that the API is running |

Settings are described in `backend/.env.example` and `frontend/.env.example`. The API reads its settings from real environment variables, not from a `.env` file.

## Current limits

There is no login yet, so anyone who can open the app can change stock. QR code scanning is planned.

## Author

Built by [Vaishnavi Killamsetty](https://github.com/Vaishnavikillamsetty). 2025. Free for learning and personal use. Please give credit if you reuse it.
