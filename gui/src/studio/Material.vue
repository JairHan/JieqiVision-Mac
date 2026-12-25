<script setup>
import { inject, computed } from 'vue'
import { names, side, team, hidden, darkCount, sumPool } from './position.js'
const { s, pos, openPool, variant, reviewCapture } = inject('studio')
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
      const editable =
        hidden(n.taken) &&
        !secret &&
        s.ai === 'off' &&
        !s.review &&
        !s.training &&
        !s.pending
      arr.push({
        id: i,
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
  return arr.reverse()
})
const label = (c) =>
  dark.value
    ? '暗池中候选 ' +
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
        :disabled="s.review || s.training"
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
    <section v-if="captured.length" class="capture-list">
      <h3>吃子记录 · {{ captured.length }} 枚</h3>
      <div>
        <template v-for="r in captured" :key="r.id">
          <button
            v-if="r.editable"
            type="button"
            :class="[side(r.c), { unknown: r.unknown }]"
            :title="r.title"
            @click="reviewCapture(r.id)"
          >
            {{ names[r.c] }}
          </button>
          <span
            v-else
            :class="[side(r.c), { unknown: r.unknown }]"
            :title="r.title"
          >
            {{ names[r.c] }}
          </span>
        </template>
      </div>
    </section>
  </section>
</template>
