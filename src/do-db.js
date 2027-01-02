// The part of node:sqlite that service.js uses, on top of a Durable Object's own SQLite.
import { SCHEMA } from './schema.js';

export function openDurableDb(sql) {
  sql.exec(SCHEMA);
  const rows = (query, args) => sql.exec(query, ...args).toArray();
  return {
    exec: (query) => { sql.exec(query); },
    prepare: (query) => ({
      get: (...args) => rows(query, args)[0],
      all: (...args) => rows(query, args),
      run: (...args) => { rows(query, args); return { changes: sql.exec('SELECT changes() AS n').one().n }; },
    }),
  };
}
