import { httpError } from "./api.js";

export async function createD1Adapter(binding, write) {
  const db = binding.withSession("first-primary");
  const pending = [];
  const revision = write
    ? (await db.prepare("SELECT version FROM forj_revision WHERE id = 1").first()).version
    : null;
  return {
    prepare(sql) {
      const statement = (...params) => db.prepare(sql).bind(...params);

      return {
        get: (...params) => statement(...params).first(),
        async all(...params) { return (await statement(...params).all()).results; },
        run(...params) { pending.push(statement(...params)); },
        async insert(...params) {
          const [, table] = /^\s*INSERT INTO (\w+)\s*\(/i.exec(sql);
          const { id } = await db.prepare(`SELECT COALESCE(MAX(id), 0) + 1 AS id FROM ${table}`).first();
          const insertWithId = sql.replace(/(INSERT INTO \w+\s*\()/i, "$1id, ")
            .replace(/\bVALUES\s*\(/i, "VALUES (?, ");
          pending.push(db.prepare(insertWithId).bind(id, ...params));
          return { lastInsertRowid: id };
        }
      };
    },
    async commit() {
      if (!pending.length) return;
      if (!write) throw new Error("Write attempted outside a mutation");
      // ponytail: one revision serializes writes for this shop. Use per-resource guards if contention grows.
      const guard = db.prepare(`
        UPDATE forj_revision SET version = CASE WHEN version = ? THEN version + 1 ELSE -1 END WHERE id = 1
      `).bind(revision);
      try {
        await db.batch([guard, ...pending]);
        pending.length = 0;
      } catch (error) {
        if (String(error.cause || error).includes("forj_revision_conflict") || String(error).includes("forj_revision_conflict")) {
          throw httpError(409, "Os dados mudaram durante a solicitação. Atualize e tente novamente.");
        }
        throw error;
      }
    }
  };
}
