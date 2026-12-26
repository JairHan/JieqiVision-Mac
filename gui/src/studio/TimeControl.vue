<script setup>
import { computed, inject, ref } from 'vue'
import { timePlan, describePlan, modes, budgets } from './thinking.js'
const { s, variant, notify } = inject('studio')
const form = computed(() => s.form)
const name = ref('')
const plans = computed(
  () => form.value.plans?.filter((p) => p.variant === variant.value) || [],
)
function choose(plan) {
  Object.assign(form.value, timePlan({ ...form.value, ...plan }))
}
function save() {
  const text = name.value.trim()
  if (!text) return notify('请给方案起一个名字')
  const plan = {
    ...timePlan(form.value),
    name: text.slice(0, 18),
    variant: variant.value,
  }
  form.value.plans = [
    plan,
    ...form.value.plans.filter(
      (p) => p.name !== plan.name || p.variant !== variant.value,
    ),
  ].slice(0, 30)
  name.value = ''
}
</script>
<template>
  <div class="timing-editor">
    <div class="group-heading">
      <h3>自动走棋</h3>
      <span class="good">{{ describePlan(timePlan(form)) }}</span>
    </div>
    <div class="seg wide">
      <button
        v-for="(v, k) in modes"
        :key="k"
        :class="{ on: form.mode === k }"
        @click="form.mode = k"
      >
        {{ v }}
      </button>
    </div>
    <div class="row plan-quick">
      <button
        class="small"
        v-for="p in budgets"
        :key="p.name"
        @click="choose(p)"
      >
        {{ p.name }} {{ p.ms ? p.ms / 1000 + 's' : p.depth + ' 层' }}
      </button>
    </div>
    <label v-if="form.mode === 'smart'" class="field"
      >开局用时
      <span
        ><input
          type="number"
          min="100"
          max="120000"
          step="100"
          v-model.number="form.earlyMs"
        />
        毫秒</span
      ></label
    >
    <label class="field" v-if="form.mode !== 'depth'"
      >{{ form.mode === 'smart' ? '中局用时' : '每步思考时间'
      }}<span
        ><input
          type="number"
          min="100"
          max="120000"
          step="100"
          v-model.number="form.ms"
        />
        毫秒</span
      ></label
    >
    <label v-if="form.mode === 'smart'" class="field"
      >残局用时
      <span
        ><input
          type="number"
          min="100"
          max="120000"
          step="100"
          v-model.number="form.endMs"
        />
        毫秒</span
      ></label
    >
    <template v-if="form.mode === 'depth'">
      <label class="field"
        >搜索深度
        <span
          ><input type="number" min="1" max="48" v-model.number="form.depth" />
          层</span
        ></label
      >
      <label class="field"
        >保护上限
        <span
          ><input
            type="number"
            min="200"
            max="120000"
            step="100"
            v-model.number="form.autoDepthMs"
          />
          毫秒</span
        ></label
      >
    </template>
    <p class="smalltext muted">
      {{
        {
          exact:
            '真正开始搜索后计时，到点取招。引擎若提前结束则续算，已求解时等到点再复核。收招、复核和点击另需时间。',
          time: '允许引擎提前出招。达到上限后要求引擎返回当前最佳着法。',
          depth: '达到目标深度或保护上限时取招。象眼最多计算 32 层。',
          smart:
            '按最长用时分配。前 8 回合且不少于 24 子为开局，剩余 12 子以内为残局。',
        }[form.mode]
      }}
    </p>
    <label class="field"
      >最早允许选子<span
        ><input
          type="number"
          min="0"
          max="30000"
          step="100"
          v-model.number="form.minMs"
        />
        毫秒</span
      ></label
    >
    <p class="smalltext muted">
      从本手开始算起，和思考时间取较晚者。0
      表示不额外等待。选子与落子的间隔可在「连线」中设置。
    </p>
    <hr />
    <label class="field switch"
      ><input type="checkbox" v-model="form.background" /><span></span
      >后台思考</label
    >
    <div v-if="form.background" class="field">
      <span>猜中应手</span
      ><select v-model="form.fastHit">
        <option :value="true">直接收招并复核</option>
        <option :value="false">仍按正常步时</option>
      </select>
    </div>
    <label v-if="form.background" class="field"
      >后台线程上限<select v-model.number="form.backgroundThreads">
        <option v-for="n in 8" :value="n" :key="n">{{ n }} 线程</option>
      </select></label
    >
    <p class="smalltext muted">
      先确认我方上一步，再按一条可验证的应手准备回复。猜错、翻暗或完整局面不符时，从真实局面重新计时。后台计算优先于分析对手。
    </p>
    <hr />
    <h3>独立用时</h3>
    <div class="field">拆棋与观棋 <b>持续分析</b></div>
    <label class="field"
      >本地电脑每手上限
      <span
        ><input
          type="number"
          min="100"
          max="120000"
          step="100"
          v-model.number="form.aiMs"
        />
        毫秒</span
      ></label
    >
    <label class="field"
      >复盘每个局面
      <span
        ><input
          type="number"
          min="100"
          max="60000"
          step="100"
          v-model.number="form.reviewMs"
        />
        毫秒</span
      ></label
    >
    <hr />
    <h3>{{ variant === 'jieqi' ? '揭棋' : '象棋' }}步时方案</h3>
    <div class="row">
      <input
        class="grow"
        type="text"
        placeholder="输入方案名称"
        maxlength="18"
        v-model="name"
        @keydown.enter.prevent="save"
      /><button class="small" @click="save">另存方案</button>
    </div>
    <div class="row" v-for="p in plans" :key="p.name">
      <b>{{ p.name }}</b
      ><span class="muted smalltext">{{ describePlan(p) }}</span
      ><span class="spacer"></span
      ><button class="small" @click="choose(p)">套用</button
      ><button
        class="textlink danger"
        @click="form.plans = form.plans.filter((x) => x !== p)"
      >
        移除
      </button>
    </div>
  </div>
</template>
<style scoped>
.timing-editor {
  display: grid;
  gap: 12px;
  font-size: 13.5px;
}
.timing-editor .field {
  margin: 0;
}
.timing-editor input[type='number'] {
  max-width: 132px;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.plan-quick {
  flex-wrap: wrap;
  gap: 6px;
}
.timing-editor label.switch {
  justify-content: flex-start;
}
</style>
