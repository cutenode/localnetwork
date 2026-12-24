/**
 * The state behind a text input that suggests as someone types: the suggestions, whether the list is open, and which
 * one the arrow keys are on. The input keeps focus and points at that option with aria-activedescendant. Arrows move,
 * Enter picks the active one (and only then, so Enter on its own still submits the form), Escape and leaving the
 * input close the list. `find` answers a query, and a newer keystroke or Escape drops the answer to an older one, so a
 * slow answer can't open the list again. A `find` over local data can answer with the list itself, and with no `delay`
 * the list is up before the next key.
 */
export class Combobox<T> {
	items = $state<T[]>([]);

	open = $state(false);

	active = $state(-1);

	/** Whether an answer is on its way. */
	searching = $state(false);

	#timer: ReturnType<typeof setTimeout> | undefined;

	#pending: AbortController | undefined;

	readonly #find: (query: string, signal: AbortSignal) => T[] | Promise<T[]>;

	readonly #pick: (item: T) => void;

	readonly #delay: number;

	readonly #min: number;

	/**
	 * `pick` takes the chosen item; `delay` is the pause in typing to wait for before asking, and `min` the fewest
	 * characters worth asking about.
	 */
	constructor(
		find: (query: string, signal: AbortSignal) => T[] | Promise<T[]>,
		pick: (item: T) => void,
		delay = 200,
		min = 2
	) {
		this.#find = find;
		this.#pick = pick;
		this.#delay = delay;
		this.#min = min;
	}

	/** Asks for `query` after a pause in typing; under `min` characters it asks nothing and closes the list. */
	search(query: string) {
		this.#drop();
		this.active = -1;

		if (query.trim().length < this.#min) {
			this.items = [];
			this.open = false;
			this.searching = false;

			return;
		}

		if (!this.#delay) return void this.#ask(query);

		this.#timer = setTimeout(() => void this.#ask(query), this.#delay);
	}

	#show(found: T[]) {
		this.items = found;
		this.open = found.length > 0;
	}

	/** Stops the search waiting for a pause in typing or on its way, so its answer never lands. */
	#drop() {
		clearTimeout(this.#timer);
		this.#pending?.abort();
	}

	async #ask(query: string) {
		const controller = new AbortController();
		this.#pending = controller;
		const answer = this.#find(query, controller.signal);

		// Everything up to here runs as `search` is called, so a local answer is shown at once.
		if (Array.isArray(answer)) return this.#show(answer);

		this.searching = true;

		try {
			const found = await answer;

			if (controller.signal.aborted) return;
			this.#show(found);
		} catch {
			// An aborted or failed search leaves the field as it is: what was typed still goes with the form.
		} finally {
			if (!controller.signal.aborted) this.searching = false;
		}
	}

	choose = (item: T) => {
		this.#pick(item);
		this.close();
	};

	close = () => {
		this.open = false;
		this.active = -1;
	};

	onkeydown = (event: KeyboardEvent) => {
		const count = this.items.length;

		if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && count) {
			event.preventDefault();
			this.open = true;
			this.active =
				event.key === 'ArrowDown' ? (this.active + 1) % count : this.active <= 0 ? count - 1 : this.active - 1;
		} else if (event.key === 'Enter' && this.open && this.active >= 0) {
			event.preventDefault();
			this.choose(this.items[this.active]);
		} else if (event.key === 'Escape') {
			this.#drop();
			this.searching = false;

			if (!this.open) return;

			event.preventDefault();
			this.close();
		}
	};
}
