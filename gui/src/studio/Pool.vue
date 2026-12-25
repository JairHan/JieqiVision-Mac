<script setup>
import { inject } from 'vue'
import { names, team, keys, darkCount, sumPool } from './position.js'
defineProps({ p: Object })
const { poolChange } = inject('studio')
</script>
<template>
  <div class="pools">
    <div v-for="color of ['red', 'black']" :key="color">
      <div class="group-heading">
        <h3 :class="color">{{ team(color) }}</h3>
        <span class="muted smalltext"
          >盘上 {{ darkCount(p.cells, color) }} 暗　池内
          {{ sumPool(p.pool, color) }}</span
        >
      </div>
      <div class="row poolhead">
        <span>棋子</span><span>候选数</span><span>已知被暗吃</span>
      </div>
      <div class="row poolrow" v-for="c in keys(color)" :key="c">
        <b :class="color">{{ names[c] }}</b>
        <div
          class="buttons"
          v-for="known in [false, true]"
          :key="String(known)"
        >
          <button
            :aria-label="names[c] + '减少'"
            @click="poolChange(c, -1, known)"
          >
            −
          </button>
          <span>{{ (known ? p.captured : p.pool)[c] || 0 }}</span>
          <button
            :aria-label="names[c] + '增加'"
            @click="poolChange(c, 1, known)"
          >
            +
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
