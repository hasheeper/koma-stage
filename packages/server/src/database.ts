import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'

export function canonical(value: unknown): string {
  function encode(v: unknown): string {
    if (Array.isArray(v)) return '[' + Array.from(v, encode).join(',') + ']'
    if (v && typeof v === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(v))) {
      const record = v as Record<string, unknown>
      return (
        '{' +
        Object.keys(record)
          .sort()
          .map((k) => JSON.stringify(k) + ':' + encode(record[k]))
          .join(',') +
        '}'
      )
    }
    if (
      v === null ||
      typeof v === 'boolean' ||
      typeof v === 'string' ||
      (typeof v === 'number' && Number.isFinite(v))
    )
      return JSON.stringify(v)
    throw TypeError('检查点必须是有限 JSON 值')
  }
  return encode(value)
}
export const hash = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex')
export function transaction<T>(
  db: DatabaseSync,
  work: () => T extends PromiseLike<unknown> ? never : T,
): T {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = work()
    if (result && typeof (result as { then?: unknown }).then === 'function')
      throw TypeError('账本事务只接受同步回调')
    db.exec('COMMIT')
    return result
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK')
    throw error
  }
}
export function branchName(opening: number, branch: number) {
  return `开局 ${opening}` + (branch ? ` - 分支 ${branch}` : '')
}

function numberSavedBranches(db: DatabaseSync) {
  const sessions = db.prepare('SELECT DISTINCT sessionId FROM branches WHERE openingNumber=0').all()
  if (!sessions.length) return
  const branches = db.prepare('SELECT id FROM branches WHERE sessionId=? ORDER BY rowid')
  const creations = db.prepare(`SELECT e.branchId AS source, json_extract(first.data,'$.action') AS action
    FROM executions e JOIN execution_events first ON first.executionId=e.id AND first.seq=1
    JOIN execution_events done ON done.executionId=e.id AND done.kind='done'
    JOIN checkpoints c ON c.id=json_extract(first.data,'$.expectedCheckpointId')
    WHERE e.sessionId=? AND e.status='done' AND (
      json_extract(first.data,'$.action') IN ('fork','resetRun') OR
      (json_extract(first.data,'$.action')='newObservation' AND json_extract(e.receipt,'$.checkpointId')=c.runStart)
    ) ORDER BY done.rowid`)
  const update = db.prepare('UPDATE branches SET openingNumber=?,branchNumber=?,name=? WHERE id=?')
  transaction(db,()=>{
    for (const {sessionId} of sessions) {
      const rows = branches.all(sessionId)
      const events = creations.all(sessionId)
      // Creation commits and branch rows share the same insertion order, including old resets that reused one checkpoint.
      const recorded = events.length===rows.length-1 && events.every((event,i)=>rows.slice(0,i+1).some(row=>row.id===event.source))
      const openings = new Map<unknown,number>()
      const lastBranch = new Map<number,number>()
      let latestOpening=0
      for (const [index,row] of rows.entries()) {
        const creation = recorded ? events[index-1] : undefined
        const opening = index===0 || creation?.action==='newObservation' ? ++latestOpening : openings.get(creation?.source) ?? 1
        const branch = (lastBranch.get(opening) ?? -1)+1
        openings.set(row.id,opening)
        lastBranch.set(opening,branch)
        update.run(opening,branch,branchName(opening,branch),row.id)
      }
    }
  })
}

export function database(path: string) {
  const db = new DatabaseSync(path)
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY, app TEXT NOT NULL, release TEXT NOT NULL, branchId TEXT REFERENCES branches(id) DEFERRABLE INITIALLY DEFERRED,
      mountId TEXT NOT NULL, mountEpoch INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS checkpoints (
      id TEXT PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES sessions(id), parent TEXT REFERENCES checkpoints(id),
      runStart TEXT NOT NULL REFERENCES checkpoints(id), stateJson TEXT NOT NULL,stateHash TEXT NOT NULL, label TEXT NOT NULL,stateVersion INTEGER NOT NULL DEFAULT 1);
    CREATE TRIGGER IF NOT EXISTS immutable_checkpoint BEFORE UPDATE ON checkpoints BEGIN SELECT RAISE(ABORT,'immutable checkpoint'); END;
    CREATE TABLE IF NOT EXISTS branches (
      id TEXT PRIMARY KEY, sessionId TEXT NOT NULL REFERENCES sessions(id), name TEXT NOT NULL, head TEXT NOT NULL REFERENCES checkpoints(id),
      openingNumber INTEGER NOT NULL DEFAULT 0, branchNumber INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS floors (
      id TEXT PRIMARY KEY, branchId TEXT NOT NULL REFERENCES branches(id), checkpointId TEXT NOT NULL UNIQUE REFERENCES checkpoints(id),
      action TEXT NOT NULL,input TEXT NOT NULL,presentation TEXT NOT NULL,executionId TEXT NOT NULL UNIQUE REFERENCES executions(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TABLE IF NOT EXISTS episodes (
      episodeId TEXT PRIMARY KEY NOT NULL, sourceEpisodeId TEXT NOT NULL CHECK(length(trim(sourceEpisodeId))>0),
      checkpointId TEXT NOT NULL REFERENCES checkpoints(id), zoneId TEXT NOT NULL,
      gmFloorId TEXT NOT NULL REFERENCES floors(id), startFloorId TEXT NOT NULL REFERENCES floors(id),
      endFloorId TEXT NOT NULL REFERENCES floors(id), startTurn INTEGER NOT NULL CHECK(startTurn>=1),
      endTurn INTEGER NOT NULL CHECK(endTurn>=startTurn), title TEXT NOT NULL CHECK(length(trim(title))>0),
      summary TEXT NOT NULL CHECK(length(trim(summary))>0), digest TEXT NOT NULL CHECK(length(trim(digest)) BETWEEN 1 AND 25),
      quote TEXT NOT NULL CHECK(length(trim(quote))>0),
      UNIQUE(checkpointId,startTurn), UNIQUE(checkpointId,sourceEpisodeId)) STRICT;
    CREATE TABLE IF NOT EXISTS episode_mutations (
      checkpointId TEXT NOT NULL REFERENCES checkpoints(id), ordinal INTEGER NOT NULL CHECK(ordinal>=1),
      source TEXT NOT NULL CHECK(source IN ('episode','scene','season','action','run')),
      sourceId TEXT NOT NULL CHECK(length(sourceId)>0), path TEXT NOT NULL CHECK(path GLOB '/?*'),
      op TEXT NOT NULL CHECK(op IN ('add','update','remove','touch')),
      payload TEXT NOT NULL CHECK(json_valid(payload) AND json_type(payload)='object'
        AND (op NOT IN ('remove','update') OR json_type(payload,'$.before') IS NOT NULL)
        AND (op NOT IN ('add','update') OR json_type(payload,'$.after') IS NOT NULL)
        AND (op!='touch' OR json_type(payload,'$.value') IS NOT NULL)),
      PRIMARY KEY(checkpointId,ordinal)) STRICT;
    CREATE INDEX IF NOT EXISTS mutation_paths ON episode_mutations(path,checkpointId);
    CREATE INDEX IF NOT EXISTS mutation_sources ON episode_mutations(source,sourceId);
    CREATE TRIGGER IF NOT EXISTS require_episode_source BEFORE INSERT ON episode_mutations
      WHEN NEW.source='episode' AND NOT EXISTS (
        SELECT 1 FROM episodes WHERE episodeId=NEW.sourceId AND checkpointId=NEW.checkpointId
      ) BEGIN SELECT RAISE(ABORT,'分幕与变更检查点不一致'); END;
    CREATE TABLE IF NOT EXISTS executions (
      id TEXT PRIMARY KEY,sessionId TEXT NOT NULL REFERENCES sessions(id),branchId TEXT NOT NULL REFERENCES branches(id),
      clientRequestId TEXT NOT NULL,fingerprint TEXT NOT NULL,receipt TEXT NOT NULL,UNIQUE(sessionId,branchId,clientRequestId));
    CREATE TABLE IF NOT EXISTS branch_public_reads (
      branchId TEXT NOT NULL REFERENCES branches(id),executionId TEXT NOT NULL REFERENCES executions(id),
      PRIMARY KEY(branchId,executionId));
    CREATE TABLE IF NOT EXISTS execution_recovery (
      executionId TEXT PRIMARY KEY REFERENCES executions(id), attempt INTEGER NOT NULL,
      progress TEXT NOT NULL CHECK(json_valid(progress))) STRICT;
    CREATE TABLE IF NOT EXISTS gm_turns (
      checkpointId TEXT PRIMARY KEY REFERENCES checkpoints(id), turn TEXT NOT NULL CHECK(json_valid(turn))) STRICT;
    CREATE TABLE IF NOT EXISTS gm_joins (
      checkpointId TEXT PRIMARY KEY REFERENCES checkpoints(id), executionId TEXT NOT NULL REFERENCES executions(id)) STRICT;
    CREATE TABLE IF NOT EXISTS gm_anchors (
      checkpointId TEXT NOT NULL REFERENCES checkpoints(id), version INTEGER NOT NULL,
      baseline TEXT NOT NULL, refs TEXT NOT NULL CHECK(json_valid(refs)), reason TEXT NOT NULL,
      PRIMARY KEY(checkpointId,version)) STRICT;
    CREATE TABLE IF NOT EXISTS gm_compactions (
      id TEXT PRIMARY KEY, checkpointId TEXT NOT NULL REFERENCES checkpoints(id),
      report TEXT NOT NULL CHECK(json_valid(report))) STRICT;
    CREATE INDEX IF NOT EXISTS gm_compaction_points ON gm_compactions(checkpointId);
    CREATE TABLE IF NOT EXISTS summaries (
      coveredThroughCheckpointId TEXT NOT NULL REFERENCES checkpoints(id),perspectiveScope TEXT NOT NULL,
      summaryVersion INTEGER NOT NULL,content TEXT NOT NULL,PRIMARY KEY(coveredThroughCheckpointId,perspectiveScope,summaryVersion));`)
  if (!db.prepare("PRAGMA table_info(executions)").all().some(column=>column.name==='evidence'))
    db.exec('ALTER TABLE executions ADD COLUMN evidence TEXT')
  if (!db.prepare('PRAGMA table_info(executions)').all().some(column=>column.name==='status'))
    db.exec("ALTER TABLE executions ADD COLUMN status TEXT NOT NULL DEFAULT 'done'")
  db.exec(`CREATE TABLE IF NOT EXISTS execution_events (
    executionId TEXT NOT NULL REFERENCES executions(id), seq INTEGER NOT NULL, at INTEGER NOT NULL,
    mountId TEXT NOT NULL, mountEpoch INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY(executionId,seq));`)
  const branchColumns = db.prepare('PRAGMA table_info(branches)').all()
  if (!branchColumns.some(column=>column.name==='openingNumber'))
    db.exec('ALTER TABLE branches ADD COLUMN openingNumber INTEGER NOT NULL DEFAULT 0')
  if (!branchColumns.some(column=>column.name==='branchNumber'))
    db.exec('ALTER TABLE branches ADD COLUMN branchNumber INTEGER NOT NULL DEFAULT 0')
  transaction(db, () => {
    const additions = {
      sessions: ['name TEXT', 'lastPlayed INTEGER', 'archivedAt INTEGER', 'saveLine TEXT'],
      branches: ['sourceBranchId TEXT', 'sourceCheckpointId TEXT', 'updatedAt INTEGER', 'archivedAt INTEGER'],
    }
    for (const [table, definitions] of Object.entries(additions)) {
      const columns = db.prepare('PRAGMA table_info('+table+')').all().map(row=>row.name)
      for (const definition of definitions) {
        if (!columns.includes(definition.split(' ')[0])) db.exec('ALTER TABLE '+table+' ADD COLUMN '+definition)
      }
    }
    db.exec(`CREATE TABLE IF NOT EXISTS save_slots (
      sessionId TEXT NOT NULL REFERENCES sessions(id), id TEXT NOT NULL,
      branchId TEXT NOT NULL REFERENCES branches(id), checkpointId TEXT NOT NULL REFERENCES checkpoints(id),
      savedAt INTEGER NOT NULL, version TEXT NOT NULL, note TEXT NOT NULL DEFAULT '',
      PRIMARY KEY(sessionId,id));
      CREATE INDEX IF NOT EXISTS branches_session ON branches(sessionId,archivedAt);
      UPDATE branches SET updatedAt=(SELECT max(at) FROM execution_events v JOIN executions e
        ON e.id=v.executionId WHERE e.branchId=branches.id AND v.kind='done') WHERE updatedAt IS NULL;
      UPDATE sessions SET lastPlayed=(SELECT max(updatedAt) FROM branches b WHERE b.sessionId=sessions.id)
        WHERE lastPlayed IS NULL;`)
  })
  numberSavedBranches(db)
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS branch_position ON branches(sessionId,openingNumber,branchNumber)')
  return db
}
