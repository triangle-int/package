<script lang="ts">
 import { goto } from '$app/navigation';
 import { onMount, tick } from 'svelte';
 import Game from './Game.svelte';
 import './picker.css';
 const names = ['Clay', 'Transit', 'Neon'];
 let current = $state(0), replay = $state(0), ready = $state(false);
 let highlight: HTMLSpanElement;
 let buttons = $state<HTMLButtonElement[]>([]);
 function move() {
   const el = buttons[current];
   if (!el) return;
   highlight.style.width = el.offsetWidth+'px';
   highlight.style.transform = `translateX(${el.offsetLeft}px)`;
 }
 function choose(i: number) {
   current=i;
   const url = new URL(location.href);
   url.searchParams.set('v', String(i+1));
   void goto(url,{shallow:true,replace:true});
   move();
 }
 function key(e: KeyboardEvent) {
   const t = e.target as HTMLElement;
   if (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)||t.isContentEditable||e.metaKey||e.altKey||e.ctrlKey) return;
   if (/^[123]$/.test(e.key)) choose(+e.key-1);
   if (e.key==='ArrowRight') choose((current+1)%3);
   if (e.key==='ArrowLeft') choose((current+2)%3);
   if (e.key.toLowerCase()==='r') replay++;
 }
 onMount(()=>{
   const value=+(new URLSearchParams(location.search).get('v')||'1');
   choose([1,2,3].includes(value)?value-1:0);
   tick().then(()=>requestAnimationFrame(()=>requestAnimationFrame(()=>ready=true)));
 });
</script>
<svelte:head><title>{names[current]} · Package</title><meta name="robots" content="noindex"/></svelte:head>
<svelte:window onkeydown={key} onresize={move}/>
{#key current+':'+replay}<Game variant={current}/>{/key}
<nav class="proto-picker" aria-label="Prototype variants" data-position="top" data-ready={ready?'':undefined}>
 <span class="proto-picker-highlight" aria-hidden="true" bind:this={highlight}></span>
 {#each names as name,i}
 <button bind:this={buttons[i]} type="button" class="proto-picker-item" data-active={current===i?'':undefined} aria-current={current===i?'true':undefined} onclick={()=>choose(i)}>{name}</button>
 {/each}
 <span class="proto-picker-divider" aria-hidden="true"></span>
 <button type="button" class="proto-picker-item proto-picker-replay" aria-label="Replay animation (R)" onclick={()=>replay++}>↻</button>
</nav>
