package app.kharcha;

import android.app.Notification;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.os.Bundle;
import android.os.Parcelable;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Catches payment notifications from UPI apps, bank apps and the email app, for the
 * small payments banks no longer send an SMS about.
 *
 * Only notifications from payment-type apps that mention an amount are kept. They are
 * stored on the phone (nowhere else) and the page reads them like it reads SMS.
 * Needs the one-time "Notification access" permission, which the user turns on in Settings.
 */
public class NotifListener extends NotificationListenerService {

    static final String PREFS = "kharcha_notifs";
    static final String KEY = "list";
    static final String ACTION_NEW = "app.kharcha.NEW_NOTIFICATION";
    private static final int KEEP = 400;                       // newest entries kept
    private static final long KEEP_MS = 120L * 24 * 3600 * 1000; // ~4 months

    // Same test as for SMS: only text with an amount in it is ever stored.
    private static final Pattern MONEY = Pattern.compile(
            "(?i)(rs\\.?|inr|₹)\\s*[0-9][0-9,]*|\\b(debited|spent|sent|paid|withdrawn|deducted)\\s+(by|for|of|with)?\\s*[0-9]");

    // Apps we read from. Anything else is ignored completely.
    private static final String[] APPS = {
            "com.google.android.apps.nbu.paisa.user",   // Google Pay
            "com.phonepe.app",                          // PhonePe
            "net.one97.paytm",                          // Paytm
            "com.dreamplug.androidapp",                 // CRED
            "money.super.payments",                     // super.money
            "in.org.npci.upiapp",                       // BHIM
            "in.amazon.mShop.android.shopping",         // Amazon Pay
            "com.naviapp",                              // Navi
            "com.mobikwik_new",                         // MobiKwik
            "com.freecharge.android",                   // Freecharge
            "com.google.android.gm",                    // Gmail
            "com.microsoft.office.outlook",             // Outlook
            "com.samsung.android.email.provider",       // Samsung Email
            "com.yahoo.mobile.client.android.mail",     // Yahoo Mail
    };
    // Chat and SMS apps are never read: the SMS inbox is read separately, and chats are private.
    private static final String[] NEVER = {
            "com.google.android.apps.messaging", "com.samsung.android.messaging", "com.android.mms",
            "com.whatsapp", "com.whatsapp.w4b", "org.telegram.messenger", "com.instagram.android",
            "com.facebook.orca", "com.facebook.katana", "com.snapchat.android", "com.discord",
    };

    private boolean watched(String pkg) {
        if (pkg == null) return false;
        for (String n : NEVER) if (n.equals(pkg)) return false;
        for (String a : APPS) if (a.equals(pkg)) return true;
        String p = pkg.toLowerCase();
        if (p.contains("bank") || p.contains("upi") || p.contains("pay") || p.contains("wallet") || p.contains("card") || p.contains("money")) return true;
        // Test builds only: notifications posted from the Mac with `adb shell cmd notification post`.
        return "com.android.shell".equals(pkg)
                && (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    @Override
    public void onListenerConnected() {
        // Just switched on: also pick up payment notifications that are still showing.
        try { for (StatusBarNotification sbn : getActiveNotifications()) handle(sbn); } catch (Exception ignored) {}
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) { handle(sbn); }

    private void handle(StatusBarNotification sbn) {
        if (sbn == null || !watched(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if (n == null) return;
        Bundle ex = n.extras;
        if (ex == null) return;

        String title = str(ex.getCharSequence(Notification.EXTRA_TITLE));
        if (title.isEmpty()) title = str(ex.getCharSequence(Notification.EXTRA_TITLE_BIG));
        // The expanded text has the full sentence; the collapsed one is often just "Payment successful".
        String text = str(ex.getCharSequence(Notification.EXTRA_BIG_TEXT));
        if (text.isEmpty()) text = str(ex.getCharSequence(Notification.EXTRA_TEXT));
        // Some apps put the amount only in the small grey line under the text.
        for (String k : new String[]{Notification.EXTRA_SUB_TEXT, Notification.EXTRA_SUMMARY_TEXT, Notification.EXTRA_INFO_TEXT}) {
            String extra = str(ex.getCharSequence(k));
            if (!extra.isEmpty() && !text.contains(extra)) text = (text + " " + extra).trim();
        }

        List<String> bodies = new ArrayList<>();
        // "3 new messages" style notifications list each email on its own line.
        CharSequence[] lines = ex.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
        if (lines != null) for (CharSequence l : lines) { String s = str(l); if (!s.isEmpty()) bodies.add(s); }
        // Chat-style notifications (one bubble per payment, like GPay's "2 new messages") keep each
        // message in its own bundle. The plain text field then only repeats the newest bubble,
        // so it is used only when there are no bubbles and no lines.
        for (String k : new String[]{Notification.EXTRA_MESSAGES, Notification.EXTRA_HISTORIC_MESSAGES}) {
            Parcelable[] msgs = ex.getParcelableArray(k);
            if (msgs == null) continue;
            for (Parcelable m : msgs) {
                if (!(m instanceof Bundle)) continue;
                String s = str(((Bundle) m).getCharSequence("text"));
                if (!s.isEmpty()) bodies.add(s);
            }
        }
        if (bodies.isEmpty() && !text.isEmpty()) bodies.add((title.isEmpty() ? "" : title + ". ") + text);

        String app = appName(sbn.getPackageName());
        // Test builds: notifications posted from the Mac all come from "Shell"; their title stands in for the app.
        if ("com.android.shell".equals(sbn.getPackageName()) && !title.isEmpty()) app = title;
        boolean added = false;
        List<String> seen = new ArrayList<>();
        for (String body : bodies) {
            if (seen.contains(body) || !MONEY.matcher(body).find()) continue;
            seen.add(body);
            added |= store(sbn.getPackageName(), app, body, sbn.getPostTime());
        }
        if (added) sendBroadcast(new Intent(ACTION_NEW).setPackage(getPackageName()));
    }

    private String appName(String pkg) {
        try { return String.valueOf(getPackageManager().getApplicationLabel(getPackageManager().getApplicationInfo(pkg, 0))); }
        catch (Exception e) { return pkg; }
    }

    private static String str(CharSequence c) { return c == null ? "" : c.toString().replace('\n', ' ').replaceAll("\\s+", " ").trim(); }

    /** Appends one entry; returns false if the very same text was already stored recently (apps re-post). */
    private synchronized boolean store(String pkg, String app, String body, long time) {
        SharedPreferences sp = getSharedPreferences(PREFS, MODE_PRIVATE);
        JSONArray old = read(sp), out = new JSONArray();
        long cutoff = System.currentTimeMillis() - KEEP_MS;
        try {
            for (int i = 0; i < old.length(); i++) {
                JSONObject o = old.getJSONObject(i);
                if (o.optLong("time") < cutoff) continue;
                if (o.optString("body").equals(body) && Math.abs(o.optLong("time") - time) < 6 * 3600 * 1000) return false;
                out.put(o);
            }
            JSONObject o = new JSONObject();
            o.put("pkg", pkg); o.put("app", app); o.put("body", body); o.put("time", time);
            out.put(o);
            while (out.length() > KEEP) out.remove(0);
            sp.edit().putString(KEY, out.toString()).apply();
            return true;
        } catch (Exception e) { return false; }
    }

    static JSONArray read(SharedPreferences sp) {
        try { return new JSONArray(sp.getString(KEY, "[]")); } catch (Exception e) { return new JSONArray(); }
    }
}
