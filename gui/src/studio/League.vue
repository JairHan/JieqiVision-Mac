<script setup>
import { computed, inject } from 'vue'
import { logicalThreads, hashLimit } from './hardware.js'
import NumberField from './NumberField.vue'
const maxThreads = logicalThreads()
const maxHash = hashLimit(true)
import { models } from './models.js'
import { stateOf } from './notation.js'
import { names, side, modeTitle, hidden } from './position.js'
const { variant, lab: api } = inject('studio')
const { lab, start, pause, score, decide, exportSeries } = api
const spec = computed(() => lab.series)
const players = computed(() => models[variant.value])
const current = computed(() => spec.value?.games[lab.index])
const board = computed(() => current.value && stateOf(current.value.doc))
</script>
<template>
  <div class="league">
    <p class="muted smalltext">
      本机专用 · 同一{{
        modeTitle(variant)
      }}局面交换红黑，独立进程。比赛不使用窗口、云库和后台思考。达到手数上限或三次重复时留给你裁定。
    </p>
    <template v-if="spec">
      <div class="series-top">
        <b>{{ spec.actors[0].short }}</b>
        <strong>{{ score[0] }}　∶　{{ score[1] }}</strong>
        <b>{{ spec.actors[1].short }}</b>
      </div>
      <p class="muted smalltext">
        {{ spec.ms / 1000 }} 秒 / 手　每方 {{ spec.threads }} 线程 ·
        {{ spec.hash }} MB　{{
          spec.book ? '使用冻结的自选库' : '不使用棋库'
        }}　种子 {{ spec.seed }}
      </p>
      <div class="series-panel">
        <div class="board-mini">
          <div v-for="(c, i) of board.cells" :key="i">
            <b v-if="c !== '.'" :class="side(c)">{{
              hidden(c) ? '●' : names[c]
            }}</b>
          </div>
        </div>
        <div class="series-games">
          <div v-for="(g, i) in spec.games" :key="g.id">
            <div class="row spread">
              <button
                class="quiet"
                :disabled="lab.running"
                :class="{ good: lab.index === i }"
                @click="lab.index = i"
              >
                第 {{ i + 1 }} 局 · {{ g.doc.nodes.length - 1 }} 手
              </button>
              <select
                v-if="g.done"
                title="手工裁定"
                :disabled="lab.running"
                :value="g.doc.result"
                @change="decide(g, $event.target.value)"
              >
                <option value="*">待裁定</option>
                <option value="1-0">红胜</option>
                <option value="0-1">黑胜</option>
                <option value="1/2-1/2">和棋</option>
              </select>
            </div>
            <p class="smalltext">
              <span class="red">{{ g.doc.players.red }}</span> 对
              {{ g.doc.players.black }}
            </p>
            <p class="muted smalltext">
              {{ g.reason || g.doc.nodes.at(-1).label }}
            </p>
          </div>
          <p class="good smalltext">{{ lab.status }}</p>
        </div>
      </div>
      <div class="actions">
        <button class="standard" @click="exportSeries">导出赛程与棋谱</button>
        <button v-if="lab.running" class="standard danger" @click="pause">
          暂停比赛
        </button>
        <button
          v-else-if="spec.games.some((g) => !g.done)"
          class="standard solid"
          @click="start(false)"
        >
          继续比赛
        </button>
      </div>
    </template>
    <p v-if="lab.reason" class="danger">{{ lab.reason }}</p>
    <details :open="!spec" v-if="!lab.running" class="group">
      <summary>新建换色赛</summary>
      <div class="opts-grid">
        <label class="field" v-for="k in ['a', 'b']" :key="k"
          >{{ k === 'a' ? '首局红方' : '首局黑方'
          }}<select v-model="lab.form[k]">
            <option v-for="p in players" :key="p.id" :value="p.id">
              {{ p.name }}
            </option>
          </select></label
        >
        <label class="field"
          >起始局面<select v-model="lab.form.current">
            <option :value="false">初始局面</option>
            <option :value="true">当前局面</option>
          </select></label
        >
        <label
          v-for="[field, name, low, high] in [
            ['ms', '每手上限（毫秒）', 100, 30000],
            ['maxPly', '每局手数上限', 2, 500],
            ['threads', '每方线程', 1, maxThreads],
            ['hash', '每方置换表（MB）', 1, maxHash],
          ]"
          :key="field"
          class="field"
        >
          {{ name }}
          <NumberField
            v-model="lab.form[field]"
            :label="name"
            :min="low"
            :max="high"
          />
        </label>
        <label class="field" v-if="variant === 'jieqi'"
          >配对随机种子<input type="number" v-model.number="lab.form.seed"
        /></label>
        <label class="field"
          >使用当前自选库快照<input type="checkbox" v-model="lab.form.book"
        /></label>
        <p class="smalltext muted">
          双方各用一份置换表，实际线程和内存受各自引擎限制。退出时保留进度，下次需手动继续。
        </p>
        <button
          class="standard solid"
          @click="start(true)"
          :disabled="lab.form.a === lab.form.b"
        >
          开始双局赛
        </button>
      </div>
    </details>
  </div>
</template>
<style scoped>
.league,
.series-games {
  display: grid;
  gap: 12px;
}
.series-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 12px 18px;
  background: var(--wash);
  border-radius: 10px;
}
.series-top strong {
  font-size: 19px;
  color: var(--accent);
}
.series-panel {
  display: grid;
  grid-template-columns: 215px 1fr;
  align-items: center;
  gap: 20px;
}
.board-mini {
  width: 215px;
  height: 238px;
  display: grid;
  grid-template-columns: repeat(9, 1fr);
  grid-template-rows: repeat(10, 1fr);
  background: #eccc96;
  border-radius: 8px;
  padding: 4px;
}
.board-mini > div {
  display: grid;
  place-items: center;
  background:
    linear-gradient(#99723855, #99723855) center / 1px 100% no-repeat,
    linear-gradient(#99723855, #99723855) center / 100% 1px no-repeat;
}
.board-mini b {
  display: grid;
  place-items: center;
  width: 21px;
  height: 21px;
  border-radius: 50%;
  background: #ffefce;
  font:
    700 14px STKaiti,
    serif;
  border: 1px solid #a57e45;
  color: #26332d;
}
.board-mini b.red {
  color: #b52819;
}
.league .opts-grid {
  padding-top: 12px;
}
</style>
