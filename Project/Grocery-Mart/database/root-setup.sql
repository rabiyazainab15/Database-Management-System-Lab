-- One-time setup, run ONCE as the MySQL root user AFTER creating the grocery_app user (see README):
--   mysql -u root -p -e "source database/root-setup.sql"
--
-- 1. MySQL 8 has binary logging on, which blocks normal users from creating
--    triggers. This allows it (needed by schema.sql).
SET PERSIST log_bin_trust_function_creators = 1;

-- 2. The app user owns the real database and the test database (npm test).
GRANT ALL PRIVILEGES ON grocery_mart.* TO 'grocery_app'@'localhost';
GRANT ALL PRIVILEGES ON grocery_mart_test.* TO 'grocery_app'@'localhost';
FLUSH PRIVILEGES;

SELECT 'Root setup done' AS result;
