<script setup>
import { ref, inject, computed } from 'vue'
import {
  roleAt,
  side,
  names,
  coord,
  col,
  row,
  hidden,
  atView,
  parseMove,
  digits,
  legal,
} from './position.js'
const {
  s,
  prefs,
  activePos: p,
  pos,
  targets,
  check,
  current,
  link,
  e,
  skippedOpponent,
  handleSquare,
  move,
  pushArrow,
} = inject('studio')
const board = ref(),
  drag = ref(null),
  hover = ref(-1)
const x = (i) => 76 + col(atView(i, s.flipped)) * 100
const y = (i) => 76 + row(atView(i, s.flipped)) * 100
const arrowColor = computed(() =>
  prefs.surface === 'jade' ? '#79f6ca' : '#038368',
)
const files = [0, 1, 2, 3, 4, 5, 6, 7, 8]
const ranks = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]
const marks = [19, 25, 27, 29, 31, 33, 35, 54, 56, 58, 60, 62, 64, 70]
const last = computed(() => {
  const m = s.preview ? s.preview.seq[s.preview.index - 1] : current.value.move
  return m && !s.editing ? parseMove(m) : []
})
const ink = (c) => (side(c) === 'red' ? '#ac281c' : '#242223')
const chars = {
  K: '帥',
  k: '將',
  C: '炮',
  c: '砲',
  R: '俥',
  r: '車',
  N: '傌',
  n: '馬',
  A: '仕',
  a: '士',
  B: '相',
  b: '象',
  P: '兵',
  p: '卒',
}
const text = (c, i) =>
  hidden(c)
    ? prefs.hints || hover.value === i || s.selected === i
      ? names[roleAt(p.value.cells, i)]
      : ''
    : prefs.style === 'simple'
      ? names[c]
      : chars[c]
const inDanger = (i) =>
  !s.editing &&
  !s.preview &&
  check.value &&
  p.value.cells[i] === (p.value.turn === 'red' ? 'K' : 'k')
const pieces = computed(() =>
  p.value.cells.map((c, i) => ({ i, c })).filter((t) => t.c !== '.'),
)
// 箭杆在箭头内部结束，尖端 (36, 17) 恰好落在目标交点。
const headReach = 26
function path(a, b) {
  const ax = x(a),
    ay = y(a),
    bx = x(b),
    by = y(b),
    n = Math.hypot(bx - ax, by - ay),
    ux = (bx - ax) / n,
    uy = (by - ay) / n
  return `M${ax + 28 * ux} ${ay + 28 * uy} L${bx - headReach * ux} ${by - headReach * uy}`
}
const arrows = computed(() => {
  if (s.editing || s.preview) return []
  const all = (current.value.arrows || []).map((a) => ({ a, t: 'note' }))
  if (s.training) {
    if (s.training.hint) all.push({ a: parseMove(s.training.target), t: 'go' })
    return all
  }

  if (
    prefs.arrows &&
    !prefs.blind &&
    !skippedOpponent.value &&
    s.selected < 0 &&
    !s.review &&
    (!link.ui.mode ||
      (link.ui.locked &&
        link.ui.known &&
        !link.ui.pending &&
        link.ui.phase !== 'lost'))
  ) {
    const list = e.fen === current.value.fen ? e.pv : []
    const uci =
      e.fen === current.value.fen
        ? e.best || list[0]?.pv[0]
        : current.value.score?.model === e.model
          ? current.value.score?.move
          : null
    if (uci && legal(pos.value, ...parseMove(uci))) {
      if (
        prefs.replyArrow &&
        list[0]?.pv[1] &&
        !hidden(pos.value.cells[parseMove(uci)[0]])
      )
        all.push({ a: parseMove(list[0].pv[1]), t: 'reply' })
      all.push({ a: parseMove(uci), t: 'go' })
    }
  }
  if (drag.value?.mark && hover.value >= 0)
    all.push({ a: [drag.value.i, hover.value], t: 'note' })
  return all
})
function locate(e) {
  const rect = board.value.getBoundingClientRect()
  const fx = (((e.clientX - rect.left) / rect.width) * 952 - 76) / 100,
    fy = (((e.clientY - rect.top) / rect.height) * 1052 - 76) / 100
  const a = Math.round(fx),
    b = Math.round(fy)
  return a < 0 || a > 8 || b < 0 || b > 9 ? -1 : atView(b * 9 + a, s.flipped)
}
function down(e) {
  if (e.button !== 0 && e.button !== 2) return
  const i = locate(e)
  if (i < 0) return
  board.value.setPointerCapture(e.pointerId)
  drag.value = { i, mark: e.button === 2 || e.shiftKey }
  hover.value = i
}
function up(e) {
  if (!drag.value) return
  const { i, mark } = drag.value,
    j = locate(e)
  drag.value = null
  if (j < 0) return
  if (mark) pushArrow(i, j)
  else if (i === j || s.editing) handleSquare(j)
  else if (side(p.value.cells[i]) === p.value.turn) {
    s.selected = i
    handleSquare(j)
  }
}
function border(i) {
  const cc = col(i),
    r = row(i),
    px = 76 + cc * 100,
    py = 76 + r * 100
  let d = ''
  for (const side of [-1, 1]) {
    if (cc + side < 0 || cc + side > 8) continue
    for (const up of [-1, 1])
      d +=
        'M' +
        (px + side * 25) +
        ' ' +
        (py + up * 8) +
        'h' +
        -17 * side +
        'v' +
        up * 17
  }
  return d
}
function teamText(c, i) {
  return (
    (side(c) === 'red' ? '红' : '黑') +
    (hidden(c) ? '暗子' : names[c]) +
    ' ' +
    coord(i)
  )
}
const discs = computed(() =>
  prefs.surface === 'jade'
    ? 'porcelain'
    : prefs.surface === 'paper'
      ? 'paper'
      : 'wood',
)
</script>
<template>
  <svg
    ref="board"
    class="study-board"
    viewBox="0 0 952 1052"
    xmlns="http://www.w3.org/2000/svg"
    aria-label="棋盘，单击或拖动走子，右键拖动标记"
    role="application"
    @contextmenu.prevent
    @pointerdown.prevent="down"
    @pointermove="hover = locate($event)"
    @pointerup.prevent="up"
    @pointerleave="hover = -1"
    @pointercancel="drag = null"
    @lostpointercapture="drag = null"
  >
    <defs>
      <linearGradient id="maple" x2=".82" y2="1">
        <stop stop-color="#f8dbab" />
        <stop offset=".51" stop-color="#f2cb90" />
        <stop offset="1" stop-color="#e7b976" />
      </linearGradient>
      <linearGradient id="jade" x2=".78" y2="1">
        <stop stop-color="#225e54" />
        <stop offset=".49" stop-color="#174a43" />
        <stop offset="1" stop-color="#0c3835" />
      </linearGradient>
      <linearGradient id="paper" x2=".9" y2="1">
        <stop stop-color="#faf7ee" />
        <stop offset="1" stop-color="#e9e3d6" />
      </linearGradient>
      <radialGradient id="wood" cx=".34" cy=".25" r=".8">
        <stop stop-color="#fff4d6" />
        <stop offset=".74" stop-color="#ffe4ad" />
        <stop offset="1" stop-color="#e8b772" />
      </radialGradient>
      <radialGradient id="porcelain" cx=".32" cy=".21" r=".85">
        <stop stop-color="#fffef9" />
        <stop offset=".75" stop-color="#f4f0de" />
        <stop offset="1" stop-color="#c6d1c0" />
      </radialGradient>
      <linearGradient id="rim" x2=".3" y2="1">
        <stop stop-color="#ffefc0" />
        <stop offset=".5" stop-color="#d79d5d" />
        <stop offset="1" stop-color="#9c5f2d" />
      </linearGradient>
      <linearGradient id="porcelain-rim" x2=".7" y2="1">
        <stop stop-color="#e6eee6" />
        <stop offset="1" stop-color="#77978a" />
      </linearGradient>
      <pattern
        id="grain"
        width="200"
        height="530"
        patternUnits="userSpaceOnUse"
      >
        <path
          v-for="n in 24"
          :key="n"
          :d="'M' + n * 8.5 + ' -4 q' + ((n % 4) - 2) * 7 + ' 117 0 267 t0 275'"
          :stroke="n % 2 ? '#9a5619' : '#fff4db'"
          :stroke-width="((n % 5) + 1) * 0.73"
          opacity=".054"
          fill="none"
        />
      </pattern>
      <g id="medallion" fill="none" stroke="currentColor">
        <circle r="31" stroke-width="1.25" />
        <circle r="28" stroke-width="1" />
        <path
          v-for="i in 4"
          :key="i"
          :transform="'rotate(' + 90 * i + ')'"
          d="M-9 -30h5l4 -4 4 4h5 M-4 -28l4 4 4 -4"
          stroke-width="1.5"
        />
      </g>
      <marker
        v-for="k in ['go', 'reply', 'note']"
        :key="k"
        :id="'arr-' + k"
        markerUnits="userSpaceOnUse"
        markerWidth="38"
        markerHeight="34"
        :refX="36 - headReach"
        refY="17"
        orient="auto"
      >
        <path
          d="M1 1 36 17 1 33 7 17Z"
          :fill="
            k === 'go' ? arrowColor : k === 'reply' ? '#5a69c3' : '#227bbe'
          "
        />
      </marker>
    </defs>
    <rect
      x="1"
      y="1"
      width="950"
      height="1050"
      rx="22"
      :fill="'url(#' + prefs.surface + ')'"
      stroke="#4e2d1826"
      stroke-width="2"
    />
    <rect
      v-if="prefs.surface === 'maple'"
      x="2"
      y="2"
      width="948"
      height="1048"
      rx="21"
      fill="url(#grain)"
    />
    <g
      :style="{
        color:
          prefs.surface === 'jade'
            ? '#bfd7bc'
            : prefs.surface === 'paper'
              ? '#48473f'
              : '#75491d',
      }"
    >
      <g stroke="currentColor" fill="none" stroke-width="2.4" opacity=".82">
        <rect x="67" y="67" width="818" height="918" stroke-width="3" />
        <path
          v-for="r in ranks"
          :key="'r' + r"
          :d="'M76 ' + (76 + r * 100) + 'h800'"
        />
        <path
          v-for="c in files"
          :key="'f' + c"
          :d="
            'M' +
            (76 + c * 100) +
            ' 76' +
            (c === 0 || c === 8 ? 'v900' : 'v400m0 100v400')
          "
        />
        <path
          d="M376 76l200 200m0 -200 -200 200M376 776l200 200m0 -200 -200 200"
        />
        <path v-for="k in marks" :key="'m' + k" :d="border(k)" />
      </g>
      <g
        fill="currentColor"
        text-anchor="middle"
        opacity=".74"
        class="board-kai"
      >
        <text x="269" y="546" font-size="55">楚　河</text>
        <text x="682" y="546" font-size="55">汉　界</text>
      </g>
      <g
        v-if="prefs.coords"
        fill="currentColor"
        text-anchor="middle"
        font-size="21"
        font-weight="500"
        opacity=".9"
      >
        <g v-for="i in files" :key="'no' + i">
          <text :x="76 + 100 * i" y="24">
            {{ s.flipped ? digits[i + 1] : i + 1 }}
          </text>
          <text :x="76 + 100 * i" y="1045">
            {{ s.flipped ? 9 - i : digits[9 - i] }}
          </text>
        </g>
      </g>
    </g>
    <g v-if="last.length && last[0] >= 0">
      <circle
        :cx="x(last[0])"
        :cy="y(last[0])"
        r="16"
        fill="#008764"
        stroke="#e5ffea"
        stroke-width="3"
      />
      <circle
        :cx="x(last[1])"
        :cy="y(last[1])"
        r="48"
        fill="#05af8620"
        stroke="#00a67c"
        stroke-width="5"
      />
    </g>
    <g
      v-for="{ i, c } in pieces"
      :key="i"
      :transform="
        'translate(' + x(i) + ' ' + (y(i) - (s.selected === i ? 6 : 0)) + ')'
      "
      class="man"
      :class="{ hover: hover === i }"
      :data-square="coord(i)"
    >
      <ellipse cy="6" rx="45" ry="45" fill="#38210d" opacity=".17" />
      <circle
        cy="3"
        r="44"
        :fill="discs === 'wood' ? 'url(#rim)' : 'url(#porcelain-rim)'"
        stroke="#422d1944"
        stroke-width="1.8"
      />
      <circle
        cy="-1"
        r="42.3"
        :fill="'url(#' + discs + ')'"
        :stroke="s.selected === i ? '#0da273' : '#fff5d4'"
        :stroke-width="s.selected === i ? 5 : 1.8"
      />
      <circle
        cy="-1"
        r="36.9"
        fill="none"
        :stroke="ink(c)"
        :stroke-width="hidden(c) ? 2.35 : 2.2"
        :opacity="hidden(c) ? 0.85 : 0.74"
      />
      <use
        v-if="hidden(c)"
        href="#medallion"
        y="-1"
        :style="{ color: ink(c) }"
        opacity=".75"
      />
      <text
        v-if="!prefs.blind || s.editing || s.training || hover === i"
        class="board-kai"
        text-anchor="middle"
        :fill="ink(c)"
        :font-size="hidden(c) ? 36 : 57"
        :y="hidden(c) ? 12 : 19.5"
        :opacity="hidden(c) ? 0.74 : 1"
        font-weight="700"
      >
        {{ text(c, i) }}
      </text>
      <circle
        v-if="inDanger(i)"
        fill="none"
        r="48"
        stroke="#e2462b"
        stroke-width="5"
        stroke-dasharray="14 5"
      />
      <circle
        v-if="s.selected === i"
        fill="none"
        r="48"
        stroke="#00a878"
        stroke-width="5"
      />
      <title>{{ teamText(c, i) }}</title>
    </g>
    <g
      v-if="s.selected >= 0 && prefs.guide"
      fill="#028566"
      stroke="#fff"
      stroke-width="2.5"
    >
      <circle
        v-for="i in targets"
        :key="i"
        :cx="x(i)"
        :cy="y(i)"
        :r="p.cells[i] === '.' ? 13 : 47"
        :fill-opacity="p.cells[i] === '.' ? 0.9 : 0.15"
        :stroke="p.cells[i] === '.' ? '#e0ffec' : '#008462'"
        :stroke-width="p.cells[i] === '.' ? 2 : 6"
      />
    </g>
    <g
      v-for="({ a, t }, id) in arrows"
      :key="'arr' + id"
      :opacity="t === 'go' ? 0.91 : 0.78"
      fill="none"
      :stroke="t === 'go' ? arrowColor : t === 'reply' ? '#5a69c3' : '#227bbe'"
      stroke-linecap="round"
    >
      <circle
        v-if="a[0] === a[1]"
        :cx="x(a[0])"
        :cy="y(a[0])"
        r="46"
        stroke-width="6"
      />
      <path
        v-else
        :d="path(a[0], a[1])"
        :stroke-width="t === 'go' ? 11 : 8"
        :stroke-dasharray="t === 'reply' ? '16 11' : ''"
        :marker-end="'url(#arr-' + t + ')'"
      />
    </g>
  </svg>
</template>
<style scoped>
.study-board {
  width: 100%;
  height: auto;
  display: block;
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  overflow: visible;
  cursor: crosshair;
  filter: drop-shadow(0 4px 7px rgba(68, 42, 6, 0.09));
}
.board-kai {
  font-family: 'STKaiti', 'Kaiti SC', 'Songti SC', 'STSong', serif;
}
.man {
  cursor: pointer;
}
.hover > circle:first-of-type {
  stroke: #48b48e;
  stroke-width: 3;
}
</style>
