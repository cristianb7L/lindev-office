/**
 * Stub local de D1 para pruebas (`node --test`), sobre node:sqlite.
 *
 * ESTE ARCHIVO ES CommonJS (.cjs) A PROPÓSITO: el loader de Node 22 detecta
 * los .ts como ESM y rompe el require del transpilador de las pruebas.
 *
 * Semántica emulada (el subconjunto que usa el repositorio):
 *  - prepare(sql) → .bind(...).run() / .all() / .first(col?)
 *  - batch(statements) — ATÓMICO: BEGIN … COMMIT con ROLLBACK completo en error.
 *  - exec(sql) — múltiples statements, solo para cargar la migración.
 *
 * El DDL proviene SIEMPRE de `migrations/*.sql` (misma fuente que en
 * Cloudflare): nunca hay un esquema duplicado en las pruebas.
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const path = require("node:path");

const MIGRATIONS_DIR = path.join(__dirname, "..", "migrations");

function readMigrationSql() {
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort();
  return files.map((file) => fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8")).join("\n");
}

class LocalD1Database {
  constructor(db) {
    this.db = db;
  }

  /** Base de datos EFÍMERA en memoria con todas las migraciones aplicadas. */
  static fromMigrations() {
    const db = new DatabaseSync(":memory:");
    db.exec(readMigrationSql());
    return new LocalD1Database(db);
  }

  /** Solo diagnóstico en pruebas: ejecuta SQL crudo. */
  exec(sql) {
    this.db.exec(sql);
  }

  normalize(value) {
    if (value === null || value === undefined) return null;
    if (typeof value === "string" || typeof value === "number" || typeof value === "bigint") return value;
    throw new TypeError(`valor no persistible en SQLite: tipo ${typeof value}`);
  }

  prepare(sql) {
    const normalize = (value) => this.normalize(value);
    return {
      bind: (...values) => {
        const params = values.map(normalize);
        return {
          run: () => {
            const stmt = this.db.prepare(sql);
            const info = stmt.run(...params);
            return {
              success: true,
              meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0) },
            };
          },
          all: () => {
            const stmt = this.db.prepare(sql);
            return { results: stmt.all(...params) };
          },
          first: (col) => {
            const stmt = this.db.prepare(sql);
            const row = stmt.get(...params) ?? null;
            if (row === null || col === undefined) return row;
            return row[col];
          },
        };
      },
      run: () => {
        const stmt = this.db.prepare(sql);
        const info = stmt.run();
        return {
          success: true,
          meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0) },
        };
      },
      all: () => {
        const stmt = this.db.prepare(sql);
        return { results: stmt.all() };
      },
      first: () => null,
    };
  }

  /** Transacción real de batería: BEGIN/COMMIT con ROLLBACK completo en error. */
  async batch(statements) {
    const results = [];
    this.db.exec("BEGIN");
    try {
      for (const statement of statements) results.push(statement.run());
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    return results;
  }
}

module.exports = { LocalD1Database };
