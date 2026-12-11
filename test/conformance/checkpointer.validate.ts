// LangGraph's checkpointer conformance suite, run against BunSqliteSaver and,
// as a reference, LangGraph's own MemorySaver. Run through
// scripts/checkpointer-conformance.ts, which compares the two (the suite is
// written for Vitest and a few of its assertions do not run under bun:test).
import { MemorySaver } from '@langchain/langgraph';
import { validate } from '@langchain/langgraph-checkpoint-validation';
import { BunSqliteSaver } from '../../src/engine/checkpointer.ts';
import { openDatabase, type Database } from '../../src/store/database.ts';

const which = process.env.VIGIVELA_CONFORMANCE_TARGET ?? 'bun-sqlite';

if (which === 'memory') {
  validate({ checkpointerName: 'Saver', createCheckpointer: () => new MemorySaver() });
} else {
  const open = new Map<BunSqliteSaver, Database>();
  validate<BunSqliteSaver>({
    checkpointerName: 'Saver',
    // A fresh in-memory database per instance keeps instances isolated.
    createCheckpointer: () => {
      const db = openDatabase(':memory:');
      const saver = new BunSqliteSaver(db);
      open.set(saver, db);
      return saver;
    },
    destroyCheckpointer: (saver) => {
      open.get(saver)?.close();
      open.delete(saver);
    },
  });
}
