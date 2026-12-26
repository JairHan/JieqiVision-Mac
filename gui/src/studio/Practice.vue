<script setup>
import { computed, inject } from 'vue'
import { lessons } from './lessons.js'
import { modeTitle, team } from './position.js'
const api = inject('studio')
const { s, variant, link, exercise, leavePractice, cards, pos } = api
const count = computed(
  () =>
    lessons[variant.value].filter((_, i) => s.solved[variant.value + i]).length,
)
const reviewCards = computed(() =>
  [...cards.value].sort((a, b) => a.due - b.due),
)
const due = computed(
  () => reviewCards.value.filter((c) => c.due <= Date.now()).length,
)
</script>
<template>
  <div class="pane practice">
    <template v-if="s.training">
      <section class="summary">
        <div class="row spread">
          <b>{{ team(pos.turn) }}走</b
          ><span>已尝试 {{ s.training.tries }} 次</span>
        </div>
        <h2>
          {{
            s.training.card?.name ||
            (s.training.backup
              ? '一步杀 · 第 ' + (s.training.index + 1) + ' 题'
              : '错着重练')
          }}
        </h2>
        <p v-if="s.training.won" class="good">
          已解出 · {{ s.training.answer }}
        </p>
        <p v-else>
          {{
            s.training.card
              ? '找出题目中的任一参考着法。'
              : s.training.backup
                ? '找出一步将死对方的走法。'
                : '回到失分前的局面，找出引擎建议的走法。'
          }}
        </p>
        <p v-if="s.training.card && (s.training.won || s.training.hint)">
          {{ s.training.card.reason }}
        </p>
      </section>
      <div class="actions">
        <button class="standard" @click="s.training.hint = !s.training.hint">
          {{ s.training.hint ? '隐藏提示' : '查看提示' }}
        </button>
        <button
          v-if="s.training.won && s.training.index != null"
          class="standard solid"
          @click="exercise((s.training.index + 1) % lessons[variant].length)"
        >
          下一题
        </button>
        <button class="standard" @click="leavePractice">退出练习</button>
      </div>
    </template>
    <template v-else>
      <section class="summary">
        <div class="row spread">
          <h2>{{ modeTitle(variant) }} · 一步杀</h2>
          <b class="good">{{ count }} / {{ lessons[variant].length }}</b>
        </div>
        <progress :value="count" :max="lessons[variant].length"></progress>
        <p class="muted smalltext">
          {{
            variant === 'jieqi'
              ? '已翻开的残局，仕、相可过河。'
              : '在一步内完成将死，注意蹩马腿和炮架。'
          }}
        </p>
      </section>
      <div class="note" v-if="link.ui.mode">
        先结束连线再开始本地训练。实盘分析中可将候选存为练习。
      </div>
      <div class="quiz">
        <button
          class="standard"
          v-for="(_, i) in lessons[variant]"
          :class="{ pale: s.solved[variant + i] }"
          :disabled="!!link.ui.mode"
          :key="i"
          @click="exercise(i)"
        >
          <i
            class="mdi mdi-check-circle-outline"
            v-if="s.solved[variant + i]"
          ></i
          >第 {{ i + 1 }} 题
        </button>
      </div>
      <section class="group">
        <div class="group-heading">
          <h3>我的练习</h3>
          <span class="muted smalltext">{{ due }} 道待练</span>
        </div>
        <p v-if="!cards.length" class="muted empty-mini">
          在分析页选「存为练习」，可保留多种解法和注解。
        </p>
        <div v-for="card in reviewCards" :key="card.id" class="row spread card">
          <div class="grow">
            <b>{{ card.name }}</b>
            <p class="smalltext muted">
              {{ card.attempts.length }} 次尝试 ·
              {{
                card.due <= Date.now()
                  ? '待练'
                  : new Date(card.due).toLocaleDateString() + ' 复习'
              }}
            </p>
          </div>
          <button
            class="small"
            :disabled="!!link.ui.mode"
            @click="api.loadExercise(card)"
          >
            练习
          </button>
          <button
            class="icon mini"
            title="删除本题"
            @click="api.removeExercise(card)"
          >
            <i class="mdi mdi-trash-can-outline"></i>
          </button>
        </div>
      </section>
      <button class="standard" @click="api.lab.open" :disabled="!!link.ui.mode">
        <i class="mdi mdi-trophy-outline"></i>本地引擎双局赛
      </button>
      <section class="group">
        <div class="group-heading">
          <h3>错着重练</h3>
          <button class="textlink" @click="s.tab = 'review'">对局复盘</button>
        </div>
        <p class="smalltext muted">
          复盘后可以从失分着法回到原局面练习。退出时保留原棋谱和变着。
        </p>
      </section>
    </template>
  </div>
</template>
<style scoped>
.quiz {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 8px;
}
.quiz .standard {
  padding: 0 4px;
}
.practice progress {
  width: 100%;
  height: 7px;
  accent-color: var(--accent);
  margin: 12px 0;
}
.practice .summary p,
.card p {
  margin-top: 6px;
}
.practice .card {
  padding: 9px 0;
  border-top: 1px solid var(--line);
}
.practice .grow {
  overflow-wrap: anywhere;
}
</style>
