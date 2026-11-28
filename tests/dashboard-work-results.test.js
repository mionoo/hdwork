const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const mysql = require("mysql2/promise");
const { dashboardPeriod } = require("../src/services/dashboard-period");

function load(file, dependencies) {
  const module = { exports: {} };
  new Function("require", "module", readFileSync(file, "utf8"))(name => dependencies[name], module);
  return module.exports;
}

const now = Date.parse("2026-11-30T18:30:00Z");
const iso = (seconds) => new Date(seconds * 1000).toISOString();

test("Dashboard rolls into a new day and month at midnight WIB and starts weeks on Monday", () => {
  assert.equal(iso(dashboardPeriod("day", now).start), "2026-11-30T17:00:00.000Z");
  assert.equal(iso(dashboardPeriod("month", now).start), "2026-11-30T17:00:00.000Z");
  assert.equal(iso(dashboardPeriod("week", now).start), "2026-11-29T17:00:00.000Z");
  assert.equal(dashboardPeriod("day", now).bucketCount, 2);
  const month = dashboardPeriod("month", Date.parse("2026-11-28T11:00:00Z"));
  assert.equal(month.bucketCount, 4);
  assert.equal(iso(month.start), "2026-10-31T17:00:00.000Z");
});

test("work results rejects invalid periods and query shapes", async () => {
  const service = load(require.resolve("../src/services/dashboard.service"), {
    "../repositories/dashboard.repository": { getWorkResults: (...args) => args },
  });
  assert.deepEqual(await service.getWorkResults(7, {}), [7, undefined, "day", undefined, 1]);
  await assert.rejects(service.getWorkResults(7, { period: "year" }), { statusCode: 400 });
  await assert.rejects(service.getWorkResults(7, { city_id: "0" }), { statusCode: 400 });
  await assert.rejects(service.getWorkResults(7, { type: ["REQ", "CONFIG"] }), { statusCode: 400 });
});

test("MySQL work results aligns period totals, type filters and authorized scope", {
  skip: !process.env.HDWORK_RECONCILE_MYSQL_SOCKET,
}, async (t) => {
  const socketPath = process.env.HDWORK_RECONCILE_MYSQL_SOCKET;
  assert.ok(socketPath.startsWith("/tmp/hdwork-reconcile-mysql."), "Only an isolated test socket is allowed");
  const conn = await mysql.createConnection({ socketPath, user: "root", multipleStatements: true });
  const schema = "hdwork_results_test_" + randomBytes(6).toString("hex");
  t.after(async () => {
    await conn.query(`DROP DATABASE IF EXISTS \`${schema}\``);
    await conn.end();
  });
  await conn.query(`CREATE DATABASE \`${schema}\`; USE \`${schema}\`;
    CREATE TABLE cities (id INT PRIMARY KEY, name VARCHAR(80));
    CREATE TABLE users (id INT PRIMARY KEY, role VARCHAR(20), city_id INT, is_active BOOLEAN, name VARCHAR(80));
    CREATE TABLE user_segments (user_id INT, segment_id INT);
    CREATE TABLE telegram_groups (id INT PRIMARY KEY, city_id INT, segment_id INT, name VARCHAR(80));
    CREATE TABLE order_types (id INT PRIMARY KEY, code VARCHAR(20));
    CREATE TABLE orders (
      id INT PRIMARY KEY, status VARCHAR(20), telegram_group_id INT, order_type_id INT,
      performance_owner_id INT, point_value INT, completed_at TIMESTAMP NULL,
      ticket_number VARCHAR(80), service_number VARCHAR(80)
    );
    INSERT INTO cities VALUES (1,'Surabaya'),(2,'Malang');
    INSERT INTO users VALUES (1,'HD',1,1,'Dimas'),(2,'HD',1,1,'Nadia'),(3,'ADMIN',1,1,'Admin'),(4,'SUPER_ADMIN',NULL,1,'Super Admin');
    INSERT INTO user_segments VALUES (1,2);
    INSERT INTO telegram_groups VALUES (1,1,2,'Kawal'),(2,1,3,'Logic'),(3,2,2,'Luar kota');
    INSERT INTO order_types VALUES (1,'REQ'),(2,'CONFIG'),(3,'ASSIGN');
    SET time_zone = '+00:00';
    INSERT INTO orders (id,status,telegram_group_id,order_type_id,performance_owner_id,point_value,completed_at) VALUES
      (1,'DONE',1,1,1,2,'2026-11-30 16:59:59'),
      (2,'DONE',1,1,1,3,'2026-11-30 17:00:00'),
      (3,'DONE',2,2,1,4,'2026-11-30 18:01:00'),
      (4,'DONE',1,1,2,1,'2026-11-30 18:02:00'),
      (5,'DONE',3,3,1,6,'2026-11-30 18:03:00'),
      (6,'DONE',1,1,NULL,1,'2026-11-30 18:04:00'),
      (7,'IN_PROGRESS',1,1,1,2,'2026-11-30 18:05:00'),
      (8,'DONE',1,1,1,2,'2026-11-30 23:50:00');`);
  const repository = load(require.resolve("../src/repositories/dashboard.repository"), {
    "../config/database": conn,
    "../services/dashboard-period": { dashboardPeriod: (period) => dashboardPeriod(period, now) },
  });
  for (const zone of ["+00:00", "+07:00"]) {
    await conn.query("SET time_zone = ?", [zone]);
    const own = await repository.getWorkResults(1, undefined, "day", undefined, 1);
    assert.equal(own.scope, "personal");
    assert.equal(own.total, 2);
    assert.equal(own.points, 7);
    assert.deepEqual(own.buckets.map(({ total }) => total), [1, 1]);
    assert.deepEqual(own.orders.map(({ id, can_open }) => [id, can_open]), [[3,false], [2,true]]);
    const team = await repository.getWorkResults(3, undefined, "day", "REQ", 1);
    assert.equal(team.total, 4);
    assert.equal(team.filtered_total, 3);
    assert.deepEqual(team.staff.map(({ name, points }) => [name, points]), [
      ["Dimas",3], ["Nadia",1], ["Petugas tidak tercatat",1],
    ]);
    assert.deepEqual(team.orders, []);
    assert.equal((await repository.getWorkResults(4, "2", "day", undefined, 1)).total, 1);
    assert.equal((await repository.getWorkResults(3, undefined, "week", undefined, 1)).total, 5);
    await assert.rejects(repository.getWorkResults(3, "2", "day", undefined, 1), { statusCode: 403 });
  }
});
