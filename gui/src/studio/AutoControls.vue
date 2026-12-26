<script setup>
import { inject } from 'vue'
import ControlStatus from './ControlStatus.vue'
const { link } = inject('studio')
const { ui: u, control: c, series } = link
const r = series.state
function changeRounds(event) {
  // 未设置目标、取消选点或系统拒绝时都不能留下一个外观已开启的开关。
  event.currentTarget.checked = r.armed
  series.toggle()
}
function changePhone(e) {
  c.off()
  u.device = e.target.value
}
</script>
<template>
  <section class="automation group">
    <div class="row spread">
      <label class="switch" title="持续核对已录制的续盘按钮">
        <input
          type="checkbox"
          :checked="r.armed"
          :disabled="u.paused || r.arming"
          @change="changeRounds"
        /><span></span>自动续盘
      </label>
      <span class="muted smalltext"
        >{{ r.plan?.steps?.length || 0 }} 个目标{{
          r.plan && !r.plan.limit ? ' · 持续' : ''
        }}</span
      >
      <button class="small" :disabled="u.paused" @click="series.setup">
        <i class="mdi mdi-camera-outline" aria-hidden="true"></i>截图选点
      </button>
    </div>
    <p
      class="smalltext"
      :class="r.armed ? 'good' : 'muted'"
      v-if="r.reason || !r.plan"
    >
      {{ r.reason || '在结算页截取按钮，保存后手动开启。' }}
    </p>
    <div class="row targets" v-if="r.plan && r.armed">
      <span
        v-for="(step, i) in r.plan.steps"
        :key="i"
        :class="{ seen: r.clicked.includes(i + 1) }"
        :title="step.name"
        >{{ i + 1 }}</span
      >
      <span class="spacer"></span
      ><span>{{
        r.plan.limit
          ? r.completed + ' / ' + r.plan.limit + ' 局'
          : '已续 ' + r.completed + ' 局 · 持续'
      }}</span>
    </div>
    <div class="field control-route">
      <span>走棋方式</span>
      <select
        v-model="u.route"
        :disabled="c.armed.value || c.arming.value || r.armed || r.arming"
      >
        <option value="window">窗口定向 · 不移动鼠标</option>
        <option value="mouse">前台鼠标 · 兼容模式</option>
        <option value="ax">系统控件按下</option>
        <option value="adb">安卓 ADB 触控</option>
      </select>
    </div>
    <p v-if="u.route === 'window'" class="smalltext muted">
      走棋和续盘只向所选窗口投递，不移动指针。请勿最小化。若客户端不接收定向事件，可关闭两个开关后选择前台鼠标。
    </p>
    <p v-else-if="u.route === 'mouse'" class="smalltext muted">
      使用系统鼠标走棋和续盘，请保持棋盘在前台、无遮挡，走棋时松开鼠标和组合键。
    </p>
    <template v-if="u.route === 'adb'">
      <p class="muted smalltext">
        仅用于同一台已授权的安卓手机投屏。开启后，落子前会读取手机屏幕校对，随后直接触控手机，不模拟
        Mac 鼠标。请先让游戏保持在手机前台。
      </p>
      <div class="row">
        <button
          class="small"
          :disabled="
            r.checking || c.armed.value || r.armed || r.arming || c.arming.value
          "
          @click="series.phoneList"
        >
          {{ r.checking ? '检测中…' : '检测设备' }}
        </button>
        <select
          :value="u.device"
          :disabled="c.armed.value || c.arming.value || r.armed || r.arming"
          @change="changePhone"
          class="grow"
        >
          <option value="">选择安卓设备</option>
          <option
            v-for="device in r.phoneChoices"
            :key="device.serial"
            :value="device.serial"
          >
            {{ device.model }} · {{ device.serial.slice(-6) }}
          </option>
        </select>
      </div>
      <label class="field"
        >续盘也用安卓触控<input
          type="checkbox"
          v-model="r.phoneRounds"
          :disabled="r.armed || r.arming || !u.device"
      /></label>
      <p class="smalltext muted">
        {{
          r.phoneRounds
            ? '手机和投屏均识别到按钮才会触控。不向 Mac 发点击。'
            : '续盘使用窗口定向，不移动 Mac 鼠标。'
        }}
      </p>
    </template>
    <p class="muted smalltext" v-else-if="u.route === 'ax'">
      仅在应用将每个交点公开为可按下的辅助功能控件时可用。续盘使用窗口定向。
    </p>
    <ControlStatus />
    <p v-if="c.armed.value || r.armed" class="smalltext">
      紧急停止 <kbd>⌃⌥.</kbd> · 同时停止走棋和续盘
    </p>
  </section>
</template>
<style scoped>
.automation {
  display: grid;
  gap: 10px;
}
.automation.group > .row,
.automation.group > p {
  margin-top: 0;
}
.targets span:not(.spacer, :last-child) {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--bg);
}
.targets .seen {
  color: var(--accent);
  font-weight: bold;
  border: 1px solid var(--accent);
}
</style>
