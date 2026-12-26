<script setup>
import { inject, computed } from 'vue'
import { names, team, coord, validate } from './position.js'
import Pool from './Pool.vue'
const {
  s,
  variant,
  finishEdit,
  resetEditor,
  editorAction,
  editIssues,
  copyFen,
} = inject('studio')
const issue = computed(() => validate(s.editing))
</script>
<template>
  <div class="editor-head row">
    <h2>摆棋</h2>
    <span class="spacer"></span
    ><button class="small" @click="finishEdit(false)">取消</button>
    <button class="small solid" :disabled="!!issue" @click="finishEdit(true)">
      应用局面
    </button>
  </div>
  <div class="side-scroll">
    <div class="pane">
      <div class="row spread">
        <h3>行棋方</h3>
        <div class="seg">
          <button
            v-for="c of ['red', 'black']"
            :key="c"
            :class="{ on: s.editing.turn === c }"
            @click="editorAction(c)"
          >
            {{ team(c) }}
          </button>
        </div>
      </div>
      <div class="palette">
        <button
          v-for="c of 'RNBAKCP rnbakcp'.replace(' ', '')"
          :key="c"
          :class="{ on: s.brush === c, red: c.toUpperCase() === c }"
          @click="s.brush = c"
        >
          {{ names[c] }}
        </button>
      </div>
      <div class="actions">
        <button
          class="small"
          :class="{ pale: s.brush === '.' }"
          @click="s.brush = '.'"
        >
          <i aria-hidden="true" class="mdi mdi-eraser"></i>移除
        </button>
        <button
          v-if="variant === 'jieqi'"
          class="small"
          :class="{ pale: s.brush === 'dark' }"
          @click="s.brush = 'dark'"
        >
          放暗子
        </button>
        <button class="small" @click="resetEditor(true)">清空</button>
        <button class="small" @click="resetEditor()">初始</button>
      </div>
      <div class="actions">
        <button
          class="small"
          @click="editorAction('undo')"
          :disabled="!s.undoEdit.length"
        >
          撤销
        </button>
        <button
          class="small"
          @click="editorAction('redo')"
          :disabled="!s.redoEdit.length"
        >
          重做
        </button>
        <button class="small" @click="editorAction('mirror')">镜像</button>
        <button class="small" @click="editorAction('kings')">仅留将帅</button>
      </div>
      <div class="note" :class="{ error: issue }">
        {{ issue || '当前局面通过基础棋规检查' }}
        <b v-if="editIssues.length">{{ editIssues.map(coord).join(' · ') }}</b>
      </div>
      <button class="textlink" @click="copyFen">复制当前 FEN</button>
      <Pool v-if="variant === 'jieqi'" :p="s.editing" />
      <p class="muted smalltext">
        应用后以此局面建立新棋谱。原有对局可通过自动归档保留。
      </p>
    </div>
  </div>
</template>
