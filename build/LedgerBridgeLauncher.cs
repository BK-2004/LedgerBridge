using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;

namespace LedgerBridgeLauncher
{
    internal sealed class PortableState
    {
        public string dataDir = "";
        public bool retainRawPayloads = false;
        public int rawRetentionDays = 7;
        public int concurrency = 1;
        public int defaultTimeoutMs = 120000;
        public bool redactDiagnostics = true;
        public bool enableSimulatorFallback = false;
        public List<EndpointItem> endpoints = new List<EndpointItem>();
        public List<DiscoveredCompanyItem> discoveredCompanies = new List<DiscoveredCompanyItem>();
        public List<ExportRecord> exports = new List<ExportRecord>();
        public List<AuditLogRecord> auditLogs = new List<AuditLogRecord>();
    }

    internal sealed class AuditLogRecord
    {
        public string timestamp = "";
        public string level = "info";
        public string category = "app";
        public string message = "";
        public Dictionary<string, object> meta = null;
    }

    internal sealed class EndpointItem
    {
        public string id = "";
        public string name = "";
        public string host = "127.0.0.1";
        public int port = 2004;
        public int bridgePort = 0;
        public bool enabled = true;
        public bool isDefault = false;
        public string lastCheckedAt = null;
        public string lastStatus = null;
        public long? lastLatencyMs = null;
        public string lastError = null;
    }

    internal sealed class DiscoveredCompanyItem
    {
        public string id = "";
        public string endpointId = "";
        public string endpointLabel = "";
        public string name = "";
        public string guid = null;
        public string companyNumber = null;
        public string gstin = "";
        public string state = "";
        public string fyStart = "2025-04-01";
        public string fyEnd = "2026-03-31";
        public string lastSyncedAt = "";
    }

    internal sealed class ExportRecord
    {
        public string id = "";
        public string job_id = null;
        public string company_name = "";
        public string period_from = "";
        public string period_to = "";
        public string format = "xlsx";
        public string scope_label = "";
        public int row_count = 0;
        public string status = "completed";
        public string file_path = null;
        public string manifest_json = null;
        public string created_at = "";
    }

    internal static class Program
    {
        private static readonly object StateLock = new object();
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = 32 * 1024 * 1024 };
        private static Dictionary<string, byte[]> StaticAssets = new Dictionary<string, byte[]>(StringComparer.OrdinalIgnoreCase);
        private static PortableState AppState = new PortableState();
        private static string ExeDir = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        private static string RootDataDir = "";
        private static string StateFilePath = "";
        private static string LogsDir = "";
        private static string ExportsDir = "";
        private static string BackupsDir = "";
        private static bool IsPortableMode = true;
        private static bool AppDirWritable = true;
        private static HttpListener Listener;
        private static string BaseUrl = "";

        private const string LIST_COMPANIES_XML =
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n" +
            "<ENVELOPE>\n" +
            "  <HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>LoadedCompanies</ID></HEADER>\n" +
            "  <BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES>\n" +
            "  <TDL><TDLMESSAGE><COLLECTION NAME=\"LoadedCompanies\"><TYPE>Company</TYPE><FETCH>NAME, GUID, COMPANYNUMBER, STARTINGFROM, BOOKSFROM, ENDINGAT, LASTVOUCHERDATE, STATENAME, COMPANYGSTIN, VATTINNUMBER</FETCH></COLLECTION></TDLMESSAGE></TDL>\n" +
            "  </DESC></BODY>\n" +
            "</ENVELOPE>";

        [STAThread]
        private static void Main(string[] args)
        {
            try
            {
                RunApp(args);
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "LedgerBridge failed to start:\n\n" + ex.Message,
                    "LedgerBridge Error",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error
                );
            }
        }

        private static void RunApp(string[] args)
        {
            ServicePointManager.Expect100Continue = false;
            LoadEmbeddedAssets();
            InitStorage();

            int port = 0;
            string envPort = Environment.GetEnvironmentVariable("LB_PORT");
            if (!string.IsNullOrEmpty(envPort)) int.TryParse(envPort, out port);
            if (port <= 0) port = GetFreeTcpPort();

            BaseUrl = "http://127.0.0.1:" + port + "/";
            Listener = new HttpListener();
            Listener.Prefixes.Add(BaseUrl);
            Listener.Start();

            ThreadPool.QueueUserWorkItem(_ => AcceptLoop());

            bool headless = string.Equals(Environment.GetEnvironmentVariable("LB_NO_BROWSER"), "1", StringComparison.OrdinalIgnoreCase);
            foreach (string a in args)
            {
                if (string.Equals(a, "--headless", StringComparison.OrdinalIgnoreCase)) headless = true;
            }

            if (headless)
            {
                ManualResetEvent quit = new ManualResetEvent(false);
                Console.CancelKeyPress += (s, e) => { e.Cancel = true; quit.Set(); };
                quit.WaitOne();
                try { Listener.Stop(); } catch { }
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            NotifyIcon tray = new NotifyIcon();
            try
            {
                tray.Icon = Icon.ExtractAssociatedIcon(Assembly.GetExecutingAssembly().Location) ?? SystemIcons.Application;
            }
            catch
            {
                tray.Icon = SystemIcons.Application;
            }
            tray.Text = "LedgerBridge (" + BaseUrl.TrimEnd('/') + ")";
            tray.Visible = true;

            Action shutdownApp = () =>
            {
                try { tray.Visible = false; tray.Dispose(); } catch { }
                try { Listener.Stop(); } catch { }
                Application.Exit();
            };

            ContextMenuStrip menu = new ContextMenuStrip();
            menu.Items.Add("Open LedgerBridge", null, (s, e) => LaunchUiWindow());
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Exit LedgerBridge", null, (s, e) => shutdownApp());
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += (s, e) => LaunchUiWindow();

            LaunchUiWindow(exitOnClose: true, onWindowClosed: shutdownApp);

            Application.Run();
        }

        private static void LaunchUiWindow(bool exitOnClose = false, Action onWindowClosed = null)
        {
            string browserPath = FindChromiumAppBrowser();
            if (!string.IsNullOrEmpty(browserPath))
            {
                string profileDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "LedgerBridge",
                    "browser-profile"
                );
                try { Directory.CreateDirectory(profileDir); } catch { }
                try
                {
                    DateTime startedAt = DateTime.UtcNow;
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = browserPath,
                        Arguments = "--app=" + BaseUrl + " --user-data-dir=\"" + profileDir + "\" --no-first-run --no-default-browser-check --disable-background-mode",
                        UseShellExecute = false
                    };
                    Process proc = Process.Start(psi);
                    if (proc != null && exitOnClose && onWindowClosed != null)
                    {
                        proc.EnableRaisingEvents = true;
                        proc.Exited += (s, e) =>
                        {
                            if ((DateTime.UtcNow - startedAt).TotalSeconds >= 2.0)
                            {
                                onWindowClosed();
                            }
                        };
                        if (proc.HasExited && (DateTime.UtcNow - startedAt).TotalSeconds >= 2.0)
                        {
                            onWindowClosed();
                        }
                    }
                    return;
                }
                catch { }
            }

            try
            {
                Process.Start(new ProcessStartInfo { FileName = BaseUrl, UseShellExecute = true });
            }
            catch { }
        }

        private static string FindChromiumAppBrowser()
        {
            string[] candidates = new string[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe")
            };
            foreach (string c in candidates)
            {
                if (!string.IsNullOrEmpty(c) && File.Exists(c)) return c;
            }
            return null;
        }

        private static int GetFreeTcpPort()
        {
            TcpListener tl = new TcpListener(IPAddress.Loopback, 0);
            tl.Start();
            int port = ((IPEndPoint)tl.LocalEndpoint).Port;
            tl.Stop();
            return port;
        }

        private static void LoadEmbeddedAssets()
        {
            Assembly asm = Assembly.GetExecutingAssembly();
            using (Stream stream = asm.GetManifestResourceStream("dist.zip"))
            {
                if (stream == null) return;
                using (ZipArchive zip = new ZipArchive(stream, ZipArchiveMode.Read))
                {
                    foreach (ZipArchiveEntry entry in zip.Entries)
                    {
                        if (string.IsNullOrEmpty(entry.Name)) continue;
                        string key = "/" + entry.FullName.Replace('\\', '/').TrimStart('/');
                        using (Stream es = entry.Open())
                        using (MemoryStream ms = new MemoryStream())
                        {
                            es.CopyTo(ms);
                            StaticAssets[key] = ms.ToArray();
                        }
                    }
                }
            }
        }

        private static void InitStorage()
        {
            string portableData = Path.Combine(ExeDir, "data");
            try
            {
                Directory.CreateDirectory(portableData);
                string probe = Path.Combine(portableData, ".write_test");
                File.WriteAllText(probe, "ok");
                File.Delete(probe);
                RootDataDir = portableData;
                IsPortableMode = true;
                AppDirWritable = true;
            }
            catch
            {
                AppDirWritable = false;
                IsPortableMode = false;
                RootDataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "LedgerBridge", "data");
                Directory.CreateDirectory(RootDataDir);
            }

            LogsDir = Path.Combine(RootDataDir, "logs");
            ExportsDir = Path.Combine(RootDataDir, "exports");
            BackupsDir = Path.Combine(RootDataDir, "backups");
            Directory.CreateDirectory(LogsDir);
            Directory.CreateDirectory(ExportsDir);
            Directory.CreateDirectory(BackupsDir);
            StateFilePath = Path.Combine(RootDataDir, "ledgerbridge-state.json");

            if (File.Exists(StateFilePath))
            {
                try
                {
                    string jsonText = File.ReadAllText(StateFilePath, Encoding.UTF8);
                    PortableState loaded = Json.Deserialize<PortableState>(jsonText);
                    if (loaded != null) AppState = loaded;
                }
                catch { }
            }

            AppState.dataDir = RootDataDir;
            if (AppState.endpoints == null) AppState.endpoints = new List<EndpointItem>();
            if (AppState.discoveredCompanies == null) AppState.discoveredCompanies = new List<DiscoveredCompanyItem>();
            if (AppState.exports == null) AppState.exports = new List<ExportRecord>();

            if (AppState.endpoints.Count == 0)
            {
                AppState.endpoints.Add(new EndpointItem
                {
                    id = "default-2004",
                    name = "Local Tally (2004)",
                    host = "127.0.0.1",
                    port = 2004,
                    enabled = true,
                    isDefault = true
                });
                SaveState();
            }
        }

        private static void SaveState()
        {
            lock (StateLock)
            {
                try
                {
                    File.WriteAllText(StateFilePath, Json.Serialize(AppState), Encoding.UTF8);
                }
                catch { }
            }
        }

        private static void AcceptLoop()
        {
            while (Listener != null && Listener.IsListening)
            {
                try
                {
                    HttpListenerContext ctx = Listener.GetContext();
                    Task.Run(() => HandleRequest(ctx));
                }
                catch
                {
                    break;
                }
            }
        }

        private static void HandleRequest(HttpListenerContext ctx)
        {
            HttpListenerRequest req = ctx.Request;
            HttpListenerResponse res = ctx.Response;
            try
            {
                res.Headers.Add("Access-Control-Allow-Origin", "*");
                string path = req.Url.AbsolutePath ?? "/";
                string method = req.HttpMethod.ToUpperInvariant();

                if (method == "OPTIONS")
                {
                    res.StatusCode = 204;
                    res.Close();
                    return;
                }

                if (path == "/api/app/bootstrap" && method == "GET")
                {
                    SendJson(res, 200, BuildBootstrapPayload());
                    return;
                }

                if (path == "/api/app/settings" && method == "POST")
                {
                    string body = ReadBodyText(req);
                    Dictionary<string, object> patch = Json.Deserialize<Dictionary<string, object>>(body) ?? new Dictionary<string, object>();
                    lock (StateLock)
                    {
                        if (patch.ContainsKey("retainRawPayloads")) AppState.retainRawPayloads = Convert.ToBoolean(patch["retainRawPayloads"]);
                        if (patch.ContainsKey("rawRetentionDays")) AppState.rawRetentionDays = Math.Max(1, Convert.ToInt32(patch["rawRetentionDays"]));
                        if (patch.ContainsKey("concurrency")) AppState.concurrency = Math.Max(1, Convert.ToInt32(patch["concurrency"]));
                        if (patch.ContainsKey("defaultTimeoutMs")) AppState.defaultTimeoutMs = Math.Max(5000, Convert.ToInt32(patch["defaultTimeoutMs"]));
                        if (patch.ContainsKey("redactDiagnostics")) AppState.redactDiagnostics = Convert.ToBoolean(patch["redactDiagnostics"]);
                        if (patch.ContainsKey("enableSimulatorFallback")) AppState.enableSimulatorFallback = Convert.ToBoolean(patch["enableSimulatorFallback"]);
                    }
                    SaveState();
                    Dictionary<string, object> boot = BuildBootstrapPayload();
                    SendJson(res, 200, new { settings = boot["settings"], paths = boot["paths"], storage = boot["storage"] });
                    return;
                }

                if (path == "/api/app/cache/clear" && method == "POST")
                {
                    lock (StateLock)
                    {
                        AppState.discoveredCompanies.Clear();
                    }
                    SaveState();
                    Dictionary<string, object> boot = BuildBootstrapPayload();
                    SendJson(res, 200, new { clearedLedgers = 0, clearedVouchers = 0, cacheCounts = boot["cacheCounts"], storage = boot["storage"] });
                    return;
                }

                if (path == "/api/app/diagnostics" && method == "GET")
                {
                    SendJson(res, 200, new
                    {
                        appName = "LedgerBridge Desktop",
                        runtime = ".NET " + Environment.Version.ToString(),
                        portableMode = IsPortableMode,
                        rootDir = RootDataDir,
                        endpointsCount = AppState.endpoints.Count,
                        exportsCount = AppState.exports.Count,
                        auditLogsCount = AppState.auditLogs.Count
                    });
                    return;
                }

                if (path == "/api/app/audit-logs")
                {
                    if (method == "GET")
                    {
                        string lvl = (req.QueryString["level"] ?? "all").ToLowerInvariant();
                        string q = (req.QueryString["q"] ?? "").Trim().ToLowerInvariant();
                        int limit = 250;
                        int parsedLimit;
                        if (int.TryParse(req.QueryString["limit"], out parsedLimit) && parsedLimit > 0) limit = Math.Min(500, parsedLimit);
                        List<AuditLogRecord> filtered = new List<AuditLogRecord>();
                        lock (StateLock)
                        {
                            foreach (AuditLogRecord item in AppState.auditLogs)
                            {
                                if (lvl != "all" && !string.Equals(item.level, lvl, StringComparison.OrdinalIgnoreCase)) continue;
                                if (!string.IsNullOrEmpty(q))
                                {
                                    bool match = (item.message != null && item.message.ToLowerInvariant().Contains(q)) ||
                                                 (item.category != null && item.category.ToLowerInvariant().Contains(q));
                                    if (!match) continue;
                                }
                                filtered.Add(item);
                                if (filtered.Count >= limit) break;
                            }
                        }
                        SendJson(res, 200, new { entries = filtered, totalCount = filtered.Count, logFile = StateFilePath });
                        return;
                    }
                    if (method == "POST")
                    {
                        string body = ReadBodyText(req);
                        Dictionary<string, object> payload = Json.Deserialize<Dictionary<string, object>>(body) ?? new Dictionary<string, object>();
                        string msg = GetStr(payload, "message");
                        if (!string.IsNullOrWhiteSpace(msg))
                        {
                            string lvl = GetStr(payload, "level", "info");
                            string cat = GetStr(payload, "category", "ui");
                            Dictionary<string, object> metaObj = payload.ContainsKey("meta") ? payload["meta"] as Dictionary<string, object> : null;
                            lock (StateLock)
                            {
                                AppState.auditLogs.Insert(0, new AuditLogRecord
                                {
                                    timestamp = DateTime.UtcNow.ToString("o"),
                                    level = lvl,
                                    category = cat,
                                    message = msg,
                                    meta = metaObj
                                });
                                if (AppState.auditLogs.Count > 500) AppState.auditLogs.RemoveRange(500, AppState.auditLogs.Count - 500);
                            }
                            SaveState();
                        }
                        SendJson(res, 200, new { ok = true });
                        return;
                    }
                }

                if (path == "/api/app/exports")
                {
                    if (method == "GET")
                    {
                        lock (StateLock) { SendJson(res, 200, new { exports = AppState.exports }); }
                        return;
                    }
                    if (method == "POST")
                    {
                        string body = ReadBodyText(req);
                        Dictionary<string, object> payload = Json.Deserialize<Dictionary<string, object>>(body) ?? new Dictionary<string, object>();
                        lock (StateLock)
                        {
                            AppState.exports.Insert(0, new ExportRecord
                            {
                                id = Guid.NewGuid().ToString("N").Substring(0, 12),
                                company_name = GetStr(payload, "companyName"),
                                period_from = GetStr(payload, "periodFrom"),
                                period_to = GetStr(payload, "periodTo"),
                                format = GetStr(payload, "format", "xlsx"),
                                scope_label = GetStr(payload, "scopeLabel"),
                                row_count = payload.ContainsKey("rowCount") ? Convert.ToInt32(payload["rowCount"]) : 0,
                                status = GetStr(payload, "status", "completed"),
                                created_at = DateTime.UtcNow.ToString("o")
                            });
                            if (AppState.exports.Count > 250) AppState.exports.RemoveRange(250, AppState.exports.Count - 250);
                        }
                        SaveState();
                        lock (StateLock) { SendJson(res, 200, new { exports = AppState.exports }); }
                        return;
                    }
                }

                if (path.StartsWith("/api/app/jobs/") && path.EndsWith("/cancel") && method == "POST")
                {
                    SendJson(res, 200, new { ok = true });
                    return;
                }

                if (path == "/api/endpoints" && method == "POST")
                {
                    string body = ReadBodyText(req);
                    Dictionary<string, object> p = Json.Deserialize<Dictionary<string, object>>(body) ?? new Dictionary<string, object>();
                    string host = GetStr(p, "host", "127.0.0.1").Trim();
                    int port = p.ContainsKey("port") ? Convert.ToInt32(p["port"]) : 2004;
                    if (!IsAllowedLocalHost(host))
                    {
                        SendJson(res, 400, new { error = "Only loopback or private local-network Tally hosts are permitted." });
                        return;
                    }
                    lock (StateLock)
                    {
                        string id = GetStr(p, "id", "");
                        EndpointItem existing = string.IsNullOrEmpty(id) ? null : AppState.endpoints.Find(e => e.id == id);
                        if (existing == null) existing = AppState.endpoints.Find(e => string.Equals(e.host, host, StringComparison.OrdinalIgnoreCase) && e.port == port);
                        bool makeDefault = p.ContainsKey("isDefault") && Convert.ToBoolean(p["isDefault"]);
                        if (makeDefault) { foreach (EndpointItem e in AppState.endpoints) e.isDefault = false; }
                        if (existing != null)
                        {
                            existing.name = GetStr(p, "name", existing.name);
                            existing.host = host;
                            existing.port = port;
                            if (p.ContainsKey("isDefault")) existing.isDefault = makeDefault;
                        }
                        else
                        {
                            AppState.endpoints.Add(new EndpointItem
                            {
                                id = string.IsNullOrEmpty(id) ? Guid.NewGuid().ToString("N").Substring(0, 10) : id,
                                name = GetStr(p, "name", "Tally (" + host + ":" + port + ")"),
                                host = host,
                                port = port,
                                enabled = true,
                                isDefault = makeDefault
                            });
                        }
                    }
                    SaveState();
                    lock (StateLock) { SendJson(res, 200, new { endpoints = AppState.endpoints }); }
                    return;
                }

                if (path.StartsWith("/api/endpoints/"))
                {
                    string rest = path.Substring("/api/endpoints/".Length);
                    if (method == "DELETE" && !rest.Contains("/"))
                    {
                        string delId = Uri.UnescapeDataString(rest);
                        lock (StateLock) { AppState.endpoints.RemoveAll(e => e.id == delId); }
                        SaveState();
                        lock (StateLock) { SendJson(res, 200, new { endpoints = AppState.endpoints }); }
                        return;
                    }
                    if (method == "POST" && rest.EndsWith("/test"))
                    {
                        string testId = Uri.UnescapeDataString(rest.Substring(0, rest.Length - "/test".Length));
                        EndpointItem ep;
                        lock (StateLock) { ep = AppState.endpoints.Find(e => e.id == testId); }
                        if (ep == null) { SendJson(res, 404, new { error = "Endpoint not found" }); return; }
                        var probe = ProbeTallyEndpoint(ep);
                        SaveState();
                        lock (StateLock)
                        {
                            SendJson(res, 200, new
                            {
                                reachable = probe.Reachable,
                                latencyMs = probe.LatencyMs,
                                error = probe.Error,
                                endpoint = ep,
                                endpoints = AppState.endpoints,
                                discoveredCompanies = AppState.discoveredCompanies
                            });
                        }
                        return;
                    }
                    if (method == "POST" && rest.EndsWith("/verify-company"))
                    {
                        string epId = Uri.UnescapeDataString(rest.Substring(0, rest.Length - "/verify-company".Length));
                        string body = ReadBodyText(req);
                        Dictionary<string, object> p = Json.Deserialize<Dictionary<string, object>>(body) ?? new Dictionary<string, object>();
                        string targetName = GetStr(p, "companyName");
                        EndpointItem ep;
                        lock (StateLock) { ep = AppState.endpoints.Find(e => e.id == epId); }
                        if (ep == null) { SendJson(res, 200, new { reachable = false, companyOpen = false, activeCompanyDrift = false, error = "Endpoint not found" }); return; }
                        var probe = ProbeTallyEndpoint(ep);
                        bool hasCompany = probe.Companies.Exists(c => string.Equals(c.name, targetName, StringComparison.OrdinalIgnoreCase));
                        SendJson(res, 200, new
                        {
                            reachable = probe.Reachable,
                            companyOpen = hasCompany,
                            activeCompanyDrift = probe.Reachable && !hasCompany && probe.Companies.Count > 0,
                            error = probe.Error
                        });
                        return;
                    }
                }

                if (path == "/api/tally/discover" && method == "POST")
                {
                    string body = ReadBodyText(req);
                    Dictionary<string, object> p = Json.Deserialize<Dictionary<string, object>>(body) ?? new Dictionary<string, object>();
                    bool scanLan = p.ContainsKey("scanLan") && Convert.ToBoolean(p["scanLan"]);

                    Dictionary<string, EndpointItem> candidateMap = new Dictionary<string, EndpointItem>(StringComparer.OrdinalIgnoreCase);
                    lock (StateLock)
                    {
                        foreach (EndpointItem ep in AppState.endpoints)
                        {
                            if (!ep.enabled || !IsAllowedLocalHost(ep.host)) continue;
                            candidateMap[ep.host + ":" + ep.port] = ep;
                        }
                    }

                    // 1. Live Tally process listening ports (any custom port)
                    foreach (var liveEp in DiscoverLocalTallyProcessPorts())
                    {
                        string key = liveEp.host + ":" + liveEp.port;
                        if (!candidateMap.ContainsKey(key)) candidateMap[key] = liveEp;
                    }

                    // 2. Local IPv4s + standard Tally ports
                    List<string> localIps = GetLocalLanIpv4s();
                    List<string> baseHosts = new List<string> { "127.0.0.1" };
                    foreach (string lip in localIps) { if (!baseHosts.Contains(lip)) baseHosts.Add(lip); }
                    int[] commonPorts = new int[] { 2004, 9000, 9001, 9002, 9003, 9005, 9999, 10000, 2005, 8000 };

                    foreach (string h in baseHosts)
                    {
                        if (!IsAllowedLocalHost(h)) continue;
                        foreach (int pt in commonPorts)
                        {
                            string key = h + ":" + pt;
                            if (!candidateMap.ContainsKey(key))
                            {
                                candidateMap[key] = new EndpointItem { id = key, name = "Tally (" + key + ")", host = h, port = pt };
                            }
                        }
                    }

                    // 3. Optional /24 LAN subnet sweep
                    if (scanLan)
                    {
                        HashSet<string> prefixes = new HashSet<string>();
                        foreach (string ip in localIps)
                        {
                            string[] seg = ip.Split('.');
                            if (seg.Length == 4 && prefixes.Count < 2) prefixes.Add(seg[0] + "." + seg[1] + "." + seg[2]);
                        }
                        int[] lanPorts = new int[] { 2004, 9000, 9001, 9002, 9999, 10000 };
                        foreach (string pref in prefixes)
                        {
                            for (int oct = 1; oct <= 254; oct++)
                            {
                                string h = pref + "." + oct;
                                foreach (int pt in lanPorts)
                                {
                                    string key = h + ":" + pt;
                                    if (!candidateMap.ContainsKey(key))
                                    {
                                        candidateMap[key] = new EndpointItem { id = key, name = "LAN Tally (" + key + ")", host = h, port = pt };
                                    }
                                }
                            }
                        }
                    }

                    int scanned = candidateMap.Count;
                    var rawHits = new List<Tuple<EndpointItem, ProbeOutcome>>();
                    object hitLock = new object();
                    Parallel.ForEach(candidateMap.Values, new ParallelOptions { MaxDegreeOfParallelism = 48 }, cand =>
                    {
                        if (!QuickTcpOpen(cand.host, cand.port, 220)) return;
                        var probe = ProbeTallyEndpoint(cand, upsertEndpoint: false);
                        if (probe.Reachable)
                        {
                            lock (hitLock) { rawHits.Add(Tuple.Create(cand, probe)); }
                        }
                    });

                    rawHits.Sort((a, b) =>
                    {
                        int aLoop = a.Item1.host == "127.0.0.1" ? 0 : 1;
                        int bLoop = b.Item1.host == "127.0.0.1" ? 0 : 1;
                        if (aLoop != bLoop) return aLoop.CompareTo(bLoop);
                        return a.Item2.LatencyMs.CompareTo(b.Item2.LatencyMs);
                    });

                    HashSet<string> localIpSet = new HashSet<string>(localIps, StringComparer.OrdinalIgnoreCase);
                    localIpSet.Add("127.0.0.1");
                    localIpSet.Add("localhost");
                    HashSet<int> seenLocalPorts = new HashSet<int>();
                    HashSet<string> seenDataSigs = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    List<object> servers = new List<object>();

                    foreach (var hit in rawHits)
                    {
                        EndpointItem cand = hit.Item1;
                        bool isLocalAlias = localIpSet.Contains(cand.host);
                        if (isLocalAlias && seenLocalPorts.Contains(cand.port)) continue;

                        List<string> sigParts = new List<string>();
                        foreach (var comp in hit.Item2.Companies)
                        {
                            string token = !string.IsNullOrEmpty(comp.guid) ? comp.guid
                                : (!string.IsNullOrEmpty(comp.companyNumber) ? comp.companyNumber : comp.name);
                            if (!string.IsNullOrWhiteSpace(token)) sigParts.Add(token.Trim().ToLowerInvariant());
                        }
                        sigParts.Sort(StringComparer.Ordinal);
                        string sig = string.Join("||", sigParts);
                        if (!string.IsNullOrEmpty(sig) && seenDataSigs.Contains(sig)) continue;

                        if (isLocalAlias) seenLocalPorts.Add(cand.port);
                        if (!string.IsNullOrEmpty(sig)) seenDataSigs.Add(sig);

                        var finalProbe = ProbeTallyEndpoint(cand, upsertEndpoint: true);
                        servers.Add(new
                        {
                            endpointId = finalProbe.EndpointId,
                            label = finalProbe.Label,
                            host = cand.host,
                            port = cand.port,
                            latencyMs = finalProbe.LatencyMs,
                            companies = finalProbe.Companies
                        });
                    }

                    SaveState();
                    lock (StateLock)
                    {
                        SendJson(res, 200, new
                        {
                            scannedCount = scanned,
                            servers = servers,
                            endpoints = AppState.endpoints,
                            discoveredCompanies = AppState.discoveredCompanies
                        });
                    }
                    return;
                }

                if (path == "/api/tally-proxy/health" && method == "GET")
                {
                    string host = req.QueryString["host"] ?? "127.0.0.1";
                    int tallyPort = ParsePort(req.QueryString["tallyPort"], 2004);
                    if (!IsAllowedLocalHost(host))
                    {
                        SendJson(res, 400, new { ok = false, message = "Host not allowed." });
                        return;
                    }
                    try
                    {
                        string xml = ForwardXmlToTally(host, tallyPort, LIST_COMPANIES_XML, 12000);
                        List<TallyCompDto> comps = ParseCompaniesFromXml(xml);
                        SendJson(res, 200, new
                        {
                            ok = true,
                            bridgeReachable = true,
                            tallyReachable = true,
                            companyCount = comps.Count,
                            message = "Found Tally on " + host + ":" + tallyPort + " (" + comps.Count + " open company)."
                        });
                    }
                    catch (Exception ex)
                    {
                        SendJson(res, 200, new
                        {
                            ok = false,
                            bridgeReachable = true,
                            tallyReachable = false,
                            companyCount = 0,
                            message = "Cannot reach Tally on " + host + ":" + tallyPort + ": " + ex.Message
                        });
                    }
                    return;
                }

                if (path == "/api/tally-proxy" && method == "POST")
                {
                    string host = req.QueryString["host"] ?? "127.0.0.1";
                    int tallyPort = ParsePort(req.QueryString["tallyPort"], 2004);
                    int timeoutMs = ParseTimeout(req.QueryString["timeoutMs"], AppState.defaultTimeoutMs);
                    if (!IsAllowedLocalHost(host))
                    {
                        SendText(res, 400, "application/xml; charset=utf-8", "<RESPONSE><STATUS>0</STATUS><ERROR>Host not allowed</ERROR></RESPONSE>");
                        return;
                    }
                    string reqXml = ReadBodyText(req);
                    try
                    {
                        string respXml = ForwardXmlToTally(host, tallyPort, reqXml, timeoutMs);
                        SendText(res, 200, "application/xml; charset=utf-8", respXml);
                    }
                    catch (Exception ex)
                    {
                        SendText(res, 502, "application/xml; charset=utf-8", "<RESPONSE><STATUS>0</STATUS><ERROR>Cannot reach Tally on " + host + ":" + tallyPort + ": " + ex.Message + "</ERROR></RESPONSE>");
                    }
                    return;
                }

                // Serve static assets from embedded dist.zip
                string assetKey = path == "/" ? "/index.html" : path;
                byte[] bytes;
                if (!StaticAssets.TryGetValue(assetKey, out bytes))
                {
                    StaticAssets.TryGetValue("/index.html", out bytes);
                    assetKey = "/index.html";
                }
                if (bytes == null)
                {
                    SendText(res, 404, "text/plain", "Not Found");
                    return;
                }
                res.StatusCode = 200;
                res.ContentType = GetMimeType(assetKey);
                res.ContentLength64 = bytes.Length;
                res.OutputStream.Write(bytes, 0, bytes.Length);
                res.Close();
            }
            catch (Exception ex)
            {
                try { SendJson(res, 500, new { error = ex.Message }); } catch { }
            }
        }

        private sealed class ProbeOutcome
        {
            public bool Reachable;
            public long LatencyMs;
            public string Error;
            public string EndpointId;
            public string Label;
            public List<TallyCompDto> Companies = new List<TallyCompDto>();
        }

        private sealed class TallyCompDto
        {
            public string id = "";
            public string name = "";
            public string guid = "";
            public string companyNumber = "";
            public string gstinOrTin = "";
            public string state = "";
            public string financialYearStart = "2025-04-01";
            public string financialYearEnd = "2026-03-31";
            public string booksFrom = "2025-04-01";
            public string lastVoucherDate = "";
            public string currencySymbol = "₹";
        }

        private static ProbeOutcome ProbeTallyEndpoint(EndpointItem ep, bool upsertEndpoint = false)
        {
            Stopwatch sw = Stopwatch.StartNew();
            ProbeOutcome outcome = new ProbeOutcome { EndpointId = ep.id, Label = ep.name };
            try
            {
                string xml = ForwardXmlToTally(ep.host, ep.port, LIST_COMPANIES_XML, 8000);
                sw.Stop();
                outcome.Reachable = true;
                outcome.LatencyMs = Math.Max(1, sw.ElapsedMilliseconds);
                outcome.Companies = ParseCompaniesFromXml(xml);

                lock (StateLock)
                {
                    EndpointItem target = AppState.endpoints.Find(e =>
                        (upsertEndpoint && string.Equals(e.host, ep.host, StringComparison.OrdinalIgnoreCase) && e.port == ep.port) ||
                        e.id == ep.id);

                    if (target == null && upsertEndpoint)
                    {
                        target = new EndpointItem
                        {
                            id = Guid.NewGuid().ToString("N").Substring(0, 10),
                            name = "Tally (" + ep.host + ":" + ep.port + ")",
                            host = ep.host,
                            port = ep.port,
                            enabled = true
                        };
                        AppState.endpoints.Add(target);
                    }

                    if (target != null)
                    {
                        outcome.EndpointId = target.id;
                        outcome.Label = target.name;
                        target.lastCheckedAt = DateTime.UtcNow.ToString("o");
                        target.lastStatus = "reachable";
                        target.lastLatencyMs = outcome.LatencyMs;
                        target.lastError = null;
                        AppState.discoveredCompanies.RemoveAll(c => c.endpointId == target.id);
                        foreach (TallyCompDto c in outcome.Companies)
                        {
                            AppState.discoveredCompanies.Add(new DiscoveredCompanyItem
                            {
                                id = c.id,
                                endpointId = target.id,
                                endpointLabel = target.name,
                                name = c.name,
                                guid = string.IsNullOrEmpty(c.guid) ? null : c.guid,
                                companyNumber = string.IsNullOrEmpty(c.companyNumber) ? null : c.companyNumber,
                                gstin = c.gstinOrTin,
                                state = c.state,
                                fyStart = c.financialYearStart,
                                fyEnd = c.financialYearEnd,
                                lastSyncedAt = DateTime.UtcNow.ToString("o")
                            });
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                sw.Stop();
                outcome.Reachable = false;
                outcome.LatencyMs = sw.ElapsedMilliseconds;
                outcome.Error = ex.Message;
                lock (StateLock)
                {
                    ep.lastCheckedAt = DateTime.UtcNow.ToString("o");
                    ep.lastStatus = "unreachable";
                    ep.lastError = ex.Message;
                }
            }
            return outcome;
        }

        private static List<string> GetLocalLanIpv4s()
        {
            List<string> ips = new List<string>();
            try
            {
                foreach (NetworkInterface ni in NetworkInterface.GetAllNetworkInterfaces())
                {
                    if (ni.OperationalStatus != OperationalStatus.Up) continue;
                    if (ni.NetworkInterfaceType == NetworkInterfaceType.Loopback) continue;
                    foreach (UnicastIPAddressInformation ua in ni.GetIPProperties().UnicastAddresses)
                    {
                        if (ua.Address.AddressFamily == AddressFamily.InterNetwork && !IPAddress.IsLoopback(ua.Address))
                        {
                            string ip = ua.Address.ToString();
                            if (!ips.Contains(ip)) ips.Add(ip);
                        }
                    }
                }
            }
            catch { }
            return ips;
        }

        private static List<EndpointItem> DiscoverLocalTallyProcessPorts()
        {
            List<EndpointItem> found = new List<EndpointItem>();
            try
            {
                Dictionary<int, string> tallyPids = new Dictionary<int, string>();
                foreach (Process proc in Process.GetProcesses())
                {
                    try
                    {
                        if (proc.ProcessName.IndexOf("tally", StringComparison.OrdinalIgnoreCase) >= 0)
                        {
                            tallyPids[proc.Id] = proc.ProcessName;
                        }
                    }
                    catch { }
                }
                if (tallyPids.Count == 0) return found;

                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "netstat.exe",
                    Arguments = "-ano -p tcp",
                    RedirectStandardOutput = true,
                    UseShellExecute = false,
                    CreateNoWindow = true
                };
                using (Process np = Process.Start(psi))
                {
                    string outText = np.StandardOutput.ReadToEnd();
                    np.WaitForExit(2000);
                    HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
                    foreach (string line in outText.Split(new char[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries))
                    {
                        string[] parts = Regex.Split(line.Trim(), "\\s+");
                        if (parts.Length < 5 || !string.Equals(parts[3], "LISTENING", StringComparison.OrdinalIgnoreCase)) continue;
                        int pid;
                        if (!int.TryParse(parts[4], out pid) || !tallyPids.ContainsKey(pid)) continue;
                        int colon = parts[1].LastIndexOf(':');
                        if (colon < 0) continue;
                        string rawHost = parts[1].Substring(0, colon).Trim('[', ']');
                        int pt;
                        if (!int.TryParse(parts[1].Substring(colon + 1), out pt) || pt < 1024 || pt > 65535) continue;
                        string h = (rawHost == "0.0.0.0" || rawHost == "::" || rawHost == "127.0.0.1") ? "127.0.0.1" : rawHost;
                        string key = h + ":" + pt;
                        if (seen.Contains(key)) continue;
                        seen.Add(key);
                        found.Add(new EndpointItem { id = key, name = tallyPids[pid] + " (" + key + ")", host = h, port = pt, enabled = true });
                    }
                }
            }
            catch { }
            return found;
        }

        private static bool QuickTcpOpen(string host, int port, int timeoutMs)
        {
            try
            {
                using (TcpClient client = new TcpClient())
                {
                    IAsyncResult res = client.BeginConnect(host, port, null, null);
                    if (!res.AsyncWaitHandle.WaitOne(timeoutMs, false)) return false;
                    client.EndConnect(res);
                    return true;
                }
            }
            catch { return false; }
        }

        private static string ForwardXmlToTally(string host, int port, string xmlBody, int timeoutMs)
        {
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create("http://" + host + ":" + port + "/");
            req.Method = "POST";
            req.ContentType = "application/xml; charset=utf-8";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            byte[] payload = Encoding.UTF8.GetBytes(xmlBody);
            req.ContentLength = payload.Length;
            using (Stream s = req.GetRequestStream())
            {
                s.Write(payload, 0, payload.Length);
            }
            using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
            using (Stream rs = resp.GetResponseStream())
            using (MemoryStream ms = new MemoryStream())
            {
                rs.CopyTo(ms);
                return DecodeTallyBytes(ms.ToArray());
            }
        }

        private static string DecodeTallyBytes(byte[] raw)
        {
            if (raw == null || raw.Length == 0) return "";
            string text;
            if (raw.Length >= 2 && raw[0] == 0xFF && raw[1] == 0xFE)
                text = Encoding.Unicode.GetString(raw, 2, raw.Length - 2);
            else if (raw.Length >= 2 && raw[0] == 0xFE && raw[1] == 0xFF)
                text = Encoding.BigEndianUnicode.GetString(raw, 2, raw.Length - 2);
            else if (raw.Length >= 3 && raw[0] == 0xEF && raw[1] == 0xBB && raw[2] == 0xBF)
                text = Encoding.UTF8.GetString(raw, 3, raw.Length - 3);
            else
                text = Encoding.UTF8.GetString(raw);
            return Regex.Replace(text, "&#(?:[0-8]|1[12]|1[4-9]|2\\d|3[01]);|[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F]", "");
        }

        private static List<TallyCompDto> ParseCompaniesFromXml(string xml)
        {
            List<TallyCompDto> list = new List<TallyCompDto>();
            foreach (Match m in Regex.Matches(xml, "<COMPANY\\b([^>]*)>([\\s\\S]*?)</COMPANY>", RegexOptions.IgnoreCase))
            {
                string attrs = m.Groups[1].Value;
                string inner = m.Groups[2].Value;
                string name = ExtractTag(inner, "NAME");
                if (string.IsNullOrEmpty(name))
                {
                    Match am = Regex.Match(attrs, "NAME=\"([^\"]+)\"", RegexOptions.IgnoreCase);
                    if (am.Success) name = WebUtility.HtmlDecode(am.Groups[1].Value);
                }
                if (string.IsNullOrEmpty(name)) continue;
                string startRaw = ExtractTag(inner, "STARTINGFROM");
                string booksRaw = ExtractTag(inner, "BOOKSFROM");
                string endRaw = ExtractTag(inner, "ENDINGAT");
                string lastVchRaw = ExtractTag(inner, "LASTVOUCHERDATE");
                string fyStart = FormatTallyDate(startRaw, "2025-04-01");
                list.Add(new TallyCompDto
                {
                    id = "comp-" + Math.Abs(name.GetHashCode()),
                    name = name,
                    guid = ExtractTag(inner, "GUID"),
                    companyNumber = ExtractTag(inner, "COMPANYNUMBER"),
                    gstinOrTin = ExtractTag(inner, "COMPANYGSTIN") ?? ExtractTag(inner, "VATTINNUMBER") ?? "",
                    state = ExtractTag(inner, "STATENAME") ?? "",
                    financialYearStart = fyStart,
                    financialYearEnd = FormatTallyDate(endRaw, "2026-03-31"),
                    booksFrom = FormatTallyDate(booksRaw, fyStart),
                    lastVoucherDate = FormatTallyDate(lastVchRaw, "")
                });
            }
            return list;
        }

        private static string FormatTallyDate(string raw, string fallback)
        {
            if (!string.IsNullOrEmpty(raw) && Regex.IsMatch(raw.Trim(), "^\\d{8}$"))
            {
                string t = raw.Trim();
                return t.Substring(0, 4) + "-" + t.Substring(4, 2) + "-" + t.Substring(6, 2);
            }
            return fallback;
        }

        private static string ExtractTag(string block, string tag)
        {
            Match m = Regex.Match(block, "<" + tag + "(?:\\s[^>]*)?>([\\s\\S]*?)</" + tag + ">", RegexOptions.IgnoreCase);
            return m.Success ? WebUtility.HtmlDecode(m.Groups[1].Value.Trim()) : "";
        }

        private static Dictionary<string, object> BuildBootstrapPayload()
        {
            long dbSize = File.Exists(StateFilePath) ? new FileInfo(StateFilePath).Length : 0;
            long? freeDisk = null;
            try { freeDisk = new DriveInfo(Path.GetPathRoot(RootDataDir)).AvailableFreeSpace; } catch { }

            lock (StateLock)
            {
                return new Dictionary<string, object>
                {
                    { "appName", "LedgerBridge" },
                    { "appVersion", "1.0.0" },
                    { "schemaVersion", 1 },
                    { "paths", new {
                        appDir = ExeDir,
                        rootDir = RootDataDir,
                        dataDirMode = IsPortableMode ? "portable" : "localappdata",
                        isPortableMode = IsPortableMode,
                        appDirWritable = AppDirWritable,
                        dbFile = StateFilePath,
                        logsDir = LogsDir,
                        exportsDir = ExportsDir,
                        backupsDir = BackupsDir
                    }},
                    { "storage", new {
                        rootDir = RootDataDir,
                        dbSizeBytes = dbSize,
                        logsSizeBytes = 0,
                        exportsSizeBytes = 0,
                        exportsFileCount = 0,
                        freeDiskBytes = freeDisk
                    }},
                    { "cacheCounts", new {
                        companies = AppState.discoveredCompanies.Count,
                        ledgers = 0,
                        vouchers = 0,
                        voucherEntries = 0,
                        jobs = 0,
                        exports = AppState.exports.Count,
                        findings = 0,
                        quarantined = 0
                    }},
                    { "settings", new {
                        dataDir = RootDataDir,
                        retainRawPayloads = AppState.retainRawPayloads,
                        rawRetentionDays = AppState.rawRetentionDays,
                        concurrency = AppState.concurrency,
                        defaultTimeoutMs = AppState.defaultTimeoutMs,
                        redactDiagnostics = AppState.redactDiagnostics,
                        enableSimulatorFallback = AppState.enableSimulatorFallback
                    }},
                    { "endpoints", AppState.endpoints },
                    { "discoveredCompanies", AppState.discoveredCompanies },
                    { "activeJobs", new object[0] }
                };
            }
        }

        private static bool IsAllowedLocalHost(string host)
        {
            if (string.IsNullOrWhiteSpace(host)) return false;
            string h = host.Trim();
            if (string.Equals(h, "localhost", StringComparison.OrdinalIgnoreCase) || h == "127.0.0.1" || h == "::1") return true;
            IPAddress ip;
            if (IPAddress.TryParse(h, out ip))
            {
                if (IPAddress.IsLoopback(ip)) return true;
                byte[] b = ip.GetAddressBytes();
                if (b.Length == 4)
                {
                    if (b[0] == 10) return true;
                    if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true;
                    if (b[0] == 192 && b[1] == 168) return true;
                }
                return false;
            }
            return !h.Contains(".") || h.EndsWith(".local", StringComparison.OrdinalIgnoreCase);
        }

        private static int ParsePort(string raw, int fallback)
        {
            int p;
            return int.TryParse(raw, out p) && p >= 1024 && p <= 65535 ? p : fallback;
        }

        private static int ParseTimeout(string raw, int fallback)
        {
            int t;
            return int.TryParse(raw, out t) && t >= 3000 && t <= 1800000 ? t : fallback;
        }

        private static string GetStr(Dictionary<string, object> dict, string key, string fallback = "")
        {
            return dict.ContainsKey(key) && dict[key] != null ? Convert.ToString(dict[key]) : fallback;
        }

        private static string ReadBodyText(HttpListenerRequest req)
        {
            using (StreamReader sr = new StreamReader(req.InputStream, req.ContentEncoding ?? Encoding.UTF8))
            {
                return sr.ReadToEnd();
            }
        }

        private static void SendJson(HttpListenerResponse res, int status, object payload)
        {
            SendText(res, status, "application/json; charset=utf-8", Json.Serialize(payload));
        }

        private static void SendText(HttpListenerResponse res, int status, string contentType, string text)
        {
            byte[] buf = Encoding.UTF8.GetBytes(text);
            res.StatusCode = status;
            res.ContentType = contentType;
            res.ContentLength64 = buf.Length;
            res.OutputStream.Write(buf, 0, buf.Length);
            res.Close();
        }

        private static string GetMimeType(string path)
        {
            string ext = Path.GetExtension(path).ToLowerInvariant();
            switch (ext)
            {
                case ".html": return "text/html; charset=utf-8";
                case ".js": return "application/javascript; charset=utf-8";
                case ".css": return "text/css; charset=utf-8";
                case ".json": return "application/json; charset=utf-8";
                case ".jpg":
                case ".jpeg": return "image/jpeg";
                case ".png": return "image/png";
                case ".svg": return "image/svg+xml";
                case ".ico": return "image/x-icon";
                default: return "application/octet-stream";
            }
        }
    }
}
