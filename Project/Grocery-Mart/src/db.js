// MySQL connection pool. Settings come from the .env file.
const mysql = require('mysql2/promise');

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  charset: 'UTF8MB4_0900_AI_CI', // same collation as the database, so text comparisons in views work
  decimalNumbers: true, // DECIMAL -> JS number for JSON; all money maths happens in SQL
  dateStrings: true,    // DATE/DATETIME as 'YYYY-MM-DD HH:MM:SS' strings (no timezone shifts)
  multipleStatements: false, // safer: one statement per query (NFR-05)
});

// Runs fn(conn) on one connection with @app_user_id set, so the database
// triggers know who made the change (audit log, NFR-06).
async function withUser(userId, fn) {
  const conn = await pool.getConnection();
  try {
    await conn.query('SET @app_user_id = ?', [userId]);
    return await fn(conn);
  } finally {
    try { await conn.query('SET @app_user_id = NULL'); } catch { /* connection already broken */ }
    conn.release();
  }
}

// Same as withUser, inside one transaction.
async function inTransaction(userId, fn) {
  return withUser(userId, async (conn) => {
    await conn.beginTransaction();
    try {
      const result = await fn(conn);
      await conn.commit();
      return result;
    } catch (err) {
      await conn.rollback();
      throw err;
    }
  });
}

module.exports = pool;
module.exports.withUser = withUser;
module.exports.inTransaction = inTransaction;
