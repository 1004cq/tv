import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readLibrary, saveLibrary, toggleFavorite, addHistory, selectLibraryChannels } from '../src/utils/library.js'
function storage(value = null) { return { getItem:()=>value,setItem:(_key,next)=>{value=next} } }
test('favorites toggle, deduplicate and cap',()=>{
  assert.deepEqual(toggleFavorite(['cctv1','cctv1'],'cctv1'),[])
  assert.deepEqual(toggleFavorite(['cctv1'],'cctv5+'),['cctv5+','cctv1'])
  assert.equal(toggleFavorite(Array.from({length:200},(_,i)=>'c'+i),'new').length,200)
})
test('history keeps latest playback first and removes duplicates',()=>{
  const now=Date.now(); let rows=addHistory([], 'cctv1',now-2000)
  rows=addHistory(rows,'cctv2',now-1000);rows=addHistory(rows,'cctv1',now)
  assert.deepEqual(rows,[{id:'cctv1',at:now},{id:'cctv2',at:now-1000}])
})
test('invalid history and raw signed URLs never persisted',()=>{
  const s=storage(); const now=Date.now()
  assert.equal(saveLibrary(s,{favorites:['cctv1','https://host/a?token=x'],history:[{id:'cctv1',at:now,url:'secret'},{id:'bad',at:NaN}]}),true)
  assert.deepEqual(readLibrary(s),{favorites:['cctv1'],history:[{id:'cctv1',at:now}]})
})
test('malformed, unsupported and inaccessible storage handled',()=>{
  assert.equal(readLibrary(storage('{')).history.length,0)
  assert.deepEqual(readLibrary(storage('{"version":2}')),{favorites:[],history:[]})
  assert.equal(readLibrary(null).unavailable,true)
  assert.equal(saveLibrary({setItem(){throw Error('quota')}},{favorites:[],history:[]}),false)
})
test('only current playlist entries appear in saved order; changed URLs resolve',()=>{
  const channels=[{id:'a',url:'new'},{id:'b',url:'second'}]
  assert.deepEqual(selectLibraryChannels(channels,['b','missing','a','b'],ch=>ch.id),[channels[1],channels[0]])
})
test('history cap and empty history persist without removing favorites',()=>{
  const now=Date.now(),s=storage()
  const rows=Array.from({length:60},(_,i)=>({id:'c'+i,at:now-i}))
  saveLibrary(s,{favorites:['a'],history:rows});assert.equal(readLibrary(s).history.length,50)
  saveLibrary(s,{favorites:['a'],history:[]});assert.deepEqual(readLibrary(s),{favorites:['a'],history:[]})
})
