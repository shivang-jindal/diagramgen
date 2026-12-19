/**
 * Layout engines.
 *
 * `layeredLayout` is a small Sugiyama-style pipeline shared by flow and class
 * diagrams: cycle-breaking DFS, longest-path layering, dummy slots for edges
 * that span layers, barycenter ordering, then orthogonal edge routing.
 * `layoutSequence` places participants and message rows on a timeline.
 *
 * Everything here is pure: same input, same output, no I/O, no clock.
 */

import type { ClassNode, ClassRelation, ClassRelationKind } from './dsl.ts'

export type Direction = 'LR' | 'TB'

export interface Point {
  x: number
  y: number
}

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

export interface NodeSpec {
  id: string
  width: number
  height: number
  /**
   * How far edge ports may spread along a node side (0..1, default 1).
   * Non-rectangular shapes set 0 so edges meet at the shape's vertex.
   */
  portSpread?: number
}

export type EdgeMarker = 'arrow' | 'triangle' | 'none'

export interface EdgeSpec {
  id: string
  from: string
  to: string
  label?: string
  dashed?: boolean
  marker?: EdgeMarker
  /** Where the marker sits. Inheritance puts the triangle at the parent (the start). */
  markerAt?: 'start' | 'end'
}

export interface RoutedEdge extends EdgeSpec {
  points: Point[]
  labelAt: Point
  back: boolean
  selfLoop: boolean
}

export interface LayeredLayout {
  boxes: Map<string, Box>
  edges: RoutedEdge[]
  width: number
  height: number
}

export interface LayeredOptions {
  direction: Direction
  nodeGap?: number
  layerGap?: number
  padding?: number
}

export const FONT_SIZE = 13
export const MONO_SIZE = 12

/**
 * Estimate rendered text width without a font library. Ratios are chosen for
 * the system sans-serif and monospace stacks used by the renderer; wide CJK
 * code points count double.
 */
export function textWidth(text: string, fontSize = FONT_SIZE, monospace = false): number {
  const perChar = fontSize * (monospace ? 0.62 : 0.58)
  let width = 0
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0
    width += code > 0x2e80 ? perChar * 2 : perChar
  }
  return width
}

/** Box size for one flow node: diamonds get extra room so text fits the inner rhombus. */
export function flowNodeSize(node: { label: string; shape: string }): { width: number; height: number } {
  const width = textWidth(node.label)
  switch (node.shape) {
    case 'diamond':
      return { width: Math.max(96, width * 1.45 + 20), height: 58 }
    case 'circle': {
      const diameter = Math.max(48, width + 30)
      return { width: diameter, height: diameter }
    }
    case 'round':
      return { width: Math.max(64, width + 30), height: 40 }
    default:
      return { width: Math.max(64, width + 28), height: 40 }
  }
}

/** Box size for one class: a header plus one line per member. */
export function classBoxSize(node: ClassNode): { width: number; height: number } {
  const header = textWidth(node.name, FONT_SIZE + 1) + 36
  const members = node.members.length
    ? Math.max(...node.members.map(member => textWidth(member, MONO_SIZE, true))) + 36
    : 0
  const width = Math.max(150, header, members)
  const height = 34 + (node.members.length ? node.members.length * 20 + 14 : 0)
  return { width, height }
}

// ---------------------------------------------------------------------------
// shared graph helpers
// ---------------------------------------------------------------------------

/** Edges that close a cycle, found with a depth-first search (deterministic order). */
function findBackEdges(nodeIds: string[], edges: EdgeSpec[]): Set<string> {
  const outgoing = new Map<string, EdgeSpec[]>()
  for (const id of nodeIds) outgoing.set(id, [])
  for (const edge of edges) outgoing.get(edge.from)?.push(edge)

  const state = new Map<string, 0 | 1 | 2>()
  const back = new Set<string>()
  const visit = (id: string): void => {
    state.set(id, 1)
    for (const edge of outgoing.get(id) ?? []) {
      const target = state.get(edge.to) ?? 0
      if (target === 1) back.add(edge.id)
      else if (target === 0) visit(edge.to)
    }
    state.set(id, 2)
  }
  for (const id of nodeIds) if ((state.get(id) ?? 0) === 0) visit(id)
  return back
}

/** Longest-path layering over an acyclic edge set (Kahn order, deterministic). */
function longestPathLayers(nodeIds: string[], edges: EdgeSpec[]): Map<string, number> {
  const depth = new Map<string, number>(nodeIds.map(id => [id, 0]))
  const remaining = new Map<string, number>(nodeIds.map(id => [id, 0]))
  const outgoing = new Map<string, EdgeSpec[]>()
  for (const id of nodeIds) outgoing.set(id, [])
  for (const edge of edges) {
    outgoing.get(edge.from)?.push(edge)
    remaining.set(edge.to, (remaining.get(edge.to) ?? 0) + 1)
  }
  const queue = nodeIds.filter(id => (remaining.get(id) ?? 0) === 0)
  for (let head = 0; head < queue.length; head++) {
    const id = queue[head]
    for (const edge of outgoing.get(id) ?? []) {
      depth.set(edge.to, Math.max(depth.get(edge.to) ?? 0, (depth.get(id) ?? 0) + 1))
      const left = (remaining.get(edge.to) ?? 0) - 1
      remaining.set(edge.to, left)
      if (left === 0) queue.push(edge.to)
    }
  }
  return depth
}

function cleanup(points: Point[]): Point[] {
  const result: Point[] = []
  for (const point of points) {
    const last = result[result.length - 1]
    if (!last || Math.abs(last.x - point.x) > 0.01 || Math.abs(last.y - point.y) > 0.01) result.push(point)
  }
  return result
}

/** Point at half of the polyline's length, measured along the path. */
export function midpointAlong(points: Point[]): Point {
  if (points.length === 0) return { x: 0, y: 0 }
  if (points.length === 1) return points[0]
  let total = 0
  for (let index = 1; index < points.length; index++) total += Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y)
  let remaining = total / 2
  for (let index = 1; index < points.length; index++) {
    const length = Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y)
    if (remaining <= length && length > 0) {
      const t = remaining / length
      return {
        x: points[index - 1].x + (points[index].x - points[index - 1].x) * t,
        y: points[index - 1].y + (points[index].y - points[index - 1].y) * t,
      }
    }
    remaining -= length
  }
  return points[points.length - 1]
}

// ---------------------------------------------------------------------------
// layered layout
// ---------------------------------------------------------------------------

interface Chain {
  edge: EdgeSpec
  keys: string[]
}

export function layeredLayout(nodes: NodeSpec[], edges: EdgeSpec[], options: LayeredOptions): LayeredLayout {
  const direction = options.direction
  const nodeGap = options.nodeGap ?? 30
  const layerGap = options.layerGap ?? 76
  const padding = options.padding ?? 26
  const horizontal = direction === 'LR'

  const nodeIds = nodes.map(node => node.id)
  const known = new Set(nodeIds)
  const links = edges.filter(edge => known.has(edge.from) && known.has(edge.to))

  // 1. Split off self loops and cycle-closing edges; layer the rest.
  const selfEdges = links.filter(edge => edge.from === edge.to)
  const plainEdges = links.filter(edge => edge.from !== edge.to)
  const back = findBackEdges(nodeIds, plainEdges)
  const forward = plainEdges.filter(edge => !back.has(edge.id))
  const depth = longestPathLayers(nodeIds, forward)
  const layerCount = Math.max(1, ...nodeIds.map(id => (depth.get(id) ?? 0) + 1))

  // 2. Slots: one per node, plus zero-size dummies for edges spanning layers.
  interface Slot {
    key: string
    layer: number
    width: number
    height: number
  }
  const layers: Slot[][] = Array.from({ length: layerCount }, () => [])
  const slots = new Map<string, Slot>()
  const addSlot = (slot: Slot): void => {
    layers[slot.layer].push(slot)
    slots.set(slot.key, slot)
  }

  for (const node of nodes) addSlot({ key: `n:${node.id}`, layer: depth.get(node.id) ?? 0, width: node.width, height: node.height })

  const chains: Chain[] = []
  for (const edge of forward) {
    const from = depth.get(edge.from) ?? 0
    const to = depth.get(edge.to) ?? 0
    const keys = [`n:${edge.from}`]
    let dummy = 0
    for (let layer = from + 1; layer < to; layer++) {
      const key = `d:${edge.id}:${dummy++}`
      addSlot({ key, layer, width: 0, height: 0 })
      keys.push(key)
    }
    keys.push(`n:${edge.to}`)
    chains.push({ edge, keys })
  }

  // 3. Order slots inside each layer with barycenter passes.
  const nextAdjacent = new Map<string, string[]>()
  const prevAdjacent = new Map<string, string[]>()
  const link = (a: string, b: string): void => {
    const down = nextAdjacent.get(a)
    if (down) down.push(b)
    else nextAdjacent.set(a, [b])
    const up = prevAdjacent.get(b)
    if (up) up.push(a)
    else prevAdjacent.set(b, [a])
  }
  for (const chain of chains) {
    for (let index = 0; index + 1 < chain.keys.length; index++) link(chain.keys[index], chain.keys[index + 1])
  }

  const indices = (): Map<string, number> => {
    const map = new Map<string, number>()
    for (const layer of layers) layer.forEach((slot, index) => map.set(slot.key, index))
    return map
  }

  const reorder = (layer: Slot[], neighbours: Map<string, string[]>, index: Map<string, number>): void => {
    const scored = layer.map((slot, position) => {
      const adjacent = neighbours.get(slot.key) ?? []
      const barycenter = adjacent.length
        ? adjacent.reduce((sum, key) => sum + (index.get(key) ?? 0), 0) / adjacent.length
        : position
      return { slot, barycenter, position }
    })
    scored.sort((a, b) => a.barycenter - b.barycenter || a.position - b.position)
    layer.splice(0, layer.length, ...scored.map(entry => entry.slot))
  }

  for (let pass = 0; pass < 4; pass++) {
    if (pass % 2 === 0) {
      let index = indices()
      for (let layer = 1; layer < layerCount; layer++) {
        reorder(layers[layer], prevAdjacent, index)
        index = indices()
      }
    } else {
      let index = indices()
      for (let layer = layerCount - 2; layer >= 0; layer--) {
        reorder(layers[layer], nextAdjacent, index)
        index = indices()
      }
    }
  }

  // 4. Coordinates: layers are bands along one axis, slots stack on the other.
  const bandSize = layers.map(layer => Math.max(1, ...layer.map(slot => (horizontal ? slot.width : slot.height))))
  const stackSize = (layer: Slot[]): number => {
    let total = 0
    for (const slot of layer) total += horizontal ? slot.height : slot.width
    return total + nodeGap * Math.max(0, layer.length - 1)
  }
  const contentSize = Math.max(0, ...layers.map(stackSize))

  const bandStart: number[] = []
  let cursor = padding
  for (let layer = 0; layer < layerCount; layer++) {
    bandStart[layer] = cursor
    cursor += bandSize[layer] + layerGap
  }
  const bandsTotal = cursor - layerGap - padding

  const position = new Map<string, Point>()
  for (let layer = 0; layer < layerCount; layer++) {
    const slotsInLayer = layers[layer]
    let along = padding + (contentSize - stackSize(slotsInLayer)) / 2
    for (const slot of slotsInLayer) {
      const across = bandStart[layer] + (bandSize[layer] - (horizontal ? slot.width : slot.height)) / 2
      position.set(slot.key, horizontal ? { x: across, y: along } : { x: along, y: across })
      along += (horizontal ? slot.height : slot.width) + nodeGap
    }
  }

  const boxOf = (key: string): Box => {
    const slot = slots.get(key)!
    const point = position.get(key)!
    return { x: point.x, y: point.y, width: slot.width, height: slot.height }
  }
  const centerOf = (key: string): Point => {
    const box = boxOf(key)
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }

  const boxes = new Map<string, Box>()
  for (const node of nodes) boxes.set(node.id, boxOf(`n:${node.id}`))

  // 5. Ports: spread multiple edges along the side of a node instead of stacking them.
  const outgoing = new Map<string, Chain[]>()
  const incoming = new Map<string, Chain[]>()
  const pushChain = (map: Map<string, Chain[]>, key: string, chain: Chain): void => {
    const list = map.get(key)
    if (list) list.push(chain)
    else map.set(key, [chain])
  }
  for (const chain of chains) {
    pushChain(outgoing, chain.keys[0], chain)
    pushChain(incoming, chain.keys[chain.keys.length - 1], chain)
  }

  const portOffsets = new Map<string, { start: number; end: number }>()
  const spreadByKey = new Map(nodes.map(spec => [`n:${spec.id}`, spec.portSpread ?? 1]))
  const distribute = (list: Chain[], side: 'start' | 'end', extent: number, spread: number): void => {
    const neighbour = (chain: Chain): Point => centerOf(chain.keys[side === 'start' ? 1 : chain.keys.length - 2])
    const sorted = [...list].sort((a, b) => (horizontal ? neighbour(a).y - neighbour(b).y : neighbour(a).x - neighbour(b).x))
    const span = Math.max(0, extent - 26)
    const spacing = sorted.length > 1 ? Math.min(12, span / (sorted.length - 1)) : 0
    sorted.forEach((chain, index) => {
      const entry = portOffsets.get(chain.edge.id) ?? { start: 0, end: 0 }
      entry[side] = (index - (sorted.length - 1) / 2) * spacing * spread
      portOffsets.set(chain.edge.id, entry)
    })
  }
  for (const [key, list] of outgoing) distribute(list, 'start', horizontal ? boxOf(key).height : boxOf(key).width, spreadByKey.get(key) ?? 1)
  for (const [key, list] of incoming) distribute(list, 'end', horizontal ? boxOf(key).height : boxOf(key).width, spreadByKey.get(key) ?? 1)

  // 6. Route edges as orthogonal polylines through the gutters between layers.
  const routed: RoutedEdge[] = []
  const gutterAfter = (layer: number): number => bandStart[layer] + bandSize[layer] + layerGap / 2

  for (const chain of chains) {
    const offsets = portOffsets.get(chain.edge.id) ?? { start: 0, end: 0 }
    const source = boxOf(chain.keys[0])
    const target = boxOf(chain.keys[chain.keys.length - 1])
    const points: Point[] = []
    if (horizontal) {
      let current: Point = { x: source.x + source.width, y: source.y + source.height / 2 + offsets.start }
      points.push(current)
      for (let index = 1; index < chain.keys.length; index++) {
        const isTarget = index === chain.keys.length - 1
        const gutter = gutterAfter(slots.get(chain.keys[index - 1])!.layer)
        const next: Point = isTarget
          ? { x: target.x, y: target.y + target.height / 2 + offsets.end }
          : centerOf(chain.keys[index])
        points.push({ x: gutter, y: current.y }, { x: gutter, y: next.y }, next)
        current = next
      }
    } else {
      let current: Point = { x: source.x + source.width / 2 + offsets.start, y: source.y + source.height }
      points.push(current)
      for (let index = 1; index < chain.keys.length; index++) {
        const isTarget = index === chain.keys.length - 1
        const gutter = gutterAfter(slots.get(chain.keys[index - 1])!.layer)
        const next: Point = isTarget
          ? { x: target.x + target.width / 2 + offsets.end, y: target.y }
          : centerOf(chain.keys[index])
        points.push({ x: current.x, y: gutter }, { x: next.x, y: gutter }, next)
        current = next
      }
    }
    const cleaned = cleanup(points)
    routed.push({ ...chain.edge, points: cleaned, labelAt: midpointAlong(cleaned), back: false, selfLoop: false })
  }

  // Self loops: a small rounded rectangle hanging off the node.
  for (const edge of selfEdges) {
    const box = boxes.get(edge.from)!
    const points: Point[] = horizontal
      ? [
          { x: box.x + box.width, y: box.y + box.height * 0.3 },
          { x: box.x + box.width + 26, y: box.y + box.height * 0.3 },
          { x: box.x + box.width + 26, y: box.y + box.height + 16 },
          { x: box.x + box.width / 2, y: box.y + box.height + 16 },
          { x: box.x + box.width / 2, y: box.y + box.height },
        ]
      : [
          { x: box.x + box.width * 0.3, y: box.y + box.height },
          { x: box.x + box.width * 0.3, y: box.y + box.height + 26 },
          { x: box.x + box.width + 16, y: box.y + box.height + 26 },
          { x: box.x + box.width + 16, y: box.y + box.height / 2 },
          { x: box.x + box.width, y: box.y + box.height / 2 },
        ]
    routed.push({ ...edge, points, labelAt: midpointAlong(points), back: false, selfLoop: true })
  }

  // Back edges: routed around the diagram in their own lane so they never cross a box.
  let backIndex = 0
  for (const edge of plainEdges.filter(candidate => back.has(candidate.id))) {
    const source = boxes.get(edge.from)!
    const target = boxes.get(edge.to)!
    const targetLayer = depth.get(edge.to) ?? 0
    const sourceLayer = depth.get(edge.from) ?? 0
    const points: Point[] = []
    if (horizontal) {
      const lane = padding + contentSize + 20 + backIndex * 18
      const start: Point = { x: source.x + source.width, y: source.y + source.height / 2 }
      const entry: Point = { x: target.x, y: target.y + target.height / 2 }
      const rise = Math.max(10, bandStart[targetLayer] - layerGap / 2 - backIndex * 10)
      points.push(
        start,
        { x: gutterAfter(sourceLayer), y: start.y },
        { x: gutterAfter(sourceLayer), y: lane },
        { x: rise, y: lane },
        { x: rise, y: entry.y },
        entry,
      )
    } else {
      const lane = padding + contentSize + 20 + backIndex * 18
      const start: Point = { x: source.x + source.width / 2, y: source.y + source.height }
      const entry: Point = { x: target.x + target.width / 2, y: target.y }
      const rise = Math.max(10, bandStart[targetLayer] - layerGap / 2 - backIndex * 10)
      points.push(
        start,
        { x: start.x, y: gutterAfter(sourceLayer) },
        { x: lane, y: gutterAfter(sourceLayer) },
        { x: lane, y: rise },
        { x: entry.x, y: rise },
        entry,
      )
    }
    const cleaned = cleanup(points)
    routed.push({ ...edge, points: cleaned, labelAt: midpointAlong(cleaned), back: true, selfLoop: false })
    backIndex++
  }

  // 7. Canvas: cover the band grid plus anything routed outside it.
  let width = padding * 2 + (horizontal ? bandsTotal : contentSize)
  let height = padding * 2 + (horizontal ? contentSize : bandsTotal)
  for (const box of boxes.values()) {
    width = Math.max(width, box.x + box.width + padding)
    height = Math.max(height, box.y + box.height + padding)
  }
  for (const edge of routed) {
    for (const point of edge.points) {
      width = Math.max(width, point.x + padding)
      height = Math.max(height, point.y + padding)
    }
  }

  return { boxes, edges: routed, width: Math.ceil(width), height: Math.ceil(height) }
}

// ---------------------------------------------------------------------------
// class diagrams
// ---------------------------------------------------------------------------

export function layoutClassDiagram(classes: ClassNode[], relations: ClassRelation[], direction: Direction): LayeredLayout {
  const nodes: NodeSpec[] = classes.map(node => ({ id: node.name, ...classBoxSize(node) }))
  const known = new Set(nodes.map(node => node.id))
  for (const relation of relations) {
    for (const name of [relation.from, relation.to]) {
      if (known.has(name)) continue
      known.add(name)
      nodes.push({ id: name, width: 150, height: 34 })
    }
  }

  const marker = (kind: ClassRelationKind): EdgeMarker =>
    kind === 'extends' ? 'triangle' : kind === 'association' || kind === 'dependency' ? 'arrow' : 'none'

  const edges: EdgeSpec[] = relations.map((relation, index) => ({
    id: `r:${index}`,
    from: relation.from,
    to: relation.to,
    label: relation.label,
    dashed: relation.dashed,
    marker: marker(relation.kind),
    markerAt: relation.kind === 'extends' ? 'start' : 'end',
  }))

  return layeredLayout(nodes, edges, { direction, nodeGap: 40, layerGap: 88, padding: 28 })
}

// ---------------------------------------------------------------------------
// sequence diagrams
// ---------------------------------------------------------------------------

export interface SequenceParticipantLayout {
  name: string
  centerX: number
  width: number
  top: Box
  bottom: Box
}

export interface SequenceMessageLayout {
  from: string
  to: string
  text: string
  reply: boolean
  y: number
  fromX: number
  toX: number
  selfLoop: boolean
}

export interface SequenceNoteLayout {
  text: string
  /** Participant the note sits over, or null for a full-width note. */
  over: string | null
  /** Row center line. */
  y: number
  x: number
  width: number
  height: number
}

export interface SequenceLayout {
  participants: SequenceParticipantLayout[]
  messages: SequenceMessageLayout[]
  notes: SequenceNoteLayout[]
  width: number
  height: number
  lifelineTop: number
  lifelineBottom: number
  participantHeight: number
}

export function layoutSequence(
  participants: string[],
  messages: Array<{ from: string; to: string; text: string; reply: boolean }>,
  notes: Array<{ over: string | null; text: string; after: number }> = [],
): SequenceLayout {
  const padding = 24
  const gap = 28
  const boxHeight = 32
  const rowHeight = 36

  const widths = participants.map(name => Math.max(84, textWidth(name) + 32))
  const centers: number[] = []
  let cursor = padding
  for (const width of widths) {
    centers.push(cursor + width / 2)
    cursor += width + gap
  }
  const contentLeft = padding
  const contentRight = Math.max(contentLeft + 120, cursor - gap)

  const lifelineTop = padding + boxHeight
  const firstMessageY = lifelineTop + 30

  // Notes and messages share one vertical timeline: a note sits after the
  // messages it followed in the source.
  const notesByRow = new Map<number, typeof notes>()
  for (const note of notes) {
    const list = notesByRow.get(note.after) ?? []
    list.push(note)
    notesByRow.set(note.after, list)
  }

  const messageLayouts: SequenceMessageLayout[] = []
  const noteLayouts: SequenceNoteLayout[] = []
  let row = 0
  for (let index = 0; index <= messages.length; index++) {
    for (const note of notesByRow.get(index) ?? []) {
      const y = firstMessageY + row * rowHeight
      row++
      const overIndex = note.over === null ? -1 : participants.indexOf(note.over)
      if (overIndex < 0) {
        noteLayouts.push({ text: note.text, over: note.over, y, x: contentLeft, width: contentRight - contentLeft, height: 24 })
      } else {
        const width = textWidth(note.text, 12) + 24
        const x = Math.max(padding, centers[overIndex] - width / 2)
        noteLayouts.push({ text: note.text, over: note.over, y, x, width, height: 24 })
      }
    }
    const message = messages[index]
    if (!message) continue;
    const fromIndex = participants.indexOf(message.from)
    const toIndex = participants.indexOf(message.to)
    messageLayouts.push({
      from: message.from,
      to: message.to,
      text: message.text,
      reply: message.reply,
      y: firstMessageY + row * rowHeight,
      fromX: centers[fromIndex] ?? padding,
      toX: centers[toIndex] ?? padding,
      selfLoop: message.from === message.to,
    })
    row++
  }

  const lastY = row > 0 ? firstMessageY + (row - 1) * rowHeight : firstMessageY - rowHeight + 16
  const lifelineBottom = lastY + 28
  const height = lifelineBottom + boxHeight + padding
  let width = Math.max(180, 2 * padding + widths.reduce((sum, value) => sum + value, 0) + gap * Math.max(0, participants.length - 1))
  for (const message of messageLayouts) {
    // A self message draws its label to the right of the loop; keep that inside the canvas.
    if (message.selfLoop && message.text) width = Math.max(width, message.fromX + 42 + textWidth(message.text, 12) + padding)
  }
  for (const note of noteLayouts) width = Math.max(width, note.x + note.width + padding)

  const participantLayouts: SequenceParticipantLayout[] = participants.map((name, index) => ({
    name,
    centerX: centers[index],
    width: widths[index],
    top: { x: centers[index] - widths[index] / 2, y: padding, width: widths[index], height: boxHeight },
    bottom: { x: centers[index] - widths[index] / 2, y: lifelineBottom, width: widths[index], height: boxHeight },
  }))

  return { participants: participantLayouts, messages: messageLayouts, notes: noteLayouts, width, height, lifelineTop, lifelineBottom, participantHeight: boxHeight }
}
