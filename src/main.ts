import { Plugin } from 'obsidian';
import { ipcRenderer, remote } from 'electron';
import type { BrowserWindow, ElectronEvent } from 'electron';
import { TrayHost, hideWindows, mainReflect } from './tray-host';
import { keepVisible } from './visibility';

export default class CloseToTrayPlugin extends Plugin {
	private readonly win = remote.getCurrentWindow();
	/** One per window of the vault, main window included. */
	private readonly visibilityShims = new Map<Window, () => void>();

	onload(): void {
		const trayHost = new TrayHost(this.win.webContents.id);
		this.register(() => trayHost.dispose());
		void trayHost.claim();

		this.shimVisibility(window);
		this.app.workspace.onLayoutReady(() => {
			for (const popout of this.popouts()) this.shimVisibility(popout);
		});
		this.registerEvent(this.app.workspace.on('window-open', (_, popout) => this.shimVisibility(popout)));
		this.registerEvent(this.app.workspace.on('window-close', (_, popout) => this.unshimVisibility(popout)));
		this.register(() => {
			for (const remove of this.visibilityShims.values()) remove();
			this.visibilityShims.clear();
		});

		// Capture phase so this runs before Obsidian's own `window.onbeforeunload` quit hook,
		// which would otherwise start shutting the vault down.
		this.registerDomEvent(window, 'beforeunload', this.onBeforeUnload, { capture: true });

		this.win.on('close', this.onWindowClose);
		this.register(() => this.win.removeListener('close', this.onWindowClose));

		this.addCommand({
			id: 'hide-to-tray',
			name: 'Hide this vault to the tray',
			callback: () => this.hideVaultWindows(),
		});
		this.addCommand({
			id: 'quit',
			name: 'Quit Obsidian',
			callback: () => remote.app.quit(),
		});
	}

	private readonly onBeforeUnload = (event: BeforeUnloadEvent): void => {
		// Obsidian's main process answers these synchronously; its own quit hook uses them.
		// `is-closing` is true for window closes and app quits, false for reloads.
		if (ipcRenderer.sendSync('is-closing') !== true || ipcRenderer.sendSync('is-quitting') === true) return;
		event.stopImmediatePropagation();
		event.preventDefault();
		// Obsidian flags the window as closing in its main-process 'close' handler. The close
		// is cancelled, so clear the flag; otherwise the next reload would look like a close.
		mainReflect.set(this.win, 'closing', false);
		this.hideVaultWindows();
	};

	/**
	 * Obsidian's main process destroys a closing window 3 seconds after 'close' unless the
	 * event was default-prevented. Remote listeners run asynchronously, so this cannot
	 * cancel the close itself (onBeforeUnload does that), but it does disarm that timer.
	 */
	private readonly onWindowClose = (event: ElectronEvent): void => {
		if (ipcRenderer.sendSync('is-quitting') !== true) event.preventDefault();
	};

	/** The vault's pop-out windows and its main window. */
	private hideVaultWindows(): void {
		const windows: BrowserWindow[] = [];
		for (const popout of this.popouts()) {
			const electronWindow = this.browserWindowOf(popout);
			if (electronWindow) windows.push(electronWindow);
		}
		windows.push(this.win);
		hideWindows(windows);
	}

	private popouts(): Set<Window> {
		const popouts = new Set<Window>();
		this.app.workspace.iterateAllLeaves((leaf) => {
			const win = leaf.getContainer().win;
			if (win !== window) popouts.add(win);
		});
		return popouts;
	}

	/** The main-process window showing `win`, the vault's main window or one of its pop-outs. */
	private browserWindowOf(win: Window): BrowserWindow | null {
		if (win === window) return this.win;
		// Obsidian attaches the matching BrowserWindow to each pop-out's global object. That
		// proxy belongs to another remote-module realm, so passing it back to the main process
		// would send a copy; look the window up again through this realm's remote module.
		const id = (win as Window & { electronWindow?: { id: number } }).electronWindow?.id;
		return id === undefined ? null : remote.BrowserWindow.fromId(id);
	}

	private shimVisibility(win: Window): void {
		if (!this.visibilityShims.has(win)) this.visibilityShims.set(win, keepVisible(win));
	}

	private unshimVisibility(win: Window): void {
		this.visibilityShims.get(win)?.();
		this.visibilityShims.delete(win);
	}
}
