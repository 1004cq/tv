const STORAGE_KEY = 'cq-tv-library-v1'
const FAVORITES_LIMIT = 200
const HISTORY_LIMIT = 50
const validId = id => typeof id === 'string' && id.length > 0 && id.length <= 160 && !/[:/?#\\]/.test(id)
function cleanFavorites(rows) {
  return Array.isArray(rows) ? [...new Set(rows.filter(validId))].slice(0, FAVORITES_LIMIT) : []
}
function cleanHistory(rows) {
  if (!Array.isArray(rows)) return []
  const byId = new Map()
  for (const row of rows) {
    if (!row || !validId(row.id) || !Number.isSafeInteger(row.at) || row.at <= 0 || row.at > Date.now() + 300000) continue
    if (!byId.has(row.id) || byId.get(row.id).at < row.at) byId.set(row.id, { id: row.id, at: row.at })
  }
  return [...byId.values()].sort((a,b) => b.at-a.at).slice(0,HISTORY_LIMIT)
}
export function readLibrary(storage) {
  const empty = { favorites: [], history: [] }
  try {
    if (!storage) return { ...empty, unavailable: true }
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return empty
    if (raw.length > 65536) return empty
    const value = JSON.parse(raw)
    if (!value || value.version !== 1) return empty
    return { favorites: cleanFavorites(value.favorites), history: cleanHistory(value.history) }
  } catch { return { ...empty, unavailable: true } }
}
export function saveLibrary(storage, data) {
  try {
    if (!storage) return false
    storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, favorites: cleanFavorites(data.favorites), history: cleanHistory(data.history) }))
    return true
  } catch { return false }
}
export function toggleFavorite(rows, id) {
  const clean = cleanFavorites(rows)
  if (!validId(id)) return clean
  return clean.includes(id) ? clean.filter(item => item !== id) : [id,...clean].slice(0,FAVORITES_LIMIT)
}
export function addHistory(rows, id, at = Date.now()) {
  if (!validId(id)) return cleanHistory(rows)
  return cleanHistory([{ id, at },...cleanHistory(rows).filter(row => row.id !== id)])
}
export function selectLibraryChannels(channels, ids, getId) {
  const lookup = new Map(channels.map(channel => [getId(channel),channel]))
  return [...new Set(ids)].map(id=>lookup.get(id)).filter(Boolean)
}
