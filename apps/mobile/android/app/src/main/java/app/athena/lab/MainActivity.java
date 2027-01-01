package app.athena.lab;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;
import java.util.regex.Pattern;
import org.json.JSONObject;

public final class MainActivity extends Activity {
    private static final String LAB_ORIGIN = "https://athena-lab-athena-lab.up.railway.app";
    private static final String ISSUER_HOST = "frontend-personal-assistant-production.up.railway.app";
    private static final String PRODUCTION_ORIGIN = "https://" + ISSUER_HOST;
    private static final String ENTRY = "/mobile-lab.html";
    private static final int PICK_FILE = 1;
    private static final int SAVE_FILE = 2;
    private static final int MAX_EXPORT_BYTES = 2 * 1024 * 1024;
    private static final Pattern ID = Pattern.compile("[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}");
    private static final Set<String> ROUTES = new HashSet<>(Arrays.asList("overview", "studio", "ml", "quantum", "hybrid",
            "mathematics", "verification", "discovery", "experiments", "hardware", "advanced", "cryptography", "research", "settings"));
    private static final Set<String> RECORDS = new HashSet<>(Arrays.asList("project", "graph", "revision", "experiment", "mlRun",
            "quantumRun", "hybridRun", "protocol", "discoveryCampaign", "campaign"));
    private static final Set<String> EXPORT_TYPES = new HashSet<>(Arrays.asList("application/json", "text/plain", "text/markdown", "text/csv"));
    private final ExecutorService fileWriter = Executors.newSingleThreadExecutor();
    private WebView web;
    private WebView signInWindow;
    private LinearLayout browserPane;
    private String origin;
    private String pendingRoute;
    private String lastPage;
    private WebMessagePort exportPort;
    private WebMessagePort screenshotPort;
    private ValueCallback<Uri[]> fileResult;
    private byte[] pendingExport;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        WebView.setWebContentsDebuggingEnabled(false);
        // Older builds saved private server overrides. Never reuse them on upgrade.
        getPreferences(MODE_PRIVATE).edit().remove("origin").apply();
        origin = PRODUCTION_ORIGIN;
        pendingRoute = null;
        openLab();
    }

    private static String linkRoute(Intent intent) {
        Uri url = intent.getData();
        if (!Intent.ACTION_VIEW.equals(intent.getAction()) || url == null || url.toString().length() > 1200
                || !"athenalab".equals(url.getScheme()) || !"open".equals(url.getEncodedAuthority())
                || url.getFragment() != null) return null;
        String path = url.getPath();
        if (path == null || !path.startsWith("/lab/") || !ROUTES.contains(path.substring(5))) return null;
        Uri.Builder route = new Uri.Builder().path(path);
        for (String key : url.getQueryParameterNames()) {
            var values = url.getQueryParameters(key);
            if (!RECORDS.contains(key) || values.size() != 1 || !ID.matcher(values.get(0)).matches()) return null;
            route.appendQueryParameter(key, values.get(0));
        }
        return route.build().toString();
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String route = linkRoute(intent);
        if (route == null) return;
        if (web == null || lastPage == null) pendingRoute = route;
        else openRoute(route);
    }

    private LinearLayout surface() {
        LinearLayout content = new LinearLayout(this);
        content.setOrientation(LinearLayout.VERTICAL);
        content.setBackgroundColor(Color.rgb(10, 16, 24));
        setContentView(content);
        return content;
    }

    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }

    private void showConnection(String message) {
        LinearLayout content = surface();
        content.setGravity(Gravity.CENTER_VERTICAL);
        content.setPadding(dp(24), dp(24), dp(24), dp(24));
        TextView title = new TextView(this);
        title.setText("Athena");
        title.setTextSize(34);
        title.setTextColor(Color.WHITE);
        content.addView(title);
        TextView status = new TextView(this);
        status.setText(message == null ? "Open the official app." : message);
        status.setPadding(0, dp(12), 0, dp(12));
        content.addView(status);
        Button official = new Button(this);
        official.setText("Open Athena");
        official.setOnClickListener(v -> connect(PRODUCTION_ORIGIN));
        content.addView(official);
    }

    private void connect(String server) {
        origin = server;
        openLab();
    }

    private static boolean signInOrigin(Uri url) {
        return url != null && "https".equals(url.getScheme()) && ISSUER_HOST.equals(url.getEncodedAuthority());
    }

    private static boolean signInPage(Uri url) {
        return signInOrigin(url) && "/lab-sign-in".equals(url.getEncodedPath()) && url.getEncodedQuery() == null;
    }

    private static WebResourceResponse deniedResource() {
        return new WebResourceResponse("text/plain", "UTF-8", 403, "Forbidden", Collections.emptyMap(), null);
    }

    private boolean sameOrigin(Uri url) {
        return url != null && "https".equals(url.getScheme()) && origin.substring(8).equals(url.getEncodedAuthority());
    }

    private boolean trustedPage(Uri url) {
        return sameOrigin(url) && ENTRY.equals(url.getEncodedPath()) && url.getEncodedQuery() == null;
    }

    private void openLab() {
        LinearLayout content = surface();
        web = new WebView(this);
        TextView loading = new TextView(this);
        loading.setPadding(dp(20), dp(12), dp(20), dp(12));
        content.addView(loading);
        Button retry = new Button(this);
        retry.setText("Retry");
        retry.setVisibility(View.GONE);
        retry.setOnClickListener(v -> web.loadUrl(origin + ENTRY));
        content.addView(retry);
        Button server = new Button(this);
        server.setText("Disconnect");
        server.setVisibility(View.GONE);
        server.setOnClickListener(v -> confirmDisconnect());
        content.addView(server);
        browserPane = new LinearLayout(this);
        browserPane.setOrientation(LinearLayout.VERTICAL);
        content.addView(browserPane, new LinearLayout.LayoutParams(-1, 0, 1));
        browserPane.addView(web, new LinearLayout.LayoutParams(-1, -1));
        web.setBackgroundColor(Color.rgb(10, 16, 24));
        configureWeb(web);
        web.getSettings().setSupportMultipleWindows(LAB_ORIGIN.equals(origin));
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (view == web && request.isForMainFrame() && request.hasGesture()
                        && PRODUCTION_ORIGIN.equals(origin) && trustedPage(Uri.parse(view.getUrl()))
                        && (LAB_ORIGIN + ENTRY).equals(request.getUrl().toString())) {
                    protectScreen();
                    closeExportPort();
                    ((android.view.ViewGroup) view.getParent()).removeView(view);
                    web = null;
                    getWindow().getDecorView().post(view::destroy);
                    connect(LAB_ORIGIN);
                    return true;
                }
                return !request.isForMainFrame() || !trustedPage(request.getUrl());
            }
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                if (sameOrigin(request.getUrl()) && (!request.isForMainFrame() || trustedPage(request.getUrl()))) return null;
                return deniedResource();
            }
            @Override public void onPageStarted(WebView view, String url, android.graphics.Bitmap icon) {
                protectScreen();
                closeExportPort();
                view.setVisibility(View.INVISIBLE);
                retry.setVisibility(View.GONE);
                server.setVisibility(View.GONE);
                loading.setVisibility(View.VISIBLE);
                loading.setText("Connecting to Athena…");
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (!trustedPage(Uri.parse(url)) || !trustedPage(Uri.parse(view.getUrl()))) return;
                view.evaluateJavascript("document.querySelector('meta[name=athena-lab-client]')?.content === '1'", ready -> {
                    if (web != view || !trustedPage(Uri.parse(view.getUrl()))) return;
                    if (!"true".equals(ready)) {
                        loading.setText("Athena could not load.");
                        retry.setVisibility(View.VISIBLE);
                        server.setVisibility(View.VISIBLE);
                        return;
                    }
                    lastPage = url;
                    loading.setVisibility(View.GONE);
                    retry.setVisibility(View.GONE);
                    server.setVisibility(View.GONE);
                    view.setVisibility(View.VISIBLE);
                    CookieManager.getInstance().flush();
                    if (LAB_ORIGIN.equals(origin)) connectExports(view);
                    else if (PRODUCTION_ORIGIN.equals(origin)) observeWorkspace(view);
                    if (pendingRoute != null) { openRoute(pendingRoute); pendingRoute = null; }
                });
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) {
                    loading.setText("Athena unreachable. Check your connection.");
                    retry.setVisibility(View.VISIBLE);
                    server.setVisibility(View.VISIBLE);
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onCreateWindow(WebView view, boolean dialog, boolean userGesture, android.os.Message result) {
                if (!userGesture || view != web || !LAB_ORIGIN.equals(origin)
                        || !trustedPage(Uri.parse(view.getUrl())) || signInWindow != null) return false;
                openSignInWindow(result);
                return true;
            }

            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileResult != null || !trustedPage(Uri.parse(view.getUrl())) || params.getMode() != FileChooserParams.MODE_OPEN) return false;
                Intent picker = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"text/csv", "text/plain", "application/json"});
                try { startActivityForResult(picker, PICK_FILE); fileResult = callback; }
                catch (android.content.ActivityNotFoundException error) { callback.onReceiveValue(null); }
                return true;
            }
        });
        web.loadUrl(origin + ENTRY + (pendingRoute == null ? "" : "#" + pendingRoute));
        pendingRoute = null;
    }

    private static void configureWeb(WebView view) {
        WebSettings settings = view.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, false);
    }

    private void openSignInWindow(android.os.Message result) {
        WebView popup = new WebView(this);
        configureWeb(popup);
        popup.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !request.isForMainFrame() || !signInPage(request.getUrl());
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return (request.isForMainFrame() ? signInPage(request.getUrl()) : signInOrigin(request.getUrl()))
                        ? null : deniedResource();
            }
        });
        popup.setWebChromeClient(new WebChromeClient() {
            @Override public void onCloseWindow(WebView view) {
                if (view == signInWindow) closeSignInWindow();
            }
        });
        signInWindow = popup;
        web.setVisibility(View.GONE);
        browserPane.addView(popup, new LinearLayout.LayoutParams(-1, -1));
        ((WebView.WebViewTransport) result.obj).setWebView(popup);
        result.sendToTarget();
    }

    private void closeSignInWindow() {
        if (signInWindow == null) return;
        WebView popup = signInWindow;
        signInWindow = null;
        browserPane.removeView(popup);
        popup.destroy();
        if (web != null) web.setVisibility(View.VISIBLE);
        CookieManager.getInstance().flush();
    }

    private void protectScreen() {
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (screenshotPort != null) {
            screenshotPort.close();
            screenshotPort = null;
        }
    }

    // Sign-in and the workspace share a URL. Observe layout only, never input values.
    private void observeWorkspace(WebView view) {
        protectScreen();
        WebMessagePort[] ports = view.createWebMessageChannel();
        screenshotPort = ports[0];
        screenshotPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort port, WebMessage message) {
                if (port != screenshotPort || view != web || !PRODUCTION_ORIGIN.equals(origin)
                        || !trustedPage(Uri.parse(view.getUrl()))) return;
                if ("workspace".equals(message.getData()) && signInWindow == null) {
                    getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                } else {
                    getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
                }
            }
        });
        view.evaluateJavascript("""
            (() => {
                function attach(event) {
                    if (event.data !== 'athena-screen-v1' || !event.ports[0]) return;
                    window.removeEventListener('message', attach);
                    const port = event.ports[0];
                    let previous;
                    function update() {
                        const allowed = !!document.querySelector('#root .app-shell')
                            && !document.querySelector('input[type=password], input[autocomplete=current-password], input[autocomplete=new-password]');
                        if (allowed === previous) return;
                        previous = allowed;
                        port.postMessage(allowed ? 'workspace' : 'protected');
                    }
                    const observer = new MutationObserver(update);
                    observer.observe(document.body, {childList:true, subtree:true,
                        attributeFilter:['class', 'type', 'autocomplete']});
                    window.addEventListener('pagehide', () => observer.disconnect(), {once:true});
                    update();
                }
                window.addEventListener('message', attach);
            })()
            """, ignored -> {
            if (web == view && screenshotPort == ports[0]) {
                view.postWebMessage(new WebMessage("athena-screen-v1", new WebMessagePort[]{ports[1]}),
                        Uri.parse(PRODUCTION_ORIGIN));
            } else {
                ports[1].close();
            }
        });
    }

    private void connectExports(WebView view) {
        WebMessagePort[] ports = view.createWebMessageChannel();
        protectScreen();
        closeExportPort();
        exportPort = ports[0];
        exportPort.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
            @Override public void onMessage(WebMessagePort port, WebMessage message) {
                if (port == exportPort && web == view && trustedPage(Uri.parse(view.getUrl()))) offerExport(message.getData());
            }
        });
        view.postWebMessage(new WebMessage("athena-lab-export-v1", new WebMessagePort[]{ports[1]}), Uri.parse(origin));
    }

    private void offerExport(String data) {
        if (pendingExport != null || data == null || data.length() > MAX_EXPORT_BYTES) return;
        try {
            JSONObject export = new JSONObject(data);
            String name = export.getString("name");
            String type = export.getString("type");
            byte[] bytes = export.getString("data").getBytes(StandardCharsets.UTF_8);
            if (!name.matches("[a-zA-Z0-9_-]{1,120}\\.(json|txt|md|csv)") || bytes.length > MAX_EXPORT_BYTES
                    || !EXPORT_TYPES.contains(type)) return;
            Intent picker = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType(type).putExtra(Intent.EXTRA_TITLE, name);
            startActivityForResult(picker, SAVE_FILE);
            pendingExport = bytes;
        } catch (org.json.JSONException | android.content.ActivityNotFoundException error) {
            Toast.makeText(this, "Could not open the file picker.", Toast.LENGTH_SHORT).show();
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent result) {
        super.onActivityResult(requestCode, resultCode, result);
        Uri file = resultCode == RESULT_OK && result != null ? result.getData() : null;
        if (file != null && !"content".equals(file.getScheme())) file = null;
        if (requestCode == PICK_FILE && fileResult != null) {
            fileResult.onReceiveValue(file == null ? null : new Uri[]{file});
            fileResult = null;
        }
        if (requestCode == SAVE_FILE) {
            byte[] bytes = pendingExport;
            pendingExport = null;
            if (file == null || bytes == null) return;
            Uri destination = file;
            fileWriter.execute(() -> {
                try (OutputStream output = getContentResolver().openOutputStream(destination, "wt")) {
                    if (output == null) throw new IOException();
                    output.write(bytes);
                    runOnUiThread(() -> Toast.makeText(this, "Research file saved.", Toast.LENGTH_SHORT).show());
                } catch (IOException | SecurityException error) {
                    runOnUiThread(() -> Toast.makeText(this, "Research file could not be saved.", Toast.LENGTH_LONG).show());
                }
            });
        }
    }

    private void openRoute(String route) { web.loadUrl(origin + ENTRY + "#" + route); }

    private void closeExportPort() {
        if (exportPort != null) { exportPort.close(); exportPort = null; }
    }

    private void confirmDisconnect() {
        new AlertDialog.Builder(this).setTitle("Disconnect this device?")
                .setMessage("Sign out in Athena first to revoke the server session. Disconnect clears this app’s local session.")
                .setNegativeButton("Cancel", null).setPositiveButton("Disconnect", (d, w) -> {
                    closeSignInWindow();
                    protectScreen();
                    closeExportPort();
                    web.stopLoading();
                    ((android.view.ViewGroup) web.getParent()).removeView(web);
                    web.clearCache(true);
                    web.destroy();
                    web = null;
                    lastPage = null;
                    WebStorage.getInstance().deleteAllData();
                    CookieManager.getInstance().removeAllCookies(cleared -> {
                        CookieManager.getInstance().flush();
                        getPreferences(MODE_PRIVATE).edit().remove("origin").apply();
                        origin = null;
                        showConnection(null);
                    });
                }).show();
    }

    @Override public void onBackPressed() {
        if (signInWindow != null) { closeSignInWindow(); return; }
        if (web == null) { super.onBackPressed(); return; }
        web.evaluateJavascript("(() => { const dialog = [...document.querySelectorAll('dialog[open]')].pop(); if (!dialog) return false; dialog.close(); return true; })()", handled -> {
            if ("true".equals(handled) || web == null) return;
            if (web.canGoBack()) web.goBack();
            else if (LAB_ORIGIN.equals(origin)) {
                protectScreen();
                closeExportPort();
                ((android.view.ViewGroup) web.getParent()).removeView(web);
                web.destroy();
                connect(PRODUCTION_ORIGIN);
            } else finish();
        });
    }

    @Override protected void onPause() {
        super.onPause();
        if (signInWindow != null) signInWindow.onPause();
        if (web != null) web.onPause();
        CookieManager.getInstance().flush();
    }

    @Override protected void onResume() {
        super.onResume();
        if (signInWindow != null) signInWindow.onResume();
        if (web != null) {
            web.onResume();
            if (lastPage != null) web.evaluateJavascript("window.dispatchEvent(new Event('athena-lab-resume'))", null);
        }
    }

    @Override protected void onDestroy() {
        closeSignInWindow();
        protectScreen();
        closeExportPort();
        if (web != null) web.destroy();
        if (fileResult != null) fileResult.onReceiveValue(null);
        fileWriter.shutdown();
        super.onDestroy();
    }
}
