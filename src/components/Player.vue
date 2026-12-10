<template>
  <div class="player-wrap">
    <video ref="videoRef" controls autoplay muted playsinline></video>

    <div v-if="status === 'loading'" class="player-overlay" role="status">
      <div class="spinner"></div>
      <p>加载中...</p>
    </div>

    <div v-else-if="status === 'error'" class="player-overlay" role="alert">
      <p class="error-text">{{ errorMessage }}</p>
      <button type="button" class="retry-btn" @click="retry">重试</button>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted, onUnmounted, watch } from 'vue'
import Hls from 'hls.js'
import { toProxyUrl } from '../utils/streamProxy.js'
import { streamHttpFailure, shouldSkipRetry } from '../utils/streamErrors.js'

const props = defineProps({
  url: {
    type: String,
    required: true
  },
  /** 备用源，主源失败时依次尝试 */
  backups: {
    type: Array,
    default: () => []
  }
})

const emit = defineEmits(['status-change'])

const videoRef = ref(null)
const status = ref('loading')
const errorMessage = ref('播放失败，请稍后重试')
let hls = null
let urlIndex = 0
let networkRetries = 0
let mediaRetries = 0
let nativeCleanup = null

function allUrls() {
  const list = [props.url, ...(props.backups || [])].filter(Boolean)
  return [...new Set(list)]
}

function setStatus(next, message = '') {
  status.value = next
  if (message) errorMessage.value = message
  emit('status-change', next)
}

function destroyPlayer() {
  nativeCleanup?.()
  nativeCleanup = null
  if (hls) {
    hls.destroy()
    hls = null
  }
}

function fail(message = '播放失败，请稍后重试') {
  destroyPlayer()
  setStatus('error', message)
}

function tryNextSource(reason) {
  const urls = allUrls()
  if (urlIndex < urls.length - 1) {
    urlIndex += 1
    networkRetries = 0
    initPlayer()
    return
  }
  fail(reason || '播放失败，请稍后重试')
}

function initPlayer() {
  destroyPlayer()
  const video = videoRef.value
  const urls = allUrls()
  const rawUrl = urls[urlIndex]
  if (!video || !rawUrl) return

  mediaRetries = 0
  const playUrl = toProxyUrl(rawUrl)
  setStatus('loading')

  if (Hls.isSupported()) {
    hls = new Hls({
      enableWorker: true,
      lowLatencyMode: true,
      // 直播源偶发抖动时多给几次机会
      manifestLoadingMaxRetry: 3,
      levelLoadingMaxRetry: 3,
      fragLoadingMaxRetry: 3
    })
    hls.loadSource(playUrl)
    hls.attachMedia(video)
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      networkRetries = 0
      setStatus('playing')
      video.play().catch(() => {})
    })
    hls.on(Hls.Events.ERROR, (_event, data) => {
      if (!data.fatal) return

      if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
        const response = data.networkDetails
        let code = ''
        try { code = response?.getResponseHeader?.('X-CQ-Error-Code') || response?.headers?.get?.('X-CQ-Error-Code') || '' } catch {}
        const httpStatus = Number(data.response?.code || response?.status || 0)
        if (shouldSkipRetry(code,httpStatus)) {
          tryNextSource(streamHttpFailure(code,httpStatus))
          return
        }
        if (networkRetries < 2) {
          networkRetries += 1
          hls.startLoad()
          return
        }
        tryNextSource('网络错误，无法加载直播流')
        return
      }

      if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
        if (mediaRetries >= 2) { tryNextSource('媒体错误，无法播放该频道'); return }
        mediaRetries += 1
        try {
          hls.recoverMediaError()
        } catch {
          tryNextSource('媒体错误，无法播放该频道')
        }
        return
      }

      tryNextSource('播放失败，请稍后重试')
    })
  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    const onError = () => {
      nativeCleanup?.()
      tryNextSource('播放失败，请稍后重试')
    }
    const onLoaded = () => {
      nativeCleanup?.()
      setStatus('playing')
      video.play().catch(() => {})
    }
    nativeCleanup = () => {
      video.removeEventListener('error', onError)
      video.removeEventListener('loadedmetadata', onLoaded)
      nativeCleanup = null
    }
    video.addEventListener('error', onError)
    video.addEventListener('loadedmetadata', onLoaded)
    video.src = playUrl
  } else {
    fail('当前浏览器不支持 HLS 播放')
  }
}

function retry() {
  urlIndex = 0
  networkRetries = 0
  initPlayer()
}

onMounted(() => {
  initPlayer()
})

watch(
  () => [props.url, (props.backups || []).join('|')],
  () => {
    urlIndex = 0
    networkRetries = 0
    initPlayer()
  }
)

onUnmounted(() => {
  destroyPlayer()
})
</script>

<style scoped>
.player-wrap {
  position: relative;
  width: 100%;
  height: 100%;
  background: #000;
  overflow: hidden;
}

.player-wrap video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  display: block;
  background: #000;
}

.player-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background: rgba(0, 0, 0, 0.75);
  color: #aaa;
  padding: 20px;
  text-align: center;
  z-index: 2;
  pointer-events: none;
}

.player-overlay p {
  font-size: 14px;
}

.error-text {
  max-width: 260px;
  font-size: 14px;
  color: #ddd;
  line-height: 1.5;
}

.retry-btn {
  pointer-events: auto;
  appearance: none;
  border: 1px solid #555;
  background: #1a1a1a;
  color: #fff;
  border-radius: 10px;
  padding: 10px 18px;
  min-height: 44px;
  font-family: inherit;
  font-size: 14px;
  cursor: pointer;
}

.retry-btn:hover {
  background: #2a2a2a;
  border-color: #888;
}

.retry-btn:focus-visible {
  outline: 2px solid #93c5fd;
  outline-offset: 2px;
}

.spinner {
  width: 28px;
  height: 28px;
  border: 2px solid #333;
  border-top-color: #93c5fd;
  border-radius: 50%;
  animation: spin 0.7s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (prefers-reduced-motion: reduce) {
  .spinner {
    animation: none !important;
  }
}
</style>
