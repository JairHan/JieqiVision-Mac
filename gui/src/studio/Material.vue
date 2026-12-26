<script setup>
import { capturesAt } from './notation.js'
import { poolLabel } from './inventory.js'
import { perspectiveOf } from './records.js'
import { inject, computed } from 'vue'
import {
  names,
  side,
  sides,
  hidden,
  team,
  darkCount,
  sumPool,
} from './position.js'
const {
  s,
  prefs,
  link,
  pos: real,
  activePos,
  openPool,
  reviewCapture,
  variant,
  mySide,
} = inject('studio')
const pos = computed(() =>
  perspectiveOf(
    s.editing ? real.value : activePos.value,
    s.ai === 'off' ? 'full' : s.ai === 'both' ? 'public' : mySide.value,
  ),
)
const dark = computed(() => variant.value === 'jieqi')
const order = ['R', 'N', 'C', 'B', 'A', 'P']
const count = (c) =>
  dark.value
    ? pos.value.pool[c] || 0
    : pos.value.cells.filter((x) => x === c).length
const captured = computed(() => {
  const rows = { red: [], black: [] }
  for (let i = s.doc.cursor; i > 0; i = s.doc.nodes[i].parent) {
    const node = s.doc.nodes[i]
    for (const [index, n] of capturesAt(s.doc, i).entries()) {
      const secret =
        n.capture &&
        s.ai !== 'off' &&
        (s.ai === 'both' || s.ai !== side(n.capture))
      const face = secret ? n.taken : n.capture || n.taken
      const editable =
        hidden(n.taken) &&
        !node.pair &&
        !!node.move &&
        !secret &&
        s.ai === 'off' &&
        !s.review &&
        !s.training &&
        !s.preview &&
        !link.control.armed.value &&
        !link.series.state.armed &&
        !s.pending
      rows[side(n.taken)].push({
        id: i,
        key: i + '-' + index,
        c: face,
        editable,
        unknown: hidden(face),
        title:
          n.label +
          ' · ' +
          team(side(face)) +
          names[face] +
          (editable
            ? hidden(n.taken) && !n.capture
              ? ' · 点击确认身份'
              : ' · 点击修改身份'
            : ''),
      })
    }
  }
  for (const color of sides) rows[color].reverse()
  return rows
})
const capturedCount = computed(
  () => captured.value.red.length + captured.value.black.length,
)
const label = (c) =>
  dark.value
    ? sumPool(pos.value.pool, side(c)) !== darkCount(pos.value.cells, side(c))
      ? '暗池中候选 ' + names[c] + ' ' + count(c) + ' 枚，暗吃身份未明'
      : '暗池中候选 ' +
        names[c] +
        ' ' +
        count(c) +
        ' 枚，翻出权重 ' +
        Math.round(
          (100 * count(c)) / Math.max(1, sumPool(pos.value.pool, side(c))),
        ) +
        '%'
    : names[c] + ' ' + count(c) + ' 枚'
</script>
<template>
  <section class="group">
    <div class="group-heading">
      <h3>{{ dark ? '暗子池' : '盘面子力' }}</h3>
      <button
        v-if="dark"
        class="textlink"
        @click="openPool"
        :disabled="!!s.review || !!s.training || !!s.preview || s.ai !== 'off'"
      >
        <i aria-hidden="true" class="mdi mdi-tune-variant"></i>校正
      </button>
      <span v-else class="muted smalltext">盘上剩余数量</span>
    </div>
    <div class="material">
      <div class="material-row" v-for="c in sides" :key="c">
        <b :class="c">{{ team(c)[0] }}</b>
        <div
          v-for="m in order.map((k) => (c === 'red' ? k : k.toLowerCase()))"
          :title="label(m)"
          class="material-token"
          :class="[c, { gone: !count(m) }]"
          :key="m"
        >
          <span>{{ names[m] }}</span
          ><sub>{{ count(m) }}</sub>
        </div>
      </div>
    </div>
    <div class="inventory-detail" v-if="dark">
      <div v-for="item in poolLabel(pos)" :key="item.color">
        <b :class="item.color">{{ team(item.color) }}</b
        >　盘上 {{ item.actual }} 暗　<span>已知暗吃 {{ item.known }}</span
        >　<span>未知 {{ item.unknown }}</span>
      </div>
      <label class="switch" v-if="link.ui.mode"
        ><input type="checkbox" v-model="prefs.autoPool" /><span></span
        >自动校正暗子池</label
      >
      <p class="good" v-if="link.ui.mode && link.ui.poolMessage">
        {{ link.ui.poolMessage }}
      </p>
    </div>
    <p
      v-if="
        dark &&
        sides.some((c) => sumPool(pos.pool, c) > darkCount(pos.cells, c))
      "
      class="muted smalltext"
    >
      含身份未公开的吃子，暗池数量可能多于盘上暗子。
    </p>
    <section v-if="capturedCount" class="capture-list">
      <h3>吃子记录 · {{ capturedCount }} 枚</h3>
      <div
        v-for="color in sides"
        :key="color"
        class="capture-row"
        :data-side="color"
      >
        <b :class="color">{{ team(color) }}被吃</b>
        <div class="capture-pieces">
          <template v-for="r in captured[color]" :key="r.key">
            <button
              v-if="r.editable"
              type="button"
              :class="[color, { unknown: r.unknown }]"
              :title="r.title"
              @click="reviewCapture(r.id)"
            >
              {{ names[r.c] }}
            </button>
            <span
              v-else
              :class="[color, { unknown: r.unknown }]"
              :title="r.title"
            >
              {{ names[r.c] }}
            </span>
          </template>
        </div>
        <small>{{ captured[color].length }} 枚</small>
      </div>
    </section>
  </section>
</template>
<style scoped>
.inventory-detail {
  display: grid;
  gap: 7px;
  font-size: 12.5px;
  color: var(--muted);
  margin: 9px 0;
  font-variant-numeric: tabular-nums;
}
</style>
