// A LangGraph checkpointer on bun:sqlite, storing checkpoints in the service
// database (tables lg_checkpoints and lg_writes from migration 2).
//
// Ported from @langchain/langgraph-checkpoint-sqlite 1.1.1, which needs
// better-sqlite3 and so cannot run on Bun. The logic is unchanged; only the
// database API differs. Tables are created by the service migrations, never here.
import {
  BaseCheckpointSaver,
  compareWritesSortKeys,
  copyCheckpoint,
  maxChannelVersion,
  TASKS,
  WRITES_IDX_MAP,
  writesSortKey,
  type ChannelVersions,
  type Checkpoint,
  type CheckpointListOptions,
  type CheckpointMetadata,
  type CheckpointTuple,
  type PendingWrite,
  type SerializerProtocol,
} from '@langchain/langgraph-checkpoint';
import type { RunnableConfig } from '@langchain/core/runnables';
import type { Database } from '../store/database.ts';

interface WriteColumn {
  task_id: string;
  channel: string;
  type: string | null;
  value: string | null;
  task_path: string;
  idx: number;
}

interface CheckpointRow {
  thread_id: string;
  checkpoint_ns: string;
  checkpoint_id: string;
  parent_checkpoint_id: string | null;
  type: string | null;
  checkpoint: Uint8Array | string;
  metadata: Uint8Array | string;
  pending_writes: string;
}

// Pending writes are sorted in JS, not SQL, so their order never depends on a
// collation and always matches live execution.
function sortWriteColumns(columns: WriteColumn[]): WriteColumn[] {
  return columns
    .map((column) => ({ key: writesSortKey(column.task_path ?? '', column.task_id, column.idx ?? 0), column }))
    .sort((a, b) => compareWritesSortKeys(a.key, b.key))
    .map(({ column }) => column);
}

const SELECT_CHECKPOINT = `
  SELECT
    thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id, type, checkpoint, metadata,
    (
      SELECT json_group_array(json_object(
        'task_id', pw.task_id,
        'channel', pw.channel,
        'type', pw.type,
        'value', CAST(pw.value AS TEXT),
        'task_path', pw.task_path,
        'idx', pw.idx
      ))
      FROM lg_writes AS pw
      WHERE pw.thread_id = lg_checkpoints.thread_id
        AND pw.checkpoint_ns = lg_checkpoints.checkpoint_ns
        AND pw.checkpoint_id = lg_checkpoints.checkpoint_id
    ) AS pending_writes
  FROM lg_checkpoints
`;

type Bindable = string | number;

export class BunSqliteSaver extends BaseCheckpointSaver {
  private readonly db: Database;

  constructor(db: Database, serde?: SerializerProtocol) {
    super(serde);
    this.db = db;
  }

  private async toTuple(row: CheckpointRow, config: RunnableConfig): Promise<CheckpointTuple> {
    const pendingWrites = await Promise.all(
      sortWriteColumns(JSON.parse(row.pending_writes) as WriteColumn[]).map(
        async (write) =>
          [write.task_id, write.channel, await this.serde.loadsTyped(write.type ?? 'json', write.value ?? '')] as [
            string,
            string,
            unknown,
          ],
      ),
    );
    const checkpoint = (await this.serde.loadsTyped(row.type ?? 'json', row.checkpoint)) as Checkpoint;
    if (checkpoint.v < 4 && row.parent_checkpoint_id != null) {
      await this.migratePendingSends(checkpoint, row.thread_id, row.parent_checkpoint_id);
    }
    return {
      checkpoint,
      config,
      metadata: (await this.serde.loadsTyped(row.type ?? 'json', row.metadata)) as CheckpointMetadata,
      parentConfig: row.parent_checkpoint_id
        ? {
            configurable: {
              thread_id: row.thread_id,
              checkpoint_ns: row.checkpoint_ns,
              checkpoint_id: row.parent_checkpoint_id,
            },
          }
        : undefined,
      pendingWrites,
    };
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const { thread_id, checkpoint_ns = '', checkpoint_id } = (config.configurable ?? {}) as {
      thread_id?: string;
      checkpoint_ns?: string;
      checkpoint_id?: string;
    };
    const row = checkpoint_id
      ? this.db
          .query<CheckpointRow, Bindable[]>(`${SELECT_CHECKPOINT} WHERE thread_id = ? AND checkpoint_ns = ? AND checkpoint_id = ?`)
          .get(thread_id ?? '', checkpoint_ns, checkpoint_id)
      : this.db
          .query<CheckpointRow, Bindable[]>(
            `${SELECT_CHECKPOINT} WHERE thread_id = ? AND checkpoint_ns = ? ORDER BY checkpoint_id DESC LIMIT 1`,
          )
          .get(thread_id ?? '', checkpoint_ns);
    if (!row) return undefined;
    const finalConfig = checkpoint_id
      ? config
      : { configurable: { thread_id: row.thread_id, checkpoint_ns, checkpoint_id: row.checkpoint_id } };
    if (finalConfig.configurable?.thread_id === undefined || finalConfig.configurable?.checkpoint_id === undefined) {
      throw new Error('Missing thread_id or checkpoint_id');
    }
    return this.toTuple(row, finalConfig);
  }

  async *list(config: RunnableConfig, options?: CheckpointListOptions): AsyncGenerator<CheckpointTuple> {
    const { limit, before, filter } = options ?? {};
    const threadId = config.configurable?.thread_id as string | undefined;
    const checkpointNs = config.configurable?.checkpoint_ns as string | undefined | null;
    const where: string[] = [];
    const args: Bindable[] = [];
    if (threadId) {
      where.push('thread_id = ?');
      args.push(threadId);
    }
    if (checkpointNs !== undefined && checkpointNs !== null) {
      where.push('checkpoint_ns = ?');
      args.push(checkpointNs);
    }
    const beforeId = before?.configurable?.checkpoint_id as string | undefined;
    if (beforeId !== undefined) {
      where.push('checkpoint_id < ?');
      args.push(beforeId);
    }
    for (const [key, value] of Object.entries(filter ?? {})) {
      if (value === undefined) continue;
      where.push('jsonb(CAST(metadata AS TEXT))->? = ?');
      args.push(`$.${key}`, JSON.stringify(value));
    }
    let sql = SELECT_CHECKPOINT;
    if (where.length > 0) sql += ` WHERE ${where.join(' AND ')}`;
    sql += ' ORDER BY checkpoint_id DESC';
    if (limit) sql += ` LIMIT ${Number.parseInt(String(limit), 10)}`;
    const rows = this.db.query<CheckpointRow, Bindable[]>(sql).all(...args);
    for (const row of rows) {
      yield await this.toTuple(row, {
        configurable: { thread_id: row.thread_id, checkpoint_ns: row.checkpoint_ns, checkpoint_id: row.checkpoint_id },
      });
    }
  }

  async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
    _newVersions?: ChannelVersions,
  ): Promise<RunnableConfig> {
    if (!config.configurable) throw new Error('Empty configuration supplied.');
    const threadId = config.configurable.thread_id as string | undefined;
    const checkpointNs = (config.configurable.checkpoint_ns as string | undefined) ?? '';
    const parentId = (config.configurable.checkpoint_id as string | undefined) ?? null;
    if (!threadId) throw new Error('Missing "thread_id" field in passed "config.configurable".');
    const prepared = copyCheckpoint(checkpoint);
    const [[type1, serializedCheckpoint], [type2, serializedMetadata]] = await Promise.all([
      this.serde.dumpsTyped(prepared),
      this.serde.dumpsTyped(metadata),
    ]);
    if (type1 !== type2) throw new Error('Failed to serialize checkpoint and metadata to the same type.');
    this.db
      .query(
        `INSERT OR REPLACE INTO lg_checkpoints
           (thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id, type, checkpoint, metadata)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(threadId, checkpointNs, checkpoint.id, parentId, type1, serializedCheckpoint, serializedMetadata);
    return { configurable: { thread_id: threadId, checkpoint_ns: checkpointNs, checkpoint_id: checkpoint.id } };
  }

  async putWrites(config: RunnableConfig, writes: PendingWrite[], taskId: string, taskPath?: string): Promise<void> {
    if (!config.configurable) throw new Error('Empty configuration supplied.');
    const threadId = config.configurable.thread_id as string | undefined;
    const checkpointNs = (config.configurable.checkpoint_ns as string | undefined) ?? '';
    const checkpointId = config.configurable.checkpoint_id as string | undefined;
    if (!threadId) throw new Error('Missing thread_id field in config.configurable.');
    if (!checkpointId) throw new Error('Missing checkpoint_id field in config.configurable.');
    // Special channels (errors, interrupts) replace; ordinary writes are kept once.
    const conflict = writes.every(([channel]) => channel in WRITES_IDX_MAP) ? 'OR REPLACE' : 'OR IGNORE';
    const rows = await Promise.all(
      writes.map(async ([channel, value], idx) => {
        const [type, serialized] = await this.serde.dumpsTyped(value);
        return [threadId, checkpointNs, checkpointId, taskId, taskPath ?? '', WRITES_IDX_MAP[channel] ?? idx, channel, type, serialized] as const;
      }),
    );
    const insert = this.db.query(
      `INSERT ${conflict} INTO lg_writes
         (thread_id, checkpoint_ns, checkpoint_id, task_id, task_path, idx, channel, type, value)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    this.db.transaction(() => {
      for (const row of rows) insert.run(...row);
    })();
  }

  async deleteThread(threadId: string): Promise<void> {
    this.db.transaction(() => {
      this.db.query('DELETE FROM lg_checkpoints WHERE thread_id = ?').run(threadId);
      this.db.query('DELETE FROM lg_writes WHERE thread_id = ?').run(threadId);
    })();
  }

  // Checkpoints older than format v4 kept pending sends in the parent's writes.
  private async migratePendingSends(checkpoint: Checkpoint, threadId: string, parentCheckpointId: string): Promise<void> {
    const row = this.db
      .query<{ pending_sends: string }, [string, string]>(
        `SELECT json_group_array(json_object('type', ps.type, 'value', CAST(ps.value AS TEXT))) AS pending_sends
         FROM lg_writes AS ps
         WHERE ps.thread_id = ? AND ps.checkpoint_id = ? AND ps.channel = '${TASKS}'
         ORDER BY ps.idx`,
      )
      .get(threadId, parentCheckpointId);
    const sends = JSON.parse(row?.pending_sends ?? '[]') as { type: string; value: string }[];
    const mutable = checkpoint as Checkpoint & { channel_values: Record<string, unknown> };
    mutable.channel_values ??= {};
    mutable.channel_values[TASKS] = await Promise.all(sends.map(({ type, value }) => this.serde.loadsTyped(type, value)));
    mutable.channel_versions[TASKS] =
      Object.keys(checkpoint.channel_versions).length > 0
        ? maxChannelVersion(...Object.values(checkpoint.channel_versions))
        : this.getNextVersion(undefined);
  }
}
