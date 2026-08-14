'use client';

/**
 * A dependency-free force-directed graph.
 *
 * There is no charting library here on purpose: the visualisation needs only
 * three forces (repulsion, edge springs, gravity), and hand-rolling them keeps
 * the bundle small, avoids a CDN request, and makes the layout easy to reason
 * about when the graph misbehaves.
 *
 * Layout runs in a requestAnimationFrame loop that cools down and stops, so
 * the canvas is not burning CPU once it has settled. Initial positions are
 * derived from the node index rather than Math.random, so the server and
 * client agree and the layout is reproducible between reloads.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { VizEdge, VizNode } from '@/lib/graph';
import { entityColour, KIND_LABEL, REL_LABEL } from '@/lib/format';
import { EmptyState, ErrorState } from './ui';

interface Particle {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pinned: boolean;
}

const RADIUS: Record<string, number> = {
  Customer: 9,
  Account: 6.5,
  Transaction: 4,
  Merchant: 6,
};
const radiusFor = (kind: string) => RADIUS[kind] ?? 6;

const WIDTH = 900;
const HEIGHT = 480;

export interface GraphCanvasProps {
  nodes: VizNode[];
  edges: VizEdge[];
  /** Element id of the node to highlight as the subject of the view. */
  rootId?: string;
  loading?: boolean;
  error?: { message: string; hint?: string } | null;
  emptyTitle?: string;
  emptyMessage?: string;
  height?: number;
  onSelect?: (node: VizNode) => void;
}

export default function GraphCanvas({
  nodes,
  edges,
  rootId,
  loading = false,
  error = null,
  emptyTitle = 'Nothing to draw yet',
  emptyMessage = 'Run a query to populate the canvas.',
  height = HEIGHT,
  onSelect,
}: GraphCanvasProps) {
  const particles = useRef<Map<string, Particle>>(new Map());
  const frame = useRef<number | null>(null);
  const [, setTick] = useState(0);
  const [hovered, setHovered] = useState<VizNode | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const dragging = useRef<{ id: string | null; lastX: number; lastY: number } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes]);

  /* ---------------------------------------------------------------------- */
  /* Seed particles whenever the node set changes                            */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    const next = new Map<string, Particle>();
    const n = Math.max(1, nodes.length);

    nodes.forEach((node, i) => {
      const existing = particles.current.get(node.id);
      if (existing) {
        next.set(node.id, existing);
        return;
      }
      // Small graphs are usually a single path or cycle, and they arrive in
      // traversal order. Seeding them evenly around one circle keeps neighbours
      // adjacent, so a money cycle settles into a legible loop instead of a
      // star with crossed edges. Larger graphs get a deterministic golden-angle
      // spiral, which spreads a dense neighbourhood evenly.
      const ring = n <= 16;
      const angle = ring ? (i / n) * Math.PI * 2 : i * 2.399963;
      const radius = ring
        ? Math.min(WIDTH, height) / 3
        : 30 + (Math.sqrt(i / n) * Math.min(WIDTH, height)) / 2.4;
      next.set(node.id, {
        id: node.id,
        x: WIDTH / 2 + Math.cos(angle) * radius,
        y: height / 2 + Math.sin(angle) * radius,
        vx: 0,
        vy: 0,
        pinned: false,
      });
    });

    particles.current = next;
    setZoom(1);
    setPan({ x: 0, y: 0 });
  }, [nodes, height]);

  /* ---------------------------------------------------------------------- */
  /* Fit to view                                                             */
  /* ---------------------------------------------------------------------- */

  /**
   * Spread the settled layout so it fills the canvas.
   *
   * The forces reach equilibrium at a cloud size set by the node count, not by
   * the viewport, so a small cycle settles into a dot in the middle while a
   * large neighbourhood spills past the edges. This rescales the *positions*
   * about their centroid rather than changing the zoom: zooming would magnify
   * the node circles and labels along with the layout, which turns a five-node
   * cycle into a handful of giant blobs with overlapping text. Moving the nodes
   * instead keeps every circle and label at its designed size and simply gives
   * them more room.
   */
  const frameLayout = useCallback(() => {
    const list = [...particles.current.values()];
    if (list.length === 0) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const p of list) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    // Padding leaves room for the labels that hang below each node.
    const PAD = 54;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    // The fit factor cannot overflow the canvas by construction; the upper bound
    // only guards the degenerate case of a graph whose extent is near zero.
    const scale = Math.max(
      0.2,
      Math.min(8, Math.min((WIDTH - PAD * 2) / spanX, (height - PAD * 2) / spanY)),
    );

    const fromX = (minX + maxX) / 2;
    const fromY = (minY + maxY) / 2;
    for (const p of list) {
      p.x = WIDTH / 2 + (p.x - fromX) * scale;
      p.y = height / 2 + (p.y - fromY) * scale;
    }

    setZoom(1);
    setPan({ x: 0, y: 0 });
    setTick((t) => t + 1);
  }, [height]);

  /* ---------------------------------------------------------------------- */
  /* Simulation                                                              */
  /* ---------------------------------------------------------------------- */

  useEffect(() => {
    if (nodes.length === 0) return;

    let alpha = 1;
    const degree = new Map<string, number>();
    for (const e of edges) {
      degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
      degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
    }

    // Repulsion is scaled down for dense graphs so a 300-node view still fits.
    const repulsion = 2600 / Math.max(1, Math.log2(nodes.length + 2));
    const springLength = nodes.length > 140 ? 34 : 52;

    const step = () => {
      const list = [...particles.current.values()];

      // Pairwise repulsion. O(n²), but n is capped at a few hundred by the
      // query LIMIT, which keeps this well under a millisecond per frame.
      for (let i = 0; i < list.length; i++) {
        const a = list[i];
        for (let j = i + 1; j < list.length; j++) {
          const b = list[j];
          let dx = a.x - b.x;
          let dy = a.y - b.y;
          let distSq = dx * dx + dy * dy;
          if (distSq < 0.01) {
            // Perfectly coincident nodes get a deterministic nudge apart.
            dx = (i % 7) - 3 + 0.5;
            dy = (j % 5) - 2 + 0.5;
            distSq = dx * dx + dy * dy;
          }
          const dist = Math.sqrt(distSq);
          const force = repulsion / distSq;
          const fx = (dx / dist) * force;
          const fy = (dy / dist) * force;
          a.vx += fx;
          a.vy += fy;
          b.vx -= fx;
          b.vy -= fy;
        }
      }

      // Edge springs.
      for (const e of edges) {
        const a = particles.current.get(e.source);
        const b = particles.current.get(e.target);
        if (!a || !b) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const force = (dist - springLength) * 0.035;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        a.vx += fx;
        a.vy += fy;
        b.vx -= fx;
        b.vy -= fy;
      }

      // Gravity toward the centre, weaker for well-connected hubs so they can
      // hold the middle without everything collapsing onto them.
      for (const p of list) {
        const pull = 0.0016 / (1 + (degree.get(p.id) ?? 0) * 0.05);
        p.vx += (WIDTH / 2 - p.x) * pull * 100;
        p.vy += (height / 2 - p.y) * pull * 100;
      }

      // Integrate with damping.
      for (const p of list) {
        if (p.pinned) {
          p.vx = 0;
          p.vy = 0;
          continue;
        }
        p.vx *= 0.82;
        p.vy *= 0.82;
        p.x += Math.max(-24, Math.min(24, p.vx * alpha));
        p.y += Math.max(-24, Math.min(24, p.vy * alpha));
      }

      alpha *= 0.978;
      setTick((t) => t + 1);

      if (alpha > 0.02) {
        frame.current = requestAnimationFrame(step);
      } else {
        frame.current = null;
        frameLayout();
      }
    };

    frame.current = requestAnimationFrame(step);
    return () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [nodes, edges, height, frameLayout]);

  /* ---------------------------------------------------------------------- */
  /* Interaction                                                             */
  /* ---------------------------------------------------------------------- */

  const toSvgPoint = useCallback((clientX: number, clientY: number) => {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const scaleX = WIDTH / zoom / rect.width;
    const scaleY = height / zoom / rect.height;
    return {
      x: (clientX - rect.left) * scaleX + pan.x,
      y: (clientY - rect.top) * scaleY + pan.y,
    };
  }, [zoom, pan, height]);

  const onPointerDownNode = (event: React.PointerEvent, id: string) => {
    event.stopPropagation();
    (event.target as Element).setPointerCapture?.(event.pointerId);
    const p = particles.current.get(id);
    if (p) p.pinned = true;
    dragging.current = { id, lastX: event.clientX, lastY: event.clientY };
  };

  const onPointerDownCanvas = (event: React.PointerEvent) => {
    dragging.current = { id: null, lastX: event.clientX, lastY: event.clientY };
  };

  const onPointerMove = (event: React.PointerEvent) => {
    const drag = dragging.current;
    if (!drag) return;

    if (drag.id) {
      const point = toSvgPoint(event.clientX, event.clientY);
      const p = particles.current.get(drag.id);
      if (p) {
        p.x = point.x;
        p.y = point.y;
        setTick((t) => t + 1);
      }
    } else {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const dx = ((event.clientX - drag.lastX) * (WIDTH / zoom)) / rect.width;
      const dy = ((event.clientY - drag.lastY) * (height / zoom)) / rect.height;
      setPan((prev) => ({ x: prev.x - dx, y: prev.y - dy }));
      drag.lastX = event.clientX;
      drag.lastY = event.clientY;
    }
  };

  const endDrag = () => {
    const drag = dragging.current;
    if (drag?.id) {
      const p = particles.current.get(drag.id);
      if (p) p.pinned = false;
    }
    dragging.current = null;
  };

  const legend = useMemo(() => {
    const kinds = new Set(nodes.map((n) => n.kind));
    return [...kinds].sort();
  }, [nodes]);

  const viewBox = `${pan.x} ${pan.y} ${WIDTH / zoom} ${height / zoom}`;

  /* ---------------------------------------------------------------------- */
  /* Render                                                                  */
  /* ---------------------------------------------------------------------- */

  const showLabels = nodes.length <= 90;

  return (
    <div className="graph" style={{ height }}>
      <svg
        ref={svgRef}
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={onPointerDownCanvas}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerLeave={() => {
          endDrag();
          setHovered(null);
        }}
        role="img"
        aria-label={`Graph with ${nodes.length} nodes and ${edges.length} relationships`}
      >
        <g>
          {edges.map((edge) => {
            const a = particles.current.get(edge.source);
            const b = particles.current.get(edge.target);
            if (!a || !b) return null;
            const hot =
              hovered != null && (edge.source === hovered.id || edge.target === hovered.id);
            return (
              <line
                key={edge.id}
                className={hot ? 'graph-edge is-hot' : 'graph-edge'}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
              />
            );
          })}
        </g>

        <g>
          {nodes.map((node) => {
            const p = particles.current.get(node.id);
            if (!p) return null;
            const r = radiusFor(node.kind);
            const isRoot = node.id === rootId;
            const flagged = node.status === 'FLAGGED';

            return (
              <g
                key={node.id}
                className={isRoot ? 'graph-node is-root' : 'graph-node'}
                transform={`translate(${p.x} ${p.y})`}
                onPointerDown={(e) => onPointerDownNode(e, node.id)}
                onPointerEnter={(e) => {
                  setHovered(node);
                  setPointer({ x: e.clientX, y: e.clientY });
                }}
                onPointerLeave={() => setHovered(null)}
                onClick={() => onSelect?.(node)}
              >
                {flagged ? (
                  <circle r={r + 3.5} fill="none" stroke="var(--risk-critical)" strokeWidth={1.2} opacity={0.8} />
                ) : null}
                <circle r={r} fill={entityColour(node.kind)} />
                {showLabels && (node.kind === 'Customer' || isRoot) ? (
                  <text className="graph-label" y={r + 11}>
                    {node.label.length > 20 ? `${node.label.slice(0, 19)}…` : node.label}
                  </text>
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>

      {/* Zoom controls */}
      {nodes.length > 0 && !loading && !error ? (
        <div className="graph-tools">
          <div className="segmented">
            <button type="button" onClick={() => setZoom((z) => Math.min(4, z * 1.3))} aria-label="Zoom in">
              +
            </button>
            <button type="button" onClick={() => setZoom((z) => Math.max(0.4, z / 1.3))} aria-label="Zoom out">
              −
            </button>
            <button type="button" onClick={frameLayout}>
              Reset
            </button>
          </div>
        </div>
      ) : null}

      {/* Legend */}
      {nodes.length > 0 && !loading && !error ? (
        <div className="graph-legend">
          {legend.map((kind) => (
            <span key={kind} className="chip">
              <span className="swatch" style={{ background: entityColour(kind) }} />
              {KIND_LABEL[kind] ?? kind}
            </span>
          ))}
        </div>
      ) : null}

      {/* Tooltip */}
      {hovered && pointer && !loading ? (
        <div
          className="graph-tip"
          style={{
            left: Math.min(pointer.x - (svgRef.current?.getBoundingClientRect().left ?? 0) + 14, WIDTH - 40),
            top: Math.max(8, pointer.y - (svgRef.current?.getBoundingClientRect().top ?? 0) - 10),
          }}
        >
          <div className="tip-kind">{KIND_LABEL[hovered.kind] ?? hovered.kind}</div>
          <div className="tip-title">{hovered.label}</div>
          {hovered.detail ? <div style={{ color: 'var(--text-dim)' }}>{hovered.detail}</div> : null}
          {typeof hovered.risk === 'number' ? (
            <div style={{ color: 'var(--text-dim)' }}>Risk {hovered.risk.toFixed(0)}</div>
          ) : null}
        </div>
      ) : null}

      {/* Overlays */}
      {loading ? (
        <div className="graph-overlay">
          <span className="spinner" />
          Laying out the graph…
        </div>
      ) : error ? (
        <div className="graph-overlay">
          <ErrorState message={error.message} hint={error.hint} />
        </div>
      ) : nodes.length === 0 ? (
        <div className="graph-overlay">
          <EmptyState title={emptyTitle} message={emptyMessage} />
        </div>
      ) : null}
    </div>
  );
}

/** Narrate a path as readable English, used under the path finder. */
export function describePath(steps: string[]): string {
  return steps.map((s) => REL_LABEL[s] ?? s.toLowerCase().replace(/_/g, ' ')).join(' → ');
}
