<script lang="ts">
	let { onConfirm, label = 'Demolish' }: { onConfirm: () => void; label?: string } = $props();
	let armed = $state(false);
	$effect(() => {
		if (!armed) return;
		const t = setTimeout(() => (armed = false), 4000);
		return () => clearTimeout(t);
	});
</script>

<button class="danger" onclick={() => (armed ? onConfirm() : (armed = true))}>
	{armed ? `Tap again to ${label.toLowerCase()}` : label}
</button>
