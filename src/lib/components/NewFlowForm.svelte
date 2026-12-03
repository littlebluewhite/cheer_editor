<script lang="ts">
	// 新建流程：取名字、選場地。規則（條數範圍、名字不能空）都交給流程核心判斷。
	import {
		FIELD_TEMPLATES,
		MAX_STRIPS,
		MIN_STRIPS,
		fieldGeometry,
		flowNameProblem,
		said,
		stripsProblem,
		type FieldConfig,
		type FieldLayout,
		type Flow
	} from '#lib/core';
	import { Ask } from '#lib/ask.svelte.js';
	import { reasonText, whyText } from '#lib/reason-text.js';
	import { m } from '#lib/paraglide/messages.js';
	import { keepNewFlowForm, takeNewFlowForm } from '#lib/local-settings.js';
	import CharCount from './CharCount.svelte';
	import type { Snippet } from 'svelte';
	import { revealAlert } from './reveal';

	/** extra：建立鈕上面多一格（登入時的「存在：雲端／這台」）。 */
	let { oncreate, extra }: { oncreate: (flow: Flow) => void; extra?: Snippet } = $props();

	/** 換語言（整頁重新載入）之前打好的、選好的（U64）；沒有就是空的表單。 */
	const kept = takeNewFlowForm();
	let name = $state(kept?.name ?? '');
	let nameInput = $state<HTMLInputElement>();
	let stripsInput = $state<HTMLInputElement>();
	/** 選到的範本編號，或 'custom'。 */
	let choice = $state<number | 'custom'>(kept && (kept.choice === 'custom' || FIELD_TEMPLATES[kept.choice]) ? kept.choice : 0);
	let customStrips = $state<number | null>(kept ? kept.customStrips : 9);
	let customLayout = $state<FieldLayout>(kept?.customLayout ?? 'vertical');
	/** 建立被擋下的原因（兩格都先查過，這裡是流程核心另外擋的）。 */
	const ask = new Ask((flow) => oncreate(flow));
	/** 自訂條數不對（超出範圍、不是整數）：不畫預覽，馬上說原因，不用等按建立。 */
	const customError = $derived.by(() => {
		const problem = choice === 'custom' ? stripsProblem(customStrips ?? Number.NaN) : null;
		return problem && reasonText(said(problem));
	});
	/** 按建立時名字不行的原因：寫在名字下面，改了名字就收掉。 */
	let nameError = $state('');
	const uid = $props.id();

	function submit(e: SubmitEvent) {
		e.preventDefault();
		const field: FieldConfig =
			choice === 'custom'
				? { strips: customStrips ?? Number.NaN, layout: customLayout }
				: FIELD_TEMPLATES[choice].field;
		// 兩格各自查：都錯時兩個錯一起出現，不用按兩次才知道
		const problem = flowNameProblem(name);
		nameError = problem ? reasonText(said(problem)) : '';
		// 被擋下：焦點跳到第一個錯的欄位，直接改（U51）
		if (nameError) return nameInput?.focus();
		if (customError) return stripsInput?.focus();
		ask.send({ name: 'createFlow', args: [{ name, field }] });
	}

	/**
	 * 選項上的小場地圖：幾條、直放或橫放（正面在下面），照實際比例（一條 1 格寬、7 格長）縮進 36×28 的框、置中。
	 * 條數不對時不畫。
	 */
	function strips(f: FieldConfig) {
		if (stripsProblem(f.strips)) return [];
		const n = f.strips;
		const vertical = f.layout === 'vertical';
		const { cols, rows } = fieldGeometry(f);
		const cell = Math.min(36 / cols, 28 / rows);
		const [x0, y0] = [(36 - cols * cell) / 2, (28 - rows * cell) / 2];
		// 條和條之間留一點縫，外框不縮（整塊的比例才準）
		const half = Math.min(0.4, cell / 8);
		return Array.from({ length: n }, (_, i) => {
			const from = i * cell + (i > 0 ? half : 0);
			const len = cell - (i > 0 ? half : 0) - (i < n - 1 ? half : 0);
			return vertical
				? { x: x0 + from, y: y0, w: len, h: rows * cell }
				: { x: x0, y: y0 + from, w: cols * cell, h: len };
		});
	}
</script>

<!-- 離開這頁（換語言整頁重新載入、重新整理）時記下打到一半的表單，回來接回去（U64） -->
<svelte:window onpagehide={() => keepNewFlowForm({ name, choice, customStrips, customLayout })} />
<!-- novalidate：條數對不對由流程核心判斷，不用瀏覽器內建的檢查 -->
<!-- 改了任一欄位就告訴 Ask，收掉上次被擋的原因 -->
<form class="new-flow" novalidate onsubmit={submit} oninput={() => ask.edited()} onchange={() => ask.edited()}>
	<h2>{m.new_flow_title()}</h2>

	<div class="name">
		<label class="head" for="{uid}-name">{m.text_length_flow_name()}<CharCount field="flowName" input={nameInput} value={name} /></label>
		<input
			id="{uid}-name"
			aria-label={m.text_length_flow_name()}
			aria-invalid={nameError ? 'true' : undefined}
			aria-errormessage={nameError ? `${uid}-name-error` : undefined}
			bind:value={name}
			bind:this={nameInput}
			oninput={() => (nameError = '')}
			placeholder={m.new_flow_name_example()}
		/>
		{#if nameError}<p class="error" id="{uid}-name-error" {@attach revealAlert(nameError)}>{nameError}</p>{/if}
	</div>

	<fieldset>
		<legend>{m.new_flow_field()}</legend>
		<div class="options">
			{#each FIELD_TEMPLATES as t, i (i)}
				<label class="option">
					<input type="radio" name="field" value={i} bind:group={choice} />
					<svg viewBox="-1 -1 38 30" aria-hidden="true">
						{#each strips(t.field) as s, j (j)}<rect x={s.x} y={s.y} width={s.w} height={s.h} />{/each}
					</svg>
					<span class="label">{whyText(t.label)}</span>
					<small>{whyText(t.hint)}</small>
				</label>
			{/each}
			<label class="option">
				<input type="radio" name="field" value="custom" bind:group={choice} />
				<svg viewBox="-1 -1 38 30" aria-hidden="true">
					{#each strips({ strips: customStrips ?? Number.NaN, layout: customLayout }) as s, j (j)}
						<rect class:faint={choice !== 'custom'} x={s.x} y={s.y} width={s.w} height={s.h} />
					{/each}
				</svg>
				<span class="label">{m.new_flow_custom()}</span>
				<small>{m.new_flow_custom_hint({ min: MIN_STRIPS, max: MAX_STRIPS })}</small>
			</label>
		</div>
		{#if choice === 'custom'}
			<div class="custom">
				<label>
					{m.flow_settings_strips()}
					<input
						type="number"
						min={MIN_STRIPS}
						max={MAX_STRIPS}
						step="1"
						aria-invalid={customError ? 'true' : undefined}
						aria-errormessage={customError ? `${uid}-strips-error` : undefined}
						bind:value={customStrips}
						bind:this={stripsInput}
					/>
				</label>
				<span class="layout">
					{m.new_flow_direction()}
					<label><input type="radio" name="layout" value="vertical" bind:group={customLayout} />{m.flow_settings_vertical()}</label>
					<label><input type="radio" name="layout" value="horizontal" bind:group={customLayout} />{m.flow_settings_horizontal()}</label>
				</span>
				{#if customError}<p class="error" id="{uid}-strips-error" {@attach revealAlert()}>{customError}</p>{/if}
			</div>
		{/if}
	</fieldset>

	{@render extra?.()}

	{#if ask.error}<p class="error" {@attach revealAlert(ask.failures)}>{ask.error}</p>{/if}

	<button type="submit" class="primary">{m.new_flow_create()}</button>
</form>

<style>
	.new-flow {
		padding: 24px;
		background: var(--surface, #fff);
		border-radius: 14px;
		box-shadow: var(--shadow-pop);
		display: grid;
		gap: 18px;
	}
	h2 {
		margin: 0;
		font-size: 20px;
		font-weight: 700;
	}
	.name {
		display: grid;
		gap: 6px;
		font-size: 13px;
		font-weight: 600;
	}
	.head {
		display: flex;
		justify-content: space-between;
	}
	.name input {
		font-size: 15px;
		padding: 8px 10px;
	}
	fieldset {
		border: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 8px;
	}
	legend {
		padding: 0;
		margin-bottom: 6px;
		font-size: 13px;
		font-weight: 600;
	}
	.options {
		display: grid;
		grid-template-columns: repeat(3, minmax(0, 1fr));
		gap: 8px;
	}
	.option {
		position: relative;
		display: grid;
		justify-items: start;
		align-content: start;
		gap: 4px;
		padding: 10px;
		border: 1.5px solid var(--line);
		border-radius: 10px;
		cursor: pointer;
		transition: border-color 0.12s, background-color 0.12s;
	}
	.option:hover {
		border-color: #b9c4d8;
	}
	.option:has(input:checked) {
		border-color: var(--mat);
		background: var(--mat-soft);
	}
	.option:focus-within {
		outline: 2px solid var(--sel);
		outline-offset: 2px;
	}
	.option input {
		position: absolute;
		opacity: 0;
		width: 1px;
		height: 1px;
	}
	.option svg {
		width: 52px;
		height: 40px;
		margin-bottom: 4px;
	}
	.option rect {
		fill: var(--mat);
		rx: 0.6;
	}
	.option rect.faint {
		fill: #b8c6de;
	}
	.label {
		font-size: 13px;
		font-weight: 600;
	}
	small {
		color: var(--muted);
		font-size: 11px;
		line-height: 1.4;
		/* 換行時兩行差不多長，不會斷出一個孤字（「大專」只剩「專」） */
		text-wrap: balance;
	}
	.custom {
		display: flex;
		flex-wrap: wrap;
		gap: 16px;
		align-items: center;
		padding: 10px 12px;
		background: var(--surface-2);
		border-radius: 8px;
		font-size: 13px;
	}
	.custom label,
	.layout {
		display: inline-flex;
		align-items: center;
		gap: 6px;
	}
	.layout {
		gap: 12px;
	}
	.custom input[type='number'] {
		width: 4.5em;
	}
	.error {
		margin: 0;
		color: var(--danger, #c0392b);
	}
	/* 條數的錯：在條數那一排下面自己一行 */
	.custom .error {
		flex-basis: 100%;
	}
	button {
		justify-self: stretch;
		padding: 9px 18px;
		font-size: 15px;
	}
</style>
