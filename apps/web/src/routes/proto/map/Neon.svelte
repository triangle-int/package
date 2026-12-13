<script lang="ts">
 import {onMount} from 'svelte';
 let canvas:HTMLCanvasElement;
 onMount(()=>{
   const g=canvas.getContext('2d')!;
   g.scale(1.5,1.5); g.translate(1000,700);
   let seed=34823;
   function random(){seed=seed*16807%2147483647;return seed/2147483647}
   function path(p:number[][],fill:string,stroke='',width=.7){
     g.beginPath(); for(const [x,y] of p) g.lineTo(x,y);
     if(fill){g.closePath();g.fillStyle=fill;g.fill()}
     if(stroke){g.strokeStyle=stroke;g.lineWidth=width;g.stroke()}
   }
   function trace(d:string,stroke:string,width:number){
     g.strokeStyle=stroke;g.lineWidth=width;g.stroke(new Path2D(d))
   }
   g.fillStyle='#060d1d';g.fillRect(-1000,-700,2000,1400);
   const blocks=[];
   for(let i=-18;i<19;i++)for(let j=-18;j<19;j++){
     const x=i*67, y=j*58;
     const [a,b]=project(x+33,y+29);
     if(Math.abs(a)>1080||Math.abs(b)>800)continue;
     const river=b+.62*a+45*Math.cos(a/95)-54;
     if(Math.abs(river)<60||Math.hypot(a-140,b)>846||random()<.075)continue;
     const points=[project(x,y),project(x+64,y),project(x+64,y+55),project(x,y+55)];
     path(points,'#240d1b',random()<.4?'#0c8093':'#124055',1);
     const w=12+Math.floor(random()*3)*6;
     for(let l=2;l+w<=66;l+=w)for(let m=3;m<=40;m+=17){
       if(random()<.22)continue;
       blocks.push([x+l,y+m,w-3,11+random()*4,2+random()**5*33]);
     }
   }
   function project(x:number,y:number){return [.9*x+.44*y,.75*(-.44*x+.9*y)]}
   blocks.sort((a,b)=>project(a[0],a[1])[1]-project(b[0],b[1])[1]);
   for(const [x,y,w,d,h] of blocks){
     const pts=[project(x,y),project(x+w,y),project(x+w,y+d),project(x,y+d)];
     const top=pts.map(([a,b])=>[a,b-h]);
     path([pts[3],pts[2],top[2],top[3]],'#4a0a18','#8d1929',.42);
     path([pts[0],pts[3],top[3],top[0]],'#390e21','#8d1929',.45);
     path(top,['#841426','#9c1622','#611024','#6b101c','#4e1122'][Math.floor(random()*5)],'#d22932',.65);
     if(h>18){
       for(let i=4;i<h;i+=4)path([[top[3][0],top[3][1]+i],[top[2][0],top[2][1]+i]],'','#ad1925',.65)
       path(top,'','#ff4945',1);
     }
   }
   const highway=['M-880 535C-500 202 -370 261 -230 213S-60 38 60 28S220 11 328 -86L740 -490','M-490 -380L-338 -164Q-320 -138 -278 -140L33 -156Q65 -158 78 -132L271 196L510 400','M-606 -224L-480 13Q-460 44 -418 26L106 -168Q144 -183 209 -143L618 120','M-480 445L-346 300L-195 -62Q-192 -70 -180 -81L94 -361','M-530 256L-212 171Q-177 161 -151 166L-2 208Q16 215 51 201L267 111Q297 106 315 68L493 -288','M-220 -155L-158 19L-38 130L145 267','M-504 -133L-266 225L-5 395'];
   for(const s of highway){
     trace(s,'#07091b',11);trace(s,'#14728b',6);trace(s,'#071a2a',4);trace(s,'#1e7c8d',.7)
   }
   g.globalAlpha=.4;
   for(let i=-1000;i<=1000;i+=64){
     path([[i,-700],[i,700]],'','#375279',.5);
     path([[-1000,i],[1000,i]],'','#375279',.5)
   }
   g.globalAlpha=1;
 });
</script>
<canvas bind:this={canvas} width="3000" height="2100"></canvas>
<svg viewBox="-1000 -700 2000 1400" aria-hidden="true">
 <g stroke-linejoin="round" stroke-linecap="round">
 <path d="M-175 -103L-144 -65 -53 -65 -18 -4 39 -4 98 96 174 96" fill="none" stroke="#ff8113" stroke-width="10" opacity=".7" style="filter:blur(5px)"/>
 <path d="M-175 -103L-144 -65 -53 -65 -18 -4 39 -4 98 96 174 96" fill="none" stroke="#ffe737" stroke-width="4"/>
 </g>
 {#each [[-317,-65],[-254,73],[115,-66],[259,-46],[-85,94],[274,174],[68,198],[0,-167],[345,-166],[-434,164],[-78,-218],[212,198],[-433,-90],[-306,195]] as p,i}
 <g transform={`translate(${p.join(' ')})`} stroke={i%3?'#41ecff':'#ff6a5a'} fill="#091427" stroke-width="1.5">
 <path d="M0 -12L11 -6V6L0 12 -11 6V-6Z"/>
 {#if i%3===0}<path d="M0 -6V2m0 2v2" stroke-width="3"/>
 {:else if i%3===1}<path d="M-5 -3L0 -6 5 -3V3L0 6 -5 3ZM-5 -3L0 0 5 -3M0 0V6"/>
 {:else}<path d="M-5 0H5M0 -5V5" stroke-width="3"/>{/if}
 </g>
 {/each}
</svg>
<style>
 canvas,svg{position:absolute;inset:0;width:100%;height:100%}
 canvas{filter:saturate(1.25)}
</style>
