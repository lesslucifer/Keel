// The app's record (src/main/history/record.ts) written by hand, as a restored file or an older app would leave
// it: the record is made (its schema) through the app's own open, then `sql` runs on a connection of its own.
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { recordAt, RECORD_FILE } from '../../src/main/history/record.ts';

export function handRecord(folder: string, sql: string, ...args: Array<string | number | null>): void {
  recordAt(folder);
  const db = new DatabaseSync(path.join(folder, RECORD_FILE));
  try {
    db.prepare(sql).run(...args);
  } finally {
    db.close();
  }
}
