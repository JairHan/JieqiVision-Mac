<script setup>
import { poolLabel } from './inventory.js'
import { perspectiveOf } from './records.js'
import { inject, computed } from 'vue'
import { names, side, team, darkCount, sumPool } from './position.js'
const {
  s,
  prefs,
  link,
  pos: real,
  activePos,
  openPool,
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
  const arr = []
  for (let i = s.doc.cursor; i > 0; i = s.doc.nodes[i].parent) {
    const n = s.doc.nodes[i]
    if (n.taken && n.taken !== '.') {
      const secret =
        n.capture &&
        s.ai !== 'off' &&
        (s.ai === 'both' || s.ai !== side(n.capture))
      const face = secret ? n.taken : n.capture || n.taken
      arr.push({
        id: i,
        c: face,
        title: n.label + ' · ' + team(side(face)) + names[face],
      })
    }
  }
  return arr.reverse()
})
const label = (c) =>
  dark.value
    ? sumPool(pos.value.pool, side(c)) !== darkCount(pos.value.cells, side(c))
      ? '暗吃未明，候选数 ' + count(c)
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
      <div class="material-row" v-for="c in ['red', 'black']" :key="c">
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
        ['red', 'black'].some(
          (c) => sumPool(pos.pool, c) > darkCount(pos.cells, c),
        )
      "
      class="muted smalltext"
    >
      含身份未公开的吃子，暗池数量可能多于盘上暗子。
    </p>
    <details v-if="captured.length" class="capture-list">
      <summary>吃子记录 · {{ captured.length }} 枚</summary>
      <div>
        <span
          v-for="r in captured"
          :key="r.id"
          :class="side(r.c)"
          :title="r.title"
          >{{ names[r.c] }}</span
        >
      </div>
    </details>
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
