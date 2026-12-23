"""Automated build, security, static asset, and end-to-end API verification for HerdGuard."""

from __future__ import annotations

import http.cookiejar
import json
import os
import py_compile
import re
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
os.environ["HERDGUARD_QUIET"] = "1"
os.environ["HERDGUARD_DISABLE_SUPABASE_SYNC"] = "1"

import server as hg_server


class ApiClient:
    def __init__(self, base_url: str):
        self.base_url = base_url
        self.cj = http.cookiejar.CookieJar()
        self.opener = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(self.cj))

    def request(self, method: str, path: str, body=None):
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Accept": "application/json"}
        if data is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(self.base_url + path, data=data, headers=headers, method=method)
        try:
            with self.opener.open(req, timeout=10) as resp:
                raw = resp.read()
                ctype = resp.headers.get("Content-Type", "")
                parsed = json.loads(raw.decode("utf-8")) if "application/json" in ctype else raw
                return resp.status, dict(resp.headers), parsed
        except urllib.error.HTTPError as err:
            raw = err.read()
            try:
                parsed = json.loads(raw.decode("utf-8"))
            except Exception:
                parsed = raw
            return err.code, dict(err.headers), parsed


def _check_js_lexical_balance(text: str) -> str | None:
    """Verify balanced strings, template literals, comments, parens, brackets, and braces."""
    stack: list[str] = []
    tmpl_brace_depths: list[int] = []
    state = "code"
    i, n = 0, len(text)
    while i < n:
        c = text[i]
        nxt = text[i + 1] if i + 1 < n else ""
        if state == "line_comment":
            if c == "\n":
                state = "code"
            i += 1
        elif state == "block_comment":
            if c == "*" and nxt == "/":
                state = "code"
                i += 2
            else:
                i += 1
        elif state == "sq":
            if c == "\\":
                i += 2
            elif c == "'":
                state = "code"
                i += 1
            else:
                i += 1
        elif state == "dq":
            if c == "\\":
                i += 2
            elif c == '"':
                state = "code"
                i += 1
            else:
                i += 1
        elif state == "tmpl":
            if c == "\\":
                i += 2
            elif c == "`":
                state = "code"
                i += 1
            elif c == "$" and nxt == "{":
                tmpl_brace_depths.append(len(stack))
                stack.append("{")
                state = "code"
                i += 2
            else:
                i += 1
        else:
            if c == "/" and nxt == "/":
                state = "line_comment"
                i += 2
            elif c == "/" and nxt == "*":
                state = "block_comment"
                i += 2
            elif c == "/" and i > 0 and text[:i].rstrip().endswith(("(", ",", "=", ":", "!", "?", "[", "{", ";", "return")):
                # Regex literal
                i += 1
                in_cls = False
                while i < n:
                    rc = text[i]
                    if rc == "\\":
                        i += 2
                        continue
                    if rc == "[":
                        in_cls = True
                    elif rc == "]":
                        in_cls = False
                    elif rc == "/" and not in_cls:
                        i += 1
                        break
                    i += 1
            elif c == "'":
                state = "sq"
                i += 1
            elif c == '"':
                state = "dq"
                i += 1
            elif c == "`":
                state = "tmpl"
                i += 1
            elif c in "({[":
                stack.append(c)
                i += 1
            elif c in ")}]":
                if not stack:
                    return f"Unmatched '{c}' at offset {i}"
                top = stack.pop()
                if (top, c) not in (("(", ")"), ("{", "}"), ("[", "]")):
                    return f"Mismatched '{top}' vs '{c}' at offset {i}"
                if c == "}" and tmpl_brace_depths and len(stack) == tmpl_brace_depths[-1]:
                    tmpl_brace_depths.pop()
                    state = "tmpl"
                i += 1
            else:
                i += 1
    if state != "code" or stack:
        return f"Unclosed state={state}, stack={stack}"
    return None


class HerdGuardVerificationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls._tmpdir = tempfile.TemporaryDirectory()
        cls.db_path = Path(cls._tmpdir.name) / "test_herdguard.db"
        cls.httpd = hg_server.create_server("127.0.0.1", 0, db_path=cls.db_path)
        cls.port = cls.httpd.server_address[1]
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.httpd._hg_conn.close()
        cls._tmpdir.cleanup()

    def test_01_python_syntax_and_static_integrity(self):
        # Compile all Python modules (including Vercel serverless handler)
        for py_file in [ROOT / "server.py", ROOT / "check.py", ROOT / "api" / "index.py", *(ROOT / "backend").glob("*.py")]:
            py_compile.compile(str(py_file), doraise=True)

        # Verify no hardcoded passwords or session secrets leak into public/
        public_dir = ROOT / "public"
        js_files = list(public_dir.rglob("*.js"))
        self.assertGreaterEqual(len(js_files), 20)
        for js_file in js_files:
            txt = js_file.read_text(encoding="utf-8")
            self.assertNotIn("HerdGuard!2026", txt, f"Hardcoded password found in {js_file}")
            self.assertNotIn(".session_secret", txt, f"Secret path reference found in {js_file}")
            self.assertNotIn("sb_secret_", txt, f"Supabase secret key leaked into public file {js_file}")
            self.assertNotRegex(txt, r"AIza[0-9A-Za-z_-]{20}", f"Hardcoded Google Maps API key found in {js_file}")
            lex_err = _check_js_lexical_balance(txt)
            self.assertIsNone(lex_err, f"JS lexical error in {js_file.name}: {lex_err}")

            # Verify every relative ES module import resolves and every named import is exported
            for match in re.finditer(r'import\s*\{([^}]+)\}\s*from\s*["\'](\.[^"\']+)["\']', txt):
                names = [n.strip().split(" as ")[0].strip() for n in match.group(1).split(",") if n.strip()]
                rel = match.group(2)
                resolved = (js_file.parent / rel).resolve()
                self.assertTrue(resolved.exists(), f"Broken JS import {rel} in {js_file}")
                target_txt = resolved.read_text(encoding="utf-8")
                for sym in names:
                    pat = rf"export\s+(async\s+)?(function|const|let|var|class)\s+{re.escape(sym)}\b"
                    self.assertRegex(target_txt, pat, f"Missing export '{sym}' in {resolved.name} (imported by {js_file.name})")

        # Verify sw.js APP_SHELL cached shell assets all exist
        sw_txt = (public_dir / "sw.js").read_text(encoding="utf-8")
        shell_match = re.search(r"APP_SHELL\s*=\s*\[([^\]]+)\]", sw_txt)
        self.assertIsNotNone(shell_match, "APP_SHELL list missing in sw.js")
        for asset in re.findall(r'"(\.?/[^"]+)"', shell_match.group(1)):
            clean = asset.lstrip("./")
            if not clean:
                continue
            self.assertTrue((public_dir / clean).exists(), f"sw.js missing asset: {asset}")

        # Verify Google Maps navigation URL builder requires no API key and properly uses official Maps URLs
        nav_svc = (public_dir / "js" / "services" / "navigationService.js").read_text(encoding="utf-8")
        self.assertIn("https://www.google.com/maps/dir/?", nav_svc)
        self.assertNotIn("AIza", nav_svc, "Google Maps API key should not be required or embedded")
        self.assertIn("URLSearchParams", nav_svc)
        nav_modal = (public_dir / "js" / "components" / "navigateAnimalModal.js").read_text(encoding="utf-8")
        self.assertIn("navModal.staticNoticeTitle", nav_modal)
        self.assertIn("navModal.demoNoticeTitle", nav_modal)
        self.assertIn("navModal.copyCoords", nav_modal)

        # Verify i18n language packs (English & Kannada) have 100% key and placeholder parity, and RTL layout rules exist
        def _parse_locale_dict(path: Path) -> dict[str, str]:
            src = path.read_text(encoding="utf-8")
            entries = re.findall(r'"([a-zA-Z0-9_.-]+)"\s*:\s*"((?:[^"\\]|\\.)*)"', src)
            return dict(entries)

        en_map = _parse_locale_dict(public_dir / "js" / "i18n" / "locales" / "en.js")
        kn_map = _parse_locale_dict(public_dir / "js" / "i18n" / "locales" / "kn.js")
        self.assertGreaterEqual(len(en_map), 180, "Expected comprehensive English translation keys")
        self.assertEqual(set(en_map.keys()), set(kn_map.keys()), "Kannada locale keys must match English 100%")
        self.assertTrue(any("\u0c80" <= ch <= "\u0cff" for v in kn_map.values() for ch in v), "Kannada translations missing Kannada script")
        for key, en_val in en_map.items():
            en_vars = set(re.findall(r"\{([a-zA-Z0-9_]+)\}", en_val))
            self.assertEqual(en_vars, set(re.findall(r"\{([a-zA-Z0-9_]+)\}", kn_map[key])), f"Placeholder mismatch in kn.js for '{key}'")
        i18n_idx = (public_dir / "js" / "i18n" / "index.js").read_text(encoding="utf-8")
        self.assertIn('code: "kn"', i18n_idx)
        self.assertNotIn('code: "ar"', i18n_idx)
        self.assertIn("document.documentElement.dir = lang.dir", i18n_idx)
        self.assertIn("getEffectiveUnits", i18n_idx)
        self.assertIn('[dir="rtl"]', (public_dir / "styles" / "app.css").read_text(encoding="utf-8"))

        # Verify real Earth map implementation (no fake/procedural illustrated map, supports Google Maps SDK + Leaflet Earth)
        live_map_src = (public_dir / "js" / "components" / "liveMap.js").read_text(encoding="utf-8")
        self.assertNotIn("_drawProceduralBase", live_map_src, "Mock procedural map must not exist")
        self.assertIn("Live Map Provider Unavailable", live_map_src)
        self.assertIn("loadGoogleMapsSdk", live_map_src)
        self.assertIn("loadLeafletSdk", live_map_src)
        self.assertIn("locateUser", live_map_src)
        map_svc_src = (public_dir / "js" / "services" / "mapService.js").read_text(encoding="utf-8")
        self.assertIn("maps.googleapis.com/maps/api/js", map_svc_src)
        self.assertIn("World_Imagery", map_svc_src)
        self.assertIn("tile.openstreetmap.org", map_svc_src)
        self.assertIn("tile.opentopomap.org", map_svc_src)

        # Verify deployment config files parse cleanly
        vercel_cfg = json.loads((ROOT / "vercel.json").read_text(encoding="utf-8"))
        self.assertEqual(vercel_cfg.get("outputDirectory"), "public")

        # Verify every CSS var(--...) reference is defined in tokens.css
        tokens_css = (public_dir / "styles" / "tokens.css").read_text(encoding="utf-8")
        defined_tokens = set(re.findall(r"(--[a-z0-9-]+)\s*:", tokens_css))
        for css_file in (public_dir / "styles").glob("*.css"):
            css_txt = css_file.read_text(encoding="utf-8")
            for tok in re.findall(r"var\((--[a-z0-9-]+)\)", css_txt):
                self.assertIn(tok, defined_tokens, f"Undefined CSS token {tok} in {css_file.name}")

        # Verify static HTML & JS served cleanly and API never leaks server secrets
        client = ApiClient(self.base_url)
        status, _, body = client.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn(b"HerdGuard", body)

        for check_ep in ("/api/health", "/api/auth/me"):
            st_ep, _, data_ep = client.request("GET", check_ep)
            self.assertEqual(st_ep, 200)
            self.assertNotIn("sb_secret_", json.dumps(data_ep), f"Secret key leaked in {check_ep}")
            if check_ep == "/api/health":
                self.assertIn("mapProvider", data_ep)
            if check_ep == "/api/auth/me":
                self.assertIn("maps", data_ep)

    def test_02_complete_primary_user_journey(self):
        """Register -> Farm Setup -> Review Alerts -> Locate Animal -> Open Profile -> Record & Assign Follow-up."""
        c = ApiClient(self.base_url)

        # 1. Register new Owner account
        st, headers, data = c.request("POST", "/api/auth/register", {
            "name": "Elena Foster",
            "email": "elena.foster@greenvalley.test",
            "password": "SafePassword2026",
            "role": "owner",
        })
        self.assertEqual(st, 201, data)
        self.assertIn("HttpOnly", headers.get("Set-Cookie", ""))
        self.assertEqual(data["user"]["role"], "owner")
        self.assertFalse(data["user"]["onboardingComplete"])

        # 2. Complete Farm Setup Wizard
        st, _, farm_res = c.request("POST", "/api/farms", {
            "name": "Green Valley Holsteins",
            "location": "Skagit Valley, WA",
            "centerLat": 48.42,
            "centerLng": -122.33,
            "herdSize": 10,
            "units": "imperial",
            "notifications": {"inApp": True, "push": True, "sms": True, "phone": False, "quietHoursEnabled": True},
        })
        self.assertEqual(st, 201, farm_res)
        farm_id = farm_res["farm"]["id"]

        # 3. Bootstrap & Review Alerts
        st, _, boot = c.request("GET", f"/api/bootstrap?farmId={farm_id}")
        self.assertEqual(st, 200)
        self.assertEqual(boot["activeFarm"]["units"], "imperial")
        self.assertGreaterEqual(len(boot["cattle"]), 6)
        self.assertGreaterEqual(len(boot["alerts"]), 2)

        top_alert = boot["alerts"][0]
        target_cow_id = top_alert["cattleId"]
        self.assertTrue(target_cow_id)

        # 4. Acknowledge alert
        st, _, ack_res = c.request("PATCH", f"/api/alerts/{top_alert['id']}", {"status": "acknowledged"})
        self.assertEqual(st, 200, ack_res)
        self.assertEqual(ack_res["alert"]["status"], "acknowledged")

        # 5. Log health treatment record with medication withdrawal on animal profile
        st, _, rec_res = c.request("POST", "/api/records", {
            "cattleId": target_cow_id,
            "recordType": "treatment",
            "title": "Hoof & Fence Scratch Care",
            "medication": "Topical Antiseptic + NSAID",
            "dosage": "10 mL IM",
            "milkWithdrawalDays": 3,
            "meatWithdrawalDays": 10,
            "details": "Returned animal through North Gate cleanly.",
        })
        self.assertEqual(st, 201, rec_res)
        self.assertTrue(rec_res["record"]["milkWithdrawalUntil"])
        self.assertTrue(rec_res["record"]["meatWithdrawalUntil"])

        # 6. Assign Follow-up
        st, _, fu_res = c.request("POST", "/api/followups", {
            "farmId": farm_id,
            "cattleId": target_cow_id,
            "alertId": top_alert["id"],
            "title": "Inspect North Gate latch & recheck cow",
            "assignedTo": "Elena Foster",
            "dueDate": "2026-12-24",
            "priority": "high",
        })
        self.assertEqual(st, 201, fu_res)
        self.assertEqual(fu_res["followup"]["status"], "open")

    def test_03_rbac_enforcement_owner_worker_vet(self):
        # Worker demo login
        worker = ApiClient(self.base_url)
        st, _, wdata = worker.request("POST", "/api/auth/demo-login", {"role": "worker"})
        self.assertEqual(st, 200, wdata)
        self.assertEqual(wdata["user"]["role"], "worker")

        # Worker CAN add daily note
        st, _, note_res = worker.request("POST", "/api/records", {
            "cattleId": "c-104",
            "recordType": "note",
            "title": "Morning water check",
            "details": "Drinking normally.",
        })
        self.assertEqual(st, 201, note_res)

        # Worker CANNOT add clinical treatment or delete zones
        st, _, denied_rec = worker.request("POST", "/api/records", {
            "cattleId": "c-104",
            "recordType": "treatment",
            "title": "Unauthorized antibiotic",
        })
        self.assertEqual(st, 403, denied_rec)

        st, _, denied_zone = worker.request("DELETE", "/api/zones/farm-1-z1")
        self.assertEqual(st, 403, denied_zone)

        # Vet CAN add clinical treatment, CANNOT delete zones
        vet = ApiClient(self.base_url)
        st, _, _ = vet.request("POST", "/api/auth/demo-login", {"role": "vet"})
        self.assertEqual(st, 200)
        st, _, vet_rec = vet.request("POST", "/api/records", {
            "cattleId": "c-109",
            "recordType": "vaccination",
            "title": "Vet Booster Shot",
            "medication": "Clostridial 8-Way",
            "dosage": "2 mL SC",
        })
        self.assertEqual(st, 201, vet_rec)
        st, _, vet_del_zone = vet.request("DELETE", "/api/zones/farm-1-z1")
        self.assertEqual(st, 403, vet_del_zone)

    def test_04_virtual_fencing_offline_conflict_firmware_and_exports(self):
        owner = ApiClient(self.base_url)
        st, _, _ = owner.request("POST", "/api/auth/demo-login", {"role": "owner"})
        self.assertEqual(st, 200)

        # Create, update, and delete a virtual fence zone
        st, _, z_res = owner.request("POST", "/api/zones", {
            "farmId": "farm-1",
            "name": "West Oak Test Paddock",
            "zoneType": "scheduled_paddock",
            "polygon": [[44.920, -123.150], [44.920, -123.147], [44.918, -123.147], [44.918, -123.150]],
        })
        self.assertEqual(st, 201, z_res)
        zid = z_res["zone"]["id"]
        self.assertGreater(z_res["zone"]["areaHa"], 0)

        st, _, z_upd = owner.request("PATCH", f"/api/zones/{zid}", {"active": False})
        self.assertEqual(st, 200, z_upd)
        self.assertFalse(z_upd["zone"]["active"])

        st, _, _ = owner.request("DELETE", f"/api/zones/{zid}")
        self.assertEqual(st, 200)

        # Simulate offline sync conflict & resolution
        st, _, boot = owner.request("GET", "/api/bootstrap?farmId=farm-1")
        cow = next(c for c in boot["cattle"] if c["id"] == "c-115")
        stale_version = cow["version"]

        # Server advances version while client is offline
        st, _, _ = owner.request("POST", "/api/sync/simulate-conflict", {"cattleId": "c-115"})
        self.assertEqual(st, 200)

        # Client syncs with stale expectedVersion -> conflict returned!
        st, _, sync_res = owner.request("POST", "/api/sync", {
            "mutations": [{
                "id": "mut-conflict-1",
                "action": "patch_cattle",
                "targetId": "c-115",
                "expectedVersion": stale_version,
                "payload": {"notes": "Offline worker note"},
            }]
        })
        self.assertEqual(st, 200)
        self.assertEqual(len(sync_res["conflicts"]), 1, sync_res)

        # Resolve conflict with force=True
        st, _, resolve_res = owner.request("POST", "/api/sync", {
            "mutations": [{
                "id": "mut-conflict-1",
                "action": "patch_cattle",
                "targetId": "c-115",
                "force": True,
                "payload": {"notes": "Merged server + offline note"},
            }]
        })
        self.assertEqual(st, 200)
        self.assertEqual(len(resolve_res["applied"]), 1)

        # Staged firmware rollout respects battery >= 35% safety check
        st, _, fw_res = owner.request("POST", "/api/collars/firmware", {
            "collarIds": ["CLR-4803", "CLR-4812"],  # CLR-4812 has 14% battery -> skipped
            "stage": "up_to_date",
        })
        self.assertEqual(st, 200, fw_res)
        self.assertEqual(len(fw_res["updated"]), 1)
        self.assertEqual(len(fw_res["skipped"]), 1)

        # Real CSV and PDF exports across all 4 report types
        for rtype in ("herd", "health", "location", "grazing"):
            st_csv, h_csv, b_csv = owner.request("GET", f"/api/reports/export?farmId=farm-1&type={rtype}&format=csv")
            self.assertEqual(st_csv, 200)
            self.assertIn("text/csv", h_csv.get("Content-Type", ""))
            self.assertIn(b"Simulated demo", b_csv)

            st_pdf, h_pdf, b_pdf = owner.request("GET", f"/api/reports/export?farmId=farm-1&type={rtype}&format=pdf")
            self.assertEqual(st_pdf, 200)
            self.assertIn("application/pdf", h_pdf.get("Content-Type", ""))
            self.assertTrue(b_pdf.startswith(b"%PDF-1.4"))
            self.assertTrue(b_pdf.strip().endswith(b"%%EOF"))

    def test_05_password_reset_flow(self):
        c = ApiClient(self.base_url)
        st, _, _ = c.request("POST", "/api/auth/register", {
            "name": "Reset Tester",
            "email": "reset.tester@farm.test",
            "password": "OldPassword123",
            "role": "worker",
        })
        self.assertEqual(st, 201)
        st, _, fp = c.request("POST", "/api/auth/forgot-password", {"email": "reset.tester@farm.test"})
        self.assertEqual(st, 200, fp)
        code = fp.get("demoResetCode")
        self.assertEqual(len(code), 6)

        st, _, rs = c.request("POST", "/api/auth/reset-password", {
            "email": "reset.tester@farm.test",
            "code": code,
            "newPassword": "NewPassword456",
        })
        self.assertEqual(st, 200, rs)

        # Old password rejected, new password succeeds
        st_old, _, _ = c.request("POST", "/api/auth/login", {"email": "reset.tester@farm.test", "password": "OldPassword123"})
        self.assertEqual(st_old, 401)
        st_new, _, _ = c.request("POST", "/api/auth/login", {"email": "reset.tester@farm.test", "password": "NewPassword456"})
        self.assertEqual(st_new, 200)

    def test_06_cloud_health_head_and_serverless_session_recovery(self):
        # Verify HEAD health checks (Render/Railway/Fly/Cloud Run)
        req_root = urllib.request.Request(self.base_url + "/", method="HEAD")
        with urllib.request.urlopen(req_root, timeout=5) as resp:
            self.assertEqual(resp.status, 200)
        req_health = urllib.request.Request(self.base_url + "/api/health", method="HEAD")
        with urllib.request.urlopen(req_health, timeout=5) as resp:
            self.assertEqual(resp.status, 200)

        # Verify HMAC-signed session cookie survives serverless cold start (empty sessions table)
        c = ApiClient(self.base_url)
        st, _, login_data = c.request("POST", "/api/auth/demo-login", {"role": "owner"})
        self.assertEqual(st, 200, login_data)
        self.httpd._hg_conn.execute("DELETE FROM sessions")
        self.httpd._hg_conn.commit()
        st_me, _, me_data = c.request("GET", "/api/auth/me")
        self.assertEqual(st_me, 200)
        self.assertIsNotNone(me_data["user"], "Signed cookie should survive serverless session table reset")
        self.assertEqual(me_data["user"]["role"], "owner")

    def test_07_gps_collar_devices_connect_assign_and_rbac(self):
        # 1. Verify Worker cannot connect, assign, or update devices
        worker = ApiClient(self.base_url)
        st, _, _ = worker.request("POST", "/api/auth/demo-login", {"role": "worker"})
        self.assertEqual(st, 200)
        st_w1, _, _ = worker.request("POST", "/api/devices/connect", {"farmId": "farm-1", "deviceId": "CLR-9991", "connectionMethod": "bluetooth"})
        self.assertEqual(st_w1, 403)
        st_w2, _, _ = worker.request("POST", "/api/devices/CLR-4820/assign", {"cattleId": "c-104"})
        self.assertEqual(st_w2, 403)
        st_w3, _, _ = worker.request("PATCH", "/api/devices/CLR-4801", {"reportingIntervalMin": 30})
        self.assertEqual(st_w3, 403)

        # 2. Owner sees enriched devices (all key states) & assignment history in bootstrap
        owner = ApiClient(self.base_url)
        st, _, _ = owner.request("POST", "/api/auth/demo-login", {"role": "owner"})
        self.assertEqual(st, 200)
        st, _, boot = owner.request("GET", "/api/bootstrap?farmId=farm-1")
        self.assertEqual(st, 200)
        by_id = {d["id"]: d for d in boot["collars"]}
        self.assertIn("CLR-4820", by_id)
        self.assertEqual(by_id["CLR-4820"]["connectionStatus"], "unassigned")
        self.assertIn("CLR-4821", by_id)
        self.assertEqual(by_id["CLR-4821"]["connectionStatus"], "available")
        self.assertIn("EAR-9104", by_id)
        self.assertEqual(by_id["EAR-9104"]["deviceType"], "Smart Ear Tag")
        self.assertEqual(by_id["CLR-4803"]["connectionStatus"], "needs_attention")
        self.assertEqual(by_id["CLR-4812"]["connectionStatus"], "low_battery")
        self.assertEqual(by_id["CLR-4813"]["connectionStatus"], "offline")
        self.assertGreaterEqual(len(boot.get("collarAssignments", [])), 3)

        # 3. Connect a new simulated device via QR / Device ID (unassigned first)
        st, _, conn_res = owner.request("POST", "/api/devices/connect", {
            "farmId": "farm-1",
            "deviceId": "CLR-5501",
            "deviceType": "GPS Collar",
            "connectionMethod": "qr_code",
            "reportingIntervalMin": 10,
            "notes": "Demo bench pairing test",
        })
        self.assertEqual(st, 201, conn_res)
        self.assertEqual(conn_res["device"]["connectionStatus"], "unassigned")
        self.assertTrue(conn_res["device"]["isSimulated"])
        self.assertEqual(conn_res["device"]["reportingIntervalMin"], 10)
        self.assertEqual(conn_res["assignment"]["action"], "paired")

        # 4. Assign -> Move -> Unassign lifecycle with Vet role too
        vet = ApiClient(self.base_url)
        st, _, _ = vet.request("POST", "/api/auth/demo-login", {"role": "vet"})
        self.assertEqual(st, 200)

        st, _, asg1 = vet.request("POST", "/api/devices/CLR-5501/assign", {"cattleId": "c-115", "notes": "Assign to Poppy"})
        self.assertEqual(st, 200, asg1)
        self.assertEqual(asg1["device"]["connectionStatus"], "connected")
        self.assertEqual(asg1["device"]["cattleId"], "c-115")
        self.assertEqual(asg1["assignment"]["action"], "assigned")

        st, _, asg2 = vet.request("POST", "/api/devices/CLR-5501/assign", {"cattleId": "c-121", "notes": "Move to Briar"})
        self.assertEqual(st, 200, asg2)
        self.assertEqual(asg2["device"]["cattleId"], "c-121")
        self.assertEqual(asg2["assignment"]["action"], "moved")
        self.assertIn("HG-115", asg2["assignment"]["fromLabel"])
        self.assertIn("HG-121", asg2["assignment"]["toLabel"])

        st, _, asg3 = vet.request("POST", "/api/devices/CLR-5501/assign", {"cattleId": None, "notes": "Return to spare shelf"})
        self.assertEqual(st, 200, asg3)
        self.assertIsNone(asg3["device"]["cattleId"])
        self.assertEqual(asg3["device"]["connectionStatus"], "unassigned")
        self.assertEqual(asg3["assignment"]["action"], "unassigned")

        # 5. Diagnostics: reporting interval, simulated ping, and clearing needs_attention
        st, _, p1 = owner.request("PATCH", "/api/devices/CLR-4803", {"clearAttention": True})
        self.assertEqual(st, 200, p1)
        self.assertEqual(p1["device"]["connectionStatus"], "connected")

        st, _, p2 = owner.request("PATCH", "/api/devices/CLR-5501", {"reportingIntervalMin": 30, "ping": True})
        self.assertEqual(st, 200, p2)
        self.assertEqual(p2["device"]["reportingIntervalMin"], 30)
        self.assertGreaterEqual(len(p2["device"]["connectionHistory"]), 2)

        # 6. Verify legacy SQLite collars migration preserves valid collar_assignments FK
        from backend import db as hg_db, seed as hg_seed
        import sqlite3
        legacy_path = Path(self._tmpdir.name) / "legacy_upgrade.db"
        raw_conn = sqlite3.connect(str(legacy_path))
        raw_conn.executescript(
            """
            CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, password_hash TEXT NOT NULL, password_salt TEXT NOT NULL, active_farm_id TEXT, onboarding_complete INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
            CREATE TABLE farms (id TEXT PRIMARY KEY, name TEXT NOT NULL, location TEXT NOT NULL, center_lat REAL NOT NULL, center_lng REAL NOT NULL, herd_size INTEGER NOT NULL, units TEXT NOT NULL DEFAULT 'metric', notifications_json TEXT NOT NULL, integrations_json TEXT NOT NULL, weather_json TEXT NOT NULL, created_by TEXT NOT NULL, created_at TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1);
            CREATE TABLE cattle (id TEXT PRIMARY KEY, farm_id TEXT NOT NULL, ear_tag TEXT NOT NULL, name TEXT NOT NULL, collar_id TEXT NOT NULL, breed TEXT NOT NULL, dob TEXT NOT NULL, age_months INTEGER NOT NULL, sex TEXT NOT NULL DEFAULT 'Female', sire TEXT NOT NULL DEFAULT '', dam TEXT NOT NULL DEFAULT '', group_name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'healthy', weight_kg REAL NOT NULL DEFAULT 580, milk_yield_l REAL DEFAULT 0, lat REAL NOT NULL, lng REAL NOT NULL, heading REAL NOT NULL DEFAULT 0, speed_kmh REAL NOT NULL DEFAULT 0, zone_name TEXT NOT NULL DEFAULT '', last_seen TEXT NOT NULL, photo_data TEXT NOT NULL DEFAULT '', activity_json TEXT NOT NULL, health_indicators_json TEXT NOT NULL, repro_json TEXT NOT NULL, trails_json TEXT NOT NULL, notes TEXT NOT NULL DEFAULT '', version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
            CREATE TABLE collars (id TEXT PRIMARY KEY, farm_id TEXT NOT NULL, cattle_id TEXT NOT NULL, ear_tag TEXT NOT NULL, animal_name TEXT NOT NULL, online INTEGER NOT NULL DEFAULT 1, battery_pct INTEGER NOT NULL DEFAULT 85, solar_status TEXT NOT NULL DEFAULT 'Charging', solar_mw INTEGER NOT NULL DEFAULT 240, signal_rssi INTEGER NOT NULL DEFAULT -82, signal_quality TEXT NOT NULL DEFAULT 'Strong', network_type TEXT NOT NULL DEFAULT 'LoRaWAN (Simulated)', firmware_version TEXT NOT NULL DEFAULT 'v3.4.2', latest_firmware TEXT NOT NULL DEFAULT 'v3.4.2', firmware_status TEXT NOT NULL DEFAULT 'up_to_date', last_heartbeat TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
            INSERT INTO users VALUES ('u-owner', 'a@b.c', 'Claire', 'owner', 'h', 's', 'farm-1', 1, '2026-01-01T00:00:00Z');
            INSERT INTO farms VALUES ('farm-1', 'Demo', 'OR', 44.9, -123.1, 1, 'metric', '{}', '[]', '{}', 'u-owner', '2026-01-01T00:00:00Z', 1);
            INSERT INTO cattle VALUES ('c-104', 'farm-1', 'HG-104', 'Clover', 'CLR-4801', 'Holstein', '2023-01-01', 36, 'Female', '', '', 'Lactating Cows', 'healthy', 600, 30, 44.9, -123.1, 0, 1, 'Paddock', '2026-01-01T00:00:00Z', '', '{}', '[]', '{}', '{}', '', 1, '2026-01-01T00:00:00Z');
            INSERT INTO cattle VALUES ('c-109', 'farm-1', 'HG-109', 'Buttercup', 'CLR-4804', 'Holstein', '2023-01-01', 36, 'Female', '', '', 'Sick Pen', 'attention', 600, 20, 44.9, -123.1, 0, 1, 'Paddock', '2026-01-01T00:00:00Z', '', '{}', '[]', '{}', '{}', '', 1, '2026-01-01T00:00:00Z');
            INSERT INTO collars VALUES ('CLR-4801', 'farm-1', 'c-104', 'HG-104', 'Clover', 1, 86, 'Charging', 240, -80, 'Strong', 'LoRaWAN', 'v3.4.2', 'v3.4.2', 'up_to_date', '2026-01-01T00:00:00Z', 1, '2026-01-01T00:00:00Z');
            """
        )
        raw_conn.close()
        migrated = hg_db.init_db(legacy_path)
        try:
            hg_seed.seed_if_empty(migrated)
            ca_sql = migrated.execute("SELECT sql FROM sqlite_master WHERE name='collar_assignments'").fetchone()["sql"]
            self.assertNotIn("collars_old", ca_sql)
            self.assertGreaterEqual(migrated.execute("SELECT COUNT(*) FROM collar_assignments").fetchone()[0], 3)
        finally:
            migrated.close()

    def test_08_pwa_manifest_icons_sw_and_security(self):
        import struct

        public_dir = ROOT / "public"
        # 1. Validate manifest.json structure & real PNG icon dimensions
        manifest = json.loads((public_dir / "manifest.json").read_text(encoding="utf-8"))
        self.assertTrue(manifest.get("name"))
        self.assertEqual(manifest.get("short_name"), "HerdGuard")
        self.assertEqual(manifest.get("display"), "standalone")
        self.assertTrue(manifest.get("theme_color"))
        self.assertTrue(manifest.get("background_color"))
        icons = manifest.get("icons") or []
        self.assertGreaterEqual(len(icons), 3)

        seen_sizes = set()
        has_maskable = False
        for ic in icons:
            src_rel = ic["src"].lstrip("./")
            icon_path = public_dir / src_rel
            self.assertTrue(icon_path.exists(), f"Missing manifest icon: {src_rel}")
            if "maskable" in (ic.get("purpose") or ""):
                has_maskable = True
            if ic.get("type") == "image/png":
                raw = icon_path.read_bytes()
                self.assertTrue(raw.startswith(b"\x89PNG\r\n\x1a\n"), f"Invalid PNG header: {src_rel}")
                w, h = struct.unpack(">II", raw[16:24])
                self.assertEqual(f"{w}x{h}", ic["sizes"], f"PNG dimensions {w}x{h} != declared {ic['sizes']} for {src_rel}")
                seen_sizes.add(ic["sizes"])
        self.assertIn("192x192", seen_sizes)
        self.assertIn("512x512", seen_sizes)
        self.assertTrue(has_maskable, "Expected at least one maskable PNG icon")

        apple_raw = (public_dir / "icons" / "apple-touch-icon-180.png").read_bytes()
        self.assertTrue(apple_raw.startswith(b"\x89PNG\r\n\x1a\n"))
        self.assertEqual(struct.unpack(">II", apple_raw[16:24]), (180, 180))

        # 2. Verify index.html links manifest, apple-touch-icon, and theme-color
        idx_html = (public_dir / "index.html").read_text(encoding="utf-8")
        self.assertIn('rel="manifest"', idx_html)
        self.assertIn("apple-touch-icon-180.png", idx_html)
        self.assertIn('name="theme-color"', idx_html)

        # 3. Verify server serves PWA files with correct MIME types and Service Worker headers
        c = ApiClient(self.base_url)
        st_m, hdr_m, _ = c.request("GET", "/manifest.json")
        self.assertEqual(st_m, 200)
        self.assertIn("application/manifest+json", hdr_m.get("Content-Type", ""))

        st_sw, hdr_sw, _ = c.request("GET", "/sw.js")
        self.assertEqual(st_sw, 200)
        self.assertEqual(hdr_sw.get("Service-Worker-Allowed"), "/")
        self.assertIn("no-cache", hdr_sw.get("Cache-Control", ""))

        st_ic, hdr_ic, raw_ic = c.request("GET", "/icons/icon-192.png")
        self.assertEqual(st_ic, 200)
        self.assertIn("image/png", hdr_ic.get("Content-Type", ""))
        self.assertTrue(raw_ic.startswith(b"\x89PNG\r\n\x1a\n"))

        # 4. Verify SW security guards, sign-out data purge, and publishing documentation
        sw_src = (public_dir / "sw.js").read_text(encoding="utf-8")
        self.assertIn("CLEAR_USER_CACHES", sw_src)
        self.assertIn("no-store", sw_src)
        self.assertIn("authorization", sw_src)

        store_src = (public_dir / "js" / "state" / "store.js").read_text(encoding="utf-8")
        self.assertIn("clearAllOfflineUserData", store_src)
        self.assertIn("ensureOfflineOwnerMatches", store_src)
        self.assertIn("sanitizeUserForOfflineCache", store_src)

        pub_doc = (ROOT / "docs" / "PWA_PUBLISHING.md").read_text(encoding="utf-8")
        self.assertIn("HTTPS", pub_doc)
        self.assertIn("Progressive Web App", pub_doc)


if __name__ == "__main__":
    print("Running HerdGuard automated verification suite...")
    runner = unittest.TextTestRunner(verbosity=2)
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(HerdGuardVerificationTests)
    result = runner.run(suite)
    raise SystemExit(0 if result.wasSuccessful() else 1)
