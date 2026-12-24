#!/usr/bin/env python3
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Run the checks of tests/runtime/checks inside a real Zotero.

Zotero is started without a window, on a profile and a data directory made for
the occasion in a temporary folder, so that no existing library is read or
changed. The built plugin is installed there, each check file is evaluated in
Zotero over its remote debugging port, and Zotero is quit at the end.

    python3 tests/runtime/run.py                 # every check
    python3 tests/runtime/run.py 02 05           # the checks whose name starts so
    python3 tests/runtime/run.py --zotero /path/to/zotero --locale en-US --keep
"""
import argparse, glob, json, os, platform, shutil, socket, subprocess, sys, tempfile, time, uuid

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
PLUGIN_ID = "note-explorer@local.zotero.plugins"

PREFS = """
user_pref("extensions.zotero.dataDir", %(data)s);
user_pref("extensions.zotero.useDataDir", true);
user_pref("extensions.zotero.firstRun2", false);
user_pref("extensions.zotero.firstRunGuidance", false);
user_pref("extensions.zotero.httpServer.enabled", false);
user_pref("extensions.zotero.automaticScraperUpdates", false);
user_pref("extensions.zotero.sync.autoSync", false);
user_pref("extensions.zoteroMacWordIntegration.skipInstallation", true);
user_pref("extensions.zoteroOpenOfficeIntegration.skipInstallation", true);
user_pref("devtools.debugger.remote-enabled", true);
user_pref("devtools.debugger.prompt-connection", false);
user_pref("devtools.chrome.enabled", true);
user_pref("app.update.enabled", false);
user_pref("browser.shell.checkDefaultBrowser", false);
// No request leaves the computer: everything goes to a port nobody answers on, Zotero is not
// allowed to go around it for its own requests, and it does not look for plugin updates.
user_pref("network.proxy.failover_direct", false);
user_pref("extensions.update.enabled", false);
user_pref("extensions.update.autoUpdateDefault", false);
user_pref("network.proxy.type", 1);
user_pref("network.proxy.http", "127.0.0.1");
user_pref("network.proxy.http_port", 9);
user_pref("network.proxy.ssl", "127.0.0.1");
user_pref("network.proxy.ssl_port", 9);
user_pref("network.proxy.no_proxies_on", "");
"""

WRAPPER = """(async () => {
  let payload;
  try {
    const { Zotero } = ChromeUtils.importESModule("chrome://zotero/content/zotero.mjs");
    const ROOT = %(root)s, XPI = %(xpi)s, VERSION = %(version)s, PLUGIN_ID = %(id)s;
    await Zotero.initializationPromise;
    // Never anywhere but in the profile made for these checks.
    if (!Zotero.DataDirectory.dir.startsWith(ROOT) || !PathUtils.profileDir.startsWith(ROOT)) throw new Error("not the test profile");
    for (let i = 0; i < 300 && !Zotero.getMainWindow()?.ZoteroPane; i++) await new Promise(resolve => setTimeout(resolve, 100));
    const win = Zotero.getMainWindow();
    let value = await (async () => {
%(body)s
    })();
    payload = { ok: true, value: value === undefined ? null : value };
  }
  catch (error) {
    payload = { ok: false, error: String(error), stack: String(error && error.stack || "") };
  }
  await IOUtils.writeUTF8(%(out)s, JSON.stringify(payload));
})();"""


class Debugger:
    """The few messages of Firefox's remote debugging protocol that are needed."""

    def __init__(self, port, timeout):
        self.sock = socket.create_connection(("127.0.0.1", port), timeout=timeout)
        self.buffer = b""
        self.receive()  # greeting

    def send(self, packet):
        data = json.dumps(packet).encode()
        self.sock.sendall(str(len(data)).encode() + b":" + data)

    def receive(self):
        while b":" not in self.buffer:
            self.buffer += self.read()
        head, rest = self.buffer.split(b":", 1)
        size = int(head)
        while len(rest) < size:
            rest += self.read()
        self.buffer = rest[size:]
        return json.loads(rest[:size])

    def read(self):
        chunk = self.sock.recv(65536)
        if not chunk:
            raise EOFError("Zotero closed the connection")
        return chunk

    def request(self, packet, wanted):
        self.send(packet)
        while True:
            reply = self.receive()
            if wanted(reply):
                return reply

    def evaluate(self, code):
        process = self.request({"to": "root", "type": "getProcess", "id": 0}, lambda r: "processDescriptor" in r or "error" in r)
        target = self.request({"to": process["processDescriptor"]["actor"], "type": "getTarget"}, lambda r: "process" in r or "error" in r)
        self.send({"to": target["process"]["consoleActor"], "type": "evaluateJSAsync", "text": code})
        result = None
        while True:
            reply = self.receive()
            if "resultID" in reply and reply.get("type") != "evaluationResult":
                result = reply["resultID"]
            elif reply.get("type") == "evaluationResult" and (result is None or reply.get("resultID") == result):
                return reply


def evaluate(port, root, constants, body, timeout):
    out = os.path.join(root, "out", "result-%s.json" % uuid.uuid4().hex)
    code = WRAPPER % dict(constants, body=body, out=json.dumps(out))
    reply = Debugger(port, timeout).evaluate(code)
    if reply.get("exceptionMessage"):
        return {"ok": False, "error": reply["exceptionMessage"]}
    deadline = time.time() + timeout
    while time.time() < deadline:
        if os.path.exists(out):
            try:
                with open(out, encoding="utf-8") as handle:
                    data = json.load(handle)
                os.remove(out)
                return data
            except json.JSONDecodeError:
                pass
        time.sleep(0.1)
    return {"ok": False, "error": "no result after %d s" % timeout}


def default_zotero():
    system = platform.system()
    if system == "Darwin":
        return "/Applications/Zotero.app/Contents/MacOS/zotero"
    if system == "Windows":
        return os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "Zotero", "zotero.exe")
    return shutil.which("zotero") or "zotero"


def remove(root):
    # macOS forbids deleting the folders it creates in a home (Library, Downloads): lift that first.
    if platform.system() == "Darwin":
        subprocess.run(["chmod", "-R", "-N", root], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    for attempt in range(10):
        shutil.rmtree(root, ignore_errors=True)
        if not os.path.exists(root):
            return
        time.sleep(0.5)
    print("Could not remove %s" % root)


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def main():
    parser = argparse.ArgumentParser(description="Run the plugin's checks inside a real, windowless Zotero on a throwaway profile.")
    parser.add_argument("only", nargs="*", help="run only the checks whose file name starts with one of these")
    parser.add_argument("--zotero", default=default_zotero(), help="the Zotero program (default: %(default)s)")
    parser.add_argument("--locale", help="language Zotero runs in, such as fr or en-US (default: the system's)")
    parser.add_argument("--keep", action="store_true", help="keep the temporary profile after the run")
    parser.add_argument("--timeout", type=int, default=120, help="seconds allowed to each check (default: %(default)s)")
    options = parser.parse_args()

    with open(os.path.join(REPO, "manifest.json"), encoding="utf-8") as handle:
        version = json.load(handle)["version"]
    xpi = os.path.join(REPO, "dist", "ZoteroNoteExplorer-%s.xpi" % version)
    subprocess.run([sys.executable, os.path.join(REPO, "scripts", "build.py")], check=True, stdout=subprocess.DEVNULL)
    if not os.path.exists(options.zotero) and not shutil.which(options.zotero):
        sys.exit("Zotero was not found at %s: give its path with --zotero" % options.zotero)

    root = os.path.realpath(tempfile.mkdtemp(prefix="note-explorer-runtime-"))
    for name in ("profile", "data", "home", "out"):
        os.makedirs(os.path.join(root, name))
    with open(os.path.join(root, "profile", "user.js"), "w", encoding="utf-8") as handle:
        handle.write(PREFS % {"data": json.dumps(os.path.join(root, "data"))})
        if options.locale:
            handle.write('user_pref("intl.locale.requested", %s);\n' % json.dumps(options.locale))
    # The plugin as built is installed from a copy, so that a later build does not disturb a run.
    installed = os.path.join(root, "out", os.path.basename(xpi))
    shutil.copy(xpi, installed)

    port = free_port()
    environment = dict(os.environ, HOME=os.path.join(root, "home"), CFFIXED_USER_HOME=os.path.join(root, "home"), MOZ_HEADLESS="1")
    log = open(os.path.join(root, "out", "zotero.log"), "w")
    zotero = subprocess.Popen([options.zotero, "-profile", os.path.join(root, "profile"), "-datadir", os.path.join(root, "data"),
                               "-no-remote", "-start-debugger-server", str(port)], env=environment, stdout=log, stderr=subprocess.STDOUT)
    constants = {"root": json.dumps(root), "xpi": json.dumps(installed), "version": json.dumps(version), "id": json.dumps(PLUGIN_ID)}
    failed = 0
    try:
        deadline = time.time() + 90
        while True:
            try:
                socket.create_connection(("127.0.0.1", port), timeout=2).close()
                break
            except OSError:
                if zotero.poll() is not None:
                    sys.exit("Zotero stopped before it could be reached; see %s" % log.name)
                if time.time() > deadline:
                    sys.exit("Zotero did not open its debugging port; see %s" % log.name)
                time.sleep(0.5)
        with open(os.path.join(HERE, "lib.js"), encoding="utf-8") as handle:
            library = handle.read()
        ready = evaluate(port, root, constants, "await Zotero.uiReadyPromise; return [Zotero.version, Zotero.locale, Services.appinfo.OS];", 120)
        if not ready.get("ok"):
            sys.exit("Zotero could not be driven: %s" % ready.get("error"))
        print("Zotero %s, %s, %s; Note Explorer %s" % (*ready["value"], version))
        for path in sorted(glob.glob(os.path.join(HERE, "checks", "*.js"))):
            name = os.path.basename(path)
            # The first check installs the plugin: it always runs.
            if options.only and not name.startswith("01") and not any(name.startswith(prefix) for prefix in options.only):
                continue
            with open(path, encoding="utf-8") as handle:
                result = evaluate(port, root, constants, library + "\n" + handle.read(), options.timeout)
            print("\n" + name)
            if not result.get("ok"):
                failed += 1
                print("  FAILED TO RUN  %s\n%s" % (result.get("error"), result.get("stack", "")))
                continue
            for label, passed, detail in result["value"]:
                failed += not passed
                print("  %s  %s%s" % ("ok  " if passed else "FAIL", label, "" if passed else "\n        " + detail))
        print("\n%s" % ("All checks passed." if not failed else "%d check(s) failed." % failed))
    finally:
        try:
            evaluate(port, root, constants, "setTimeout(() => Services.startup.quit(Services.startup.eForceQuit), 200); return true;", 10)
            zotero.wait(timeout=30)
        except Exception:
            zotero.terminate()
        log.close()
        if options.keep:
            print("Profile kept in %s" % root)
        else:
            remove(root)
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
