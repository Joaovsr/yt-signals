import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForceGraph2D, { type ForceGraphMethods } from "react-force-graph-2d";
import type { AnalysisResult } from "../lib/analysis";
import { createInsightGraph, type GraphEdge, type GraphNode } from "../lib/graph";

type Props = {
  result: AnalysisResult;
  selectedId?: string;
  onSelect: (node: GraphNode | null) => void;
};

type Size = { width: number; height: number };

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[character]!);
}

export function InsightGraph({ result, selectedId, onSelect }: Props) {
  const shellRef = useRef<HTMLDivElement>(null);
  const graphRef = useRef<ForceGraphMethods<GraphNode, GraphEdge> | undefined>(undefined);
  const fittedRef = useRef(false);
  const [showOutliers, setShowOutliers] = useState(true);
  const [size, setSize] = useState<Size>({ width: 900, height: 620 });
  const [hoveredId, setHoveredId] = useState<string>();
  const [zoom, setZoom] = useState(1);

  const graph = useMemo(() => createInsightGraph(result), [result]);
  const nodeById = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph],
  );

  const visibleNodes = useMemo(
    () => (showOutliers ? graph.nodes : graph.nodes.filter((node) => node.kind !== "outlier")),
    [graph, showOutliers],
  );

  const graphData = useMemo(
    () => ({ nodes: visibleNodes, links: graph.edges }),
    [visibleNodes, graph.edges],
  );

  useEffect(() => {
    const element = shellRef.current;
    if (!element) return;
    const updateSize = () => setSize({
      width: Math.max(element.clientWidth, 320),
      height: Math.max(element.clientHeight, 420),
    });
    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    fittedRef.current = false;
    const timer = window.setTimeout(() => {
      if (!fittedRef.current) {
        fittedRef.current = true;
        graphRef.current?.zoomToFit(450, 72);
      }
    }, 60);
    return () => window.clearTimeout(timer);
  }, [graph]);

  const activeId = hoveredId ?? selectedId;
  const activeNode = activeId ? nodeById.get(activeId) : undefined;
  const activeClusterId = activeNode?.clusterId ?? null;

  const paintHalos = useCallback((context: CanvasRenderingContext2D) => {
    for (const halo of graph.halos) {
      const focused = activeClusterId === halo.clusterId;
      const dimmed = activeClusterId !== null && !focused;
      context.save();
      const gradient = context.createRadialGradient(
        halo.x,
        halo.y,
        halo.radius * 0.08,
        halo.x,
        halo.y,
        halo.radius,
      );
      const innerAlpha = focused ? 0.2 : dimmed ? 0.025 : 0.1;
      const midAlpha = focused ? 0.08 : dimmed ? 0.01 : 0.035;
      gradient.addColorStop(0, hexWithAlpha(halo.color, innerAlpha));
      gradient.addColorStop(0.65, hexWithAlpha(halo.color, midAlpha));
      gradient.addColorStop(1, hexWithAlpha(halo.color, 0));
      context.fillStyle = gradient;
      context.beginPath();
      context.arc(halo.x, halo.y, halo.radius, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
  }, [graph.halos, activeClusterId]);

  const paintNode = useCallback((node: GraphNode, context: CanvasRenderingContext2D, globalScale: number) => {
    const active = node.id === activeId;
    const sameCluster = activeClusterId !== null && node.clusterId === activeClusterId;
    const dimmed = activeId !== undefined && !active && !sameCluster;

    context.save();
    if (node.kind === "outlier") {
      context.globalAlpha = active ? 0.95 : dimmed ? 0.08 : 0.36;
      context.beginPath();
      context.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
      context.fillStyle = node.color;
      context.fill();
      if (active) {
        context.lineWidth = 1.6 / globalScale;
        context.strokeStyle = "#ffffff";
        context.stroke();
      }
      context.restore();
      return;
    }

    if (node.kind === "comment") {
      const baseAlpha = node.isRepresentative ? 0.92 : 0.62;
      context.globalAlpha = active ? 1 : dimmed ? 0.1 : sameCluster ? 0.95 : baseAlpha;
      context.beginPath();
      context.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
      context.fillStyle = node.color;
      if (active) {
        context.shadowColor = node.color;
        context.shadowBlur = 14;
      }
      context.fill();
      if (active || node.isRepresentative) {
        context.shadowBlur = 0;
        context.lineWidth = (active ? 2 : 0.7) / globalScale;
        context.strokeStyle = active ? "#ffffff" : "rgba(255,255,255,0.45)";
        context.stroke();
      }
      context.restore();
      return;
    }

    // Cluster centroid node
    context.globalAlpha = dimmed ? 0.22 : 1;
    context.beginPath();
    context.arc(node.x, node.y, node.radius, 0, Math.PI * 2);
    context.fillStyle = node.color;
    context.shadowColor = node.color;
    context.shadowBlur = active || sameCluster ? 20 : 12;
    context.fill();

    context.shadowBlur = 0;
    context.lineWidth = (active || sameCluster ? 2.2 : 1.1) / globalScale;
    context.strokeStyle = active ? "#ffffff" : "rgba(255,255,255,0.68)";
    context.stroke();

    if (active || sameCluster) {
      context.beginPath();
      context.arc(node.x, node.y, node.radius + 6 / globalScale, 0, Math.PI * 2);
      context.lineWidth = 1.2 / globalScale;
      context.strokeStyle = node.color;
      context.stroke();
    }

    context.fillStyle = "#080a0d";
    context.font = `700 ${Math.max(8, 10.5 / globalScale)}px Inter, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(String(node.commentCount ?? 0), node.x, node.y);

    const fontSize = Math.max(9.5, 11 / globalScale);
    const maxLength = 26;
    const label = node.label.length > maxLength ? `${node.label.slice(0, maxLength - 1)}…` : node.label;
    context.font = `600 ${fontSize}px Inter, sans-serif`;
    context.textAlign = "center";
    context.textBaseline = "top";
    context.lineWidth = 3.2 / globalScale;
    context.strokeStyle = "#080a0d";
    context.strokeText(label, node.x, node.y + node.radius + 8 / globalScale);
    context.fillStyle = active || sameCluster ? "#f4f4f0" : "#cdd3dc";
    context.fillText(label, node.x, node.y + node.radius + 8 / globalScale);
    context.restore();
  }, [activeId, activeClusterId]);

  const paintPointerArea = useCallback((node: GraphNode, color: string, context: CanvasRenderingContext2D) => {
    context.fillStyle = color;
    context.beginPath();
    context.arc(node.x, node.y, Math.max(node.radius, 7), 0, Math.PI * 2);
    context.fill();
  }, []);

  const changeZoom = (delta: number) => {
    const instance = graphRef.current;
    if (!instance) return;
    instance.zoom(Math.min(3.5, Math.max(0.3, instance.zoom() + delta)), 240);
  };

  // Expose clusters + top representative comments for keyboard / screen-reader access
  const accessibleNodes = useMemo(() => {
    const clusters = graph.nodes.filter((node) => node.kind === "cluster");
    const reps = graph.nodes.filter((node) => node.kind === "comment" && node.isRepresentative).slice(0, 30);
    return [...clusters, ...reps];
  }, [graph.nodes]);

  return (
    <div className="graph-shell" ref={shellRef} aria-label="Mapa semântico de clusters e comentários">
      <ForceGraph2D<GraphNode, GraphEdge>
        ref={graphRef}
        width={size.width}
        height={size.height}
        graphData={graphData}
        backgroundColor="rgba(0,0,0,0)"
        warmupTicks={0}
        cooldownTicks={0}
        autoPauseRedraw
        onRenderFramePre={paintHalos}
        nodeCanvasObjectMode={() => "replace"}
        nodeCanvasObject={paintNode}
        nodePointerAreaPaint={paintPointerArea}
        nodeLabel={(node) => `<div class="graph-tooltip"><strong>${escapeHtml(node.label)}</strong><span>${escapeHtml(node.eyebrow)}</span><p>${escapeHtml(node.description)}</p></div>`}
        linkVisibility={(edge) => activeClusterId !== null && edge.clusterId === activeClusterId}
        linkColor={(edge) => hexWithAlpha(edge.color, edge.strength === "strong" ? 0.52 : 0.22)}
        linkWidth={(edge) => (edge.strength === "strong" ? 1.1 : 0.5)}
        minZoom={0.28}
        maxZoom={3.5}
        enableNodeDrag={false}
        onNodeHover={(node) => setHoveredId(node?.id)}
        onNodeClick={(node) => onSelect(node)}
        onBackgroundClick={() => onSelect(null)}
        onZoomEnd={({ k }) => setZoom(k)}
        onEngineStop={() => {
          if (fittedRef.current) return;
          fittedRef.current = true;
          graphRef.current?.zoomToFit(450, 72);
        }}
      />

      <div className="map-controls">
        {result.video.outlierCount > 0 && (
          <button
            type="button"
            className={`outlier-toggle${showOutliers ? " is-active" : ""}`}
            aria-pressed={showOutliers}
            onClick={() => setShowOutliers((previous) => !previous)}
          >
            Dispersos ({result.video.outlierCount})
          </button>
        )}

        <div className="zoom-controls" aria-label="Controles de zoom">
          <button type="button" onClick={() => changeZoom(-0.22)} aria-label="Diminuir zoom">−</button>
          <button className="zoom-fit" type="button" onClick={() => graphRef.current?.zoomToFit(450, 72)} aria-label="Enquadrar mapa">
            {Math.round(zoom * 100)}%
          </button>
          <button type="button" onClick={() => changeZoom(0.22)} aria-label="Aumentar zoom">+</button>
        </div>
      </div>

      <div className="sr-only" aria-label="Clusters e evidências do mapa">
        {accessibleNodes.map((node) => (
          <button type="button" key={node.id} onClick={() => onSelect(node)}>
            {node.eyebrow}: {node.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function hexWithAlpha(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return `rgba(255, 124, 168, ${alpha})`;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
