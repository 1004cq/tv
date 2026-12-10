<template>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
    <template v-if="name === 'tv'"><rect x="3" y="6" width="18" height="14" rx="4"/><path d="m8 2 4 4 4-4M10 10l5 3-5 3z"/></template>
    <template v-else-if="name === 'play'"><circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4z"/></template>
    <template v-else-if="name === 'grid'"><rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/></template>
    <path v-else-if="name === 'heart'" d="M20.8 9.1c0 3.8-4.1 6.7-8.8 10.1C7.3 15.8 3.2 12.9 3.2 9.1a4.8 4.8 0 0 1 8.8-2.6 4.8 4.8 0 0 1 8.8 2.6Z"/>
    <template v-else-if="name === 'history'"><path d="M3 11a9 9 0 1 1 2.6 6.4M3 5v6h6M12 7v5l3 2"/></template>
    <template v-else-if="name === 'search'"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 4 4"/></template>
    <path v-else-if="name === 'x'" d="m6 6 12 12M18 6 6 18"/>
    <path v-else-if="name === 'pin'" d="m16 3 5 5-4 1-3 5v3l-2 2-3-3-5 5 5-5-3-3 2-2h3l5-3z"/>
    <template v-else-if="name === 'alert'"><circle cx="12" cy="12" r="9"/><path d="M12 7v5m0 4h.01"/></template>
    <template v-else-if="name === 'info'"><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></template>
  </svg>
</template>

<script setup>
defineProps({ name: { type: String, required: true } })
</script>
