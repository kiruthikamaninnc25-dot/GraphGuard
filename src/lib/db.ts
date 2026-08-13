/**
 * Database layer.
 *
 * Owns the single Neo4j driver instance used to talk to CognoDB over Bolt,
 * classifies driver failures into a small set of application errors, and
 * converts Bolt values (Node, Relationship, Path, temporals) into plain JSON
 * that can cross the network to the browser.
 *
 * Everything above this file speaks in plain objects and never sees the driver.
 */

import neo4j, {
  Driver,
  Node as BoltNode,
  Relationship as BoltRelationship,
  Path as BoltPath,
  isNode,
  isRelationship,
  isPath,
  isDate,
  isDateTime,
  isLocalDateTime,
  isTime,
  isLocalTime,
  isDuration,
  isPoint,
} from 'neo4j-driver';

/* -------------------------------------------------------------------------- */
/* Errors                                                                     */
/* -------------------------------------------------------------------------- */

export type DbErrorKind =
  | 'not-configured'
  | 'unreachable'
  | 'unauthorized'
  | 'query-failed';

/**
 * A single error type the whole app can reason about. `kind` drives the HTTP
 * status and the message the UI shows; `hint` is the actionable next step.
 */
export class DbError extends Error {
  readonly kind: DbErrorKind;
  readonly hint: string;
  readonly cause?: unknown;

  constructor(kind: DbErrorKind, message: string, hint: string, cause?: unknown) {
    super(message);
    this.name = 'DbError';
    this.kind = kind;
    this.hint = hint;
    this.cause = cause;
  }

  get status(): number {
    switch (this.kind) {
      case 'not-configured':
        return 500;
      case 'unauthorized':
        return 401;
      case 'unreachable':
        return 503;
      default:
        return 500;
    }
  }
}

/** Map a raw driver rejection onto a DbError. */
function classify(err: unknown): DbError {
  if (err instanceof DbError) return err;

  const e = err as { code?: string; message?: string; name?: string };
  const code = e?.code ?? '';
  const message = e?.message ?? String(err);

  if (code.includes('Security.Unauthorized') || code.includes('Security.AuthenticationRateLimit')) {
    return new DbError(
      'unauthorized',
      'CognoDB rejected the credentials.',
      'Check COGNODB_USER and COGNODB_PASSWORD in your .env.local against the CognoDB console.',
      err,
    );
  }

  if (
    code.includes('ServiceUnavailable') ||
    code.includes('SessionExpired') ||
    e?.name === 'Neo4jError' && /routing|connection|ECONNREFUSED|ETIMEDOUT|ENOTFOUND/i.test(message) ||
    /ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|timed out/i.test(message)
  ) {
    return new DbError(
      'unreachable',
      'Could not reach the CognoDB instance.',
      'Confirm the instance is running in the CognoDB console and that COGNODB_URI is correct.',
      err,
    );
  }

  return new DbError('query-failed', message || 'The query failed.', 'See the server logs for the full Cypher error.', err);
}

/* -------------------------------------------------------------------------- */
/* Configuration                                                              */
/* -------------------------------------------------------------------------- */

export interface DbConfig {
  uri: string;
  user: string;
  password: string;
  database?: string;
  healthTimeoutMs: number;
}

/**
 * Read connection details from the environment. Throws a `not-configured`
 * DbError (rather than crashing the process) so the UI can render a setup
 * screen instead of a stack trace.
 */
export function readConfig(): DbConfig {
  const uri = process.env.COGNODB_URI?.trim();
  const user = process.env.COGNODB_USER?.trim() || 'cognodb';
  const password = process.env.COGNODB_PASSWORD;
  const database = process.env.COGNODB_DATABASE?.trim() || undefined;
  const healthTimeoutMs = Number(process.env.COGNODB_HEALTHCHECK_TIMEOUT_MS ?? 4000);

  const missing: string[] = [];
  if (!uri) missing.push('COGNODB_URI');
  if (!password) missing.push('COGNODB_PASSWORD');

  if (missing.length > 0) {
    throw new DbError(
      'not-configured',
      `Missing environment ${missing.length === 1 ? 'variable' : 'variables'}: ${missing.join(', ')}.`,
      'Copy .env.example to .env.local and paste the connection details from the CognoDB console.',
    );
  }

  return {
    uri: uri!,
    user,
    password: password!,
    database,
    healthTimeoutMs: Number.isFinite(healthTimeoutMs) ? healthTimeoutMs : 4000,
  };
}

/* -------------------------------------------------------------------------- */
/* Driver singleton                                                           */
/* -------------------------------------------------------------------------- */

/**
 * The driver is a connection *pool*, not a connection — it is expensive to
 * create and safe to share. In dev, Next.js hot-reloads module scope, so the
 * instance is parked on globalThis to avoid leaking a pool per reload (the
 * free c0 tier allows only 200 connections).
 */
const globalForDriver = globalThis as unknown as { __graphguardDriver?: Driver };

export function getDriver(): Driver {
  if (globalForDriver.__graphguardDriver) return globalForDriver.__graphguardDriver;

  const cfg = readConfig();

  const driver = neo4j.driver(cfg.uri, neo4j.auth.basic(cfg.user, cfg.password), {
    // Return JS numbers instead of neo4j Integer objects. Our values are all
    // well inside Number.MAX_SAFE_INTEGER (counts, amounts, timestamps).
    disableLosslessIntegers: true,
    // Keep the pool small — the free tier is a 0.5 vCPU / 256 MB instance.
    maxConnectionPoolSize: 20,
    connectionAcquisitionTimeout: 10_000,
    connectionTimeout: 10_000,
    maxTransactionRetryTime: 8_000,
    userAgent: 'GraphGuard/1.0',
  });

  globalForDriver.__graphguardDriver = driver;
  return driver;
}

export async function closeDriver(): Promise<void> {
  if (globalForDriver.__graphguardDriver) {
    await globalForDriver.__graphguardDriver.close();
    globalForDriver.__graphguardDriver = undefined;
  }
}

/* -------------------------------------------------------------------------- */
/* Value conversion                                                           */
/* -------------------------------------------------------------------------- */

export interface GraphNode {
  id: string;
  labels: string[];
  properties: Record<string, unknown>;
}

export interface GraphRelationship {
  id: string;
  type: string;
  start: string;
  end: string;
  properties: Record<string, unknown>;
}

export interface GraphPath {
  nodes: GraphNode[];
  relationships: GraphRelationship[];
  length: number;
}

/**
 * Recursively turn a Bolt value into something `JSON.stringify` handles.
 * Bolt Nodes/Relationships/Paths and temporal types are not plain objects, so
 * they must be unwrapped before a Server Component or route handler ships them.
 */
export function toPlain(value: unknown): unknown {
  if (value === null || value === undefined) return null;

  if (neo4j.isInt(value)) return value.toNumber();

  if (isNode(value)) {
    const n = value as BoltNode;
    return {
      id: String(n.elementId),
      labels: [...n.labels],
      properties: toPlain(n.properties) as Record<string, unknown>,
    } satisfies GraphNode;
  }

  if (isRelationship(value)) {
    const r = value as BoltRelationship;
    return {
      id: String(r.elementId),
      type: r.type,
      start: String(r.startNodeElementId),
      end: String(r.endNodeElementId),
      properties: toPlain(r.properties) as Record<string, unknown>,
    } satisfies GraphRelationship;
  }

  if (isPath(value)) {
    const p = value as BoltPath;
    const nodes: GraphNode[] = [toPlain(p.start) as GraphNode];
    const relationships: GraphRelationship[] = [];
    for (const segment of p.segments) {
      relationships.push(toPlain(segment.relationship) as GraphRelationship);
      nodes.push(toPlain(segment.end) as GraphNode);
    }
    return { nodes, relationships, length: p.length } satisfies GraphPath;
  }

  if (isDate(value) || isDateTime(value) || isLocalDateTime(value) || isTime(value) || isLocalTime(value)) {
    return value.toString();
  }
  if (isDuration(value)) return value.toString();
  if (isPoint(value)) return { x: value.x, y: value.y, srid: toPlain(value.srid) };

  if (Array.isArray(value)) return value.map(toPlain);

  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = toPlain(v);
    }
    return out;
  }

  return value;
}

/* -------------------------------------------------------------------------- */
/* Query execution                                                            */
/* -------------------------------------------------------------------------- */

export type Params = Record<string, unknown>;

/**
 * Run a read query and return the rows as plain objects.
 *
 * `cypher` is always a static string constant and every runtime value arrives
 * through `params` — the driver sends parameters separately from the query
 * text, so no Cypher is ever built by string concatenation.
 */
export async function read<T = Record<string, unknown>>(cypher: string, params: Params = {}): Promise<T[]> {
  const cfg = readConfig();
  const session = getDriver().session({
    database: cfg.database,
    defaultAccessMode: neo4j.session.READ,
  });

  try {
    const result = await session.executeRead((tx) => tx.run(cypher, params));
    return result.records.map((record) => toPlain(record.toObject()) as T);
  } catch (err) {
    console.error('[db.read] query failed:', (err as Error)?.message);
    throw classify(err);
  } finally {
    await session.close();
  }
}

/** Run a read query expected to return exactly one row (or none). */
export async function readOne<T = Record<string, unknown>>(cypher: string, params: Params = {}): Promise<T | null> {
  const rows = await read<T>(cypher, params);
  return rows.length > 0 ? rows[0] : null;
}

/** Run a write query. Used only by the seed script and schema setup. */
export async function write<T = Record<string, unknown>>(cypher: string, params: Params = {}): Promise<T[]> {
  const cfg = readConfig();
  const session = getDriver().session({
    database: cfg.database,
    defaultAccessMode: neo4j.session.WRITE,
  });

  try {
    const result = await session.executeWrite((tx) => tx.run(cypher, params));
    return result.records.map((record) => toPlain(record.toObject()) as T);
  } catch (err) {
    console.error('[db.write] query failed:', (err as Error)?.message);
    throw classify(err);
  } finally {
    await session.close();
  }
}

/* -------------------------------------------------------------------------- */
/* Health                                                                     */
/* -------------------------------------------------------------------------- */

export interface HealthResult {
  ok: boolean;
  latencyMs?: number;
  kind?: DbErrorKind;
  message?: string;
  hint?: string;
}

/**
 * Cheap liveness probe with an explicit timeout so a hung network call cannot
 * make the whole page hang. Used by the layout to render the connection banner.
 */
export async function checkHealth(): Promise<HealthResult> {
  const started = Date.now();
  try {
    const cfg = readConfig();
    const probe = read('RETURN 1 AS ok');
    const timeout = new Promise<never>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new DbError(
              'unreachable',
              `CognoDB did not respond within ${cfg.healthTimeoutMs}ms.`,
              'The free c0 instance may be cold-starting — retry in a few seconds.',
            ),
          ),
        cfg.healthTimeoutMs,
      ),
    );

    await Promise.race([probe, timeout]);
    return { ok: true, latencyMs: Date.now() - started };
  } catch (err) {
    const e = classify(err);
    return { ok: false, kind: e.kind, message: e.message, hint: e.hint };
  }
}
