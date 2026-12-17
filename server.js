const express = require('express');
const cors = require('cors');
const path = require('path');
const { Pool } = require('pg');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Jumlah shard aktif dapat diatur lewat env (default: 3)
const SHARD_COUNT = Math.min(Math.max(parseInt(process.env.SHARD_COUNT || '3', 10), 1), 3);

const ALL_SHARDS = [
  {
    name: 'shard1',
    port: 5431,
    pool: new Pool({
      host: '127.0.0.1',
      port: 5431,
      user: 'postgres',
      password: 'password123',
      database: 'ecommerce_db',
      connectionTimeoutMillis: 2000,
    }),
  },
  {
    name: 'shard2',
    port: 5432,
    pool: new Pool({
      host: '127.0.0.1',
      port: 5432,
      user: 'postgres',
      password: 'password123',
      database: 'ecommerce_db',
      connectionTimeoutMillis: 2000,
    }),
  },
  {
    name: 'shard3',
    port: 5433,
    pool: new Pool({
      host: '127.0.0.1',
      port: 5433,
      user: 'postgres',
      password: 'password123',
      database: 'ecommerce_db',
      connectionTimeoutMillis: 2000,
    }),
  },
];

const shards = ALL_SHARDS.slice(0, SHARD_COUNT);

function getShardForCustomer(customerId) {
  const idx = customerId % shards.length;
  // Mapping: 1->shard1(0), 2->shard2(1), 0->shard3(2) saat 3 shard
  const mappedIndex = shards.length === 3 ? (idx === 0 ? 2 : idx - 1) : idx;
  return shards[mappedIndex];
}

// 1. Cek status kesehatan tiap node shard
app.get('/health', async (req, res) => {
  const status = await Promise.all(
    shards.map(async (s) => {
      try {
        await s.pool.query('SELECT 1');
        return { shard: s.name, port: s.port, status: 'UP' };
      } catch (err) {
        return { shard: s.name, port: s.port, status: 'DOWN', error: err.message };
      }
    })
  );
  res.json({ active_config_shards: shards.length, nodes: status });
});

// 2. SINGLE-SHARD QUERY: GET /customers/:id
app.get('/customers/:id', async (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'ID customer harus angka' });

  const targetShard = getShardForCustomer(id);
  try {
    const result = await targetShard.pool.query('SELECT * FROM customers WHERE id = $1', [id]);
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Customer tidak ditemukan', shard: targetShard.name });
    }
    res.json({
      query_type: 'SINGLE_SHARD',
      shard: targetShard.name,
      data: result.rows[0],
    });
  } catch (err) {
    res.status(503).json({
      error: `Node ${targetShard.name} sedang tidak tersedia (DOWN)`,
      shard: targetShard.name,
      detail: err.message,
    });
  }
});

// 3. SCATTER-GATHER + AGREGASI LINTAS SHARD: GET /customers
app.get('/customers', async (req, res) => {
  const results = await Promise.all(
    shards.map(async (s) => {
      try {
        const r = await s.pool.query('SELECT * FROM customers ORDER BY id');
        return { shard: s.name, status: 'UP', rows: r.rows };
      } catch (err) {
        return { shard: s.name, status: 'DOWN', rows: [], error: err.message };
      }
    })
  );

  const allCustomers = [];
  let totalBalance = 0;
  let downShards = [];

  for (const r of results) {
    if (r.status === 'DOWN') {
      downShards.push(r.shard);
    } else {
      for (const row of r.rows) {
        allCustomers.push({ ...row, shard: r.shard });
        totalBalance += Number(row.balance);
      }
    }
  }

  allCustomers.sort((a, b) => a.id - b.id);

  res.json({
    query_type: 'SCATTER_GATHER',
    total_customers: allCustomers.length,
    total_balance_across_shards: totalBalance,
    partial_failure: downShards.length > 0,
    down_shards: downShards,
    data: allCustomers,
  });
});

// 4. READ FROM REPLICA (FAILOVER OTOMATIS): GET /products
app.get('/products', async (req, res) => {
  for (const s of shards) {
    try {
      const r = await s.pool.query('SELECT * FROM products ORDER BY id');
      return res.json({
        query_type: 'REPLICATED_READ',
        served_by_shard: s.name,
        data: r.rows,
      });
    } catch (_) {
      // Lanjut ke shard replika berikutnya jika shard ini mati
    }
  }
  res.status(503).json({ error: 'Semua node shard sedang DOWN' });
});

// 5. TRANSAKSI LINTAS SHARD (SAGA PATTERN + KOMPENSASI): POST /transfer
app.post('/transfer', async (req, res) => {
  const fromId = parseInt(req.body.from_id, 10);
  const toId = parseInt(req.body.to_id, 10);
  const amount = parseInt(req.body.amount, 10);
  const simulateFail = Boolean(req.body.simulate_fail);

  if (isNaN(fromId) || isNaN(toId) || isNaN(amount) || amount <= 0 || fromId === toId) {
    return res.status(400).json({ error: 'Input transfer tidak valid' });
  }

  const fromShard = getShardForCustomer(fromId);
  const toShard = getShardForCustomer(toId);
  const txId = `SAGA-${Date.now()}`;

  // Step 1: Debet saldo pada fromShard
  try {
    const debitRes = await fromShard.pool.query(
      'UPDATE customers SET balance = balance - $1 WHERE id = $2 AND balance >= $1 RETURNING id, balance',
      [amount, fromId]
    );
    if (debitRes.rows.length === 0) {
      return res.status(400).json({
        tx_id: txId,
        status: 'FAILED',
        step: 'DEBIT',
        error: `Customer ${fromId} tidak ditemukan atau saldo tidak cukup di ${fromShard.name}`,
      });
    }
  } catch (err) {
    return res.status(503).json({
      tx_id: txId,
      status: 'FAILED',
      step: 'DEBIT',
      error: `Gagal terhubung ke ${fromShard.name}: ${err.message}`,
    });
  }

  // Step 2: Kredit saldo pada toShard (atau simulasi kegagalan untuk uji kompensasi Saga)
  try {
    if (simulateFail) {
      throw new Error('Simulasi kegagalan jaringan/node pada shard tujuan!');
    }
    const creditRes = await toShard.pool.query(
      'UPDATE customers SET balance = balance + $1 WHERE id = $2 RETURNING id, balance',
      [amount, toId]
    );
    if (creditRes.rows.length === 0) {
      throw new Error(`Customer tujuan ${toId} tidak ditemukan di ${toShard.name}`);
    }

    return res.json({
      tx_id: txId,
      pattern: 'SAGA',
      status: 'COMMITTED',
      from_shard: fromShard.name,
      to_shard: toShard.name,
      amount,
      message: `Transfer Rp ${amount.toLocaleString('id-ID')} dari ID ${fromId} (${fromShard.name}) ke ID ${toId} (${toShard.name}) berhasil!`,
    });
  } catch (err) {
    // KOMPENSASI (ROLLBACK): Kembalikan saldo yang sudah terpotong di fromShard
    await fromShard.pool.query('UPDATE customers SET balance = balance + $1 WHERE id = $2', [
      amount,
      fromId,
    ]);
    return res.status(500).json({
      tx_id: txId,
      pattern: 'SAGA',
      status: 'COMPENSATED_ROLLBACK',
      from_shard: fromShard.name,
      to_shard: toShard.name,
      error: err.message,
      message: `Step kredit ke ${toShard.name} gagal. Saldo Rp ${amount.toLocaleString('id-ID')} telah dikembalikan (rollback) ke Customer ID ${fromId} di ${fromShard.name}.`,
    });
  }
});

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Server berjalan di http://localhost:${PORT} (Konfigurasi: ${SHARD_COUNT} shard aktif)`);
});