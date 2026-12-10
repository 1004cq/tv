<template>
  <div class="app">
    <a class="skip-link" href="#channel-heading">跳转到频道</a>
    <header class="header">
      <div class="header-inner">
        <button class="brand" type="button" aria-label="CQ TV，返回观看" @click="navigate('watch')">
          <span class="brand-mark"><UiIcon name="tv" /></span>
          <span class="brand-name">TV<span>.</span></span>
          <span class="brand-caption">CQ TV</span>
        </button>
        <div class="header-actions">
          <span class="catalog-count" v-if="channels.length"><span class="catalog-dot"></span>{{ channels.length }} 个频道</span>
          <button class="icon-button header-search" type="button" aria-label="搜索频道" @click="openSearch"><UiIcon name="search" /></button>
        </div>
      </div>
    </header>

    <div class="workspace">
      <nav class="navigation" aria-label="主导航">
        <span class="nav-caption">观看空间</span>
        <button v-for="item in navItems" :key="item.id" type="button"
          :class="['nav-item', { 'is-current': activeView === item.id }]"
          :aria-current="activeView === item.id ? 'page' : undefined"
          @click="navigate(item.id)">
          <UiIcon :name="item.icon" /><span>{{ item.label }}</span>
          <span v-if="item.id === 'favorites' && favorites.length" class="nav-count">{{ favorites.length }}</span>
        </button>
        <div class="nav-footer"><span class="mini-mark">TV.</span><span>在任何屏幕上观看</span></div>
      </nav>

      <main class="main">
        <section ref="playerSection" class="player-section" :class="{ 'is-pinned': pinPlayer }" aria-label="直播播放器">
          <div class="section-kicker"><span class="eyebrow"><span class="tiny-dot"></span> WATCH NOW</span><span>电视直播</span></div>
          <div v-if="listLoading" class="player-shell player-placeholder" role="status">
            <div class="loading-mark"><UiIcon name="tv" /></div>
            <div class="status-spinner" aria-hidden="true"></div><p>正在获取频道</p>
          </div>
          <div v-else-if="listError" class="player-shell player-placeholder error-state" role="alert">
            <UiIcon name="alert" /><strong>暂时无法加载频道</strong><p>检查网络连接，或稍后重试。</p>
            <button type="button" class="primary-button" @click="reloadPage">重新加载</button>
            <details class="error-details"><summary>错误详情</summary><p>{{ listError }}</p></details>
          </div>
          <template v-else-if="currentChannel">
            <div class="player-shell">
              <div class="player-container" :data-channel-id="channelId(currentChannel)" @playing.capture="recordPlayback">
                <Player
                  :url="currentChannel.url"
                  :backups="currentChannel.backups || []"
                  :key="currentChannel.url"
                  @status-change="onPlayerStatus"
                />
              </div>
            </div>
            <div class="now-playing">
              <div class="now-identity">
                <ChannelLogo :name="currentChannel.name" class="now-logo" />
                <div class="now-text">
                  <div class="now-label">{{ categoryLabel(currentChannel.category) }} · 当前频道</div>
                  <h1 class="now-name">{{ displayName(currentChannel.name) }}</h1>
                  <span class="live-badge" :class="'state-' + playerStatus" role="status"><span></span>{{ playerStatusLabel }}</span>
                </div>
              </div>
              <div class="now-actions">
                <button class="icon-button favorite-current" type="button" :class="{ 'is-saved': isFavorite(currentChannel) }" :aria-pressed="isFavorite(currentChannel)" :aria-label="isFavorite(currentChannel) ? '取消收藏当前频道' : '收藏当前频道'" @click="toggleSaved(currentChannel)">
                  <UiIcon name="heart" />
                </button>
                <button class="icon-button pin-button" type="button" :aria-pressed="pinPlayer" :aria-label="pinPlayer ? '取消固定播放器' : '固定播放器'" @click="pinPlayer = !pinPlayer"><UiIcon name="pin" /></button>
              </div>
            </div>
          </template>
          <div v-else class="player-shell player-placeholder"><UiIcon name="tv" /><p>选择一个频道开始观看</p></div>
          <div v-if="playerStatus === 'error' && !listError && currentChannel" class="player-note" role="note"><UiIcon name="info" /><span>直播源暂不可用。可尝试其他频道，或稍后重试。</span></div>
          <details v-if="activeSourceLabel" class="source-info"><summary>频道来源与连接信息</summary><p :title="activeSourceUrl">{{ activeSourceLabel }} · {{ channels.length }} 个频道</p></details>
        </section>

        <section ref="channelSection" class="channel-section" aria-labelledby="channel-heading">
          <div class="channel-toolbar">
            <div class="section-heading">
              <div><span class="eyebrow">{{ viewMeta.eyebrow }}</span><h2 id="channel-heading" tabindex="-1">{{ viewMeta.title }}</h2></div>
              <span v-if="!listLoading && !listError" class="section-count">{{ visibleChannels.length }} 个</span>
            </div>
            <div class="search-box">
              <UiIcon name="search" />
              <input ref="searchInput" v-model.trim="searchQuery" type="search" class="search-input" placeholder="搜索频道" enterkeyhint="search" autocomplete="off" aria-label="搜索当前频道列表" />
              <button v-if="searchQuery" type="button" class="clear-search" aria-label="清空搜索" @click="clearSearch"><UiIcon name="x" /></button>
            </div>
            <div v-if="isCatalogView" class="category-tabs" role="group" aria-label="频道分类">
              <button v-for="cat in visibleCategories" :key="cat.value" type="button" class="category-tab" :class="{ active: activeCategory === cat.value }" :aria-pressed="activeCategory === cat.value" @click="activeCategory = cat.value">{{ cat.label }}</button>
            </div>
            <div v-else class="library-info"><span>{{ activeView === 'favorites' ? '仅保存在当前设备' : '仅记录实际开始播放的频道' }}</span><button v-if="activeView === 'history' && history.length" class="text-button" type="button" @click="confirmClearHistory = !confirmClearHistory">{{ confirmClearHistory ? '取消' : '清空历史' }}</button></div>
            <div v-if="activeView === 'history' && confirmClearHistory" class="confirm-row"><span>清除本机全部观看历史？</span><button type="button" class="text-button" @click="clearHistory">确认清除</button></div>
          </div>

          <div v-if="listLoading" class="channel-list" aria-label="频道加载中" aria-busy="true">
            <div v-for="i in 9" :key="i" class="skeleton-card" aria-hidden="true"><div></div><span></span></div>
          </div>
          <div v-else-if="listError" class="empty-hint"><UiIcon name="alert" /><strong>频道列表暂不可用</strong><button class="text-button" type="button" @click="reloadPage">重新加载</button></div>
          <div v-else-if="visibleChannels.length" class="channel-list">
            <article v-for="channel in pagedChannels" :key="channel.name + channel.url" :class="['channel-card', { 'is-active': currentChannel?.url === channel.url }]">
              <button type="button" class="channel-item" :aria-pressed="currentChannel?.url === channel.url" @click="selectChannel(channel)">
                <span class="channel-art" :class="'art-' + channel.category">
                  <ChannelLogo :name="channel.name" />
                  <span v-if="currentChannel?.url === channel.url" class="selected-indicator" aria-hidden="true"><i></i><i></i><i></i></span>
                </span>
                <span class="channel-copy">
                  <span class="channel-name" :title="displayName(channel.name)">{{ displayName(channel.name) }}</span>
                  <span class="channel-subtitle">{{ activeView === 'history' ? historyLabel(channel) : failedChannels.has(channelId(channel)) ? '本次播放失败' : currentChannel?.url === channel.url ? '当前频道' : categoryLabel(channel.category) }}</span>
                </span>
              </button>
              <button type="button" :class="['card-save', { 'is-saved': isFavorite(channel) }]" :aria-label="(isFavorite(channel) ? '取消收藏 ' : '收藏 ') + displayName(channel.name)" :aria-pressed="isFavorite(channel)" @click="toggleSaved(channel)"><UiIcon name="heart" /></button>
            </article>
          </div>
          <div v-else class="empty-hint" role="status">
            <UiIcon :name="searchQuery ? 'search' : activeView === 'favorites' ? 'heart' : activeView === 'history' ? 'history' : 'grid'" />
            <strong>{{ emptyTitle }}</strong><p>{{ emptyDescription }}</p>
            <button v-if="searchQuery" class="text-button" type="button" @click="clearSearch">清空搜索</button>
            <button v-else-if="!isCatalogView" class="text-button" type="button" @click="navigate('channels')">浏览频道</button>
          </div>
          <div v-if="!listLoading && !listError && visibleChannels.length > PAGE_SIZE" class="catalog-pagination" aria-label="频道分页">
            <button type="button" class="text-button" :disabled="page === 1" @click="changePage(-1)">上一页</button>
            <span aria-live="polite">{{ page }} / {{ pageCount }} 页 · {{ visibleChannels.length }} 个</span>
            <button type="button" class="text-button" :disabled="page === pageCount" @click="changePage(1)">下一页</button>
          </div>
          <p v-if="storageWarning" class="storage-warning" role="status">设备存储不可用，收藏和历史仅在本次访问期间保留。</p>
        </section>
      </main>
    </div>
  </div>
</template>

<script setup>
import { ref, computed, onMounted, nextTick, watch } from 'vue'
import UiIcon from './components/UiIcon.vue'
import { readLibrary, saveLibrary, toggleFavorite, addHistory, selectLibraryChannels } from './utils/library.js'
import Player from './components/Player.vue'
import { readChannelRecords, eligibleChannelUrls } from './utils/channelIdentity.js'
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

const MAX_CHANNELS = 500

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
  const seen = new Map()
  for (const row of readChannelRecords(content)) {
    if (!row.name || isMetaChannel(row.name,row.group)) continue
    const urls=eligibleChannelUrls(row)
    if (!urls.length) continue
    const key=normalizeChannelKey(row.name)
    const existing=seen.get(key)
    if(existing){
      for(const url of urls)if(url!==existing.url&&!existing.backups.includes(url))existing.backups.push(url)
    }else seen.set(key,{name:row.name,url:urls[0],backups:urls.slice(1),group:row.group,category:classifyChannel(row.name,row.group)})
  }
  return [...seen.values()]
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
const pinPlayer = ref(false)
const playerStatus = ref('loading')
const failedChannels = ref(new Set())
function onPlayerStatus(status) {
  playerStatus.value = status
  if (status === 'error' && currentChannel.value) failedChannels.value.add(channelId(currentChannel.value))
}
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


/* Local presentation library: no stream URLs, credentials or account data are stored. */
const activeView = ref('watch')
const navItems = [
  { id: 'watch', label: '观看', icon: 'play' },
  { id: 'channels', label: '频道', icon: 'grid' },
  { id: 'favorites', label: '收藏', icon: 'heart' },
  { id: 'history', label: '历史', icon: 'history' }
]
const views = {
  watch: { title: '探索频道', eyebrow: 'DISCOVER' },
  channels: { title: '全部频道', eyebrow: 'CHANNELS' },
  favorites: { title: '我的收藏', eyebrow: 'FAVORITES' },
  history: { title: '最近观看', eyebrow: 'HISTORY' }
}
const viewMeta = computed(() => views[activeView.value])
const isCatalogView = computed(() => ['watch', 'channels'].includes(activeView.value))
const playerSection = ref(null)
const channelSection = ref(null)
const confirmClearHistory = ref(false)
const storageWarning = ref(false)
let storage
try { storage = window.localStorage } catch { storageWarning.value = true }
const initialLibrary = readLibrary(storage)
const favorites = ref(initialLibrary.favorites)
const history = ref(initialLibrary.history)
if (initialLibrary.unavailable) storageWarning.value = true
function channelId(channel) { return normalizeChannelKey(channel.name) }
function persistLibrary() {
  storageWarning.value = !saveLibrary(storage, { favorites: favorites.value, history: history.value })
}
function isFavorite(channel) { return favorites.value.includes(channelId(channel)) }
function toggleSaved(channel) {
  favorites.value = toggleFavorite(favorites.value, channelId(channel))
  persistLibrary()
}
let lastRecordedId = null
function recordPlayback(event) {
  const channel = currentChannel.value
  if (!channel || event.target?.tagName !== 'VIDEO' || event.currentTarget?.dataset.channelId !== channelId(channel)) return
  const id = channelId(channel)
  failedChannels.value.delete(id)
  if (lastRecordedId === id) return
  lastRecordedId = id
  history.value = addHistory(history.value, id)
  persistLibrary()
}
function clearHistory() {
  history.value = []
  confirmClearHistory.value = false
  persistLibrary()
}
const visibleChannels = computed(() => {
  if (isCatalogView.value) return displayChannels.value
  const matched = channels.value.filter(ch => matchesSearch(ch, searchQuery.value, displayName(ch.name)))
  return selectLibraryChannels(matched, activeView.value === 'favorites' ? favorites.value : history.value.map(row => row.id), channelId)
})
const PAGE_SIZE = 48
const page = ref(1)
const pageCount = computed(() => Math.max(1, Math.ceil(visibleChannels.value.length / PAGE_SIZE)))
const pagedChannels = computed(() => visibleChannels.value.slice((page.value - 1) * PAGE_SIZE, page.value * PAGE_SIZE))
watch([searchQuery,activeCategory,activeView],()=>{page.value=1},{flush:'sync'})
watch(pageCount,count=>{if(page.value>count)page.value=count},{flush:'sync'})
async function changePage(delta){
  page.value=Math.max(1,Math.min(pageCount.value,page.value+delta))
  await nextTick()
  scrollToSection(channelSection.value)
}
const emptyTitle = computed(() => searchQuery.value ? '未找到频道' : activeView.value === 'favorites' ? '收藏夹还是空的' : activeView.value === 'history' ? '暂无观看记录' : '暂无频道')
const emptyDescription = computed(() => searchQuery.value ? '试试其他频道名称。' : activeView.value === 'favorites' ? '点击频道右上角的爱心，收藏喜欢的节目频道。' : activeView.value === 'history' ? '频道开始播放后，会自动出现在这里。' : '尝试切换分类或重新加载。')
function historyLabel(channel) {
  const row = history.value.find(item => item.id === channelId(channel))
  if (!row) return categoryLabel(channel.category)
  const date = new Date(row.at)
  return new Intl.DateTimeFormat('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}
function scrollToSection(element) {
  if (!element) return
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  element.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' })
}
async function navigate(view) {
  activeView.value = view
  activeCategory.value = 'all'
  searchQuery.value = ''
  confirmClearHistory.value = false
  await nextTick()
  if (view === 'watch') scrollToSection(playerSection.value)
  else scrollToSection(channelSection.value)
}
async function openSearch() {
  await navigate('channels')
  searchInput.value?.focus({ preventScroll: true })
}
async function selectChannel(channel) {
  if (currentChannel.value?.url !== channel.url) {
    lastRecordedId = null
    playerStatus.value = 'loading'
  }
  playChannel(channel)
  await nextTick()
  if (window.matchMedia('(max-width: 1099px)').matches) scrollToSection(playerSection.value)
}

</script>
