'use client';

/**
 * Persistent connection indicator.
 *
 * The free c0 instance can cold-start, so a failed probe is not necessarily
 * fatal — the banner keeps retrying with a backoff and recovers on its own
 * once the instance answers. Nothing else in the UI has to know about this.
 */

import { useCallback, useEffect, useRef, useState } from 'react';

interface Health {
  ok: boolean;
  latencyMs?: number;
  kind?: string;
  message?: string;
  hint?: string;
}

type Phase = 'checking' | 'ok' | 'down';

const HEALTHY_INTERVAL = 60_000;
const RETRY_BASE = 5_000;
const RETRY_MAX = 30_000;

export default function ConnectionBanner() {
  const [phase, setPhase] = useState<Phase>('checking');
  const [health, setHealth] = useState<Health | null>(null);
  const failures = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const probe = useCallback(async () => {
    try {
      const response = await fetch('/api/health', { cache: 'no-store' });
      const body: Health = await response.json();
      setHealth(body);
      if (body.ok) {
        failures.current = 0;
        setPhase('ok');
      } else {
        failures.current += 1;
        setPhase('down');
      }
    } catch {
      failures.current += 1;
      setHealth({
        ok: false,
        message: 'The application server did not respond.',
        hint: 'Check that the Next.js server is still running.',
      });
      setPhase('down');
    }
  }, []);

  useEffect(() => {
    let cancelled = false;

    const schedule = () => {
      if (cancelled) return;
      const delay =
        failures.current === 0
          ? HEALTHY_INTERVAL
          : Math.min(RETRY_MAX, RETRY_BASE * 2 ** (failures.current - 1));
      timer.current = setTimeout(run, delay);
    };

    const run = async () => {
      await probe();
      schedule();
    };

    run();

    return () => {
      cancelled = true;
      if (timer.current) clearTimeout(timer.current);
    };
  }, [probe]);

  if (phase === 'checking') {
    return (
      <div className="conn is-checking">
        <span className="dot pulse" />
        Connecting to CognoDB…
      </div>
    );
  }

  if (phase === 'ok') {
    return (
      <div className="conn is-ok">
        <span className="dot ok" />
        Connected to CognoDB
        {typeof health?.latencyMs === 'number' ? (
          <span className="conn-hint">· round trip {health.latencyMs} ms</span>
        ) : null}
      </div>
    );
  }

  return (
    <div className="conn is-down" role="status">
      <span className="dot down" />
      <strong>{health?.message ?? 'CognoDB is unreachable.'}</strong>
      <span className="conn-hint">{health?.hint}</span>
      <button
        type="button"
        className="btn"
        style={{ marginLeft: 'auto', padding: '4px 10px', fontSize: 12 }}
        onClick={() => {
          setPhase('checking');
          failures.current = 0;
          probe();
        }}
      >
        Retry now
      </button>
    </div>
  );
}
