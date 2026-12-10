<template>
  <span class="channel-logo" :class="{ placeholder: !src }">
    <img
      v-if="src"
      :src="src"
      alt="" aria-hidden="true"
      loading="lazy"
      decoding="async"
      referrerpolicy="no-referrer"
      @error="onError"
    />
    <span v-else class="logo-fallback" aria-hidden="true">{{ fallbackText }}</span>
  </span>
</template>

<script setup>
import { ref, computed, watch } from 'vue'
import { logoCandidates, LOGO_BASE } from '../utils/channelLogo.js'

const props = defineProps({
  name: {
    type: String,
    required: true
  }
})

const tryIndex = ref(0)
const candidates = computed(() => logoCandidates(props.name))

const src = computed(() => {
  const key = candidates.value[tryIndex.value]
  if (!key) return ''
  return LOGO_BASE + encodeURIComponent(`${key}.png`)
})

const fallbackText = computed(() => {
  const n = (props.name || '?').trim()
  const m = n.match(/^CCTV[-\s]?(\d+(?:K|\+)?)/i)
  if (m) return 'C' + m[1].toUpperCase()
  if (/^CGTN/i.test(n)) return 'CGTN'
  return Array.from(n.replace(/频道|电视台|卫视/g, '') || n).slice(0, 2).join('') || '?'
})

function onError() {
  if (tryIndex.value < candidates.value.length - 1) {
    tryIndex.value += 1
  } else {
    tryIndex.value = candidates.value.length
  }
}

watch(
  () => props.name,
  () => {
    tryIndex.value = 0
  }
)
</script>

<style scoped>
.channel-logo { flex-shrink: 0; width: 38px; height: 38px; border-radius: 9px; overflow: hidden; display: inline-flex; align-items: center; justify-content: center; background: #f4f4f5; }
.channel-logo img { width: 100%; height: 100%; object-fit: contain; display: block; padding: 3px; }
.channel-logo.placeholder { background: #252831; }
.logo-fallback { font-size: 11px; font-weight: 700; color: #cbd5e1; line-height: 1; user-select: none; white-space: nowrap; }
</style>
