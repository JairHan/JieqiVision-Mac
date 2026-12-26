<script setup>
import { computed, ref } from 'vue'
import { clampInteger } from './hardware.js'
const props = defineProps({
  modelValue: [Number, String],
  label: { type: String, required: true },
  min: { type: Number, default: 1 },
  max: { type: Number, required: true },
  unit: { type: String, default: '' },
  disabled: Boolean,
})
const emit = defineEmits(['update:modelValue'])
const previous = ref(props.modelValue)
const hint = computed(
  () => props.min + '-' + props.max + (props.unit ? ' ' + props.unit : ''),
)
function edit(event) {
  const input = event.target
  emit('update:modelValue', input.value === '' ? '' : input.valueAsNumber)
}
function finish(event) {
  // 允许全选后清空再键入，离开输入框时才校正。键盘提交时还有保存层的同一套边界。
  const backup = clampInteger(previous.value, props.min, props.max, props.min)
  const value = clampInteger(event.target.value, props.min, props.max, backup)
  event.target.value = String(value)
  emit('update:modelValue', value)
}
</script>

<template>
  <span class="number-field" :title="label + ' · ' + hint">
    <input
      type="number"
      step="1"
      inputmode="numeric"
      :aria-label="label"
      :value="modelValue"
      :min="min"
      :max="max"
      :disabled="disabled"
      @focus="previous = modelValue"
      @input="edit"
      @blur="finish"
      @keydown.enter.prevent="$event.target.blur()"
    />
    <span class="number-range">{{ hint }}</span>
  </span>
</template>

<style scoped>
.number-field {
  box-sizing: border-box;
  width: min(185px, 55%);
  min-width: 0;
  min-height: 35px;
  flex: none;
}
.number-field:has(input:invalid) {
  border-color: var(--bad, #b25237);
}
.number-field input:invalid + .number-range {
  color: var(--bad, #b25237);
}
</style>
