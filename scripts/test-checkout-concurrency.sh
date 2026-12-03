#!/usr/bin/env bash
# Concurrency check against a harness database (scripts/db-harness.sh):
#  1. 20 parallel checkouts for a size with 5 units -> exactly 5 orders, stock 0.
#  2. 10 parallel submits with ONE idempotency key -> exactly 1 order.
# Uses the PG* environment variables; never point this at production.
set -euo pipefail
DB="${HARNESS_DB:-nervee_harness}"
q() { psql -d "$DB" -qAtX -v ON_ERROR_STOP=1 -c "$1"; }
q "DELETE FROM order_items WHERE product_id='conc-p'; DELETE FROM orders WHERE email LIKE 'conc-%@example.test';
   DELETE FROM product_inventory WHERE product_id='conc-p'; DELETE FROM products WHERE id='conc-p';
   INSERT INTO products(id,slug,name,category,price,description,material,care) VALUES ('conc-p','conc-p','Conc','T-Shirts',300,'d','m','[]');
   INSERT INTO product_inventory(product_id,size,stock_quantity,in_stock) VALUES ('conc-p','L',5,true);"
order_sql() { # $1 email  $2 idempotency key
  echo "SELECT order_number FROM place_order_with_idempotency(NULL,'$1','C','C','01000000000','a','Cairo','Cairo',NULL,'standard','cod',NULL,'[{\"product_id\":\"conc-p\",\"size\":\"L\",\"color\":\"Black\",\"quantity\":1}]','$2');"
}
for i in $(seq 1 20); do (psql -d "$DB" -qAtX -c "$(order_sql "conc-$i@example.test" "conc-key-$i")" >/dev/null 2>&1 || true) & done; wait
orders=$(q "SELECT count(*) FROM orders WHERE email LIKE 'conc-%@example.test'")
stock=$(q "SELECT stock_quantity FROM product_inventory WHERE product_id='conc-p'")
echo "oversell test: orders=$orders stock=$stock (expected 5 / 0)"
[ "$orders" = 5 ] && [ "$stock" = 0 ] || { echo FAIL; exit 1; }
q "UPDATE product_inventory SET stock_quantity=5, in_stock=true WHERE product_id='conc-p'"
for i in $(seq 1 10); do (psql -d "$DB" -qAtX -c "$(order_sql "conc-dup@example.test" "conc-same-key")" >/dev/null 2>&1 || true) & done; wait
dups=$(q "SELECT count(*) FROM orders WHERE email='conc-dup@example.test'")
stock=$(q "SELECT stock_quantity FROM product_inventory WHERE product_id='conc-p'")
echo "double-submit test: orders=$dups stock=$stock (expected 1 / 4)"
[ "$dups" = 1 ] && [ "$stock" = 4 ] || { echo FAIL; exit 1; }
echo PASS
