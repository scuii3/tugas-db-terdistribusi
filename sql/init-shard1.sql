CREATE TABLE IF NOT EXISTS customers (
    id INT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    email VARCHAR(100) NOT NULL,
    balance INT NOT NULL DEFAULT 0,
    city VARCHAR(50) NOT NULL
);

CREATE TABLE IF NOT EXISTS products (
    id INT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    price INT NOT NULL,
    stock INT NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
    id SERIAL PRIMARY KEY,
    tx_id VARCHAR(50) NOT NULL,
    customer_id INT NOT NULL,
    product_id INT NOT NULL,
    qty INT NOT NULL,
    total_price INT NOT NULL,
    status VARCHAR(30) NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

-- Customers untuk Shard 1 (id % 3 == 1)
INSERT INTO customers (id, name, email, balance, city) VALUES
(1, 'Andi Pratama', 'andi@mail.com', 500000, 'Sukabumi'),
(4, 'Dina Lestari', 'dina@mail.com', 750000, 'Bandung'),
(7, 'Try Suci Wulandari', 'trysuci@mail.com', 1200000, 'Sukabumi'),
(10, 'Rizky Ramadhan', 'rizky@mail.com', 450000, 'Bogor')
ON CONFLICT (id) DO NOTHING;

-- Products (Direplikasi ke semua shard)
INSERT INTO products (id, name, price, stock) VALUES
(1, 'Mechanical Keyboard', 350000, 20),
(2, 'Wireless Mouse', 150000, 35),
(3, 'USB-C Hub 7-in-1', 220000, 15),
(4, 'Laptop Stand Aluminium', 180000, 25),
(5, 'Headset Wired IEM', 280000, 18)
ON CONFLICT (id) DO NOTHING;