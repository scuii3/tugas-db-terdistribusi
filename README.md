# Aplikasi Web E-Commerce Berbasis Database Terdistribusi (3 Shard PostgreSQL)

Proyek ini dibuat untuk memenuhi tugas mata kuliah **Komputasi Paralel dan Terdistribusi** di Universitas Muhammadiyah Sukabumi (UMMI).

## Identitas
- **Nama:** Try Suci Wulandari
- **NIM:** 2330511099
- **Kelas:** 7C - Teknik Informatika

## Arsitektur & Strategi Fragmentasi
1. **3 Shard PostgreSQL (Docker Compose):** Berjalan di port `5431` (`shard1`), `5432` (`shard2`), dan `5433` (`shard3`).
2. **Tabel `customers` (Horizontal Sharding):** Menggunakan *shard key* `id % 3`:
   - `id % 3 == 1` -> `shard1`
   - `id % 3 == 2` -> `shard2`
   - `id % 3 == 0` -> `shard3`
3. **Tabel `products` (Full Replication):** Direplikasi penuh di seluruh *shard* untuk ketersediaan tinggi (*high availability*) dan pembacaan cepat.
4. **Transaksi Lintas Shard:** Menggunakan **Saga Pattern** dengan mekanisme kompensasi (*rollback* otomatis) apabila salah satu *shard* gagal.

## Cara Menjalankan Proyek

### 1. Clone Repositori
git clone [https://github.com/trysucii/tugas-db-terdistribusi.git](https://github.com/trysucii/tugas-db-terdistribusi.git)
cd tugas-db-terdistribusi

### 2. Jalankan 3 Container PostgreSQL
docker compose up -d
docker ps

### 3. Install Dependency & Jalankan Server Express
npm install
node server.js

Buka browser di **http://localhost:3000**.

*(Untuk pengujian konfigurasi 1 atau 2 shard: `SHARD_COUNT=1 node server.js` atau `SHARD_COUNT=2 node server.js`.)*

## Pengujian Benchmark (autocannon)
npx autocannon -c 20 -d 15 http://localhost:3000/customers/7
npx autocannon -c 20 -d 15 http://localhost:3000/customers
npx autocannon -c 20 -d 15 http://localhost:3000/products

## Pengujian Kegagalan Node (Fault Tolerance)
# Matikan shard2 sementara server tetap berjalan
docker stop shard2

# Nyalakan kembali shard2
docker start shard2