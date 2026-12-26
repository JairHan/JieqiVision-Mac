<script setup>
import { inject, computed } from 'vue'
import { team } from './position.js'
const props = defineProps({ compact: Boolean })
const api = inject('studio'),
  { s, prefs, pos, link, sources } = api
const { cloud, query, usable, supported } = sources
const provider = computed(() =>
  prefs.cloudService === 'custom' ? '自建云库' : '中国象棋云库',
)
function service(e) {
  prefs.cloudAuto = false
  prefs.cloudService = e.target.value
}
function automatic(e) {
  if (
    e.target.checked &&
    !window.confirm(
      '在确认棋盘后自动向所选服务查询局面？不会发送截图、棋手姓名、批注或私有暗吃身份。',
    )
  ) {
    e.target.checked = false
    return
  }
  prefs.cloudAuto = e.target.checked
}
function save(r) {
  s.form.move = r.move
  s.form.title =
    provider.value +
    ' · ' +
    prefs.cloudMetric.toUpperCase() +
    ' · ' +
    (r.score ?? '—')
  s.form.priority = r.rank === 2 ? 3 : r.rank === 1 ? 2 : 1
  s.form.cloudPick = true
}
</script>
<template>
  <section class="cloud-source">
    <div class="row spread">
      <b>{{ provider }}</b
      ><span class="muted smalltext">{{ cloud.status }}</span
      ><button
        v-if="compact"
        class="textlink"
        @click="api.openDialog('book', 'cloud')"
      >
        云库设置
      </button>
      <button
        v-else
        class="small solid"
        @click="query(true)"
        :disabled="cloud.loading || !usable || !supported"
      >
        查询本局
      </button>
    </div>
    <template v-if="!compact">
      <label class="field"
        >查询服务<select :value="prefs.cloudService" @change="service">
          <option value="https">中国象棋云库 · HTTPS</option>
          <option value="http">中国象棋云库 · HTTP 手动</option>
          <option value="custom">兼容接口 · HTTPS</option>
        </select></label
      >
      <template v-if="prefs.cloudService === 'custom'">
        <input
          type="text"
          v-model.trim="prefs.cloudURL"
          @input="prefs.cloudAuto = false"
          placeholder="https://…/query"
          maxlength="450"
        />
        <p class="muted smalltext">
          接受 queryall 格式或含 moves 数组的
          JSON。揭棋附带棋种和公开暗池，服务端需明确支持揭棋。
        </p>
      </template>
      <div class="row spread">
        <select v-model="prefs.cloudMetric" title="残局距离口径">
          <option value="dtm">DTM · 将死距离</option>
          <option value="dtc">DTC · 转换距离</option>
        </select>
        <select v-model.number="prefs.cloudMs" title="查询超时">
          <option
            v-for="n in [800, 1500, 2300, 4000, 8000]"
            :value="n"
            :key="n"
          >
            {{ n / 1000 }} 秒超时
          </option>
        </select>
        <label class="switch" v-if="prefs.cloudService !== 'http'"
          ><input
            type="checkbox"
            :checked="prefs.cloudAuto"
            @change="automatic"
          /><span></span>自动查询</label
        >
      </div>
      <p class="muted smalltext">
        按行棋方显示云分。仅查询公开局面，关闭服务端学习请求。云着只作参考，不会触发自动走棋。
      </p>
      <p class="danger smalltext" v-if="prefs.cloudService === 'http'">
        HTTP 是公开明文接口，每次查询需确认。请勿用于私密棋局。
      </p>
      <p v-if="!supported" class="note">
        此服务只收录普通象棋。揭棋请选择支持该棋种的兼容接口或本地棋库。
      </p>
      <p v-else-if="!usable" class="muted">请回到已确认的真实局面后再查询。</p>
    </template>
    <p v-if="cloud.error" class="danger smalltext">{{ cloud.error }}</p>
    <template v-if="cloud.rows.length">
      <div class="row spread smalltext muted">
        <span
          >{{ team(pos.turn) }}视角 ·
          {{ prefs.cloudMetric.toUpperCase() }}</span
        ><span>{{ cloud.cached ? '本机缓存' : cloud.age + ' ms' }}</span>
      </div>
      <div class="cloud-list">
        <div
          v-for="r in cloud.rows.slice(0, compact ? 3 : 90)"
          :key="r.move"
          class="cloud-line"
        >
          <b>{{ r.label }}</b
          ><span class="mono">{{ r.score ?? '—' }}</span
          ><span class="muted smalltext ellipsis" :title="r.note">{{
            r.note || '—'
          }}</span>
          <button v-if="!compact" class="quiet" @click="save(r)">录入</button>
          <small v-if="!compact && r.win != null"
            >胜 {{ r.win }}%　和 {{ r.draw ?? '—' }}%　负
            {{ r.loss ?? '—' }}%</small
          >
        </div>
      </div>
    </template>
  </section>
</template>
<style scoped>
.cloud-source {
  display: grid;
  gap: 12px;
  min-width: 0;
}
.cloud-line {
  display: grid;
  grid-template-columns: minmax(84px, 1.2fr) 58px minmax(75px, 1fr) auto;
  align-items: center;
  gap: 4px 8px;
  padding: 9px 0;
  border-bottom: 1px solid var(--line);
}
.cloud-line small {
  grid-column: 1 / -1;
  color: var(--muted);
}
.cloud-source select {
  max-width: 74%;
}
</style>
