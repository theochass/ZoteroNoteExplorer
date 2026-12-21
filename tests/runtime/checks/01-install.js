// The built plugin installs, starts in the main window and opens its tab.
errors();
const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
let install = await AddonManager.getInstallForFile(Zotero.File.pathToFile(XPI));
await install.install();
await until(() => win.ZoteroNoteExplorer, 15000);
let addon = await AddonManager.getAddonByID(PLUGIN_ID);
check("the plugin is installed and active", addon?.isActive);
same("its version is the one of the manifest", addon?.version, VERSION);
let explorer = win.ZoteroNoteExplorer;
check("an explorer is attached to the main window", !!explorer && !explorer.dead);
same("button, menu entry and shortcut are in place",
  ["znx-open", "znx-menu-open", "znx-key-open"].filter(id => !doc.getElementById(id)), []);
same("nothing that the explorer needs is missing from this Zotero", explorer.constructor.missing(win), []);
explorer.open();
await until(() => explorer.tab && explorer.store?.loaded, 15000);
check("the Notes tab opens and the notes are read", !!explorer.tab && explorer.store?.loaded === true);
check("the tab holds Zotero's own note editor", "mode" in explorer.editor);
check("the preference pane is registered", Zotero.PreferencePanes.pluginPanes.some(pane => pane.pluginID === PLUGIN_ID));
same("no error was logged", errors(), []);
return results;
