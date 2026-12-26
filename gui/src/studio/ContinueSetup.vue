<script setup>
import { computed, ref, inject } from 'vue'
const { link } = inject('studio')
const series = link.series
const r = series.state
const draft = computed(() => r.draft)
const steps = computed(() => draft.value?.steps || [])
const start = ref(),
  dragRect = ref(),
  panel = ref()
function point(event) {
  const rect = panel.value.getBoundingClientRect()
  return {
    x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
    y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
  }
}
function down(e) {
  if (e.button !== 0 || r.busy) return
  if (e.isTrusted) e.currentTarget.setPointerCapture(e.pointerId)
  start.value = point(e)
  dragRect.value = null
}
function drag(e) {
  if (!start.value || r.selecting >= 0) return
  const p = point(e),
    a = start.value
  dragRect.value = {
    x: (a.x + p.x) / 2,
    y: (a.y + p.y) / 2,
    w: Math.abs(a.x - p.x),
    h: Math.abs(a.y - p.y),
  }
}
function up(e) {
  if (!start.value) return
  drag(e)
  const rect = dragRect.value
  const p = rect?.w > 0.035 && rect.h > 0.016 ? rect : point(e)
  start.value = null
  dragRect.value = null
  series.mark(p)
}
function box(step) {
  return {
    left: (step.x - step.w / 2) * 100 + '%',
    top: (step.y - step.h / 2) * 100 + '%',
    width: step.w * 100 + '%',
    height: step.h * 100 + '%',
  }
}
function clickPos(step, i) {
  const test = r.testing[i]
  return {
    left: 100 * (test?.found ? test.x : (step.clickX ?? step.x)) + '%',
    top: 100 * (test?.found ? test.y : (step.clickY ?? step.y)) + '%',
  }
}
function cancelPoint() {
  start.value = null
  dragRect.value = null
  r.selecting = -1
}
function pickTap(i) {
  r.selecting = i
}
function remove(i) {
  steps.value.splice(i, 1)
  r.testing.splice(i, 1)
  r.selecting = -1
}
function move(i, d) {
  const a = steps.value.splice(i, 1)[0]
  steps.value.splice(i + d, 0, a)
  const test = r.testing.splice(i, 1)[0]
  r.testing.splice(i + d, 0, test)
  r.selecting = -1
}
</script>
<template>
  <div
    class="scrim"
    v-if="draft"
    @keydown.esc.prevent.stop="series.close(false)"
  >
    <article
      class="dialog series-setup"
      role="dialog"
      aria-modal="true"
      aria-label="自动续盘设置"
    >
      <div class="dialog-head row">
        <h2>自动续盘</h2>
        <span class="muted smalltext ellipsis"
          >{{ link.ui.label }} ·
          {{ link.ui.currentProfile || '当前窗口方案' }}</span
        >
        <span class="spacer"></span>
        <button class="small" :disabled="r.busy" @click="series.refreshShot">
          <i class="mdi mdi-camera-outline"></i>重新截图
        </button>
        <button class="icon" @click="series.close(false)" title="取消">
          <i class="mdi mdi-close"></i>
        </button>
      </div>
      <div class="picker-layout">
        <div class="stage-wrap">
          <div
            v-if="r.shot"
            class="stage"
            ref="panel"
            @pointerdown.prevent="down"
            @pointermove="drag"
            @pointerup="up"
            @pointercancel="cancelPoint"
          >
            <img
              :src="r.shot.image"
              draggable="false"
              alt="选中的游戏窗口截图"
            />
            <template v-for="(step, i) of steps" :key="i">
              <div
                class="outline"
                v-if="r.testing[i]?.marked"
                :style="box(step)"
              ></div>
              <i
                class="pin"
                v-if="r.testing[i]?.found"
                :style="clickPos(step, i)"
                >{{ i + 1 }}</i
              >
            </template>
            <div
              class="outline drawing"
              v-if="dragRect"
              :style="box(dragRect)"
            ></div>
          </div>
          <p v-else>
            {{ r.busy ? '正在读取当前窗口…' : '暂未取得画面，请点重新截图。' }}
          </p>
        </div>
        <div class="side-scroll steps">
          <div class="note" v-if="r.selecting >= 0">
            在截图中点选第 {{ r.selecting + 1 }} 步真正需要点击的位置。<button
              class="textlink"
              @click="cancelPoint"
            >
              取消
            </button>
          </div>
          <p class="smalltext" v-else>
            点左侧的按钮中心，或拖框选中稳定的文字图标。还有下一屏时，在游戏中手动进入后点「重新截图」继续添加。此处不会向游戏发送点击。
          </p>
          <div class="group-heading">
            <h3>续盘目标 {{ steps.length }} / 6</h3>
            <button
              class="textlink"
              :disabled="!steps.length || r.busy"
              @click="remove(steps.length - 1)"
            >
              撤销最后一步
            </button>
          </div>
          <div v-if="!steps.length" class="empty-mini">
            例如先点「关闭」，再点「下一关」或「再来一局」。
          </div>
          <div v-for="(step, i) of steps" class="one" :key="i">
            <div class="row">
              <b>{{ i + 1 }}</b
              ><img :src="step.thumb" class="thumb" alt="目标图案" />
              <input
                type="text"
                maxlength="24"
                v-model="step.name"
                class="grow"
                aria-label="步骤名称"
              />
              <button
                class="icon mini"
                title="删除此步"
                :disabled="r.busy"
                @click="remove(i)"
              >
                <i class="mdi mdi-close" />
              </button>
            </div>
            <div class="row">
              <button
                class="textlink"
                :disabled="r.busy || !r.testing[i]?.found"
                @click="pickTap(i)"
              >
                另设点击位置
              </button>
              <span class="spacer"></span>
              <span
                v-if="r.testing[i] && !r.testing[i].marked"
                class="smalltext"
                :class="r.testing[i].found ? 'good' : 'muted'"
                >{{ r.testing[i].found ? '已找到' : '未匹配' }}</span
              >
              <button
                class="icon mini"
                title="上移"
                :disabled="!i || r.busy"
                @click="move(i, -1)"
              >
                <i class="mdi mdi-arrow-up" />
              </button>
              <button
                class="icon mini"
                title="下移"
                :disabled="i === steps.length - 1 || r.busy"
                @click="move(i, 1)"
              >
                <i class="mdi mdi-arrow-down" />
              </button>
            </div>
          </div>
          <div class="group">
            <label class="field"
              >匹配方式<select v-model="draft.any">
                <option :value="true">哪个出现点哪个</option>
                <option :value="false">按编号顺序</option>
              </select></label
            >
            <label class="field"
              >触发时机<select v-model="draft.trigger">
                <option value="button">持续检测 · 含认输和超时</option>
                <option value="result">仅确认终局或结算页后</option>
                <option value="panel">确认终局或棋盘被遮挡后</option>
              </select></label
            >
            <p class="smalltext muted" v-if="draft.trigger === 'button'">
              无需等到将死。连续两帧匹配后才点击。只录制结算时独有的「再来一局」等按钮，避免常驻控件。
            </p>
            <label class="field"
              >点击间隔<select v-model.number="draft.delay">
                <option
                  v-for="n of [500, 900, 1400, 2000, 3000]"
                  :value="n"
                  :key="n"
                >
                  {{ n / 1000 }} 秒
                </option>
              </select></label
            >
            <label class="field"
              >续盘次数<select v-model.number="draft.limit">
                <option :value="0">持续 · 手动关闭</option>
                <option v-for="n of [1, 3, 5, 10, 20, 50]" :value="n" :key="n">
                  {{ n }} 次
                </option>
              </select></label
            >
            <label class="field"
              >新残局先手<select v-model="draft.nextSide">
                <option value="auto">等实盘或手动确认</option>
                <option value="mine">固定我方先走</option>
                <option value="red">固定红先</option>
                <option value="black">固定黑先</option>
              </select></label
            >
            <p class="muted smalltext">
              同一次连线换局时，两项开关保持原状。走棋始终跟随画面下方。普通开局红先，残局只有在练习规则明确时才固定先手。
            </p>
          </div>
          <p class="muted smalltext">
            每个目标每轮只点一次，默认定向投递给已选窗口。请仅设置免费练习中的续盘按钮，不要选支付、购买或确认消费区域。只保存局部模板，开关每次连线默认关闭。
          </p>
        </div>
      </div>
      <div class="dialog-head row foot">
        <button
          class="standard"
          :disabled="!steps.length || r.busy || !r.shot"
          @click="series.test()"
        >
          试识别（不点击）
        </button>
        <span class="spacer"></span>
        <button class="standard" @click="series.close(false)">取消</button>
        <button
          class="standard solid"
          :disabled="r.busy || r.selecting >= 0"
          @click="series.close(true)"
        >
          {{ steps.length ? '保存方案' : '清空目标' }}
        </button>
      </div>
    </article>
  </div>
</template>
<style scoped>
.studio .dialog.series-setup {
  width: min(955px, 96vw);
  height: min(820px, 94vh);
  max-height: calc(100vh - 32px);
}
.picker-layout {
  flex: 1;
  min-height: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) min(348px, 40vw);
}
.stage-wrap {
  display: grid;
  place-items: center;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--bg);
  padding: 10px;
}
.stage {
  position: relative;
  overflow: hidden;
  line-height: 0;
  touch-action: none;
  cursor: crosshair;
  max-width: 100%;
}
.stage img {
  display: block;
  width: auto;
  height: auto;
  max-width: 100%;
  max-height: min(660px, calc(100vh - 200px));
  pointer-events: none;
}
.outline,
.pin {
  position: absolute;
  pointer-events: none;
}
.outline {
  outline: 2px solid #fcf4bd;
  background: #f4aa2429;
}
.drawing {
  outline: 2px solid #39efca;
  background: #00764e55;
}
.pin {
  transform: translate(-50%, -50%);
  background: #04664f;
  color: #fff;
  display: grid;
  place-items: center;
  width: 25px;
  height: 25px;
  border: 2px solid white;
  border-radius: 50%;
  font: 700 13px system-ui;
  box-shadow: 0 1px 4px #0007;
}
.steps {
  padding: 16px;
  border-left: 1px solid var(--line);
}
.steps .group-heading,
.steps .group {
  margin-top: 15px;
}
.one {
  padding: 8px 9px;
  background: var(--faint);
  border-radius: 9px;
  margin-top: 7px;
}
.thumb {
  width: 72px;
  height: 34px;
  object-fit: contain;
  border-radius: 5px;
}
.one .row {
  gap: 6px;
}
.one .row + .row {
  margin-top: 5px;
}
.steps::-webkit-scrollbar {
  display: block;
  width: 5px;
}
.foot {
  border-top: 1px solid var(--line);
}
</style>
