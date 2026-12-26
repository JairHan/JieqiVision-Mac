<script setup>
import { inject, computed } from 'vue'
import { notation, team } from './position.js'
const api = inject('studio'),
  d = inject('desk')
const {
  s,
  link,
  e,
  line,
  current,
  book,
  pos,
  openDialog,
  scoreTone,
  scoreText,
} = api
const tabs = [
  ['moves', '着法'],
  ['lines', '候选'],
  ['book', '棋库'],
  ['events', '回执'],
]
const history = computed(() =>
  line.value.slice(1).map((id, i) => ({ id, i, ...s.doc.nodes[id] })),
)
const rows = computed(() =>
  e.role !== 'forecast' && e.fen === current.value.fen
    ? e.pv.length
      ? e.pv
      : e.live
    : [],
)
const events = computed(() => api.journal.rows.slice(0, 16))
</script>
<template>
  <section class="studio-side docked">
    <div class="row lower-tabs">
      <button
        v-for="[key, title] in tabs"
        :key="key"
        :class="{ picked: d.lower === key }"
        @click="d.remember({ lower: key })"
      >
        {{ title }}
      </button>
      <span class="spacer"></span
      ><button
        class="icon mini"
        title="收起下方面板"
        @click="d.remember({ open: false })"
      >
        <i class="mdi mdi-chevron-down"></i>
      </button>
    </div>
    <div class="side-scroll docked-body">
      <template v-if="d.lower === 'moves'">
        <div class="row spread mini-head">
          <b class="ellipsis">{{ s.doc.title }}</b
          ><button class="quiet" @click="s.tab = 'score'">
            {{ line.length - 1 }} 手 <i class="mdi mdi-chevron-right"></i>
          </button>
        </div>
        <div v-if="!history.length" class="mini-empty">
          第 1 回合 · {{ team(pos.turn) }}先行
        </div>
        <div class="compact-moves" v-else>
          <button
            v-for="n in history"
            :key="n.id"
            :class="{ selected: n.id === s.doc.cursor }"
            @click="api.visit(n.id)"
          >
            <span>{{ n.i + 1 }}</span
            >{{ n.label }}
          </button>
        </div>
      </template>
      <template v-if="d.lower === 'book'">
        <div class="row spread mini-head">
          <b>{{ book.length }} 条可用参考</b
          ><button class="textlink" @click="openDialog('book')">
            管理棋库
          </button>
        </div>
        <div class="row spread mini-item" v-for="row in book" :key="row.move">
          <b>{{ row.label }}</b
          ><span class="ellipsis muted">{{ row.title }}</span
          ><span class="mono">{{ row.move }}</span>
        </div>
        <div class="mini-empty" v-if="!book.length">当前局面未命中</div>
      </template>
      <template v-if="d.lower === 'lines'">
        <div class="row spread mini-head">
          <b>{{ d.task }}</b
          ><span>{{ d.time }}</span>
        </div>
        <div class="row mini-item" v-for="(r, i) in rows" :key="i">
          <span class="line-number">{{ i + 1 }}</span
          ><b>{{ notation(pos, r.pv[0]) }}</b
          ><span class="muted">{{ r.depth }} 层</span
          ><span class="spacer"></span
          ><b :class="scoreTone(r)">{{ scoreText(r) }}</b>
        </div>
        <div v-if="!rows.length" class="mini-empty">
          {{
            s.ponder.active
              ? '预计 ' + s.ponder.label + '，后台回复独立计算'
              : '尚无当前局面的分析结果'
          }}
        </div>
      </template>
      <template v-if="d.lower === 'events'">
        <div class="row spread mini-head">
          <b>{{ d.signal }}</b
          ><button class="quiet" @click="openDialog('log')">诊断记录</button>
        </div>
        <div v-if="!events.length" class="mini-empty">
          当前还没有搜索或输入记录
        </div>
        <div class="row mini-item" v-for="(r, i) in events" :key="i">
          <span class="muted mono">{{ (r.ms / 1000).toFixed(2) }} s</span
          ><b>{{ r.event }}</b
          ><span class="spacer"></span
          ><span v-if="r.duration || r.elapsed"
            >{{ r.duration || r.elapsed }} ms</span
          >
        </div>
      </template>
    </div>
  </section>
</template>
