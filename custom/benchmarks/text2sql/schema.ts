import { DatabaseSync } from 'node:sqlite'

/**
 * 构建带确定性种子数据的多表电商业务 SQLite 数据库（默认内存库）。
 * 包含 customers / products / orders / order_items / refunds 五张表，
 * 用于 Text2SQL 客观执行比对（只读评测）。
 */
export function createEcommerceEvalDb(dbPath = ':memory:'): DatabaseSync {
  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE customers (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      tier TEXT NOT NULL CHECK (tier IN ('regular', 'vip')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE products (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      unit_price REAL NOT NULL,
      stock INTEGER NOT NULL
    );

    CREATE TABLE orders (
      id INTEGER PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      status TEXT NOT NULL CHECK (status IN ('paid', 'cancelled', 'pending')),
      ordered_at TEXT NOT NULL,
      coupon_amount REAL
    );

    CREATE TABLE order_items (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      quantity INTEGER NOT NULL,
      unit_price REAL NOT NULL
    );

    CREATE TABLE refunds (
      id INTEGER PRIMARY KEY,
      order_id INTEGER NOT NULL REFERENCES orders(id),
      amount REAL NOT NULL,
      reason TEXT NOT NULL,
      refunded_at TEXT NOT NULL
    );

    INSERT INTO customers (id, name, city, tier, created_at) VALUES
      (1, '林澈', '上海', 'vip',     '2026-01-05'),
      (2, '周宁', '北京', 'regular', '2026-01-12'),
      (3, '陈默', '上海', 'vip',     '2026-02-01'),
      (4, '苏航', '杭州', 'regular', '2026-02-18'),
      (5, '许诺', '深圳', 'vip',     '2026-03-02'),
      (6, '沈岚', '北京', 'regular', '2026-03-10');

    INSERT INTO products (id, name, category, unit_price, stock) VALUES
      (101, '机械键盘',   '数码', 499.0, 20),
      (102, '无线鼠标',   '数码', 199.0, 50),
      (103, '护眼台灯',   '家居', 299.0, 15),
      (104, '咖啡手冲壶', '厨具', 259.0, 12),
      (105, '人体工学椅', '家居', 1599.0, 5),
      (106, '降噪耳机',   '数码', 899.0, 0);

    INSERT INTO orders (id, customer_id, status, ordered_at, coupon_amount) VALUES
      (1001, 1, 'paid',      '2026-04-01', 50.0),
      (1002, 2, 'paid',      '2026-04-03', NULL),
      (1003, 1, 'paid',      '2026-04-10', 20.0),
      (1004, 3, 'cancelled', '2026-04-12', NULL),
      (1005, 4, 'paid',      '2026-05-02', 30.0),
      (1006, 5, 'paid',      '2026-05-05', NULL),
      (1007, 3, 'paid',      '2026-05-15', 100.0),
      (1008, 2, 'pending',   '2026-05-20', NULL),
      (1009, 5, 'paid',      '2026-06-01', NULL);

    INSERT INTO order_items (id, order_id, product_id, quantity, unit_price) VALUES
      (1, 1001, 101, 1, 499.0),
      (2, 1001, 102, 2, 199.0),
      (3, 1002, 103, 1, 299.0),
      (4, 1003, 104, 2, 259.0),
      (5, 1004, 105, 1, 1599.0),
      (6, 1005, 102, 3, 199.0),
      (7, 1006, 105, 1, 1599.0),
      (8, 1007, 101, 2, 499.0),
      (9, 1007, 106, 1, 899.0),
      (10, 1008, 103, 2, 299.0),
      (11, 1009, 106, 1, 899.0);

    INSERT INTO refunds (id, order_id, amount, reason, refunded_at) VALUES
      (1, 1003, 259.0, '少发一件', '2026-04-15'),
      (2, 1007, 899.0, '包装破损', '2026-05-18');
  `)
  return db
}

/** 返回供 Agent 提示词使用的简洁 Schema 文本。 */
export const ECOMMERCE_SCHEMA_PROMPT = `
SQLite 数据库表结构：
- customers(id, name, city, tier['regular'|'vip'], created_at)
- products(id, name, category, unit_price, stock)
- orders(id, customer_id, status['paid'|'cancelled'|'pending'], ordered_at, coupon_amount[可为NULL])
- order_items(id, order_id, product_id, quantity, unit_price)
- refunds(id, order_id, amount, reason, refunded_at)

业务口径说明：
- 有效成交订单仅指 status = 'paid'；
- 订单商品总额 = SUM(order_items.quantity * order_items.unit_price)；
- 订单净收入 = 订单商品总额 - COALESCE(orders.coupon_amount, 0) - COALESCE(退款总额, 0)。
`.trim()
