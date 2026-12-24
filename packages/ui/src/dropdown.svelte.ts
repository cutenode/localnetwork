/**
 * A menu that drops from a button in the site header (the account menu, the site switcher). Escape closes it and puts
 * focus back on its button, and a press outside it or tabbing past it closes it too.
 */
export class Dropdown {
	open = $state(false);

	/** The button and the menu together. */
	root = $state<HTMLElement>();

	button = $state<HTMLButtonElement>();

	/** Closes it on Escape, and says whether it was open. */
	escape() {
		if (!this.open) return false;
		this.open = false;
		this.button?.focus();

		return true;
	}

	outside = (event: PointerEvent) => {
		if (this.open && !(event.target instanceof Node && this.root?.contains(event.target))) this.open = false;
	};

	focusout = (event: FocusEvent) => {
		const next = event.relatedTarget;

		if (next instanceof Node && !this.root?.contains(next)) this.open = false;
	};
}
