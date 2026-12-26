<script setup>
import RunControls from './RunControls.vue'
import { windows } from '../native'
import ControlStatus from './ControlStatus.vue'
import AutoControls from './AutoControls.vue'
import MovePreview from './MovePreview.vue'
import EngineChoice from './EngineChoice.vue'
import { inject, computed, ref } from 'vue'
import { team, modeTitle, notation } from './position.js'
import Material from './Material.vue'
const {
  s,
  prefs,
  scoreText,
  scoreTone,
  variant,
  link,
  current,
  pos,
  evalOf: score,
  e,
  openDialog,
  refresh,
} = inject('studio')
const { ui: u, control: c } = link
const title = ref('')
const items = computed(() =>
  u.profiles.filter((p) => p.variant === variant.value),
)
function selectProfile(e) {
  const v = items.value.find((t) => t.name === e.target.value)
  if (v) link.useProfile(v)
  else link.applyCrop([])
}
function changePlay(event) {
  // 浏览器在 change 之前就切换了原生复选框。异步授权可能失败，视觉状态必须只跟随真实凭据。
  event.currentTarget.checked = c.armed.value
  link.series.manualPlay()
}
function confirmAndPlay() {
  if (!u.estimated || u.paused || c.arming.value || u.mode !== 'live') return
  const enabled = c.armed.value
  link.selectTurn(pos.value.turn)
  if (!enabled && link.actionable.value) link.series.manualPlay()
}
function toggleAuto() {
  if (!prefs.auto) c.off()
  refresh()
}
</script>
<template>
  <div class="pane connect">
    <EngineChoice />
    <section v-if="!u.mode" class="summary introduction">
      <div class="row">
        <i aria-hidden="true" class="mdi mdi-monitor-screenshot"></i
        ><strong>跟随{{ modeTitle(variant) }}棋盘</strong>
      </div>
      <p>
        选择一个游戏或手机投屏窗口，露出完整棋盘。只读取所选窗口，不采集音频。
      </p>
      <button class="standard solid" @click="link.action('pick')">
        选择窗口 <kbd>⌘L</kbd>
      </button>
      <div class="actions">
        <button class="standard" @click="link.action('photo')">
          <i aria-hidden="true" class="mdi mdi-image-outline"></i>打开图片
        </button>
        <button class="standard" @click="link.action('clip')">
          <i aria-hidden="true" class="mdi mdi-clipboard-outline"></i>粘贴图片
        </button>
      </div>
      <p v-if="u.message" class="danger">{{ u.message }}</p>
    </section>
    <template v-else>
      <section class="summary source-card">
        <div class="row">
          <span class="dot" :class="{ idle: u.phase !== 'locked' }"></span
          ><b class="ellipsis"
            >{{ u.label }}{{ u.windowId ? ' · 窗口 ' + u.windowId : '' }}</b
          >
          <span class="spacer"></span>
          <button class="textlink" @click="link.action('pick')">
            {{ u.mode === 'live' ? '换窗口' : '选择窗口' }}
          </button>
        </div>
        <h3>{{ u.message }}</h3>
        <p v-if="u.detail && (u.unclear > 3 || u.manual)" class="smalltext">
          {{ u.detail }}
        </p>
        <div class="metrics">
          <span>{{ u.method || '定位中' }}</span
          ><span
            ><b>{{ u.count }}</b> 枚</span
          ><span
            ><b>{{ u.cost }}</b> ms</span
          ><span
            >补步 <b>{{ u.bridged }}</b></span
          >
        </div>
      </section>
      <div class="note" v-if="u.weakCells.length">
        <b>交点核对</b>
        <p v-for="v in u.weakCells" :key="v.cell + v.kind">
          {{ v.cell }} · {{ v.kind }} {{ v.first
          }}{{ v.other ? ' / ' + v.other : '' }}
        </p>
      </div>
      <div class="row" v-if="u.pending">
        <button class="standard pale grow" @click="link.accept">
          确认按当前画面接入新棋谱
        </button>
      </div>
      <div class="row spread">
        <b>轮到</b>
        <div class="seg">
          <button
            v-for="color in ['red', 'black']"
            :key="color"
            :class="{
              on:
                (u.known && pos.turn === color) ||
                (!u.locked && u.preferredTurn === color),
            }"
            @click="link.selectTurn(color)"
          >
            {{ team(color) }}
          </button>
        </div>
        <label class="switch"
          ><input
            type="checkbox"
            :disabled="!windows && c.armed.value"
            v-model="prefs.auto"
            @change="toggleAuto"
          /><span></span>自动分析</label
        >
      </div>
      <div class="note" v-if="u.estimated">
        已按原窗口下方自动确定我方。若轮到对方，请点上面的行棋方，或等实盘走出下一手。
        <button
          class="small"
          v-if="
            u.mode === 'live' &&
            u.phase === 'locked' &&
            !u.manual &&
            pos.turn === c.side.value
          "
          :disabled="u.paused || c.arming.value"
          @click="confirmAndPlay"
        >
          确认{{ team(pos.turn) }}先走并{{
            c.armed.value ? '继续' : '开启'
          }}自动走棋
        </button>
      </div>
      <div class="analysis-link row" v-if="u.known && u.locked">
        <span class="muted">推荐</span
        ><b>{{
          score?.move
            ? notation(pos, score.move)
            : e.best && e.fen === current.fen
              ? notation(pos, e.best)
              : '—'
        }}</b>
        <span class="spacer"></span
        ><strong :class="scoreTone(score)" title="我方得分">{{
          score ? scoreText(score) : '—'
        }}</strong>
        <button
          class="icon mini"
          title="查看候选着法"
          @click="s.tab = 'analysis'"
        >
          <i aria-hidden="true" class="mdi mdi-chevron-right"></i>
        </button>
      </div>
      <section class="group" v-if="u.mode === 'live'">
        <div class="row spread">
          <div class="row">
            <b>我执</b>
            <b :class="c.side.value === 'red' ? 'red' : ''">{{
              c.side.value ? team(c.side.value) : '等待棋盘'
            }}</b>
            <span class="muted smalltext">原窗口下方</span>
          </div>
          <label class="switch"
            ><input
              type="checkbox"
              :checked="c.armed.value"
              :disabled="
                c.arming.value || (!c.armed.value && !link.actionable.value)
              "
              @change="changePlay"
            /><span></span
            >{{
              c.once.value
                ? '仅本手'
                : c.arming.value
                  ? '正在开启…'
                  : '自动走棋'
            }}</label
          >
        </div>
        <p
          class="smalltext"
          role="status"
          :class="
            c.waitingForReceipt.value ||
            c.waitingForChange.value ||
            c.needsPermission.value
              ? 'danger'
              : c.armed.value
                ? 'good'
                : 'muted'
          "
        >
          {{ c.hint.value }}
        </p>
        <div v-if="!windows && c.waitingForChange.value" class="row spread">
          <span class="smalltext muted">{{
            c.receipt.value ? '实际走成后会自动继续' : '不会重复请求点击'
          }}</span>
          <button
            class="textlink"
            :disabled="c.posting() || !link.actionable.value || c.once.value"
            @click="c.retryNow"
          >
            {{ c.receipt.value ? '确认本手未走' : '重新复核' }}
          </button>
        </div>
        <button
          v-if="!windows && (c.armed.value || link.series.state.armed)"
          class="textlink"
          @click="link.returnToSource"
        >
          将原窗口置前<i class="mdi mdi-open-in-new"></i>
        </button>
        <MovePreview v-if="!windows" />
      </section>
      <RunControls v-if="!windows && u.mode === 'live'" />
      <AutoControls v-if="!windows && u.mode === 'live'" />
      <div class="actions">
        <button class="standard" @click="link.crop">框选棋盘</button>
        <button class="standard" @click="link.applyCrop([])">自动定位</button>
        <button class="standard" @click="link.clearAnchor">重新接入</button>
      </div>
    </template>
    <RunControls v-if="!windows && !u.mode" />
    <section v-if="!u.mode" class="group">
      <ControlStatus v-if="!windows" />
      <p v-if="windows" class="smalltext muted">
        选好窗口后可设置自动走棋，Ctrl+Alt+. 紧急停止。Windows
        暂不支持自动续盘。
      </p>
      <p v-else class="smalltext muted">
        选好窗口后，可在这里设置自动走棋和截图续盘。关闭界面或切换窗口时，两个开关都会关闭。
      </p>
    </section>
    <section class="group">
      <div class="group-heading">
        <h3>适配方案</h3>
        <button class="textlink" @click="openDialog('settings')">
          识别参数
        </button>
      </div>
      <div class="field">
        <span>识别方式</span>
        <select
          :value="prefs.reader"
          @change="link.selectReader($event.target.value)"
        >
          <option value="auto">按棋种自动选择</option>
          <option value="board">象棋 · 90 格整盘分类</option>
          <option value="wood">揭棋 · JJ 木纹</option>
          <option value="general">揭棋 · 通用检测</option>
        </select>
      </div>
      <div class="field" v-if="u.mode">
        <span>本地朝向</span>
        <select
          v-model="u.orientation"
          @change="
            s.flipped =
              u.orientation === 'auto'
                ? !!link.state.value?.flipped
                : u.orientation === 'black'
          "
        >
          <option value="auto">跟随原画面</option>
          <option value="red">红方在下</option>
          <option value="black">黑方在下</option>
        </select>
      </div>
      <div class="row" v-if="items.length">
        <select class="grow" :value="u.currentProfile" @change="selectProfile">
          <option value="">自动定位棋盘</option>
          <option v-for="p in items" :key="p.name">{{ p.name }}</option>
        </select>
        <button
          class="icon mini"
          title="删除当前方案"
          v-if="u.currentProfile"
          @click="link.removeProfile"
        >
          <i aria-hidden="true" class="mdi mdi-trash-can-outline"></i>
        </button>
      </div>
      <label class="switch" v-if="u.mode && !windows"
        ><input type="checkbox" v-model="u.bindClock" /><span></span
        >保存时绑定当前步时</label
      >
      <form
        v-if="u.mode"
        class="row"
        @submit.prevent="
          link.saveProfile(title || u.label + ' · ' + modeTitle(variant))
        "
      >
        <input
          type="text"
          maxlength="36"
          class="grow"
          v-model="title"
          :placeholder="u.label + ' · ' + modeTitle(variant)"
        />
        <button class="small" :disabled="!u.lastGrid && !u.region">
          保存方案
        </button>
      </form>
      <p class="smalltext muted">
        {{
          variant === 'xiangqi'
            ? '支持不同颜色、材质及朝向。纯文字或复杂浮层可能影响识别。'
            : '暗子请使用揭棋模式。非木纹皮肤可切换通用检测。'
        }}
        方案只保存相对范围和参数，重新打开不会恢复自动操作授权。
      </p>
    </section>
    <Material v-if="u.locked && variant === 'jieqi'" />
    <details class="group" v-if="u.mode !== 'image'">
      <summary>
        本机采样
        <span class="muted"
          >{{ u.samples.enabled ? '已开启' : '已关闭' }} ·
          {{ u.samples.count }} 组</span
        >
      </summary>
      <div class="row spread">
        <label class="switch"
          ><input
            type="checkbox"
            :checked="u.samples.enabled"
            @change="link.samples($event.target.checked)"
          /><span></span>自动采样</label
        >
        <button
          class="small"
          :disabled="!u.lastSample || u.samples.manualFull"
          @click="link.mark"
        >
          标记错例
        </button>
      </div>
      <p class="smalltext muted">
        {{ u.samples.used || 0 }} MiB / 4 GiB · 已归档
        {{ u.samples.archived || 0 }} 组 {{ u.samples.status || '' }}
      </p>
      <div class="actions">
        <button class="small" @click="link.action('showSamples')">
          打开样本
        </button>
        <button class="small" @click="link.action('showArchive')">归档</button>
        <button class="small" @click="link.samples(u.samples.enabled)">
          刷新
        </button>
      </div>
    </details>
    <button class="textlink" @click="openDialog('log')">
      <i aria-hidden="true" class="mdi mdi-text-box-search-outline"></i>
      查看连线记录
    </button>
  </div>
</template>
