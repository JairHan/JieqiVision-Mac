<script setup>
import { computed, inject } from 'vue'
import { engineResources } from './hardware.js'
import { notation, parseMove, legal } from './position.js'
const api = inject('studio')
const { model, pos, evalOf, e, scoreText, scoreTone } = api
const { lab, compare, canCompare, selection, choices } = api.lab
const resources = computed(() =>
  engineResources(
    {
      threads: api.prefs.compareThreads,
      hash: api.prefs.compareHash,
    },
    selection.value.id,
    [],
    { secondary: true },
  ),
)
const second = computed(() => lab.secondary?.pv[0])
function show(m) {
  return m && legal(pos.value, ...parseMove(m)) ? notation(pos.value, m) : '—'
}
</script>
<template>
  <section class="compare group">
    <div class="row spread">
      <h3>双引擎对比</h3>
      <button
        class="small"
        :class="{ pale: lab.parallel }"
        @click="compare"
        :disabled="!canCompare && !lab.parallel"
      >
        {{ lab.parallel ? '停止对比' : '开始对比' }}
      </button>
    </div>
    <div class="field">
      <span>副引擎</span
      ><select
        :disabled="lab.parallel"
        :value="selection.id"
        @change="lab.other = $event.target.value"
      >
        <option v-for="opt in choices" :value="opt.id" :key="opt.id">
          {{ opt.short }}
        </option>
      </select>
    </div>
    <div v-if="lab.parallel" class="summary">
      <div class="row spread">
        <span>主 · {{ model.short }}</span
        ><b>{{ show(evalOf?.move || e.best) }}</b
        ><b :class="scoreTone(evalOf)">{{ scoreText(evalOf) }}</b>
      </div>
      <div class="row spread">
        <span>副 · {{ selection.short }}</span
        ><b>{{ show(second?.pv?.[0] || lab.secondary.best) }}</b
        ><b :class="scoreTone(second)">{{ scoreText(second) }}</b>
      </div>
      <p class="smalltext muted" v-if="lab.secondary.detail">
        {{ lab.secondary.detail }}
      </p>
      <p class="smalltext muted" v-else-if="evalOf?.move && second">
        {{ evalOf.move === second.pv[0] ? '首选相同' : '首选不同' }} ·
        分值尺度可能不同
      </p>
    </div>
    <p v-else class="smalltext muted">
      仅比较当前盘面。副引擎 {{ resources.threads }} 线程、{{
        resources.hash
      }}
      MB 置换表，可在引擎设置中调整。走子、开启托管或过热时自动退出对比。
    </p>
  </section>
</template>
<style scoped>
.compare {
  display: grid;
  gap: 10px;
}
.compare .summary {
  display: grid;
  gap: 7px;
  font-size: 13px;
}
</style>
