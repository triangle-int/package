<script lang="ts">
 import {onMount, untrack} from 'svelte';
 import Clay from './Clay.svelte';
 import Transit from './Transit.svelte';
 import Neon from './Neon.svelte';
 import Icon from './Icon.svelte';
 import house from './art/house.png';
 import tent from './art/tent.png';
 import factory from './art/factory.png';
 import truck from './art/truck.png';
 import './game.css';

 let {variant}:{variant:number}=$props();
 // The picker remounts this scene when the variant changes.
 const id=untrack(()=>variant);
 const clay=id===0, flat=id===1, cyber=id===2;
 const tabs=['Travel','Cargo','Market','Social'];
 const stops=[
   {name:'Factory',icon:'factory',img:factory,x:flat?-166:-175,y:flat?-110:-102,size:113,body:'Wheels',detail:'36 in stock'},
   {name:'Home',icon:'house',img:house,x:flat?175:166,y:flat?-140:-143,size:98,body:'Build radius',detail:'200 m'},
   {name:'Storage',icon:'tent',img:tent,x:-166,y:flat?138:137,size:91,body:'Wheat',detail:'48 / 100'},
   {name:'Danilovsky Market',icon:'Market',img:'',x:175,y:cyber?96:102,size:119,body:'City order',detail:'24 wheels'},
   ...(!flat ? [
    {name:'West depot',icon:'tent',img:tent,x:-382,y:10,size:76,body:'Mail',detail:'18 / 100'},
    {name:'East works',icon:'factory',img:factory,x:382,y:-12,size:91,body:'Radio',detail:'6 in stock'},
    {name:'Riverside',icon:'house',img:house,x:-330,y:-177,size:80,body:'Owner',detail:'Mira'},
    {name:'South depot',icon:'tent',img:tent,x:316,y:179,size:80,body:'Wheat',detail:'20 / 100'}
   ]:[])
 ];
 const route = clay?[[-126,-81],[99,48]]:flat?[[-145,-110],[-109,-110],[101,100],[145,100]]:[[-157,-81],[-144,-65],[-53,-65],[-18,-4],[39,-4],[98,96],[144,96]];
 function position(fraction:number){
   const lengths=route.slice(1).map(([x,y],i)=>Math.hypot(x-route[i][0],y-route[i][1]));
   let d=lengths.reduce((x,y)=>x+y)*fraction;
   for(let i=0;i<lengths.length;i++){
     if(d<=lengths[i])return route[i].map((x,j)=>x+(route[i+1][j]-x)*d/lengths[i]);
     d-=lengths[i]
   }
   return route[0]
 }
 let w=$state(innerWidth), h=$state(innerHeight);
 let zoom=$state(1), dx=$state(0),dy=$state(0), dragging=$state(false);
 let panel=$state(''), money=$state(24850),progress=$state(.43), paused=$state(false), fast=$state(false),runs=$state(0);
 let reduced=$state(false);
 const small=$derived(w<740);
 const scale=$derived(Math.max(w/1995,h/1240,Math.min(w/(small?520:960),h/(small?655:610))*zoom));
 const spot=$derived(position(reduced?.48:progress));
 const eta=$derived(Math.ceil((1-progress)*60));
 const time=$derived(`${Math.floor(eta/60)}:${String(eta%60).padStart(2,'0')}`);
 const selected=$derived(stops.find(s=>s.name===panel));
 function toggle(value:string){panel=panel===value?'':value}
 let lastX=0,lastY=0;
 function start(e:PointerEvent){
    if((e.target as HTMLElement).closest('button')||e.button!==0)return;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragging=true;lastX=e.clientX;lastY=e.clientY;
 }
 function limit(value:number,maximum:number){return Math.min(maximum,Math.max(-maximum,value))}
 function pan(x:number,y:number){
   dx=limit(x,Math.max(0,999*scale-w/2)); dy=limit(y,Math.max(0,697*scale-h*.56))
 }
 function move(e:PointerEvent){
   if(!dragging)return;
   pan(dx+e.clientX-lastX,dy+e.clientY-lastY); lastX=e.clientX;lastY=e.clientY;
 }
 function focus(x=0,y=0){
   zoom=x||y?1.38:1;pan(-x*scale,-y*scale);panel='';
 }
 function magnify(amount:number){
   const old=scale;
   zoom=Math.max(.65,Math.min(1.9,zoom+amount));
   pan(dx*scale/old,dy*scale/old)
 }
 onMount(()=>{
   const pref=matchMedia('(prefers-reduced-motion: reduce)');
   const check=()=>reduced=pref.matches; check();pref.addEventListener('change',check);
   let previous=performance.now(), raf=0;
   function frame(now:number){
     const diff=Math.min(now-previous,100);previous=now;
     if(!paused&&!document.hidden){
       progress+=diff*(fast?5:1)/60000;
       if(progress>=1){progress=0;money+=1250;runs++}
     }
     raf=requestAnimationFrame(frame)
   }
   raf=requestAnimationFrame(frame);
   return ()=>{cancelAnimationFrame(raf);pref.removeEventListener('change',check)}
 });
</script>
<svelte:window onkeydown={(e)=>{if(e.key==='Escape')panel=''}} onresize={()=>{w=innerWidth;h=innerHeight;pan(dx,dy)}}/>
<div class={`concept ${['clay','transit','neon'][variant]}`}>
 <div class="viewport" role="group" aria-label="Delivery map" class:dragging
 onpointerdown={start} onpointermove={move} onpointerup={()=>dragging=false} onpointercancel={()=>dragging=false}
 onwheel={e=>magnify(e.deltaY>0?-.07:.07)}>
  <div class="world" style:transform={`translate(${dx}px,${dy}px) scale(${scale})`} style:--inverse={Math.max(.71,1/scale)}>
   {#if clay}<Clay/>{:else if flat}<Transit/>{:else}<Neon/>{/if}
   {#each stops as s,i}
    <button class="site" class:destination={i===3} class:selected={panel===s.name} aria-label={s.name}
     style:left={1000+s.x+'px'} style:top={700+s.y+'px'} style:--width={s.size+'px'} onclick={()=>toggle(s.name)}>
     {#if clay}
      {#if s.img}<img class="render" src={s.img} alt="" draggable="false"/>{/if}
      {#if i===0 || i===3}<span class="flag"><Icon name={i?'pin':'wheel'} size={16}/>{i?'$1,250':'36'}</span>{/if}
     {:else}
      <span class="node" class:diamond={i===1} class:square={s.icon==='factory'}><Icon name={s.icon} size={23}/></span>
     {/if}
     <span class="caption">{small&&i===3?'Market':s.name}</span>
    </button>
   {/each}
   <button class="lorry" aria-label="Track delivery" style:transform={`translate(${spot[0]}px,${spot[1]}px)`} onclick={()=>toggle('Cargo')}>
    {#if clay}<img alt="" draggable="false" src={truck}/>{:else}<span><Icon name="truck" size={23}/></span>{/if}
   </button>
  </div>
 </div>
 <div class="vignette"></div>
 <header>
  <button class="profile surface" onclick={()=>toggle('Profile')}>
   <span class="avatar"><img src="/img/avatars/33.webp" alt=""/></span>
   <span class="identity"><span>Developer</span><span class="xp"><b>{cyber?'LV':'Lvl'} 8</b><i></i></span></span>
  </button>
  <div class="funds">
   <span class="surface"><i class="gold"><Icon name="coin" size={21}/></i>${money.toLocaleString('en-US')}</span>
   <span class="surface"><i class="jewel"><Icon name="gem" size={21}/></i>120</span>
  </div>
 </header>
 {#if cyber}<div class="sector"><span>55° 42′ N  /  37° 37′ E</span> MOSCOW <b>SECTOR 07</b></div>{/if}
 <div class="controls">
   <button class="surface" aria-label="Zoom in" onclick={()=>magnify(.2)} disabled={zoom>=1.9}><Icon name="plus"/></button>
   <button class="surface" aria-label="Zoom out" onclick={()=>magnify(-.2)} disabled={zoom<=.65}><Icon name="minus"/></button>
   <button class="surface" aria-label="Center map" onclick={()=>focus()}><Icon name="target"/></button>
 </div>
 {#if !panel}
  <button class="order surface" onclick={()=>toggle('Cargo')}>
   <span class="token">{#if clay}<img src={truck} alt=""/>{:else}<Icon name="truck" size={28}/>{/if}</span>
   <span class="order-text"><span class="tag">{paused?'Paused':cyber?'In transit  /  01':'In transit'}</span><strong>24 wheels</strong><small>Danilovsky Market</small></span>
   <span class="eta">{time}<Icon name="arrow" size={16}/></span>
   <i style:transform={`scaleX(${progress})`}></i>
  </button>
 {:else}
  <section class="sheet surface" aria-label={panel}>
   <div class="sheethead">
    {#if !flat && selected?.img}<img src={selected.img} alt=""/>
    {:else if !flat && panel==='Cargo'}<img src={truck} alt=""/>
    {:else if panel==='Profile'}<img src="/img/avatars/33.webp" alt=""/>
    {:else}<Icon name={selected?.icon||panel} size={26}/>{/if}
    <h2>{panel}</h2><button aria-label="Close" onclick={()=>panel=''}><Icon name="close"/></button>
   </div>
   {#if panel==='Cargo'}
    <div class="line"><b>24 wheels</b><strong>{paused?'Paused':time}</strong></div>
    <div class="line">Factory <Icon name="arrow" size={15}/> Danilovsky Market</div>
    <div class="track"><i style:transform={`scaleX(${progress})`}></i></div>
    <div class="line"><span>Repeat delivery</span><b>+$1,250</b></div>
    <div class="actions"><button onclick={()=>paused=!paused}><Icon name={paused?'play':'pause'} size={18}/>{paused?'Resume':'Pause'}</button>
     <button onclick={()=>fast=!fast}><Icon name="fast" size={18}/>{fast?'Normal speed':'5× speed'}</button></div>
   {:else if panel==='Profile'}
    <div class="line">Developer <b>Level 8</b></div>
    <div class="line">Experience <b>630 / 1,000</b></div>
    <div class="line">Deliveries this session <b>{runs}</b></div>
   {:else if panel==='Travel'}
    {#each stops.slice(0,4) as s}
    <button class="line" onclick={()=>focus(s.x,s.y)}><Icon name={s.icon}/>{s.name}<Icon name="target" size={17}/></button>
    {/each}
   {:else if panel==='Social'}
    <div class="line"><b>City leaderboard</b><span>Orders</span></div>
    {#each [['Mira',21],['Timur',14],['Developer',9+runs]].sort((a,b)=>Number(b[1])-Number(a[1])) as row,i}
     <div class="line"><span>{i+1}. {row[0]}</span><b>{row[1]}</b></div>
    {/each}
   {:else if panel==='Market'||selected===stops[3]}
    <div class="line"><b>City order</b><strong>+$1,250</strong></div>
    <div class="line">24 wheels <Icon name="arrow" size={16}/> Danilovsky Market</div>
    <div class="actions"><button onclick={()=>panel='Cargo'}>Track delivery <Icon name="arrow" size={17}/></button></div>
   {:else if selected}
    <div class="line"><span>{selected.body}</span><b>{selected.detail}</b></div>
    <div class="actions">
     <button onclick={()=>focus(selected!.x,selected!.y)}><Icon name="target" size={19}/>Locate</button>
     {#if selected===stops[0]}<button onclick={()=>panel='Cargo'}>View truck</button>{/if}
    </div>
   {/if}
  </section>
 {/if}
 <nav class="dock surface" aria-label="Game menu">
  {#each tabs as name}
   <button class:on={panel===name} aria-pressed={panel===name} onclick={()=>toggle(name)}>
    <Icon {name} size={24}/><span>{name}</span>{#if name==='Cargo'&&!paused}<i></i>{/if}
   </button>
  {/each}
 </nav>
</div>
