const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: false } : false
});

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS ppe_employees   (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS ppe_unit_procs  (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS ppe_items       (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS ppe_suppliers   (id TEXT PRIMARY KEY, data JSONB NOT NULL, updated_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS ppe_issues      (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS ppe_stock_takes (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW());
    CREATE TABLE IF NOT EXISTS ppe_stock_recv  (id TEXT PRIMARY KEY, data JSONB NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW());
  `);
  console.log('DB ready');
}

app.get('/health', (req, res) => res.json({ ok: true, service: 'ppe-manager' }));

// ── Generic upsert helper ──
async function upsert(table, id, data) {
  await pool.query(
    `INSERT INTO ${table}(id,data) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET data=$2, updated_at=NOW()`,
    [id, JSON.stringify(data)]
  );
}
async function upsertNoUpdate(table, id, data) {
  await pool.query(
    `INSERT INTO ${table}(id,data) VALUES($1,$2) ON CONFLICT(id) DO NOTHING`,
    [id, JSON.stringify(data)]
  );
}

// ── FULL SYNC (app pushes everything) ──
app.post('/sync', async (req, res) => {
  try {
    const { employees, unitProcesses, ppeItems, suppliers, issues, stockTakes, stockReceipts } = req.body;
    for (const r of (employees||[]))    { if(r?.id) await upsert('ppe_employees', r.id, r); }
    for (const r of (unitProcesses||[])){ if(r?.id) await upsert('ppe_unit_procs', r.id, r); }
    for (const r of (ppeItems||[]))     { if(r?.id) await upsert('ppe_items', r.id, r); }
    for (const r of (suppliers||[]))    { if(r?.id) await upsert('ppe_suppliers', r.id, r); }
    for (const r of (issues||[]))       { if(r?.id) await upsertNoUpdate('ppe_issues', r.id, r); }
    for (const r of (stockTakes||[]))   { if(r?.id) await upsertNoUpdate('ppe_stock_takes', r.id, r); }
    for (const r of (stockReceipts||[])){ if(r?.id) await upsertNoUpdate('ppe_stock_recv', r.id, r); }
    res.json({ ok: true });
  } catch (e) { console.error(e.message); res.status(500).json({ error: e.message }); }
});

// ── FULL PULL ──
app.get('/pull', async (req, res) => {
  try {
    const q = t => pool.query(`SELECT data FROM ${t} ORDER BY updated_at DESC NULLS LAST`).catch(()=>pool.query(`SELECT data FROM ${t}`));
    const [emps, units, items, sups, issues, takes, recvs] = await Promise.all([
      pool.query('SELECT data FROM ppe_employees'),
      pool.query('SELECT data FROM ppe_unit_procs'),
      pool.query('SELECT data FROM ppe_items'),
      pool.query('SELECT data FROM ppe_suppliers'),
      pool.query('SELECT data FROM ppe_issues ORDER BY created_at DESC'),
      pool.query('SELECT data FROM ppe_stock_takes ORDER BY created_at DESC'),
      pool.query('SELECT data FROM ppe_stock_recv ORDER BY created_at DESC'),
    ]);
    res.json({
      employees:    emps.rows.map(r=>r.data),
      unitProcesses:units.rows.map(r=>r.data),
      ppeItems:     items.rows.map(r=>r.data),
      suppliers:    sups.rows.map(r=>r.data),
      issues:       issues.rows.map(r=>r.data),
      stockTakes:   takes.rows.map(r=>r.data),
      stockReceipts:recvs.rows.map(r=>r.data),
    });
  } catch (e) { console.error(e.message); res.status(500).json({ error: e.message }); }
});

// ── DELETE endpoints ──
['ppe_employees','ppe_unit_procs','ppe_items','ppe_suppliers','ppe_issues','ppe_stock_takes','ppe_stock_recv'].forEach(table => {
  const route = '/'+table.replace('ppe_','').replace('_','-')+'/:id';
  app.delete(route, async (req, res) => {
    try { await pool.query(`DELETE FROM ${table} WHERE id=$1`,[req.params.id]); res.json({ok:true}); }
    catch(e){ res.status(500).json({error:e.message}); }
  });
});

const PORT = process.env.PORT || 3002;
initDB().then(() => app.listen(PORT, () => console.log(`PPE server running on port ${PORT}`)))
        .catch(e => { console.error(e.message); process.exit(1); });
