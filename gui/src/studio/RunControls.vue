<script setup>
import { inject, computed } from 'vue'
import { budgets, timePlan } from './thinking.js'

const api = inject('studio'),
  d = inject('desk')
const { s, prefs, link, e, pos, variant, openDialog } = api
const c = link.control
const choices = computed(() => [
  ...budgets,
  ...(prefs.plans || []).filter((x) => x.variant === variant.value),
])
function select(ev) {
  const index = +ev.target.value
  if (index === -2) openDialog('settings', 'time')
  else {
    s.roundPlan =
      index === -1 ? null : timePlan({ ...prefs, ...choices.value[index] })
    api.notify(
      s.roundPlan ? '仅本局生效，正在计算的手保持原用时' : '已恢复默认步时',
    )
  }
  ev.target.value = ''
}
</script>
<template>
  <section class="run-controls group">
    <div class="row spread">
      <h3>走棋用时</h3>
      <button class="quiet" @click="openDialog('settings', 'time')">
        用时方案 <i class="mdi mdi-tune-variant"></i>
      </button>
    </div>
    <div class="field">
      <span class="smalltext muted">{{
        s.roundPlan
          ? '本局覆盖'
          : link.ui.profileClock
            ? '窗口方案'
            : '默认方案'
      }}</span>
      <select title="本局步时，下一次搜索生效" value="" @change="select">
        <option value="" disabled>{{ d.budget }}</option>
        <option value="-1">
          {{ link.ui.profileClock ? '恢复窗口方案' : '恢复默认方案' }}
        </option>
        <option v-for="(p, i) in choices" :value="i" :key="i">
          {{ p.name }} ·
          {{ p.mode === 'depth' ? p.depth + ' 层' : p.ms / 1000 + ' 秒' }}
        </option>
        <option value="-2">管理方案…</option>
      </select>
    </div>
    <div class="row spread">
      <label class="switch" title="确认我方落子后，按预计对方应手提前计算回复"
        ><input type="checkbox" v-model="prefs.background" /><span></span
        >后台思考</label
      >
      <label
        class="switch"
        v-if="prefs.background"
        title="预测完整命中后免去新一轮步时，仍要复核投屏"
        ><input type="checkbox" v-model="prefs.fastHit" /><span></span
        >命中即走</label
      >
    </div>
    <div
      class="forecast"
      v-if="
        (s.ponder.active && s.tab !== 'analysis') ||
        (!s.ponder.active && s.ponder.reason)
      "
    >
      <div class="row spread">
        <b>{{
          s.ponder.active ? '预计 ' + s.ponder.label : s.ponder.reason
        }}</b>
        <span v-if="s.ponder.active" class="counter">{{
          e.stage === 'prepared' ? '已备妥' : d.time
        }}</span>
      </div>
      <p v-if="s.ponder.active" class="smalltext">
        假设对手这样走 ·
        {{
          e.projection.length
            ? '已计算 ' + e.projection[0].depth + ' 层'
            : '正在准备回复'
        }}，实盘未改变
      </p>
    </div>
    <div class="row spread" v-if="c.armed.value">
      <label class="switch"
        ><input
          type="checkbox"
          v-model="prefs.analyzeOpponent"
          @change="api.opponentTurn.value && !s.ponder.active && api.refresh()"
        /><span></span>分析对手</label
      >
      <span class="smalltext muted" v-if="prefs.background"
        >命中 {{ s.ponder.hits }} / {{ s.ponder.hits + s.ponder.misses }}</span
      >
    </div>
    <p
      class="smalltext muted"
      v-if="c.armed.value && prefs.background && prefs.analyzeOpponent"
    >
      有可验证预测时，优先计算我方回复。
    </p>
    <p class="smalltext muted" v-if="s.lowPowerHold">
      系统负载偏高，已暂停后台思考。
    </p>
    <button
      v-if="e.role === 'move' && e.phase === 'thinking' && s.tab === 'link'"
      class="standard solid"
      @click="api.forceNow"
    >
      <i class="mdi mdi-lightning-bolt-outline"></i>立即出招 · 仅本手
    </button>
    <div
      class="row spread"
      v-if="!c.armed.value && link.ui.mode === 'live' && s.tab === 'link'"
    >
      <span class="muted smalltext">不托管后续着法</span>
      <button
        v-if="e.role === 'read' && e.phase === 'thinking'"
        class="small"
        :disabled="pos.turn !== c.side.value || !link.actionable.value"
        @click="api.forceNow"
      >
        收束本手
      </button>
      <button
        v-else
        class="small"
        :disabled="
          !link.actionable.value ||
          pos.turn !== c.side.value ||
          !e.best ||
          e.role !== 'read' ||
          link.series.state.armed
        "
        @click="link.submitOnce"
      >
        仅提交这一步
      </button>
    </div>
  </section>
</template>
