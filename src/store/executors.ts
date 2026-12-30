// Storage for the executor a project's owner chose.
import type { Budget } from '../core/contracts.ts';
import type { ProjectId } from '../core/ids.ts';
import type { Database } from './database.ts';

// What the owner agreed to with a choice. Absent for "none".
export interface ChoiceSettings {
  model: string | null;
  // The model for what settles the work (the planning); not there or null where the owner named none.
  planningModel?: string | null;
  // The owner lets a lighter model do clear work; not there where they did not say so.
  lighterWork?: true;
  // The same for a stronger model and large work.
  strongerWork?: true;
  billingSource: string;
  // Where the key is kept, for an executor the service calls with a key.
  credential?: string;
  budget: Budget;
  // False where the owner named no number of attempts: `budget` then holds the usual one, and the number that holds follows
  // from the accepted rules. Absent: named, as every choice on record was.
  attemptsNamed?: false;
  callTimeoutSeconds: number;
}

export interface ExecutorChoiceRow {
  choiceId: string;
  projectId: string;
  // The executor's name, or "none": the owner took the executor away.
  executor: string;
  settings: ChoiceSettings | null;
  chosenBy: string;
  chosenAt: string;
}

interface RawChoice {
  choice_id: string;
  project_id: string;
  executor: string;
  settings: string;
  chosen_by: string;
  chosen_at: string;
}

// The choice in force for a project: the latest one its owner made.
export function latestExecutorChoice(db: Database, projectId: ProjectId | string): ExecutorChoiceRow | undefined {
  const row = db
    .query<RawChoice, [string]>('SELECT choice_id, project_id, executor, settings, chosen_by, chosen_at FROM project_executor_choices WHERE project_id = ? ORDER BY rowid DESC LIMIT 1')
    .get(projectId);
  if (!row) return undefined;
  return {
    choiceId: row.choice_id,
    projectId: row.project_id,
    executor: row.executor,
    settings: JSON.parse(row.settings) as ChoiceSettings | null,
    chosenBy: row.chosen_by,
    chosenAt: row.chosen_at,
  };
}

export function insertExecutorChoice(db: Database, choice: ExecutorChoiceRow): void {
  db.query('INSERT INTO project_executor_choices (choice_id, project_id, executor, settings, chosen_by, chosen_at) VALUES (?, ?, ?, ?, ?, ?)').run(
    choice.choiceId,
    choice.projectId,
    choice.executor,
    JSON.stringify(choice.settings),
    choice.chosenBy,
    choice.chosenAt,
  );
}

// What a project's own choice is, with the project's root: every project whose latest choice is an executor (not "none").
export interface ProjectChoiceRow extends ExecutorChoiceRow {
  root: string;
}

export function latestChoicesOfProjects(db: Database): ProjectChoiceRow[] {
  const rows = db
    .query<RawChoice & { root: string }, []>(
      `SELECT c.choice_id, c.project_id, c.executor, c.settings, c.chosen_by, c.chosen_at, p.root
         FROM project_executor_choices c JOIN projects p ON p.project_id = c.project_id
        WHERE c.rowid = (SELECT max(rowid) FROM project_executor_choices WHERE project_id = c.project_id) AND c.executor <> 'none'
        ORDER BY p.root`,
    )
    .all();
  return rows.map((row) => ({
    choiceId: row.choice_id,
    projectId: row.project_id,
    executor: row.executor,
    settings: JSON.parse(row.settings) as ChoiceSettings | null,
    chosenBy: row.chosen_by,
    chosenAt: row.chosen_at,
    root: row.root,
  }));
}
