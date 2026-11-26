const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { randomBytes } = require("node:crypto");
const mysql = require("mysql2/promise");

function load(file, dependencies) {
  const module = { exports: {} };
  new Function("require", "module", readFileSync(file, "utf8"))((name) => dependencies[name] ?? {}, module);
  return module.exports;
}

function loadService(repository) {
  return load(require.resolve("../src/services/order.service"), { "../repositories/order.repository": repository });
}

test("search scopes HD to city and segments, ignores room filters, and rejects invalid queries", async () => {
  const repository = {
    getUserSegmentIds: async (id) => { assert.equal(id, 18); return [2]; },
    searchOrders: async (filters) => filters,
  };
  const service = loadService(repository);
  const hd = { id: 18, role: "HD", city_id: 1 };
  assert.deepEqual(await service.searchOrders({ q: " INC55 ", page: "2", telegram_group_id: "999" }, hd),
    { term: "INC55", exactId: false, offset: 20, cityId: 1, segmentIds: [2] });
  assert.deepEqual(await service.searchOrders({ q: "#7" }, { role: "SUPER_ADMIN" }),
    { term: "7", exactId: true, offset: 0 });
  await assert.rejects(service.searchOrders({ q: "ab" }, hd), { statusCode: 400 });
  await assert.rejects(service.searchOrders({ q: "INC", page: ["1", "2"] }, hd), { statusCode: 400 });
  await assert.rejects(service.searchOrders({ q: "INC" }, { role: "ADMIN", city_id: null }), { statusCode: 403 });
  await assert.rejects(service.searchOrders({ q: "INC" }, { role: "UNKNOWN", city_id: 1 }), { statusCode: 403 });
});

test("MySQL finds all formats, matches legacy text, ranks and paginates within access", {
  skip: !process.env.HDWORK_RECONCILE_MYSQL_SOCKET,
}, async (t) => {
  const socketPath = process.env.HDWORK_RECONCILE_MYSQL_SOCKET;
  assert.ok(socketPath.startsWith("/tmp/hdwork-reconcile-mysql."), "Only an isolated test socket is allowed");
  const connection = await mysql.createConnection({ socketPath, user: "root", multipleStatements: true });
  const schema = "hdwork_search_test_" + randomBytes(6).toString("hex");
  t.after(async () => {
    await connection.query(`DROP DATABASE IF EXISTS \`${schema}\``);
    await connection.end();
  });
  await connection.query(`CREATE DATABASE \`${schema}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci; USE \`${schema}\`;
    CREATE TABLE telegram_groups (id INT PRIMARY KEY, city_id INT, segment_id INT, name VARCHAR(100));
    CREATE TABLE order_types (id INT PRIMARY KEY, code VARCHAR(20));
    CREATE TABLE users (id INT PRIMARY KEY, name VARCHAR(100));
    CREATE TABLE user_segments (user_id INT, segment_id INT);
    CREATE TABLE orders (
      id INT PRIMARY KEY, telegram_group_id INT, order_type_id INT, performance_owner_id INT NULL,
      ticket_number VARCHAR(64), service_number VARCHAR(64), old_ont_serial VARCHAR(64), new_ont_serial VARCHAR(64),
      sto VARCHAR(16), valin_id VARCHAR(64), description TEXT, raw_message TEXT, status VARCHAR(20), created_at DATETIME,
      telegram_username VARCHAR(64), telegram_user_id BIGINT, metadata TEXT
    );
    INSERT INTO telegram_groups VALUES (1,1,2,'Logic'),(2,1,2,'Kawal'),(3,2,2,'Kota lain'),(4,1,3,'Segmen lain');
    INSERT INTO order_types VALUES (1,'CONFIG'),(2,'REQ'),(3,'ASSIGN');
    INSERT INTO user_segments VALUES (18,2);`);
  const add = ({ id, group = 1, type = 1, ticket = null, service = null, serial = null, next = null,
    description = "cek status", raw = "", status = "DONE" }) => connection.query(
    `INSERT INTO orders (id, telegram_group_id, order_type_id, ticket_number, service_number, old_ont_serial,
      new_ont_serial, description, raw_message, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-11-20')`,
    [id, group, type, ticket, service, serial, next, description, raw, status],
  );
  await add({ id: 1, ticket: "INC55357615", service: "152401265701", serial: "ZTEGD5D2733B", next: "ZTEGNEW123", raw: "Keterangan\nganti ONT matot" });
  await add({ id: 2, group: 2, type: 2, service: "INC55357615", status: "IN_PROGRESS" });
  await add({ id: 3, group: 2, type: 3, ticket: "INC55357615", description: "progres 50% cek ONT" });
  await add({ id: 4, group: 3, ticket: "INC55357615" });
  await add({ id: 5, group: 4, ticket: "INC55357615" });
  for (let id = 6; id < 29; id++) await add({ id, ticket: "INC553576150" + id });
  await connection.query("UPDATE orders SET telegram_username = ?, telegram_user_id = ?, metadata = ? WHERE id = 1",
    ["fajar", "9007199254740993", JSON.stringify({ telegram_sender: { name: "Fajar Choirul Anwar" } })]);
  await connection.query("UPDATE orders SET telegram_user_id = 18, metadata = 'legacy text' WHERE id = 2");
  await connection.query("UPDATE orders SET telegram_username = ?, metadata = ? WHERE id = 3", [
    "anonymous_bot", JSON.stringify({ telegram_sender: { kind: "chat", name: "Grup Kawal", id: "-100123" } }),
  ]);

  const repository = load(require.resolve("../src/repositories/order.repository"), { "../config/database": connection });
  const service = loadService(repository);
  const hd = { id: 18, role: "HD", city_id: 1 };
  const first = await service.searchOrders({ q: "inc55357615" }, hd);
  assert.equal(first.orders.length, 20);
  assert.equal(first.has_more, true);
  assert.deepEqual(first.orders.slice(0, 3).map((order) => order.order_type), ["ASSIGN", "REQ", "CONFIG"]);
  assert.deepEqual(first.orders.slice(0, 3).map((order) => order.status), ["DONE", "IN_PROGRESS", "DONE"]);
  assert.deepEqual(first.orders.slice(0, 3).map((order) => order.telegram_sender), [
    { kind: "chat", name: "Grup Kawal", username: null, id: "-100123" },
    { kind: "user", name: null, username: null, id: "18" },
    { kind: "user", name: "Fajar Choirul Anwar", username: "fajar", id: "9007199254740993" },
  ]);
  assert.equal(first.orders.some((order) => [4, 5].includes(order.id)), false);
  const second = await service.searchOrders({ q: "INC55357615", page: "2" }, hd);
  assert.equal(second.has_more, false);
  assert.equal(second.orders.length, 6);
  assert.equal(second.orders.some((order) => first.orders.some(({ id }) => id === order.id)), false);
  for (const [q, field, id] of [
    ["152401265701", "service", 1], ["ztegd5d2733b", "old_serial", 1], ["ZTEGNEW123", "new_serial", 1],
    ["ganti ONT matot", "message", 1], ["50% cek", "description", 3], ["#2", "id", 2],
  ]) {
    const { orders } = await service.searchOrders({ q }, hd);
    assert.deepEqual(orders.map((order) => [order.match_field, order.id]), [[field, id]]);
  }
  assert.equal((await service.searchOrders({ q: "#4" }, hd)).orders.length, 0);
  assert.equal((await service.searchOrders({ q: "#5" }, { role: "ADMIN", city_id: 1 })).orders.length, 1);
  assert.equal((await service.searchOrders({ q: "#4" }, { role: "SUPER_ADMIN" })).orders.length, 1);
  assert.equal((await service.searchOrders({ q: "%%%" }, hd)).orders.length, 0);
});
