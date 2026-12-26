<script setup>
import { ref, inject, watch, computed } from 'vue'
import { native } from '../native'
import { decode } from '../vision.js'
import { notation } from './position.js'
const { link, pos, e, current } = inject('studio')
const { ui: u, control: c, series } = link
const shot = ref(null),
  waiting = ref(false),
  reason = ref('')
const ready = computed(
  () =>
    u.mode === 'live' &&
    u.phase === 'locked' &&
    !u.paused &&
    !u.manual &&
    !c.armed.value &&
    !c.arming.value &&
    !series.state.armed &&
    !series.state.arming &&
    e.best &&
    e.fen === current.value.fen &&
    e.phase === 'ready',
)
let serial = 0
function clear() {
  ++serial
  reason.value = ''
  waiting.value = false
  shot.value = null
}
// 预览只在当前组件存活，着法、窗口、模式或连线变化立即丢弃。绝不保存到方案或采样库。
watch(
  () => [
    u.session,
    u.paused,
    u.route,
    e.fen,
    e.best,
    current.value.fen,
    c.armed.value,
    series.state.armed,
  ],
  clear,
)
async function inspect() {
  if (!ready.value || waiting.value) return
  const n = ++serial
  const view = link.state.value
  waiting.value = true
  reason.value = ''
  try {
    const value = await native('previewMove', {
      session: u.session,
      move: e.best,
      fen: e.fen,
      grid: view.fitted,
      flipped: view.flipped,
    })
    if (n !== serial) return
    const proof = decode(value.frame)
    if (
      !ready.value ||
      proof.uncertain ||
      proof.manualReview ||
      proof.lifted ||
      proof.board !== view.board ||
      proof.flipped !== view.flipped ||
      view.board !== link.state.value?.board
    )
      throw Error('复核画面有变化，请等棋盘稳定后重试')
    series.state.diagnostic = value.access
    shot.value = { marks: value.marks, image: value.image }
    reason.value = !value.mapped
      ? '窗口比例或位置异常，请恢复窗口后重试'
      : u.route === 'window'
        ? value.access.post
          ? '所选窗口坐标已对齐，定向投递权限可用。是否接收取决于客户端'
          : '坐标已对齐，系统尚未允许事件投递'
        : !value.visible
          ? '起点或终点被遮挡，走棋前请把游戏窗口置前'
          : u.route === 'adb'
            ? '投屏坐标已对齐，实际触控还需手机画面复核'
            : u.route === 'ax'
              ? '坐标已对齐，画布游戏可尝试窗口定向'
              : value.access.post
                ? '坐标已对齐，模拟鼠标权限可用'
                : '坐标已对齐，macOS 尚未允许模拟鼠标'
  } catch (err) {
    if (n === serial) {
      shot.value = null
      reason.value = err.message || String(err)
    }
  } finally {
    if (n === serial) waiting.value = false
  }
}
</script>
<template>
  <div class="probe" v-if="!c.armed.value && !series.state.armed">
    <div class="row spread">
      <button class="textlink" :disabled="!ready || waiting" @click="inspect">
        {{ waiting ? '正在复核…' : '试定位（不点击）' }}
      </button>
      <button class="textlink" v-if="shot || reason" @click="clear">
        收起
      </button>
    </div>
    <template v-if="shot">
      <p class="smalltext">{{ notation(pos, e.best) }} · ① 选子 → ② 落子</p>
      <div class="map">
        <img :src="shot.image" alt="本次定位的棋盘截图" draggable="false" />
        <b
          v-for="([x, y], i) of shot.marks"
          :key="i"
          :style="{ left: 100 * x + '%', top: 100 * y + '%' }"
          >{{ i + 1 }}</b
        >
      </div>
    </template>
    <p v-if="reason" class="smalltext" role="status">
      {{ reason }}。未发送点击。
    </p>
  </div>
</template>
<style scoped>
.probe {
  margin-top: 6px;
}
.probe p {
  margin: 0.5em 0;
}
.map {
  position: relative;
  max-width: 300px;
  margin: 6px auto;
  pointer-events: none;
}
.map img {
  display: block;
  width: 100%;
  border-radius: 6px;
}
.map b {
  position: absolute;
  display: grid;
  place-items: center;
  transform: translate(-50%, -50%);
  width: 23px;
  height: 23px;
  border-radius: 50%;
  color: white;
  background: #04715e;
  border: 2px solid white;
  box-shadow: 0 1px 6px #0009;
  font: 700 13px system-ui;
}
.map b + b {
  background: #aa3d18;
}
</style>
