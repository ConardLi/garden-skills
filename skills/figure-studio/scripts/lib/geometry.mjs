// What the viewer needs from a run besides the SVG: element boxes for search,
// probes, the minimap and the re-proof animation, and the directed graph.
// Pure JS (Node + browser): the build and the in-page engine both use it.
import { buildSceneGraph } from '../core/scene-v2.mjs';

const box = (o) => ({ x: Math.round(o.x), y: Math.round(o.y), w: Math.round(o.w), h: Math.round(o.h) });

export function compactSceneGeometry(scene) {
  return {
    width: scene.width,
    height: scene.height,
    unit: scene.unit,
    nodes: (scene.nodes || []).map((n) => ({ id: n.id, ...box(n) })),
    groups: (scene.groups || []).map((g) => ({ id: g.id, ...box(g), collapsible: !!g.collapsible, memberIds: g.memberIds || [] })),
    lifelines: (scene.lifelines || []).map((l) => ({ id: l.id, header: box(l.header) })),
    spanBars: (scene.spanBars || []).map((b) => ({ id: b.id, ...box(b) })),
  };
}

export const sceneGraph = (scene, fig) => scene.graph ?? buildSceneGraph(scene, fig ?? {});

// Combination key used by the viewer for caches, variants and links.
export const comboKey = (style, medium) => `${style}@${medium}`;

// A check result as the viewer words it: the evidence carries the numbers
// (sizes, counts, node pairs) its author-facing sentence is built from.
export const diagnosticView = (d) => ({ code: d.code, gate: d.gate, severity: d.severity, subject: d.subject, message: d.message, evidence: d.evidence ?? null, fixes: d.fixes ?? [] });

// One finished run as plain data the viewer can show: a style × medium variant.
export function viewOf(p) {
  const scene = p.result.scene;
  const subscenes = p.subruns && Object.keys(p.subruns).length
    ? Object.fromEntries(Object.entries(p.subruns).map(([id, sr]) => [id, { title: sr.title, subtitle: sr.subtitle || '', svg: sr.svg, scene: compactSceneGeometry(sr.scene), graph: sceneGraph(sr.scene, {}), ...(sr.expand ? { expand: sr.expand, overview: true } : {}) }]))
    : null;
  return {
    key: comboKey(p.styleId, p.medium.id),
    style: p.styleId,
    medium: p.medium.id,
    label: p.result.theme.name || p.styleId,
    dark: !!p.result.theme.colors.dark,
    paper: p.result.theme.colors.paper ?? null,
    svg: p.rendered.svg,
    scene: compactSceneGeometry(scene),
    graph: sceneGraph(scene, p.fig),
    subscenes,
    status: p.status,
    gates: p.gates,
    labelSize: Math.round(p.result.theme.labelSize * 100) / 100,
    diagnostics: (p.diagnostics || []).map(diagnosticView),
  };
}
