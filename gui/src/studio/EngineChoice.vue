<script setup>
import { inject, computed } from 'vue'
import { models, selectedModel, modelKey } from './models.js'
const props = defineProps({ settings: Boolean })
const { s, prefs, variant, changeEngine, e } = inject('studio')
const model = computed(() =>
  selectedModel(variant.value, props.settings ? s.form : prefs),
)
function select(id) {
  if (props.settings) s.form[modelKey(variant.value)] = id
  else changeEngine(id)
}
</script>
<template>
  <div class="engine-chooser">
    <div class="field">
      <span>下棋 AI</span>
      <select
        aria-label="下棋 AI"
        :value="model.id"
        :title="model.detail"
        :disabled="!!s.review || !!s.training || !!s.preview"
        @change="select($event.target.value)"
      >
        <option v-for="item in models[variant]" :key="item.id" :value="item.id">
          {{ item.name }}
        </option>
      </select>
    </div>
    <p v-if="settings" class="muted smalltext">
      {{ model.detail }}。象棋和揭棋分别记住上次选择。
    </p>
    <p v-else-if="e.phase === 'error'" class="danger smalltext">
      {{ e.detail || '加载失败，请切换引擎' }}
    </p>
  </div>
</template>
<style scoped>
.engine-chooser select {
  min-width: 202px;
  font-weight: 500;
}
.engine-chooser p {
  margin-top: 7px;
}
</style>
