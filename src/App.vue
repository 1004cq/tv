<template>
  <div class="app">
    <header class="header">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="3"/><path d="m8 2 4 4 4-4M9 10l6 2.5L9 15z"/></svg>
        </span>
        <h1>CQ TV</h1>
        <span class="brand-caption">电视直播</span>
      </div>
      <span class="header-meta" v-if="channels.length">{{ channels.length }} 个频道</span>
    </header>

    <main class="main">
      <section class="player-section" :class="{ 'is-unpinned': !pinPlayer }" aria-label="直播播放器">
        <div v-if="listLoading" class="status player-placeholder" role="status">
          <div class="status-spinner" aria-hidden="true"></div>
          <p>加载频道列表中…</p>
        </div>
        <div v-else-if="listError" class="status status-error player-placeholder" role="alert">
          <strong>频道加载失败</strong><p>暂时无法获取频道列表，请检查网络后重试。</p>
          <button type="button" class="retry-list" @click="reloadPage">重新加载</button>
          <details class="error-details"><summary>查看错误详情</summary><p>{{ listError }}</p></details>
        </div>
        <template v-else-if="currentChannel">
          <div class="player-shell">
            <div class="player-container">
              <Player
                :url="currentChannel.url"
                :backups="currentChannel.backups || []"
                :key="currentChannel.url"
                @status-change="playerStatus = $event"
              />
            </div>
          </div>
          <div class="now-playing">
            <ChannelLogo :name="currentChannel.name" class="now-logo" />
            <div class="now-text">
              <span class="now-name">{{ displayName(currentChannel.name) }}</span>
              <span class="now-label">当前频道 · {{ categoryLabel(currentChannel.category) }}</span>
            </div>
            <div class="now-actions">
              <span class="live-badge" :class="'state-' + playerStatus" role="status"><span aria-hidden="true"></span>{{ playerStatusLabel }}</span>
              <button type="button" class="pin-button" :aria-pressed="pinPlayer" @click="pinPlayer = !pinPlayer" title="固定播放器，滚动频道时继续观看">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m16 3 5 5-4 1-3 5v3l-2 2-3-3-5 5 5-5-3-3 2-2h3l5-3z"/></svg>
                <span>固定画面</span>
              </button>
            </div>
          </div>
        </template>
        <div v-else class="status player-placeholder">请选择频道</div>
      </section>

      <section v-if="!listLoading && !listError" class="channel-section" aria-labelledby="channel-heading">
        <div class="channel-toolbar">
          <div class="section-heading">
            <h2 id="channel-heading">电视频道</h2>
            <span>{{ displayChannels.length }} 个</span>
          </div>
          <div class="search-box">
            <svg class="search-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4 4"/></svg>
            <input ref="searchInput" v-model.trim="searchQuery" type="search" class="search-input"
              placeholder="搜索频道名称" enterkeyhint="search" autocomplete="off" aria-label="搜索频道" />
            <button v-if="searchQuery" type="button" class="clear-search" aria-label="清空搜索" @click="clearSearch">×</button>
          </div>
          <div class="category-tabs" role="group" aria-label="频道分类">
            <button v-for="cat in visibleCategories" :key="cat.value" type="button"
              class="category-tab" :class="{ active: activeCategory === cat.value }"
              :aria-pressed="activeCategory === cat.value" @click="activeCategory = cat.value">
              {{ cat.label }} <span class="category-count">{{ categoryCounts[cat.value] || 0 }}</span>
            </button>
          </div>
        </div>

        <div v-if="displayChannels.length" class="channel-list">
          <button v-for="channel in displayChannels" :key="channel.name + channel.url" type="button"
            class="channel-item" :class="{ active: currentChannel?.url === channel.url }"
            :aria-pressed="currentChannel?.url === channel.url" @click="playChannel(channel)">
            <ChannelLogo :name="channel.name" />
            <span class="channel-copy">
              <span class="channel-name">{{ displayName(channel.name) }}</span>
              <span class="channel-subtitle">{{ currentChannel?.url === channel.url ? '当前频道' : categoryLabel(channel.category) }}</span>
            </span>
            <svg v-if="currentChannel?.url === channel.url" class="selected-icon" aria-hidden="true" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 8v4m4-8v12m4-10v8m4-6v4"/></svg>
          </button>
        </div>
        <div v-else class="empty-hint" role="status">
          <strong>未找到相关频道</strong><p>试试其他名称或切换分类。</p>
          <button v-if="searchQuery" class="text-button" type="button" @click="clearSearch">清空搜索</button>
        </div>
        <details v-if="activeSourceLabel" class="source-info">
          <summary>频道来源</summary>
          <p :title="activeSourceUrl">{{ activeSourceLabel }} · {{ channels.length }} 频道</p>
        </details>
      </section>
    </main>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import Player from './components/Player.vue'
import ChannelLogo from './components/ChannelLogo.vue'

const channels = ref([])
const currentChannel = ref(null)
const listLoading = ref(true)
const listError = ref('')
const searchQuery = ref('')
const activeCategory = ref('all')

const categories = [
  { label: '全部', value: 'all' },
  { label: '央视', value: 'cctv' },
  { label: '卫视', value: 'satellite' },
  { label: '地方台', value: 'local' }
]

const M3U_SOURCES = [
  {
    label: 'best.m3u（本仓库测速优选）',
    url: 'https://raw.githubusercontent.com/1004cq/tv/main/best.m3u'
  },
  {
    label: 'CCSH/IPTV live',
    url: 'https://raw.githubusercontent.com/CCSH/IPTV/main/live.m3u'
  },
  {
    label: 'cs3306/IPTV-Sources',
    url: 'https://raw.githubusercontent.com/cs3306/IPTV-Sources/main/data/output/iptv_collection.m3u'
  },
  {
    label: 'fanmingming/live ipv6',
    url: 'https://raw.githubusercontent.com/fanmingming/live/main/tv/m3u/ipv6.m3u'
  }
]

const activeSourceLabel = ref('')
const activeSourceUrl = ref('')

const MAX_CHANNELS = 120

async function loadPlaylist() {
  const errors = []

  for (const source of M3U_SOURCES) {
    try {
      const res = await fetch(source.url, { cache: 'no-cache' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const text = await res.text()
      if (!text.includes('#EXTINF')) throw new Error('不是有效的 M3U')
      const parsed = parseM3U(text)
      if (!parsed.length) throw new Error('频道列表为空')

      channels.value = parsed.slice(0, MAX_CHANNELS)
      activeSourceLabel.value = source.label
      activeSourceUrl.value = source.url
      currentChannel.value = channels.value[0] || null
      return
    } catch (e) {
      errors.push(`${source.label}: ${e.message || e}`)
      console.warn('加载源失败:', source.url, e)
    }
  }

  throw new Error(errors.join('；') || '所有源均加载失败')
}

function isMetaChannel(name = '', group = '') {
  const text = `${group} ${name}`
  return (
    /更新时间|update\s*time|必看说明|已过期|IP数超限|有疑问|添加微信|微信leo/i.test(
      text
    ) || /^\d{8}([_\s-]?\d{2}:\d{2})?$/.test(name.trim())
  )
}

function classifyChannel(name, groupTitle = '') {
  const text = `${groupTitle} ${name}`

  if (/央视|中央|cctv|cgtn/i.test(text)) {
    return 'cctv'
  }
  if (/卫视/.test(text)) {
    return 'satellite'
  }
  if (/地方/.test(groupTitle)) {
    return 'local'
  }
  if (
    /(北京|上海|天津|重庆|河北|山西|辽宁|吉林|黑龙江|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|海南|四川|贵州|云南|陕西|甘肃|青海|台湾|内蒙古|广西|西藏|宁夏|新疆|深圳|广州|杭州|南京|武汉|成都|苏州|青岛|大连|厦门|宁波)/.test(
      name
    )
  ) {
    return 'local'
  }
  return 'other'
}

function normalizeChannelKey(name = '') {
  return name
    .toLowerCase()
    .replace(/[\s_\-·•]+/g, '')
    .replace(/（.*?）|\(.*?\)/g, '')
    .replace(/(超清|高清|标清|hd|sd|fhd|4k|uhd)$/i, '')
}

function parseM3U(content) {
  const lines = content.split('\n')
  const result = []
  const seen = new Map()
  let currentName = ''
  let currentGroup = ''
  let backups = []

  for (const line of lines) {
    const trimmed = line.trim()
    if (trimmed.startsWith('#EXTINF:')) {
      const nameMatch = trimmed.match(/,([^,]+)$/)
      currentName = nameMatch ? nameMatch[1].trim() : '未知频道'
      const groupMatch = trimmed.match(/group-title="([^"]*)"/i)
      currentGroup = groupMatch ? groupMatch[1].trim() : ''
      backups = []
    } else if (trimmed.startsWith('#EXTBURL:')) {
      const backup = trimmed.slice('#EXTBURL:'.length).trim()
      if (backup.includes('.m3u8')) backups.push(backup)
    } else if (trimmed && !trimmed.startsWith('#')) {
      if (
        currentName &&
        trimmed.includes('.m3u8') &&
        !isMetaChannel(currentName, currentGroup)
      ) {
        const key = normalizeChannelKey(currentName)
        const existing = seen.get(key)
        if (existing) {
          if (trimmed !== existing.url && !existing.backups.includes(trimmed)) {
            existing.backups.push(trimmed)
          }
          for (const b of backups) {
            if (b !== existing.url && !existing.backups.includes(b)) {
              existing.backups.push(b)
            }
          }
        } else {
          const category = classifyChannel(currentName, currentGroup)
          const item = {
            name: currentName,
            url: trimmed,
            backups: [...backups],
            group: currentGroup,
            category
          }
          seen.set(key, item)
          result.push(item)
        }
      }
      currentName = ''
      currentGroup = ''
      backups = []
    }
  }
  return result
}

const filteredChannels = computed(() => {
  const q = searchQuery.value
  return channels.value.filter((ch) => {
    const matchCategory =
      activeCategory.value === 'all' || ch.category === activeCategory.value
    const matchSearch = matchesSearch(ch, q, displayName(ch.name))
    return matchCategory && matchSearch
  })
})

onMounted(async () => {
  try {
    await loadPlaylist()
  } catch (e) {
    listError.value = '加载频道失败：' + e.message
  } finally {
    listLoading.value = false
  }
})

function playChannel(channel) {
  currentChannel.value = channel
}

/* Presentation only: keep the original playlist and current channel untouched. */
const cctvNames = ['综合', '财经', '综艺', '中文国际', '体育', '电影', '国防军事', '电视剧', '纪录', '科教', '戏曲', '社会与法', '新闻', '少儿', '音乐', '奥林匹克', '农业农村']
const channelCollator = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

function displayName(name) {
  const match = name.trim().match(/^CCTV[-\s]?(\d{1,2})(\+)?$/i)
  if (!match) return name
  const number = Number(match[1])
  if (match[2]) return number === 5 ? 'CCTV-5+ 体育赛事' : name
  return cctvNames[number - 1] ? 'CCTV-' + number + ' ' + cctvNames[number - 1] : name
}

function categoryLabel(category) {
  return categories.find(cat => cat.value === category)?.label || '其他频道'
}

const displayChannels = computed(() => [...filteredChannels.value].sort((a, b) =>
  channelCollator.compare(a.name, b.name)
))

/* UI-only state. Never changes the selected stream or player lifecycle. */
const pinPlayer = ref(true)
const playerStatus = ref('loading')
const searchInput = ref(null)
const playerStatusLabel = computed(() => ({
  loading: '连接中',
  playing: '直播源就绪',
  error: '播放异常'
})[playerStatus.value] || '直播')

function clearSearch() {
  searchQuery.value = ''
  searchInput.value?.focus()
}

function reloadPage() {
  window.location.reload()
}

function normalizeSearch(value) {
  return String(value || '').normalize('NFKC').toLowerCase().replace(/[\s_\-·•]+/g, '')
}

function matchesSearch(channel, query, shownName) {
  const q = normalizeSearch(query)
  return !q || [channel.name, shownName, channel.group].some(value => normalizeSearch(value).includes(q))
}

const categoryCounts = computed(() => {
  const counts = { all: channels.value.length, cctv: 0, satellite: 0, local: 0, other: 0 }
  for (const channel of channels.value) {
    if (['cctv', 'satellite', 'local', 'other'].includes(channel.category)) counts[channel.category]++
  }
  return counts
})

const visibleCategories = computed(() => categoryCounts.value.other
  ? [...categories, { label: '其他', value: 'other' }]
  : categories
)

</script>
