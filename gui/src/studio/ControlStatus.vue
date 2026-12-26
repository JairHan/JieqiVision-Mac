<script setup>
import { computed, inject } from 'vue'
const { link } = inject('studio')
const { ui: u, control: c, series } = link
const r = series.state
const access = computed(() => r.diagnostic)
const ready = computed(() =>
  u.route === 'adb'
    ? !!u.device
    : u.route === 'ax'
      ? access.value?.accessibility
      : access.value?.post,
)
function details(e) {
  if (e.target.open) series.check()
}
</script>
<template>
  <details
    class="grant"
    :open="
      c.needsPermission.value ||
      r.reason.includes('辅助功能') ||
      r.reason.includes('权限')
    "
    @toggle="details"
  >
    <summary>
      权限检测
      <span class="muted">{{
        access ? (ready ? '当前方式可用' : '待确认') : ''
      }}</span>
    </summary>
    <template v-if="access">
      <div class="field">
        辅助功能
        <b :class="access.accessibility ? 'good' : 'danger'">{{
          access.accessibility ? '已授权' : '未生效'
        }}</b>
      </div>
      <div class="field">
        {{ u.route === 'window' ? '窗口事件' : '事件投递' }}
        <b :class="access.post ? 'good' : 'danger'">{{
          access.post ? '允许发送点击' : '尚未允许'
        }}</b>
      </div>
      <p class="smalltext muted path">
        当前版本 {{ access.version }} · {{ access.path }}
      </p>
      <p v-if="!access.post && access.accessibility" class="smalltext">
        辅助功能已生效，当前进程尚未取得事件投递权限。请按 ⌘Q
        退出棋眸，重新打开并选回游戏窗口。游戏无需退出。
      </p>
      <p
        v-else-if="!access.post || (u.route === 'ax' && !access.accessibility)"
        class="smalltext"
      >
        若开关已开却未生效，请点「定位当前应用」。在系统「隐私与安全」的「设备控制和数据访问」或「辅助功能」中，用减号移除旧项，再用加号添加当前应用并重开。无需改动录屏。
      </p>
      <div class="row">
        <button class="small" @click="series.check(false)">重新检测</button
        ><button
          class="small"
          @click="series.check(true)"
          v-if="!access.post || !access.accessibility"
        >
          请求授权
        </button>
      </div>
    </template>
    <div class="row spread">
      <button class="textlink" @click="link.action('showApp')">
        定位当前应用</button
      ><button class="textlink" @click="link.action('privacy')">
        打开控制权限设置
      </button>
    </div>
  </details>
</template>
<style scoped>
.grant {
  border-radius: 9px;
  background: var(--faint);
  padding: 10px 12px;
  font-size: 13px;
}
.grant .field {
  margin: 2px 0;
  min-height: 24px;
}
.grant p,
.grant .row,
.grant summary {
  margin-top: 8px;
}
.grant summary {
  margin-top: 0;
}
.path {
  word-break: break-all;
}

.grant summary {
  cursor: pointer;
}
.grant .row {
  flex-wrap: wrap;
  gap: 7px;
}
</style>
