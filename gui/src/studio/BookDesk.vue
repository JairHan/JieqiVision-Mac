<script setup>
import CloudBook from './CloudBook.vue'
import { parseBookText } from './bookFormats.js'
import { ref, computed, inject, watch } from 'vue'
import { keyOf, team } from './position.js'

import { parseBank, chooseOpening, planBooks, updateEntry } from './opening.js'
import { preflightFiles } from './fileFormats.js'
import { native } from '../native'
import { getGame, listGames } from './library.js'
const api = inject('studio')
const { s, prefs, book, pos, variant, safe, notify } = api
const page = ref(s.initialTab === 'cloud' ? 'cloud' : 'now'),
  staged = ref(),
  input = ref(),
  files = ref(),
  busy = ref(false),
  stop = ref(false),
  shelf = ref([])
const clone = (v) => JSON.parse(JSON.stringify(v))
const scope = ref({
  first: 1,
  last: 30,
  side: 'both',
  variations: false,
  skipUnknown: false,
})
const decision = computed(() =>
  chooseOpening(
    book.value,
    prefs.bookPolicy === 'weighted' ? 'priority' : prefs.bookPolicy,
  ),
)
const store = computed(() => s.banks)
const current = computed(() => keyOf(pos.value))
const old = computed(() =>
  store.value.manual[current.value]?.find(
    (r) => r.move === s.form.move?.trim().toLowerCase(),
  ),
)
const metrics = { won: '胜', lost: '负', draw: '和', unknown: '未定' }
const heads = [
  ['now', '当前局面'],
  ['sources', '本地库'],
  ['cloud', '云库'],
  ['build', '批量制库'],
  ['policy', '用库规则'],
]
watch(
  () => s.form.cloudPick,
  (v) => {
    if (v) {
      page.value = 'now'
      s.form.cloudPick = false
    }
  },
)
function pickDatabase() {
  safe(async () => {
    const file = await native('bookPick')
    if (!file || s.modal !== 'book') return
    const next = clone(store.value),
      index = next.banks.findIndex((b) => b.name === file.name)
    const bank = { ...file, items: {}, enabled: true }
    if (index >= 0) next.banks[index] = bank
    else next.banks.push(bank)
    staged.value = {
      next,
      title: (index < 0 ? '新增' : '替换') + '只读棋库 ' + file.name,
      message: file.format + ' · 按当前局面查询，原文件保持不变。',
      errors: [],
    }
  })
}
function commit(next, text) {
  if (api.commitBanks(next, text)) {
    staged.value = null
    s.form.title = ''
    s.form.move = ''
  }
}
function mutate(action, text) {
  const next = clone(store.value)
  action(next)
  commit(next, text)
}
function save() {
  safe(async () => {
    if (
      old.value &&
      !window.confirm(
        '覆盖自选着法 ' + old.value.move + ' 的备注和优先级？胜负记录会保留。',
      )
    )
      return
    commit(updateEntry(store.value, pos.value, s.form), '已保存着法')
  })
}
function toggle(row) {
  mutate(
    (next) => {
      const list = next.bans[current.value] || []
      next.bans[current.value] = list.includes(row.move)
        ? list.filter((m) => m !== row.move)
        : [...list, row.move]
    },
    row.banned ? '已允许这步棋' : '本地电脑不再采用这步棋',
  )
}
function remove(row) {
  mutate((next) => {
    next.manual[current.value] = next.manual[current.value].filter(
      (x) => x.move !== row.move,
    )
    if (!next.manual[current.value].length) delete next.manual[current.value]
  }, '已移除自选着法')
}
function source(file) {
  return safe(async () => {
    if (file?.size > 6e6) throw Error('单份开局库须小于 6 MB')
    let text = ''
    if (file) {
      const raw = await file.arrayBuffer()
      try {
        text = new TextDecoder('utf-8', { fatal: true }).decode(raw)
      } catch {
        text = new TextDecoder('gb18030').decode(raw)
      }
    }
    const { items, reason } = file
      ? parseBookText(text, variant.value)
      : parseBank(
          Object.fromEntries(JSON.parse(localStorage.getItem('book') || '[]')),
          'jieqi',
        )
    if (!Object.keys(items).length)
      throw Error(reason[0] || '没有可导入的参考着法')
    const next = clone(store.value),
      name = (file?.name || '经典库').slice(0, 48)
    const i = next.banks.findIndex((b) => b.name === name)
    const bank = { items, name, enabled: true }
    if (i >= 0) next.banks[i] = bank
    else next.banks.push(bank)
    staged.value = {
      next,
      title: (i >= 0 ? '替换同名库 ' : '添加只读库 ') + name,
      message:
        Object.keys(items).length + ' 个局面 · ' + reason.length + ' 条异常',
      errors: reason,
    }
  })
}
function changeSource(index, op) {
  mutate((next) => {
    const list = next.banks
    if (op === 'remove') list.splice(index, 1)
    else if (op === 'toggle') list[index].enabled = !list[index].enabled
    else list.splice(index + op, 0, list.splice(index, 1)[0])
  }, '已更新棋库顺序')
}
async function batch(source, selected = []) {
  stop.value = false
  busy.value = true
  staged.value = null
  await safe(async () => {
    const docs = [],
      errors = []
    if (source === 'current') docs.push(s.doc)
    else if (source === 'shelf') {
      for (const game of await listGames()) {
        if (stop.value || s.modal !== 'book') return
        if (game.variant !== variant.value) continue
        try {
          docs.push(await getGame(game.id))
        } catch (err) {
          errors.push(game.title + ' · ' + err.message)
        }
      }
    } else {
      const rows = await preflightFiles(
        Array.from(selected),
        variant.value,
        () => stop.value || s.modal !== 'book',
      )
      for (const row of rows)
        if (row.doc) docs.push(row.doc)
        else errors.push(row.name + ' · ' + row.error)
    }
    const summary = {
        games: 0,
        added: 0,
        updated: 0,
        duplicate: 0,
        omitted: 0,
      },
      examples = []
    let next = store.value
    for (let i = 0; i < docs.length; i += 8) {
      if (stop.value || s.modal !== 'book') return
      const result = planBooks(next, docs.slice(i, i + 8), scope.value)
      next = result.next
      for (const k of Object.keys(summary)) summary[k] += result.stats[k]
      errors.push(...result.stats.errors)
      if (!examples.length) examples.push(...result.stats.examples)
      await new Promise((ok) => setTimeout(ok, 0))
    }
    if (stop.value || s.modal !== 'book') return
    const a = summary
    staged.value = {
      next,
      title: '制库预览 · ' + a.games + ' 局',
      errors,
      examples,
      message:
        '新增 ' +
        a.added +
        ' 条，合并 ' +
        a.updated +
        ' 条，跳过重复 ' +
        a.duplicate +
        ' 条，略过 ' +
        a.omitted +
        ' 条。',
      empty: !a.games,
    }
  })
  busy.value = false
}
</script>
<template>
  <div class="book-desk">
    <div class="seg wide">
      <button
        v-for="[key, name] in heads"
        :key="key"
        :class="{ on: page === key }"
        @click="
          ($event) => {
            page = key
            staged = null
          }
        "
        :disabled="busy"
      >
        {{ name }}
      </button>
    </div>
    <div class="row spread">
      <span class="smalltext muted"
        >自选库 {{ Object.keys(store.manual).length }} 个局面 ·
        {{ store.banks.length }} 个外部库</span
      >
      <button
        class="quiet"
        @click="api.undoBank"
        :disabled="!s.previousBank || !!staged || busy"
        :title="s.previousBank?.title"
      >
        撤回上次操作
      </button>
    </div>
    <template v-if="page === 'now'">
      <div class="field">
        <b>{{ team(pos.turn) }}走 · {{ book.length }} 个参考</b>
        <select title="仅用于显示" v-model="prefs.bookSort">
          <option value="priority">按优先级显示</option>
          <option value="samples">按样本量显示</option>
          <option value="rate">按得分率显示</option>
        </select>
      </div>
      <p v-if="!book.length" class="empty-mini">
        当前局面脱库。可录入完整坐标，或从棋谱中生成。
      </p>
      <div class="book-entry" v-for="row in book" :key="row.move">
        <div class="row">
          <button
            class="textlink"
            @click="
              Object.assign(s.form, {
                move: row.move,
                title: row.title,
                priority: row.priority || 1,
              })
            "
          >
            {{ row.label }}
          </button>
          <span class="mono">{{ row.move }}</span
          ><span class="ellipsis muted">{{ row.title }}</span
          ><span class="spacer"></span>
          <span class="smalltext">{{ row.reason }}</span>
          <button v-if="row.own" class="quiet" @click="toggle(row)">
            {{ row.banned ? '允许' : '禁用' }}
          </button>
          <button
            v-if="store.manual[current]?.some((x) => x.move === row.move)"
            class="icon mini"
            title="移出自选库"
            @click="remove(row)"
          >
            <i class="mdi mdi-trash-can-outline"></i>
          </button>
        </div>
        <p v-for="o in row.origins" class="muted smalltext">
          {{ o.name }}{{ o.flipped ? ' · 镜像' : '' }}　优先
          {{ o.priority }}　{{ o.won }} 胜 {{ o.draw }} 和 {{ o.lost }} 负<span
            v-if="o.unknown"
          >
            · 未定 {{ o.unknown }}</span
          >
        </p>
      </div>
      <form class="row" @submit.prevent="save">
        <input
          type="text"
          v-model="s.form.move"
          maxlength="4"
          style="width: 86px"
          placeholder="h2e2"
        />
        <input
          type="text"
          v-model="s.form.title"
          class="grow"
          maxlength="80"
          placeholder="着法备注"
        />
        <input
          type="number"
          v-model.number="s.form.priority"
          min="0"
          max="99"
          style="width: 64px"
          title="优先级"
        />
        <button class="standard solid">{{ old ? '更新' : '入库' }}</button>
      </form>
      <p class="smalltext muted" v-if="old">
        原值 · {{ old.title }} · 优先 {{ old.priority }}
      </p>
    </template>
    <CloudBook v-if="page === 'cloud'" />
    <template v-if="page === 'sources'">
      <div class="actions">
        <button class="standard solid" @click="pickDatabase">
          添加 XQB / SQLite
        </button>
        <button class="standard" @click="input.click()">导入通用文件</button>
      </div>
      <p class="muted smalltext">
        支持 XQB 1 和带 FEN、着法列的标准 SQLite。通用文件可用
        JSON、JSONL、CSV、TSV、TXT 或 EPD。PGN、XQF 等请用「批量制库」。
      </p>
      <p class="muted smalltext">
        CSV 与 TSV 的列顺序为
        FEN、着法、优先级、备注、胜、和、负。后五项可留空。文本每行填写 FEN 和
        ICCS 着法。
      </p>
      <label class="field"
        >自选库优先于其他来源<input
          type="checkbox"
          :checked="store.manualFirst"
          @change="
            mutate((n) => (n.manualFirst = !n.manualFirst), '已调整来源顺序')
          "
      /></label>
      <p class="smalltext muted">
        多库给出同一着法时取最高顺位库的统计。镜像局面反转坐标后仍须通过棋规检查。
      </p>
      <div class="row" v-for="(b, i) in store.banks" :key="b.name">
        <button class="quiet" @click="changeSource(i, 'toggle')">
          {{ b.enabled ? '启用中' : '已停用' }}
        </button>
        <b class="ellipsis grow">{{ b.name }}</b
        ><span v-if="b.ref" class="smalltext"
          >{{ b.format }} · {{ api.sources.db.status[b.ref] || '待查询' }}</span
        ><span v-else>{{ Object.keys(b.items).length }} 局面</span>
        <button class="small" :disabled="!i" @click="changeSource(i, -1)">
          上移
        </button>
        <button
          class="small"
          :disabled="i === store.banks.length - 1"
          @click="changeSource(i, 1)"
        >
          下移
        </button>
        <button class="quiet danger" @click="changeSource(i, 'remove')">
          移除
        </button>
      </div>
      <input
        type="file"
        ref="input"
        accept=".json,.jsonl,.csv,.tsv,.epd,.txt"
        hidden
        @change="
          ($event) => {
            source($event.target.files[0])
            $event.target.value = ''
          }
        "
      />
      <div class="actions">
        <button class="small" @click="api.sources.local">重新查询</button
        ><button class="small" @click="source()">读取经典库</button
        ><button
          class="small"
          @click="
            safe(() =>
              native('save', {
                name: '棋眸-自选库.json',
                text: JSON.stringify(store.manual, null, 2),
              }),
            )
          "
        >
          导出自选库
        </button>
      </div>
    </template>
    <template v-if="page === 'build'">
      <div class="field">
        截取区间
        <span
          ><input
            type="number"
            min="1"
            max="10000"
            v-model.number="scope.first"
          />
          至
          <input
            type="number"
            min="1"
            max="10000"
            v-model.number="scope.last"
          />
          手</span
        >
      </div>
      <label class="field"
        >按执子方筛选<select v-model="scope.side">
          <option value="both">双方</option>
          <option value="red">红方</option>
          <option value="black">黑方</option>
        </select></label
      >
      <label class="field"
        >包含其他变化<input type="checkbox" v-model="scope.variations"
      /></label>
      <label class="field"
        >跳过未定胜负的着法<input type="checkbox" v-model="scope.skipUnknown"
      /></label>
      <p class="smalltext muted">
        按走子方记胜和负。未定记次数，不参与得分率。分析变化不继承实战结果。相同棋谱、相同步骤只统计一次。
      </p>
      <div class="actions" v-if="!busy">
        <button class="standard" @click="batch('current')">当前棋谱</button>
        <button class="standard" @click="batch('shelf')">本机同类谱</button>
        <button class="standard" @click="files.click()">选取文件</button>
      </div>
      <button v-else class="small" @click="stop = true">取消处理</button>
      <input
        type="file"
        ref="files"
        accept=".json,.pgn,.txt,.xqf"
        multiple
        hidden
        @change="
          ($event) => {
            batch('files', $event.target.files)
            $event.target.value = ''
          }
        "
      />
    </template>
    <template v-if="page === 'policy'">
      <label class="field"
        >本地电脑可用自选和导入棋库<input type="checkbox" v-model="prefs.book"
      /></label>
      <label class="field"
        >查询左右镜像<input type="checkbox" v-model="prefs.mirrorBook"
      /></label>
      <label class="field"
        >棋库适用方<select v-model="prefs.bookSide">
          <option value="both">双方</option>
          <option value="red">红方</option>
          <option value="black">黑方</option>
        </select></label
      >
      <label class="field"
        >已知胜负最少局数<input
          type="number"
          v-model.number="prefs.minGames"
          min="0"
          max="100000"
      /></label>
      <label class="field"
        >电脑选招<select v-model="prefs.bookPolicy">
          <option value="priority">优先级</option>
          <option value="samples">样本数</option>
          <option value="rate">得分率</option>
          <option value="weighted">按优先级加权随机</option>
        </select></label
      >
      <p class="note">
        {{
          !prefs.book
            ? '只显示参考，不自动采用'
            : !decision
              ? '当前没有符合门槛的着法'
              : prefs.bookPolicy === 'weighted'
                ? '从合格着法中加权抽取'
                : '本地电脑优先考虑 ' + decision.label
        }}。连线始终以本手正式引擎结果为准。
      </p>
      <p class="smalltext muted">
        得分率 =（胜局 + 0.5 × 和局）/ 已知结果数。优先级为 0
        或已禁用的着法只作参考。
      </p>
    </template>
    <section v-if="staged" class="summary">
      <b>{{ staged.title }}</b>
      <p>{{ staged.message }}</p>
      <p
        v-for="(r, i) in staged.errors.slice(0, 5)"
        :key="i"
        class="smalltext danger"
      >
        {{ r }}
      </p>
      <div v-if="staged.examples" class="row smalltext">
        <span v-for="r in staged.examples"
          >{{ r.label }} · {{ metrics[r.metric] }}</span
        >
      </div>
      <div class="end">
        <button class="small" @click="staged = null">取消</button
        ><button
          class="standard solid"
          :disabled="staged.empty"
          @click="commit(staged.next, staged.title)"
        >
          确认写入
        </button>
      </div>
    </section>
  </div>
</template>
<style scoped>
.book-desk {
  display: grid;
  gap: 14px;
}
.book-entry {
  padding: 7px 0;
  border-bottom: 1px solid var(--line);
}
.book-entry p {
  margin-top: 4px;
}
.book-desk input[type='number'] {
  width: 92px;
}
</style>
