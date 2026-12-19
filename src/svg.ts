/**
 * SVG rendering.
 *
 * Every diagram becomes one standalone SVG document: accessible (role="img",
 * <title>, <desc>), themed through CSS custom properties on the root element,
 * and with all user text XML-escaped. No external fonts or stylesheets.
 */

import { summarize, type ClassDiagram, type ClassNode, type Diagram, type FlowDiagram, type FlowNode, type SequenceDiagram } from './dsl.ts'
import {
  flowNodeSize,
  layoutClassDiagram,
  layoutSequence,
  layeredLayout,
  textWidth,
  type Box,
  type Direction,
  type LayeredLayout,
  type Point,
  type RoutedEdge,
} from './layout.ts'
import { THEMES, type Theme, type ThemeName } from './theme.ts'

export interface RenderOptions {
  theme?: ThemeName
  direction?: Direction
}

const SVG_CSS = [
  '.dg-bg{fill:var(--dg-bg)}',
  '.dg-node{fill:var(--dg-node-fill);stroke:var(--dg-node-stroke);stroke-width:1.5}',
  '.dg-header{fill:var(--dg-header-fill)}',
  '.dg-participant{fill:var(--dg-participant-fill);stroke:var(--dg-node-stroke);stroke-width:1.5}',
  '.dg-text{fill:var(--dg-text);font-family:var(--dg-font-sans);font-size:13px}',
  '.dg-mono{font-family:var(--dg-font-mono);font-size:12px}',
  '.dg-edge{fill:none;stroke:var(--dg-edge);stroke-width:1.5;stroke-linejoin:round;stroke-linecap:round}',
  '.dg-dashed{stroke-dasharray:6 5}',
  '.dg-edge-label{fill:var(--dg-muted);font-size:12px;font-family:var(--dg-font-sans)}',
  '.dg-label-bg{fill:var(--dg-label-bg)}',
  '.dg-note{fill:var(--dg-note-fill);stroke:var(--dg-node-stroke);stroke-width:1.5}',
  '.dg-arrow{fill:var(--dg-edge)}',
  '.dg-triangle{fill:var(--dg-label-bg);stroke:var(--dg-edge);stroke-width:1.5}',
  '.dg-lifeline{stroke:var(--dg-lifeline);stroke-width:1.5;stroke-dasharray:5 5}',
  '.dg-separator{stroke:var(--dg-node-stroke);stroke-width:1}',
].join('\n')

function fmt(value: number): string {
  return String(Math.round(value * 100) / 100)
}

/** Escape text for XML content and attributes. Control characters become spaces. */
export function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/** Orthogonal polyline as a path with rounded corners. */
export function orthogonalPath(points: Point[], radius = 8): string {
  if (points.length === 0) return ''
  if (points.length === 1) return `M ${fmt(points[0].x)} ${fmt(points[0].y)}`
  let path = `M ${fmt(points[0].x)} ${fmt(points[0].y)}`
  for (let index = 1; index < points.length - 1; index++) {
    const previous = points[index - 1]
    const corner = points[index]
    const next = points[index + 1]
    const inLength = Math.hypot(corner.x - previous.x, corner.y - previous.y)
    const outLength = Math.hypot(next.x - corner.x, next.y - corner.y)
    const r = Math.min(radius, inLength / 2, outLength / 2)
    if (r < 0.5) {
      path += ` L ${fmt(corner.x)} ${fmt(corner.y)}`
      continue
    }
    const before = { x: corner.x + ((previous.x - corner.x) / inLength) * r, y: corner.y + ((previous.y - corner.y) / inLength) * r }
    const after = { x: corner.x + ((next.x - corner.x) / outLength) * r, y: corner.y + ((next.y - corner.y) / outLength) * r }
    path += ` L ${fmt(before.x)} ${fmt(before.y)} Q ${fmt(corner.x)} ${fmt(corner.y)} ${fmt(after.x)} ${fmt(after.y)}`
  }
  const last = points[points.length - 1]
  path += ` L ${fmt(last.x)} ${fmt(last.y)}`
  return path
}

/** Filled triangle with its tip at `tip`, opening towards `from`. */
function headPoints(tip: Point, from: Point, size: number, halfWidth: number): string {
  const dx = tip.x - from.x
  const dy = tip.y - from.y
  const length = Math.hypot(dx, dy) || 1
  const ux = dx / length
  const uy = dy / length
  const baseX = tip.x - ux * size
  const baseY = tip.y - uy * size
  const nx = -uy
  const ny = ux
  const a = `${fmt(tip.x)},${fmt(tip.y)}`
  const b = `${fmt(baseX + nx * halfWidth)},${fmt(baseY + ny * halfWidth)}`
  const c = `${fmt(baseX - nx * halfWidth)},${fmt(baseY - ny * halfWidth)}`
  return `${a} ${b} ${c}`
}

function renderMarker(edge: RoutedEdge): string {
  if (!edge.marker || edge.marker === 'none' || edge.points.length < 2) return ''
  const atStart = edge.markerAt === 'start'
  const tip = atStart ? edge.points[0] : edge.points[edge.points.length - 1]
  const from = atStart ? edge.points[1] : edge.points[edge.points.length - 2]
  if (edge.marker === 'triangle') return `<polygon class="dg-triangle" points="${headPoints(tip, from, 14, 7)}"/>`
  return `<polygon class="dg-arrow" points="${headPoints(tip, from, 10, 4.5)}"/>`
}

function renderEdge(edge: RoutedEdge): string {
  const path = `<path class="dg-edge${edge.dashed ? ' dg-dashed' : ''}" d="${orthogonalPath(edge.points)}"/>`
  return path + renderMarker(edge)
}

function renderEdgeLabel(edge: RoutedEdge, canvasWidth: number): string {
  if (!edge.label) return ''
  const width = textWidth(edge.label, 12) + 12
  const x = Math.min(Math.max(edge.labelAt.x, width / 2 + 2), Math.max(width / 2 + 2, canvasWidth - width / 2 - 2))
  const y = edge.labelAt.y
  const background = `<rect class="dg-label-bg" x="${fmt(x - width / 2)}" y="${fmt(y - 9)}" width="${fmt(width)}" height="16" rx="3"/>`
  const text = `<text class="dg-edge-label" x="${fmt(x)}" y="${fmt(y + 4)}" text-anchor="middle">${escapeXml(edge.label)}</text>`
  return background + text
}

function svgDocument(theme: Theme, width: number, height: number, title: string, description: string, body: string[]): string {
  const variables = Object.entries(theme.variables)
    .map(([name, value]) => `${name}:${value}`)
    .join(';')
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmt(width)}" height="${fmt(height)}" viewBox="0 0 ${fmt(width)} ${fmt(height)}" role="img" aria-labelledby="dg-title dg-desc" style="${escapeXml(variables)}">`,
    `<title id="dg-title">${escapeXml(title)}</title>`,
    `<desc id="dg-desc">${escapeXml(description)}</desc>`,
    `<style>${SVG_CSS}</style>`,
    `<rect class="dg-bg" x="0" y="0" width="${fmt(width)}" height="${fmt(height)}"/>`,
    ...body,
    '</svg>',
    '',
  ].join('\n')
}

function labelList(labels: string[], limit = 4): string {
  const unique = [...new Set(labels.map(label => label.trim()).filter(label => label !== ''))]
  const shown = unique.slice(0, limit).join(', ')
  return unique.length > limit ? `${shown}, ...` : shown
}

// ---------------------------------------------------------------------------
// flow
// ---------------------------------------------------------------------------

function renderFlowNode(node: FlowNode, box: Box): string {
  const cx = box.x + box.width / 2
  const cy = box.y + box.height / 2
  let shape: string
  switch (node.shape) {
    case 'diamond': {
      const points = [
        `${fmt(cx)},${fmt(box.y)}`,
        `${fmt(box.x + box.width)},${fmt(cy)}`,
        `${fmt(cx)},${fmt(box.y + box.height)}`,
        `${fmt(box.x)},${fmt(cy)}`,
      ].join(' ')
      shape = `<polygon class="dg-node" points="${points}"/>`
      break
    }
    case 'circle':
      shape = `<circle class="dg-node" cx="${fmt(cx)}" cy="${fmt(cy)}" r="${fmt(Math.min(box.width, box.height) / 2)}"/>`
      break
    case 'round':
      shape = `<rect class="dg-node" x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" rx="${fmt(box.height / 2)}"/>`
      break
    default:
      shape = `<rect class="dg-node" x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" rx="6"/>`
  }
  const text = `<text class="dg-text" x="${fmt(cx)}" y="${fmt(cy + 4.5)}" text-anchor="middle">${escapeXml(node.label)}</text>`
  return shape + text
}

function renderFlow(diagram: FlowDiagram, theme: Theme, direction: Direction): string {
  const nodes = diagram.nodes.map(node => ({
    id: node.id,
    ...flowNodeSize(node),
    portSpread: node.shape === 'diamond' || node.shape === 'circle' ? 0 : 1,
  }))
  const edges = diagram.edges.map((edge, index) => ({
    id: `e:${index}`,
    from: edge.from,
    to: edge.to,
    label: edge.label,
    dashed: edge.dashed,
    marker: 'arrow' as const,
    markerAt: 'end' as const,
  }))
  const layout: LayeredLayout = layeredLayout(nodes, edges, { direction, nodeGap: 32, layerGap: 80, padding: 28 })

  const body: string[] = []
  for (const edge of layout.edges) body.push(renderEdge(edge))
  for (const node of diagram.nodes) {
    const box = layout.boxes.get(node.id)
    if (box) body.push(renderFlowNode(node, box))
  }
  for (const edge of layout.edges) body.push(renderEdgeLabel(edge, layout.width))

  const title = `Flow diagram: ${labelList(diagram.nodes.map(node => node.label))}`
  const description = `Diagram rendered by diagramgen - ${summarize(diagram)}.`
  return svgDocument(theme, layout.width, layout.height, title, description, body)
}

// ---------------------------------------------------------------------------
// sequence
// ---------------------------------------------------------------------------

function renderParticipant(box: Box, name: string): string {
  const rect = `<rect class="dg-participant" x="${fmt(box.x)}" y="${fmt(box.y)}" width="${fmt(box.width)}" height="${fmt(box.height)}" rx="4"/>`
  const text = `<text class="dg-text" x="${fmt(box.x + box.width / 2)}" y="${fmt(box.y + box.height / 2 + 4.5)}" text-anchor="middle">${escapeXml(name)}</text>`
  return rect + text
}

function renderSequence(diagram: SequenceDiagram, theme: Theme): string {
  const layout = layoutSequence(diagram.participants, diagram.messages, diagram.notes)
  const body: string[] = []

  for (const participant of layout.participants) {
    body.push(`<line class="dg-lifeline" x1="${fmt(participant.centerX)}" y1="${fmt(layout.lifelineTop)}" x2="${fmt(participant.centerX)}" y2="${fmt(layout.lifelineBottom)}"/>`)
  }

  for (const message of layout.messages) {
    const dashed = message.reply ? ' dg-dashed' : ''
    if (message.selfLoop) {
      const x = message.fromX
      const y = message.y
      body.push(`<path class="dg-edge${dashed}" d="M ${fmt(x)} ${fmt(y)} h 36 v 16 h -36"/>`)
      body.push(`<polygon class="dg-arrow" points="${headPoints({ x, y: y + 16 }, { x: x + 36, y: y + 16 }, 10, 4.5)}"/>`)
      if (message.text) body.push(`<text class="dg-edge-label" x="${fmt(x + 42)}" y="${fmt(y + 7)}">${escapeXml(message.text)}</text>`)
    } else {
      body.push(`<line class="dg-edge${dashed}" x1="${fmt(message.fromX)}" y1="${fmt(message.y)}" x2="${fmt(message.toX)}" y2="${fmt(message.y)}"/>`)
      body.push(`<polygon class="dg-arrow" points="${headPoints({ x: message.toX, y: message.y }, { x: message.fromX, y: message.y }, 10, 4.5)}"/>`)
      if (message.text) {
        const half = textWidth(message.text, 12) / 2
        const labelX = Math.min(Math.max((message.fromX + message.toX) / 2, half + 4), layout.width - half - 4)
        body.push(`<text class="dg-edge-label" x="${fmt(labelX)}" y="${fmt(message.y - 8)}" text-anchor="middle">${escapeXml(message.text)}</text>`)
      }
    }
  }

  for (const note of layout.notes) {
    body.push(
      `<rect class="dg-note" x="${fmt(note.x)}" y="${fmt(note.y - note.height / 2)}" width="${fmt(note.width)}" height="${fmt(note.height)}" rx="4"/>`,
    )
    body.push(`<text class="dg-text" x="${fmt(note.x + 12)}" y="${fmt(note.y + 4)}" font-size="12">${escapeXml(note.text)}</text>`)
  }

  for (const participant of layout.participants) {
    body.push(renderParticipant(participant.top, participant.name))
    body.push(renderParticipant(participant.bottom, participant.name))
  }

  const title = `Sequence diagram: ${labelList(diagram.participants)}`
  const description = `Diagram rendered by diagramgen - ${summarize(diagram)}.`
  return svgDocument(theme, layout.width, layout.height, title, description, body)
}

// ---------------------------------------------------------------------------
// class
// ---------------------------------------------------------------------------

function renderClassNode(node: ClassNode, box: Box): string {
  const header = 34
  const x = box.x
  const y = box.y
  const width = box.width
  const parts: string[] = []
  parts.push(`<rect class="dg-node" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(box.height)}" rx="4"/>`)
  if (node.members.length) {
    parts.push(
      `<path class="dg-header" d="M ${fmt(x)},${fmt(y + 4)} Q ${fmt(x)},${fmt(y)} ${fmt(x + 4)},${fmt(y)} H ${fmt(x + width - 4)} Q ${fmt(x + width)},${fmt(y)} ${fmt(x + width)},${fmt(y + 4)} V ${fmt(y + header)} H ${fmt(x)} Z"/>`,
    )
    parts.push(`<line class="dg-separator" x1="${fmt(x)}" y1="${fmt(y + header)}" x2="${fmt(x + width)}" y2="${fmt(y + header)}"/>`)
  } else {
    parts.push(`<rect class="dg-header" x="${fmt(x)}" y="${fmt(y)}" width="${fmt(width)}" height="${fmt(box.height)}" rx="4"/>`)
  }
  parts.push(`<text class="dg-text" x="${fmt(x + width / 2)}" y="${fmt(y + header / 2 + 4.5)}" text-anchor="middle" font-weight="600">${escapeXml(node.name)}</text>`)
  node.members.forEach((member, index) => {
    parts.push(`<text class="dg-text dg-mono" x="${fmt(x + 12)}" y="${fmt(y + header + 18 + index * 20)}">${escapeXml(member)}</text>`)
  })
  return parts.join('')
}

function renderClass(diagram: ClassDiagram, theme: Theme, direction: Direction): string {
  const layout = layoutClassDiagram(diagram.classes, diagram.relations, direction)
  const declared = new Map(diagram.classes.map(node => [node.name, node]))
  const body: string[] = []

  for (const edge of layout.edges) body.push(renderEdge(edge))
  for (const [name, box] of layout.boxes) {
    const node = declared.get(name) ?? { name, members: [], at: { line: 1, column: 1 } }
    body.push(renderClassNode(node, box))
  }
  for (const edge of layout.edges) body.push(renderEdgeLabel(edge, layout.width))

  const title = `Class diagram: ${labelList(diagram.classes.map(node => node.name))}`
  const description = `Diagram rendered by diagramgen - ${summarize(diagram)}.`
  return svgDocument(theme, layout.width, layout.height, title, description, body)
}

// ---------------------------------------------------------------------------

/** Render any parsed diagram to a standalone SVG string. */
export function renderDiagram(diagram: Diagram, options: RenderOptions = {}): string {
  const theme = THEMES[options.theme ?? 'light']
  const direction = options.direction ?? 'LR'
  switch (diagram.kind) {
    case 'flow':
      return renderFlow(diagram, theme, direction)
    case 'sequence':
      return renderSequence(diagram, theme)
    case 'class':
      return renderClass(diagram, theme, direction)
  }
}
