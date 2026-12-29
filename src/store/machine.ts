// Storage for what is true of the machine: the executor new projects get by
// default, the directories the wall shows besides the system's, the program
// that tells the owner of a waiting order, the port of the page and the language the owner wants to be spoken to in. Every
// change is a new row with who made it and when; the latest row is in force and a row is never updated or
// removed. Each row carries every part, so a change of one part keeps the
// others as they were.
import type { Database } from './database.ts';
import type { ChoiceSettings } from './executors.ts';

export const MACHINE_PARTS = ['default_executor', 'wall_directories', 'notify_program', 'dashboard_port', 'language'] as const;
export type MachinePart = (typeof MACHINE_PARTS)[number];

export interface MachineSettingsRow {
  settingId: string;
  // The default executor's name, with the settings the owner agreed to; both null when there is none.
  executor: string | null;
  settings: ChoiceSettings | null;
  // The directories the wall shows besides the system's, absolute; null when none were set.
  wallRead: string[] | null;
  // The name of the program that tells the owner of a waiting order (`vigivela-notify-<name>`); null when none is named.
  notify: string | null;
  // The port of the page (src/service/dashboard.ts); 0 when it is turned off, null for the default one.
  dashboard: number | null;
  // By its tag (zh-TW); null where the owner said none.
  language: string | null;
  // The parts this row changed (the others were kept from the row before).
  changed: MachinePart[];
  changedBy: string;
  changedAt: string;
  // The try-out whose answer saved this row's default executor; null for a row no try-out answered ("set, not tried").
  tryoutId: string | null;
}

interface RawSetting {
  setting_id: string;
  executor: string | null;
  settings: string | null;
  wall_read: string | null;
  notify: string | null;
  dashboard_port: number | null;
  language: string | null;
  changed: string;
  changed_by: string;
  changed_at: string;
  tryout_id: string | null;
}

const COLUMNS = 'setting_id, executor, settings, wall_read, changed, changed_by, changed_at, tryout_id, notify, dashboard_port, language';

function toRow(raw: RawSetting): MachineSettingsRow {
  return {
    settingId: raw.setting_id,
    executor: raw.executor,
    settings: raw.settings === null ? null : (JSON.parse(raw.settings) as ChoiceSettings),
    wallRead: raw.wall_read === null ? null : (JSON.parse(raw.wall_read) as string[]),
    notify: raw.notify,
    dashboard: raw.dashboard_port,
    language: raw.language,
    changed: JSON.parse(raw.changed) as MachinePart[],
    changedBy: raw.changed_by,
    changedAt: raw.changed_at,
    tryoutId: raw.tryout_id,
  };
}

// The settings in force: the latest row. Undefined on a machine nobody set up.
export function latestMachineSettings(db: Database): MachineSettingsRow | undefined {
  const raw = db.query<RawSetting, []>(`SELECT ${COLUMNS} FROM machine_settings ORDER BY rowid DESC LIMIT 1`).get();
  return raw ? toRow(raw) : undefined;
}

// The row that last changed a part: who set it as it stands, and when.
export function lastChangeOf(db: Database, part: MachinePart): MachineSettingsRow | undefined {
  const raw = db
    .query<RawSetting, [string]>(`SELECT ${COLUMNS} FROM machine_settings WHERE EXISTS (SELECT 1 FROM json_each(changed) WHERE value = ?) ORDER BY rowid DESC LIMIT 1`)
    .get(part);
  return raw ? toRow(raw) : undefined;
}

export function listMachineSettings(db: Database): MachineSettingsRow[] {
  return db.query<RawSetting, []>(`SELECT ${COLUMNS} FROM machine_settings ORDER BY rowid`).all().map(toRow);
}

export function insertMachineSettings(db: Database, row: MachineSettingsRow): void {
  db.query(`INSERT INTO machine_settings (${COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    row.settingId,
    row.executor,
    row.settings === null ? null : JSON.stringify(row.settings),
    row.wallRead === null ? null : JSON.stringify(row.wallRead),
    JSON.stringify(row.changed),
    row.changedBy,
    row.changedAt,
    row.tryoutId,
    row.notify,
    row.dashboard,
    row.language,
  );
}
