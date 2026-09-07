/**
 * @alex-dsh-plugin/open-in-vscode — browser half.
 *
 * The sidebar workspace "..." menu has no slot extension point (its items
 * are hardcoded in dsh-client-ui-workspace), so this half augments the DOM:
 * it remembers clicks on a workspace row's ellipsis anchor, and when a menu
 * portal opens right after, it appends a cloned menu item labelled
 * "Open in VSCode" that calls the host half's loopback RPC channel.
 *
 * No runtime requires: plain DOM plus the injected cordis services.
 * @module @alex-dsh-plugin/open-in-vscode/client
 */
window.__ModuleLoader__.load({
	id: "@alex-dsh-plugin/open-in-vscode",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;

		//#region constants
		/** cordis locale namespace for this plugin's dictionaries. */
		const NS = "vscode";
		/** Host RPC channel (mirrors the node half). */
		const RPC_CHANNEL = "/vscode-open";
		/** Marker preventing double injection into the same menu element. */
		const MARK = "dshVscode";
		/** Max delay between the row-anchor click and the menu opening. */
		const CLICK_WINDOW_MS = 2000;
		/** Simple code-brackets glyph replacing the cloned item's icon. */
		const ICON_SVG = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M5.6 4.4 2 8l3.6 3.6.9-.9L3.8 8l2.7-2.7-.9-.9Zm4.8 0-.9.9L12.2 8l-2.7 2.7.9.9L14 8l-3.6-3.6Z" fill="currentColor"/></svg>';
		const zh = { "menu.openInVscode": "在 VSCode 中打开" };
		const en = { "menu.openInVscode": "Open in VSCode" };
		//#endregion

		/**
		 * The clicked element's workspace row, only when the click landed on
		 * the row's ellipsis anchor (the first button of the trailing actions
		 * container). Workspace rows are the only rows carrying
		 * `aria-expanded`; session rows share `role="treeitem"` without it.
		 * @param target - click target.
		 * @returns the row element, or null.
		 */
		function workspaceRowOf(target) {
			if (!(target instanceof Element)) return null;
			const row = target.closest('[role="treeitem"][aria-expanded]');
			if (row === null) return null;
			const button = target.closest("button");
			if (button === null || !row.contains(button)) return null;
			const actions = row.lastElementChild;
			if (actions === null || actions.querySelector("button") !== button) return null;
			return row;
		}

		/**
		 * Client plugin body.
		 * @param ctx - client root context.
		 */
		function apply(ctx) {
			const connection = ctx.get("connection");
			const workspaces = ctx.get("workspaces");
			ctx.effect(() => ctx.locale.register(NS, { zh, en }), "@alex-dsh-plugin/open-in-vscode: dictionaries");
			const t = ctx.locale.bind(NS);

			/** Last workspace-row ellipsis click: { label, at }. */
			let pending = null;
			const onClick = (event) => {
				const row = workspaceRowOf(event.target);
				pending = row === null ? null : { label: row.textContent.trim(), at: Date.now() };
			};
			document.addEventListener("click", onClick, true);

			/** Exact-title workspace lookup; ambiguous or absent means no injection. */
			const resolvePath = (label) => {
				const items = workspaces.list.getSnapshot().items;
				const matches = items.filter((item) => item.title === label);
				return matches.length === 1 ? matches[0].path : void 0;
			};

			const open = (path) => {
				connection.rpc.call(RPC_CHANNEL, "open", { path }).then((result) => {
					if (!result.ok) console.error(`[@alex-dsh-plugin/open-in-vscode] open failed: ${result.error.code}: ${result.error.message}`);
				}).catch((error) => {
					console.error("[@alex-dsh-plugin/open-in-vscode] open transport failed:", error);
				});
			};

			const closeMenus = () => {
				document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
			};

			/**
			 * Append the VSCode entry to one freshly opened menu when the
			 * preceding click named a known workspace.
			 * @param menu - the [role="menu"] element.
			 */
			const injectItem = (menu) => {
				if (menu.dataset[MARK] !== void 0) return;
				if (pending === null || Date.now() - pending.at > CLICK_WINDOW_MS) return;
				const path = resolvePath(pending.label);
				if (path === void 0) return;
				const firstItem = menu.querySelector('button[role="menuitem"]');
				if (firstItem === null || firstItem.parentElement === null) return;
				const clone = firstItem.parentElement.cloneNode(true);
				const button = clone.querySelector('button[role="menuitem"]');
				button.classList.remove(...[...button.classList].filter((name) => /danger/i.test(name)));
				const spans = button.querySelectorAll("span");
				const labelSpan = spans[spans.length - 1];
				if (labelSpan === void 0) return;
				labelSpan.textContent = t("menu.openInVscode");
				if (spans.length > 1) spans[0].innerHTML = ICON_SVG;
				button.addEventListener("click", (event) => {
					event.stopPropagation();
					closeMenus();
					open(path);
				});
				firstItem.parentElement.parentElement.appendChild(clone);
				menu.dataset[MARK] = "1";
			};

			const observer = new MutationObserver((records) => {
				for (const record of records) {
					for (const node of record.addedNodes) {
						if (!(node instanceof Element)) continue;
						if (node.matches('[role="menu"]')) injectItem(node);
						else {
							const menu = node.querySelector('[role="menu"]');
							if (menu !== null) injectItem(menu);
						}
					}
				}
			});
			observer.observe(document.body, { childList: true, subtree: true });

			ctx.effect(() => () => {
				observer.disconnect();
				document.removeEventListener("click", onClick, true);
			}, "@alex-dsh-plugin/open-in-vscode: dom augmentation");
		}

		/** Required browser-side cordis services. */
		const inject = ["connection", "workspaces", "locale"];

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
