<script lang="ts">
	/** The game's mark: an amber parcel, drawn in three lit faces. */
	let { size = 88 }: { size?: number } = $props();
	const id = $props.id();
</script>

<svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true">
	<defs>
		<linearGradient id="{id}-t" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffe0a8" /><stop offset="1" stop-color="#ffc46b" /></linearGradient>
		<linearGradient id="{id}-l" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#e9a64a" /><stop offset="1" stop-color="#b9782a" /></linearGradient>
		<linearGradient id="{id}-r" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c98a37" /><stop offset="1" stop-color="#8a5c1e" /></linearGradient>
	</defs>
	<path d="M50 12 86 30 50 48 14 30z" fill="url(#{id}-t)" />
	<path d="M14 30 50 48v40L14 70z" fill="url(#{id}-l)" />
	<path d="M86 30 50 48v40l36-18z" fill="url(#{id}-r)" />
	<path d="M32 21 68 39v14l-6 3V42L26 24z" fill="#9a6420" opacity=".55" />
	<path d="M50 12 86 30 50 48 14 30z" fill="none" stroke="#fff3d8" stroke-opacity=".7" />
</svg>
