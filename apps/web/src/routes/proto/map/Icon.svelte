<script lang="ts">
 let {name,size=22}:{name:string,size?:number}=$props();
 const paths:Record<string,string>={
  Travel:'M3 10l2-5q.4-1 2-1h10q1.6 0 2 1l2 5M4 10h16q2 0 2 2v5H2v-5q0-2 2-2M4 17v3h2v-3m12 0v3h2v-3M6 13.5h2m8 0h2',
  Cargo:'M3 7l9-5 9 5v10l-9 5-9-5ZM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5V13',
  Market:'M4 12v9h16v-9M2 9l2-6h16l2 6a3.3 3.3 0 0 1-6.6 0 3.4 3.4 0 0 1-6.8 0A3.3 3.3 0 0 1 2 9ZM9 21v-6h6v6',
  Social:'M3 17l-1 4 5-2c13 5 21-11 8-15C7 1 0 8 3 17ZM8 12h.1m3.9 0h.1m3.9 0h.1',
  plus:'M5 12h14M12 5v14',minus:'M5 12h14',
  target:'M12 1v5m0 12v5M1 12h5m12 0h5M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 11v2',
  gem:'M2 9l5-6h10l5 6-10 12ZM2 9h20M12 21L8 9l4-6 4 6-4 12',
  coin:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M15 8h-4a2 2 0 0 0 0 4h2a2 2 0 0 1 0 4H9m3-10v2m0 8v2',
  close:'M6 6l12 12M18 6L6 18',arrow:'M9 5l7 7-7 7',check:'M4 12l5 5L20 6',
  factory:'M2 20V9l6 4V9l6 4 1-10h4l2 17H2ZM6 16h1m4 0h1m4 0h1',
  house:'M2 11l10-9 10 9M5 9v12h5v-6h4v6h5V9',
  tent:'M2 20L12 4l10 16H2ZM8 20l4-7 4 7M10 1l2 3 2-3',
  truck:'M2 6h12v11H8m-4 0H2V6m12 3h4l4 5v3h-2m-4 0h-2M8 17a2 2 0 1 1-4 0 2 2 0 0 1 4 0Zm12 0a2 2 0 1 1-4 0 2 2 0 0 1 4 0Z',
  wheel:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0M12 6v6l-5 3m5-3 5 3',
  pin:'M19 10q0 4-7 12-7-8-7-12a7 7 0 1 1 14 0ZM14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0',
  pause:'M8 5v14m8-14v14',play:'M6 4v16l13-8Z',fast:'M4 6l7 6-7 6m9-12 7 6-7 6'
 };
</script>
<svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d={paths[name]}/></svg>
