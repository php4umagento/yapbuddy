#include "wifi_portal.h"
#include "fw_config.h"
#include "fw_debug.h"
#include "net.h"
#include "ui.h"
#include "wifi_portal_cred.h"
#include <DNSServer.h>
#include <WebServer.h>
#include <WiFi.h>

static DNSServer dns;
static WebServer server(80);
static bool active = false;
static String apName;
static String apPass;
static String wifiQr;
static String statusMsg;
static String joinSsid;
static String joinError;
/** idle | joining | ok | fail */
static String joinState = "idle";
static unsigned long joinStartedMs = 0;
static unsigned long okSinceMs = 0;
static int scanStatus = -2; // -2 idle, -1 running, >=0 count
static bool scanFreshRequested = false;

static String jsonEscape(const String &s) {
  String o;
  o.reserve(s.length() + 4);
  for (unsigned i = 0; i < s.length(); i++) {
    char c = s[i];
    if (c == '\\' || c == '"') {
      o += '\\';
      o += c;
    } else if (c == '\n') o += "\\n";
    else if ((uint8_t)c < 0x20) continue;
    else o += c;
  }
  return o;
}

static void startScan(bool fresh) {
  if (scanStatus == -1) {
    if (fresh) scanFreshRequested = true;
    return;
  }
  scanFreshRequested = false;
  scanStatus = -1;
  WiFi.scanDelete();
  // Async so wifiPortalLoop / captive DNS stay responsive.
  if (WiFi.scanNetworks(/*async=*/true, /*hidden=*/false) != WIFI_SCAN_RUNNING) {
    // Some stacks return 0 immediately; treat as kick-off.
    scanStatus = -1;
  }
}

static void pollScan() {
  if (scanStatus != -1) return;
  int n = WiFi.scanComplete();
  if (n == WIFI_SCAN_RUNNING) return;
  if (n < 0) {
    scanStatus = 0;
    WiFi.scanDelete();
  } else {
    scanStatus = n;
  }
  if (scanFreshRequested) startScan(true);
}

static void sendJson(int code, const String &body) {
  server.sendHeader("Cache-Control", "no-store");
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.send(code, "application/json", body);
}

static void handleNetworks() {
  pollScan();
  bool fresh = server.hasArg("fresh") && server.arg("fresh") == "1";
  if (fresh || scanStatus < 0) startScan(fresh);
  pollScan();

  String body = "{\"scanning\":";
  body += (scanStatus == -1) ? "true" : "false";
  body += ",\"list\":[";
  if (scanStatus > 0) {
    bool first = true;
    for (int i = 0; i < scanStatus && i < 24; i++) {
      String ssid = WiFi.SSID(i);
      if (!ssid.length()) continue;
      if (!first) body += ',';
      first = false;
      body += "{\"s\":\"";
      body += jsonEscape(ssid);
      body += "\",\"r\":";
      body += String(WiFi.RSSI(i));
      body += '}';
    }
  }
  body += "]}";
  sendJson(200, body);
}

static void handleStatus() {
  pollScan();
  String body = "{\"state\":\"";
  body += joinState;
  body += "\",\"ap\":\"";
  body += jsonEscape(apName);
  body += "\",\"ip\":\"";
  if (joinState == "ok" && WiFi.status() == WL_CONNECTED) {
    body += WiFi.localIP().toString();
  } else {
    body += WiFi.softAPIP().toString();
  }
  body += "\",\"ssid\":\"";
  body += jsonEscape(joinSsid);
  body += "\",\"rssi\":";
  if (WiFi.status() == WL_CONNECTED) body += String(WiFi.RSSI());
  else body += "null";
  body += ",\"error\":\"";
  body += jsonEscape(joinError);
  body += "\",\"msg\":\"";
  body += jsonEscape(statusMsg);
  body += "\"}";
  sendJson(200, body);
}

static void beginJoin(const String &ssid, const String &pass) {
  joinSsid = ssid;
  joinError = "";
  joinState = "joining";
  joinStartedMs = millis() ? millis() : 1;
  okSinceMs = 0;
  statusMsg = String(uiText("Connecting to ", "Łączenie z ", "Connexion à ", "Conectando a ")) + ssid + "…";
  // Keep SoftAP up so the phone can poll /status (AP+STA).
  WiFi.mode(WIFI_AP_STA);
  WiFi.disconnect(false, false);
  delay(20);
  WiFi.begin(ssid.c_str(), pass.c_str());
}

static void handleJoin() {
  if (joinState == "joining") {
    sendJson(409, "{\"error\":\"busy\"}");
    return;
  }
  String ssid = server.arg("ssid");
  String manual = server.arg("ssid_manual");
  manual.trim();
  if (manual.length()) ssid = manual;
  ssid.trim();
  String pass = server.arg("pass");
  if (!ssid.length()) {
    sendJson(400, "{\"error\":\"short\"}");
    return;
  }
  // Optional Core override (self-host / staging). Empty → keep build/NVS default.
  String coreHostArg = server.arg("core_host");
  coreHostArg.trim();
  if (coreHostArg.length()) {
    uint16_t corePortArg = (uint16_t)server.arg("core_port").toInt();
    if (!corePortArg) corePortArg = CORE_PORT;
    if (!netSaveCore(coreHostArg.c_str(), corePortArg)) {
      sendJson(400, "{\"error\":\"bad_core\"}");
      return;
    }
  }
  if (!netSaveWifi(ssid.c_str(), pass.c_str())) {
    joinState = "fail";
    joinError = "save_failed";
    statusMsg = uiText("Could not save Wi‑Fi.", "Nie udało się zapisać Wi‑Fi.",
                       "Impossible d'enregistrer le Wi‑Fi.", "No se pudo guardar el Wi‑Fi.");
    sendJson(500, "{\"error\":\"save_failed\"}");
    return;
  }
  beginJoin(ssid, pass);
  sendJson(200, "{\"ok\":true,\"state\":\"joining\"}");
}

static String portalJsStr(const char *en, const char *pl, const char *fr, const char *es) {
  return jsonEscape(String(uiText(en, pl, fr, es)));
}

static void sendPortalPage() {
  String coreHostNow = netCoreHost();
  String corePortNow = String(netCorePort() ? netCorePort() : CORE_PORT);
  String page;
  page.reserve(5600);
  page += F("<!DOCTYPE html><html><head><meta charset=utf-8>"
            "<meta name=viewport content=\"width=device-width,initial-scale=1\">"
            "<title>YapBuddy Wi-Fi</title><style>"
            "body{font-family:system-ui,sans-serif;background:#0b1220;color:#e2e8f0;"
            "margin:0;padding:1.25rem;max-width:28rem}h1{font-size:1.25rem;margin:0 0 .35rem}"
            "p{opacity:.85;line-height:1.4;margin:.4rem 0}label{display:block;margin:.75rem 0 .25rem}"
            "input,select,button{width:100%;box-sizing:border-box;padding:.65rem;"
            "border-radius:.5rem;border:1px solid #334155;background:#111827;color:#fff}"
            "button{margin-top:1rem;background:#14b8a6;border:none;font-weight:600}"
            "button:disabled{opacity:.5}.ok{color:#5eead4}.err{color:#f87171}"
            "ul{list-style:none;padding:0;margin:.5rem 0}li{padding:.55rem .7rem;border:1px solid #1e293b;"
            "border-radius:.45rem;margin:.35rem 0;cursor:pointer}li:hover{border-color:#14b8a6}"
            "details{margin-top:1rem;border:1px solid #1e293b;border-radius:.5rem;padding:.55rem .7rem}"
            "summary{cursor:pointer;opacity:.85}details[open] summary{margin-bottom:.35rem}"
            ".meta{font-size:.8rem;opacity:.65}</style></head><body>");
  page += F("<h1>YapBuddy Wi‑Fi</h1><p>");
  page += uiText("Pick a 2.4 GHz network. Stick keeps SoftAP up until join succeeds.",
                 "Wybierz sieć 2.4 GHz. Stick trzyma SoftAP, aż połączenie się uda.",
                 "Choisis un réseau 2.4 GHz. Le Stick garde le SoftAP jusqu’à la connexion.",
                 "Elige una red 2.4 GHz. El Stick mantiene el SoftAP hasta unirse.");
  page += F("</p><p id=st class=meta>…</p>"
            "<ul id=list></ul>"
            "<form id=f><label>");
  page += uiText("Network", "Sieć", "Réseau", "Red");
  page += F("</label><input id=ssid name=ssid autocomplete=off><label>");
  page += uiText("Password", "Hasło", "Mot de passe", "Contraseña");
  page += F("</label><input id=pass name=pass type=password><details><summary>");
  page += uiText("Server (optional)", "Serwer (opcjonalnie)", "Serveur (optionnel)", "Servidor (opcional)");
  page += F("</summary><p class=meta>");
  page += uiText(
      "Skip this step if you use YapBuddy Cloud. Self-host / staging: set host + port (443 for HTTPS).",
      "Chmura: pomiń, serwer już ustawiony. Self-host / staging: podaj host i port (443 dla HTTPS).",
      "Cloud : ignore, le serveur est déjà réglé. Self-host / staging : host + port (443 pour HTTPS).",
      "Nube: omite, el servidor ya está. Self-host / staging: host + puerto (443 para HTTPS).");
  page += F("</p><label>");
  page += uiText("Host", "Host", "Hôte", "Host");
  page += F("</label><input id=core_host name=core_host autocomplete=off value=\"");
  page += jsonEscape(coreHostNow);
  page += F("\"><label>");
  page += uiText("Port", "Port", "Port", "Puerto");
  page += F("</label><input id=core_port name=core_port inputmode=numeric value=\"");
  page += jsonEscape(corePortNow);
  page += F("\"></details><button id=go type=submit>");
  page += uiText("Save & connect", "Zapisz i połącz", "Enregistrer et connecter", "Guardar y conectar");
  page += F("</button></form><p class=meta>");
  page += uiText("USB flash still uses /setup/flash + Improv.",
                 "Flash przez USB nadal: /setup/flash + Improv.",
                 "Le flash USB reste sur /setup/flash + Improv.",
                 "El flash USB sigue en /setup/flash + Improv.");
  page += F("</p><script>"
            "const T={scanning:\"");
  page += portalJsStr("Scanning…", "Skanowanie…", "Scan…", "Escaneando…");
  page += F("\",empty:\"");
  page += portalJsStr("No networks. Tap to rescan", "Brak sieci. Dotknij, by skanować",
                      "Aucun réseau. Toucher pour rescanner", "Sin redes. Toca para reescanear");
  page += F("\",lost:\"");
  page += portalJsStr("Lost Stick AP. Rejoin Wi‑Fi QR", "Utracono AP Sticka. Wróć do QR Wi‑Fi",
                      "AP Stick perdu. Rejoins le QR Wi‑Fi", "Se perdió el AP. Vuelve al QR Wi‑Fi");
  page += F("\",needSsid:\"");
  page += portalJsStr("Enter an SSID", "Podaj SSID", "Saisis un SSID", "Introduce un SSID");
  page += F("\",joinFail:\"");
  page += portalJsStr("Join failed", "Nie udało się połączyć", "Échec de connexion", "Fallo al unirse");
  page += F("\"};"
            "const $=id=>document.getElementById(id);"
            "let misses=0;"
            "async function nets(fresh){try{const r=await(await fetch('/networks'+(fresh?'?fresh=1':'') )).json();"
            "const ul=$('list');ul.innerHTML='';"
            "if(!r.list||!r.list.length){const li=document.createElement('li');"
            "li.textContent=r.scanning?T.scanning:T.empty;"
            "li.onclick=()=>nets(true);ul.appendChild(li)}"
            "else{r.list.forEach(n=>{const li=document.createElement('li');"
            "li.textContent=n.s+' ('+n.r+'dB)';li.onclick=()=>{$('ssid').value=n.s;$('pass').focus()};"
            "ul.appendChild(li)})}"
            "if(r.scanning)setTimeout(()=>nets(false),1200)}"
            "catch(e){setTimeout(()=>nets(false),2000)}}"
            "async function status(){try{const r=await(await fetch('/status',{cache:'no-store'})).json();misses=0;"
            "const el=$('st');el.className=r.state==='ok'?'ok':r.state==='fail'?'err':'meta';"
            "el.textContent=r.msg||(r.state+' '+(r.ssid||'')+(r.error?(': '+r.error):''));"
            "if(r.state==='joining')$('go').disabled=true;else $('go').disabled=false;"
            "}catch(e){if(++misses>8)$('st').textContent=T.lost}}"
            "$('f').onsubmit=async ev=>{ev.preventDefault();const ssid=$('ssid').value.trim();"
            "if(!ssid){$('st').className='err';$('st').textContent=T.needSsid;return}"
            "$('go').disabled=true;"
            "try{const body=new URLSearchParams({ssid,pass:$('pass').value,"
            "core_host:$('core_host').value.trim(),core_port:$('core_port').value.trim()});"
            "const r=await fetch('/join',{method:'POST',"
            "headers:{'Content-Type':'application/x-www-form-urlencoded'},body});"
            "const j=await r.json().catch(()=>({}));"
            "if(!r.ok){$('st').className='err';$('st').textContent=j.error||('HTTP '+r.status);$('go').disabled=false}"
            "}catch(e){$('st').className='err';$('st').textContent=T.joinFail;$('go').disabled=false}};"
            "nets(true);status();setInterval(status,1000);"
            "</script></body></html>");
  server.sendHeader("Cache-Control", "no-store");
  server.send(200, "text/html", page);
}

static void handleRoot() { sendPortalPage(); }

static void handleCaptive() {
  // iOS / Android captive probes — always serve the form.
  sendPortalPage();
}

bool wifiPortalActive() { return active; }

bool wifiPortalJoinBusy() { return joinState == "joining" || joinState == "ok"; }

String wifiPortalApName() { return apName; }
String wifiPortalApPass() { return apPass; }
String wifiPortalWifiQr() { return wifiQr; }
String wifiPortalApIp() {
  if (!active) return String();
  return WiFi.softAPIP().toString();
}

void wifiPortalStop() {
  if (!active) return;
  server.stop();
  dns.stop();
  WiFi.softAPdisconnect(true);
  active = false;
  apName = "";
  apPass = "";
  wifiQr = "";
  statusMsg = "";
  joinSsid = "";
  joinError = "";
  joinState = "idle";
  joinStartedMs = 0;
  okSinceMs = 0;
  scanStatus = -2;
  LOG("[portal] stopped\n");
}

void wifiPortalStart() {
  if (active) return;
  WiFi.disconnect(false, false);
  delay(30);
  WiFi.mode(WIFI_AP_STA);

  // Same packing as pre-B1 SoftAP names (YapBuddy-%04X from efuse low word).
  uint64_t mac = ESP.getEfuseMac();
  char suffix[5];
  char pass[WIFI_PORTAL_PASS_LEN + 1];
  wifiPortalDeriveApSuffix(mac, suffix);
  wifiPortalDerivePass(mac, pass);

  char name[24];
  snprintf(name, sizeof(name), "YapBuddy-%s", suffix);
  apName = name;
  apPass = pass;
  char qr[96];
  if (wifiPortalBuildWifiQr(apName.c_str(), apPass.c_str(), qr, sizeof(qr))) wifiQr = qr;
  else wifiQr = "";

  statusMsg = "";
  joinState = "idle";
  joinError = "";
  joinSsid = "";
  joinStartedMs = 0;
  okSinceMs = 0;
  scanStatus = -2;

  // channel 1, max 4 clients, hidden=false, auth WPA2
  bool ok = WiFi.softAP(apName.c_str(), apPass.c_str(), 1, 0, 4);
  if (!ok) {
    LOG("[portal] softAP failed\n");
    apName = "";
    apPass = "";
    wifiQr = "";
    WiFi.mode(WIFI_STA);
    return;
  }
  IPAddress ip = WiFi.softAPIP();
  dns.start(53, "*", ip);

  server.on("/", HTTP_GET, handleRoot);
  server.on("/networks", HTTP_GET, handleNetworks);
  server.on("/status", HTTP_GET, handleStatus);
  server.on("/join", HTTP_POST, handleJoin);
  server.on("/save", HTTP_POST, handleJoin); // alias for older form posts
  server.on("/generate_204", HTTP_GET, handleCaptive);
  server.on("/gen_204", HTTP_GET, handleCaptive);
  server.on("/hotspot-detect.html", HTTP_GET, handleCaptive);
  server.on("/library/test/success.html", HTTP_GET, handleCaptive);
  server.on("/ncsi.txt", HTTP_GET, handleCaptive);
  server.onNotFound(handleCaptive);
  server.begin();

  startScan(true);
  active = true;
  LOG("[portal] AP %s ip=%s\n", apName.c_str(), ip.toString().c_str());
}

void wifiPortalLoop() {
  if (!active) return;
  dns.processNextRequest();
  server.handleClient();
  pollScan();

  if (joinState == "joining") {
    wl_status_t st = WiFi.status();
    if (st == WL_CONNECTED) {
      joinState = "ok";
      joinError = "";
      statusMsg = String(uiText("Connected to ", "Połączono z ", "Connecté à ", "Conectado a ")) + joinSsid;
      okSinceMs = millis() ? millis() : 1;
      LOG("[portal] joined %s ip=%s\n", joinSsid.c_str(), WiFi.localIP().toString().c_str());
    } else if (joinStartedMs && millis() - joinStartedMs > 25000) {
      joinState = "fail";
      joinError = "timeout";
      statusMsg = uiText("Could not join. Check password.", "Nie udało się. Sprawdź hasło.",
                         "Échec. Vérifie le mot de passe.", "No se pudo unir. Revisa la clave.");
      WiFi.disconnect(false, false);
    } else if (st == WL_CONNECT_FAILED || st == WL_NO_SSID_AVAIL) {
      joinState = "fail";
      joinError = (st == WL_NO_SSID_AVAIL) ? "no_ssid" : "bad_auth";
      statusMsg = uiText("Join failed. Check SSID/password.", "Błąd łączenia. Sprawdź SSID/hasło.",
                         "Échec. Vérifie SSID/mot de passe.", "Fallo. Revisa SSID/clave.");
      WiFi.disconnect(false, false);
    }
  }

  // Give the phone a moment to see /status ok, then tear down AP and open Core WS.
  if (joinState == "ok" && okSinceMs && millis() - okSinceMs > 1800) {
    wifiPortalStop();
    netConnectWifi();
    if (netWifiOk()) netReconnectWs();
  }
}
