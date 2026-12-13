/**
 * Makes a window's document always report itself visible and stops its `visibilitychange`
 * events. Returns a function that removes the shim.
 *
 * Electron marks a page hidden when its window is hidden to the tray, minimized, or on Windows
 * fully covered by other windows, and plugins read that as the app being in the background.
 * Self-hosted LiveSync suspends replication; even with "Keep replication active in the
 * background" on, it neither recovers its local database nor restarts a failed connection while
 * hidden, and catches up only once the window is visible again.
 *
 * The page still does not render while hidden, so `requestAnimationFrame` callbacks wait for
 * the window to be shown.
 */
export function keepVisible(win: Window): () => void {
	const doc = win.document;
	const wasHidden = doc.hidden;
	Object.defineProperties(doc, {
		hidden: { configurable: true, get: () => false },
		visibilityState: { configurable: true, get: () => 'visible' },
	});
	const onVisibilityChange = (event: Event): void => {
		// Lets the events below through.
		if (event.isTrusted) event.stopImmediatePropagation();
	};
	// Capturing on the window runs ahead of every listener on the document.
	win.addEventListener('visibilitychange', onVisibilityChange, { capture: true });
	// Listeners saw the page go hidden, so tell them it counts as visible now.
	if (wasHidden) notify(doc);
	return () => {
		win.removeEventListener('visibilitychange', onVisibilityChange, { capture: true });
		// Uncovers the real getters on `Document.prototype`.
		Reflect.deleteProperty(doc, 'hidden');
		Reflect.deleteProperty(doc, 'visibilityState');
		if (doc.hidden) notify(doc);
	};
}

function notify(doc: Document): void {
	doc.dispatchEvent(new Event('visibilitychange', { bubbles: true }));
}
