/**
 * One database handle for the whole app that reads through to the database of the request it is used in: the main
 * database, or a private world's while a request about that world runs. Settings always stay in the main database.
 */
import type { DB } from "./db.ts";

export const MAIN = Symbol("loom-scribe-main-db");

/** The database settings are kept in: always the main one, even while a request runs inside a private world. */
export const homeDb = (db: DB): DB => ((db as unknown as Record<symbol, DB | undefined>)[MAIN] ?? db) as DB;

/** A database handle that reads through to the database of the request it is used in, or the main one outside any. */
export function routedDb(main: DB, current: () => DB | undefined): DB {
  return new Proxy(main, {
    get(_target, prop) {
      if (prop === MAIN) return main;
      const target = current() ?? main;
      const value = Reflect.get(target, prop, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
