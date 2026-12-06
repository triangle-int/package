<script lang="ts">
	import { avatarImage } from '#lib/images.ts';
	let { avatar, size = 40 }: { avatar: string; size?: number } = $props();
</script>

<span class="ava" style:width="{size}px" style:height="{size}px"><img src={avatarImage(avatar)} alt="" /></span>

<style>
	.ava {
		flex: none;
		border-radius: 50%;
		overflow: hidden;
		background: var(--c-well);
		display: grid;
		place-items: center;
	}
	img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
</style>
