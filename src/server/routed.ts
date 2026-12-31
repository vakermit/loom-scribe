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

const REDACTING = Symbol.for("loom-scribe.redacting");

/**
 * While a request runs inside a private world, the log is told that something happened there, not what: an error's
 * message may quote the story, and the log is a plain file. Set once per process; each app adds its own test.
 */
export function redactLogs(inPrivate: () => boolean): void {
  const holder = console as unknown as Record<symbol, (() => boolean)[] | undefined>;
  const tests = (holder[REDACTING] ??= []);
  tests.push(inPrivate);
  if (tests.length > 1) return;
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    const plain = console[level].bind(console);
    console[level] = (...args: unknown[]) => (tests.some((t) => t()) ? plain(`[loom-scribe] ${level} in a private world, left out of the log`) : plain(...args));
  }
}
