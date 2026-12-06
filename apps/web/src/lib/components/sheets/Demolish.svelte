<script lang="ts">
	let { onConfirm }: { onConfirm: () => void } = $props();
	let armed = $state(false);
	$effect(() => {
		if (!armed) return;
		const t = setTimeout(() => (armed = false), 4000);
		return () => clearTimeout(t);
	});
</script>

<button class="danger" onclick={() => (armed ? onConfirm() : (armed = true))}>
	{armed ? 'Tap again to demolish' : 'Demolish'}
</button>
