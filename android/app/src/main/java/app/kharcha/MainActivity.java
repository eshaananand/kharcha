package app.kharcha;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.IntentFilter;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Telephony;
import android.view.View;
import android.view.WindowInsets;
import android.app.AlertDialog;
import android.webkit.JavascriptInterface;
import android.webkit.JsResult;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * Kharcha for Android.
 *
 * The whole app UI is the web page in assets/index.html, shown in a WebView.
 * This class only adds what a web page can't do on its own:
 *   - reading bank SMS from the phone's inbox (READ_SMS permission)
 *   - sharing the CSV backup, and picking a CSV to import
 * Nothing is sent anywhere: the app has no internet permission.
 */
public class MainActivity extends Activity {

    // The page is served from this made-up https address, straight out of the APK's assets.
    // (A real https origin keeps localStorage working normally.)
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START_URL = "https://" + HOST + "/index.html";

    private static final int REQ_SMS = 1;
    private static final int REQ_FILE = 2;

    // Only SMS that mention an amount are handed to the page — never personal chats without money in them.
    private static final Pattern MONEY = Pattern.compile(
            "(?i)(rs\\.?|inr|₹)\\s*[0-9][0-9,]*|\\b(debited|spent|sent|paid|withdrawn|deducted)\\s+(by|for|of|with)?\\s*[0-9]");

    private WebView web;
    private ValueCallback<Uri[]> fileCallback;
    // Fired by NotifListener when a payment notification arrives while the app is open.
    private final BroadcastReceiver newNotif = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { js("window.onNewNotification && onNewNotification()"); }
    };
    private int insetTop, insetBottom;   // in CSS pixels

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        // Test builds only: lets the Mac inspect the page. Release builds can't be inspected.
        if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true);
        web = new WebView(this);
        setContentView(web);
        applyTheme("light".equals(getSharedPreferences("kharcha", MODE_PRIVATE).getString("theme", "dark")));

        // Draw edge-to-edge and tell the page how big the status / navigation bars are.
        if (Build.VERSION.SDK_INT >= 30) getWindow().setDecorFitsSystemWindows(false);
        web.setOnApplyWindowInsetsListener((v, insets) -> {
            float d = getResources().getDisplayMetrics().density;
            int top, bottom, keyboard = 0;
            if (Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
                top = bars.top; bottom = bars.bottom; keyboard = Math.max(0, ime.bottom - bars.bottom);
            } else {
                top = insets.getSystemWindowInsetTop(); bottom = insets.getSystemWindowInsetBottom();
                if (bottom > 200 * d) { keyboard = bottom; bottom = 0; }   // old phones report the keyboard here
            }
            insetTop = Math.round(top / d);
            insetBottom = Math.round(bottom / d);
            v.setPadding(0, 0, 0, keyboard);   // keep inputs above the keyboard
            pushInsets();
            return insets;
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);           // localStorage = where expenses are saved
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);

        web.addJavascriptInterface(new Bridge(), "KharchaAndroid");

        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (!HOST.equals(u.getHost())) return new WebResourceResponse("text/plain", "utf-8", 403, "Blocked", null, null);
                String path = u.getPath() == null || u.getPath().equals("/") ? "index.html" : u.getPath().substring(1);
                if (path.contains("..")) return null;
                try {
                    InputStream in = getAssets().open(path);
                    return new WebResourceResponse(mime(path), "utf-8", in);
                } catch (IOException e) {
                    return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", null, null);
                }
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (HOST.equals(u.getHost())) return false;
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (ActivityNotFoundException ignored) {}
                return true;   // never open outside pages inside the app
            }

            @Override
            public void onPageFinished(WebView view, String url) { pushInsets(); }
        });

        web.setWebChromeClient(new WebChromeClient() {
            // The page's confirm()/alert() boxes, with a plain "Kharcha" title instead of the web address.
            @Override
            public boolean onJsAlert(WebView view, String url, String message, JsResult result) {
                jsDialog(message, false, result); return true;
            }
            @Override
            public boolean onJsConfirm(WebView view, String url, String message, JsResult result) {
                jsDialog(message, true, result); return true;
            }

            // <input type="file"> for "Import CSV"
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                i.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"text/csv", "text/comma-separated-values", "text/plain", "application/vnd.ms-excel", "application/octet-stream"});
                try { startActivityForResult(i, REQ_FILE); }
                catch (ActivityNotFoundException e) { fileCallback = null; return false; }
                return true;
            }
        });

        if (saved != null) web.restoreState(saved);
        else web.loadUrl(START_URL);
    }

    private void jsDialog(String message, boolean askCancel, JsResult result) {
        AlertDialog.Builder b = new AlertDialog.Builder(this)
                .setTitle("Kharcha")
                .setMessage(message)
                .setPositiveButton("OK", (d, w) -> result.confirm())
                .setOnCancelListener(d -> result.cancel());
        if (askCancel) b.setNegativeButton("Cancel", (d, w) -> result.cancel());
        b.show();
    }

    private void applyTheme(boolean light) {
        int bg = light ? 0xFFF4F6F8 : 0xFF05080F;
        web.setBackgroundColor(bg);
        getWindow().getDecorView().setBackgroundColor(bg);
        if (Build.VERSION.SDK_INT >= 30) {
            int mask = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            getWindow().getInsetsController().setSystemBarsAppearance(light ? mask : 0, mask);
        } else {
            int f = View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION;
            if (light) f |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            web.setSystemUiVisibility(f);
        }
    }

    private void pushInsets() {
        if (web == null) return;
        web.evaluateJavascript("(function(r){if(!r)return;r.style.setProperty('--sat','" + insetTop + "px');"
                + "r.style.setProperty('--sab','" + insetBottom + "px');})(document.documentElement)", null);
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    private boolean hasSms() {
        return checkSelfPermission(Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED;
    }

    private void js(String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }

    /** Methods the web page can call as window.KharchaAndroid.xxx() */
    private class Bridge {
        @JavascriptInterface public boolean hasSmsPermission() { return hasSms(); }

        @JavascriptInterface public String appVersion() { return "1.2"; }

        /** "dark" or "light": remembered, and applied to the status bar, nav bar and window background. */
        @JavascriptInterface public void setTheme(String t) {
            getSharedPreferences("kharcha", MODE_PRIVATE).edit().putString("theme", t).apply();
            runOnUiThread(() -> applyTheme("light".equals(t)));
        }

        /** Is "Notification access" switched on for Kharcha? */
        @JavascriptInterface public boolean hasNotificationAccess() {
            String on = android.provider.Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
            return on != null && on.contains(getPackageName() + "/");
        }

        /** Opens Android's Notification access page (straight to Kharcha's row on Android 11+). */
        @JavascriptInterface public void openNotificationAccess() {
            runOnUiThread(() -> {
                ComponentName me = new ComponentName(MainActivity.this, NotifListener.class);
                try {
                    if (Build.VERSION.SDK_INT >= 30) {
                        startActivity(new Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_DETAIL_SETTINGS)
                                .putExtra(android.provider.Settings.EXTRA_NOTIFICATION_LISTENER_COMPONENT_NAME, me.flattenToString()));
                        return;
                    }
                } catch (Exception ignored) {}
                try { startActivity(new Intent(android.provider.Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS)); }
                catch (ActivityNotFoundException e) { Toast.makeText(MainActivity.this, "Open Settings → Notifications → Notification access → Kharcha", Toast.LENGTH_LONG).show(); }
            });
        }

        /** Payment notifications caught since `sinceMillis`, as JSON [{app, body, time}]. */
        @JavascriptInterface public String readNotifications(double sinceMillis) {
            JSONArray all = NotifListener.read(getSharedPreferences(NotifListener.PREFS, MODE_PRIVATE)), out = new JSONArray();
            for (int i = 0; i < all.length(); i++) {
                JSONObject o = all.optJSONObject(i);
                if (o != null && o.optLong("time") >= (long) sinceMillis) out.put(o);
            }
            return out.toString();
        }

        @JavascriptInterface public void openAppSettings() {
            runOnUiThread(() -> startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getPackageName()))));
        }

        @JavascriptInterface public void requestSmsPermission() {
            runOnUiThread(() -> {
                if (hasSms()) js("window.onSmsPermission && onSmsPermission(true)");
                else requestPermissions(new String[]{Manifest.permission.READ_SMS}, REQ_SMS);
            });
        }

        /** Inbox SMS received since `sinceMillis` that mention an amount, as JSON [{body, date, from}]. */
        @JavascriptInterface public String readSms(double sinceMillis) {
            JSONArray out = new JSONArray();
            if (!hasSms()) return out.toString();
            String[] cols = {Telephony.Sms.BODY, Telephony.Sms.DATE, Telephony.Sms.ADDRESS};
            try (Cursor c = getContentResolver().query(Telephony.Sms.Inbox.CONTENT_URI, cols,
                    Telephony.Sms.DATE + " >= ?", new String[]{String.valueOf((long) sinceMillis)},
                    Telephony.Sms.DATE + " ASC")) {
                if (c == null) return out.toString();
                while (c.moveToNext()) {
                    String body = c.getString(0);
                    if (body == null || !MONEY.matcher(body).find()) continue;
                    JSONObject o = new JSONObject();
                    o.put("body", body);
                    o.put("date", c.getLong(1));
                    o.put("from", c.getString(2) == null ? "" : c.getString(2));
                    out.put(o);
                }
            } catch (Exception e) {
                return "{\"error\":" + JSONObject.quote(String.valueOf(e.getMessage())) + "}";
            }
            return out.toString();
        }

        /** Share a text file (the CSV backup) to Drive / Files / WhatsApp etc. */
        @JavascriptInterface public void shareFile(String name, String mimeType, String content) {
            try {
                File dir = new File(getCacheDir(), "shared");
                if (!dir.exists() && !dir.mkdirs()) throw new IOException("no folder");
                File f = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
                try (FileOutputStream os = new FileOutputStream(f)) { os.write(content.getBytes(StandardCharsets.UTF_8)); }
                Uri uri = FileProvider.getUriForFile(MainActivity.this, "app.kharcha.files", f);
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType(mimeType);
                send.putExtra(Intent.EXTRA_STREAM, uri);
                send.putExtra(Intent.EXTRA_SUBJECT, name);
                send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                runOnUiThread(() -> startActivity(Intent.createChooser(send, "Save backup to…")));
            } catch (Exception e) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "Couldn't share: " + e.getMessage(), Toast.LENGTH_LONG).show());
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] results) {
        super.onRequestPermissionsResult(code, perms, results);
        if (code == REQ_SMS) {
            boolean ok = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
            // If the user ticked "Don't ask again", Android won't show the dialog any more — the page then offers App settings.
            boolean canAskAgain = shouldShowRequestPermissionRationale(Manifest.permission.READ_SMS);
            js("window.onSmsPermission && onSmsPermission(" + ok + "," + canAskAgain + ")");
        }
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_FILE && fileCallback != null) {
            Uri u = (res == RESULT_OK && data != null) ? data.getData() : null;
            fileCallback.onReceiveValue(u == null ? null : new Uri[]{u});
            fileCallback = null;
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        IntentFilter f = new IntentFilter(NotifListener.ACTION_NEW);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(newNotif, f, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(newNotif, f);
        if (web != null) web.evaluateJavascript("window.onAndroidResume && onAndroidResume()", null);
    }

    @Override
    protected void onPause() {
        super.onPause();
        try { unregisterReceiver(newNotif); } catch (Exception ignored) {}
    }

    @Override
    public void onBackPressed() {
        // Let the page close an open sheet / go back to Home first.
        web.evaluateJavascript("window.onAndroidBack ? onAndroidBack() : false", v -> {
            if (!"true".equals(v)) MainActivity.super.onBackPressed();
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

}
