package com.almohader.warehouse;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.swiperefreshlayout.widget.SwipeRefreshLayout;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executor;

public class MainActivity extends AppCompatActivity {

    private static final String APP_URL = "https://ais-pre-msboo6h6gsmdfuwrjyp3qo-1061182592871.europe-west2.run.app";
    private static final String BIO_PREFS = "almohader_owner_biometric";
    private static final String BIO_TOKEN_KEY = "owner_bio_token";
    private static final int FILE_CHOOSER_REQUEST = 1001;
    private static final int MEDIA_PERMISSION_REQUEST = 1002;

    private WebView webView;
    private SwipeRefreshLayout swipeRefresh;
    private ProgressBar progressBar;
    private LinearLayout errorLayout;
    private LinearLayout splashOverlay;
    private final Handler splashHandler = new Handler(Looper.getMainLooper());
    private boolean splashDismissed = false;
    private boolean splashPolling = false;
    private long splashStartedAt = 0L;

    private ValueCallback<Uri[]> fileUploadCallback;
    private PermissionRequest pendingPermissionRequest;

    private class BiometricBridge {
        private final SharedPreferences prefs;

        BiometricBridge(Context ctx) {
            this.prefs = ctx.getSharedPreferences(BIO_PREFS, Context.MODE_PRIVATE);
        }

        @JavascriptInterface
        public boolean isAvailable() {
            try {
                BiometricManager bm = BiometricManager.from(MainActivity.this);
                int weakOrDevice = bm.canAuthenticate(
                        BiometricManager.Authenticators.BIOMETRIC_WEAK
                                | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                );
                if (weakOrDevice == BiometricManager.BIOMETRIC_SUCCESS) return true;
                int weakOnly = bm.canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_WEAK);
                return weakOnly == BiometricManager.BIOMETRIC_SUCCESS;
            } catch (Exception e) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean hasToken() {
            String t = prefs.getString(BIO_TOKEN_KEY, "");
            return t != null && !t.trim().isEmpty();
        }

        @JavascriptInterface
        public String getToken() {
            String t = prefs.getString(BIO_TOKEN_KEY, "");
            return t == null ? "" : t;
        }

        @JavascriptInterface
        public void saveToken(String token) {
            prefs.edit().putString(BIO_TOKEN_KEY, token == null ? "" : token.trim()).apply();
        }

        @JavascriptInterface
        public void clearToken() {
            prefs.edit().remove(BIO_TOKEN_KEY).apply();
        }

        @JavascriptInterface
        public void authenticate(String callbackId, String title, String subtitle) {
            runOnUiThread(() -> {
                try {
                    Executor executor = ContextCompat.getMainExecutor(MainActivity.this);
                    BiometricPrompt prompt = new BiometricPrompt(
                            MainActivity.this,
                            executor,
                            new BiometricPrompt.AuthenticationCallback() {
                                @Override
                                public void onAuthenticationSucceeded(@NonNull BiometricPrompt.AuthenticationResult result) {
                                    sendBiometricResult(callbackId, true, "");
                                }

                                @Override
                                public void onAuthenticationError(int errorCode, @NonNull CharSequence errString) {
                                    sendBiometricResult(callbackId, false, errString.toString());
                                }

                                @Override
                                public void onAuthenticationFailed() {
                                    // Let user retry inside system dialog
                                }
                            }
                    );

                    String safeTitle = (title == null || title.trim().isEmpty()) ? "الدخول بالبصمة" : title;
                    String safeSubtitle = (subtitle == null || subtitle.trim().isEmpty()) ? "Al-Mohader" : subtitle;
                    BiometricManager bm = BiometricManager.from(MainActivity.this);
                    int weakOrDevice = bm.canAuthenticate(
                            BiometricManager.Authenticators.BIOMETRIC_WEAK
                                    | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                    );

                    BiometricPrompt.PromptInfo.Builder builder = new BiometricPrompt.PromptInfo.Builder()
                            .setTitle(safeTitle)
                            .setSubtitle(safeSubtitle);
                    if (weakOrDevice == BiometricManager.BIOMETRIC_SUCCESS) {
                        builder.setAllowedAuthenticators(
                                BiometricManager.Authenticators.BIOMETRIC_WEAK
                                        | BiometricManager.Authenticators.DEVICE_CREDENTIAL
                        );
                    } else {
                        builder.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK)
                                .setNegativeButtonText("إلغاء");
                    }

                    prompt.authenticate(builder.build());
                } catch (Exception e) {
                    sendBiometricResult(callbackId, false, "تعذر تشغيل مستشعر البصمة على هذا الهاتف.");
                }
            });
        }
    }

    private class BlobDownloadBridge {
        @JavascriptInterface
        public void saveBase64File(String base64Data, String filename, String mimeType) {
            if (base64Data == null || base64Data.trim().isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    String cleanName = (filename == null || filename.trim().isEmpty())
                            ? ("almohader_" + System.currentTimeMillis() + ".xlsx")
                            : filename.replaceAll("[\\\\/:*?\"<>|]", "_");
                    String safeMime = (mimeType == null || mimeType.trim().isEmpty())
                            ? "application/octet-stream"
                            : mimeType;
                    String payload = base64Data.contains(",")
                            ? base64Data.substring(base64Data.indexOf(',') + 1)
                            : base64Data;
                    byte[] bytes = Base64.decode(payload, Base64.DEFAULT);

                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        ContentValues values = new ContentValues();
                        values.put(MediaStore.Downloads.DISPLAY_NAME, cleanName);
                        values.put(MediaStore.Downloads.MIME_TYPE, safeMime);
                        values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                        Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                        if (uri != null) {
                            try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                                if (os != null) {
                                    os.write(bytes);
                                    os.flush();
                                }
                            }
                        }
                    } else {
                        File downloads = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                        if (!downloads.exists()) downloads.mkdirs();
                        File outFile = new File(downloads, cleanName);
                        try (FileOutputStream fos = new FileOutputStream(outFile)) {
                            fos.write(bytes);
                            fos.flush();
                        }
                    }
                    Toast.makeText(MainActivity.this, cleanName, Toast.LENGTH_SHORT).show();
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "تعذر حفظ الملف", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    private WebView printWebViewRef;

    private class PrintBridge {
        @JavascriptInterface
        public void printHtml(String html, String jobName, boolean landscape) {
            if (html == null || html.trim().isEmpty()) return;
            runOnUiThread(() -> {
                try {
                    WebView printWebView = new WebView(MainActivity.this);
                    printWebViewRef = printWebView;
                    WebSettings pSettings = printWebView.getSettings();
                    pSettings.setJavaScriptEnabled(false);
                    pSettings.setLoadWithOverviewMode(true);
                    pSettings.setUseWideViewPort(true);
                    printWebView.setWebViewClient(new WebViewClient() {
                        @Override
                        public void onPageFinished(WebView view, String url) {
                            try {
                                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                                if (pm == null) return;
                                String safeJob = (jobName == null || jobName.trim().isEmpty()) ? "Al-Mohader" : jobName.trim();
                                PrintDocumentAdapter adapter = view.createPrintDocumentAdapter(safeJob);
                                PrintAttributes.Builder builder = new PrintAttributes.Builder();
                                builder.setMediaSize(landscape
                                        ? PrintAttributes.MediaSize.ISO_A4.asLandscape()
                                        : PrintAttributes.MediaSize.ISO_A4.asPortrait());
                                builder.setMinMargins(PrintAttributes.Margins.NO_MARGINS);
                                pm.print(safeJob, adapter, builder.build());
                            } catch (Exception e) {
                                Toast.makeText(MainActivity.this, "تعذر فتح الطباعة", Toast.LENGTH_SHORT).show();
                            }
                        }
                    });
                    printWebView.loadDataWithBaseURL(APP_URL, html, "text/html", "UTF-8", null);
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "تعذر فتح الطباعة", Toast.LENGTH_SHORT).show();
                }
            });
        }
    }

    private void injectBlobDownloadInterceptor() {
        if (webView == null) return;
        String js = "(function(){"
                + "if(window.__almohaderBlobHooked)return;window.__almohaderBlobHooked=true;"
                + "document.addEventListener('click',function(e){"
                + "var a=e.target&&e.target.closest?e.target.closest('a[download]'):null;"
                + "if(!a||!a.href)return;"
                + "if(a.href.indexOf('blob:')===0){"
                + "e.preventDefault();var fn=a.getAttribute('download')||'export.xlsx';"
                + "fetch(a.href).then(function(r){return r.blob();}).then(function(b){"
                + "var fr=new FileReader();fr.onloadend=function(){"
                + "if(window.AlMohaderDownloads){window.AlMohaderDownloads.saveBase64File(fr.result,fn,b.type||'application/octet-stream');}"
                + "};fr.readAsDataURL(b);}).catch(function(){});"
                + "}else if(a.href.indexOf('data:')===0){"
                + "e.preventDefault();var fn2=a.getAttribute('download')||'export.dat';"
                + "var m=a.href.match(/^data:([^;,]+)/);"
                + "if(window.AlMohaderDownloads){window.AlMohaderDownloads.saveBase64File(a.href,fn2,m?m[1]:'application/octet-stream');}"
                + "}},true);})();";
        webView.evaluateJavascript(js, null);
    }

    private void sendBiometricResult(String callbackId, boolean success, String errorMessage) {
        if (webView == null) return;
        String safeId = JSONObject.quote(callbackId == null ? "" : callbackId);
        String safeErr = JSONObject.quote(errorMessage == null ? "" : errorMessage);
        String js = "if (window.__almohaderBiometricCallback) { window.__almohaderBiometricCallback("
                + safeId + ", " + (success ? "true" : "false") + ", " + safeErr + "); }";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);

        webView = findViewById(R.id.webView);
        swipeRefresh = findViewById(R.id.swipeRefresh);
        progressBar = findViewById(R.id.progressBar);
        errorLayout = findViewById(R.id.errorLayout);
        splashOverlay = findViewById(R.id.splashOverlay);
        Button retryButton = findViewById(R.id.retryButton);
        splashStartedAt = System.currentTimeMillis();

        swipeRefresh.setColorSchemeColors(0xFF2E3A87, 0xFF0E7CC4);
        swipeRefresh.setOnRefreshListener(() -> webView.reload());
        swipeRefresh.setOnChildScrollUpCallback((parent, child) -> webView.getScrollY() > 0);

        retryButton.setOnClickListener(v -> {
            errorLayout.setVisibility(View.GONE);
            webView.setVisibility(View.VISIBLE);
            showSplashForRetry();
            webView.loadUrl(APP_URL);
        });

        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        cookieManager.setAcceptThirdPartyCookies(webView, true);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setLoadWithOverviewMode(true);
        settings.setUseWideViewPort(true);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);
        settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        settings.setUserAgentString(settings.getUserAgentString() + " AlMohaderApp/2.4.7");

        webView.addJavascriptInterface(new BiometricBridge(this), "AlMohaderBiometric");
        webView.addJavascriptInterface(new BlobDownloadBridge(), "AlMohaderDownloads");
        webView.addJavascriptInterface(new PrintBridge(), "AlMohaderPrint");

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme() == null ? "" : uri.getScheme().toLowerCase();
                String host = uri.getHost() == null ? "" : uri.getHost().toLowerCase();

                if ("tel".equals(scheme) || "mailto".equals(scheme) || "whatsapp".equals(scheme)
                        || "tg".equals(scheme) || "intent".equals(scheme)
                        || host.contains("wa.me") || host.contains("whatsapp.com")
                        || host.equals("t.me") || host.endsWith(".t.me") || host.contains("telegram.me")) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                        return true;
                    } catch (ActivityNotFoundException ignored) {
                        return true;
                    }
                }
                return false;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                errorLayout.setVisibility(View.GONE);
                webView.setVisibility(View.VISIBLE);
                if (splashDismissed) {
                    progressBar.setVisibility(View.VISIBLE);
                } else {
                    startSplashReadyPoll();
                }
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                progressBar.setVisibility(View.GONE);
                swipeRefresh.setRefreshing(false);
                CookieManager.getInstance().flush();
                injectBlobDownloadInterceptor();
                if (!splashDismissed) {
                    startSplashReadyPoll();
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && request.isForMainFrame()) {
                    swipeRefresh.setRefreshing(false);
                    progressBar.setVisibility(View.GONE);
                    dismissSplashImmediate();
                    webView.setVisibility(View.GONE);
                    errorLayout.setVisibility(View.VISIBLE);
                }
            }

            @SuppressWarnings("deprecation")
            @Override
            public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
                    swipeRefresh.setRefreshing(false);
                    progressBar.setVisibility(View.GONE);
                    dismissSplashImmediate();
                    webView.setVisibility(View.GONE);
                    errorLayout.setVisibility(View.VISIBLE);
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onProgressChanged(WebView view, int newProgress) {
                progressBar.setProgress(newProgress);
                if (newProgress >= 100) {
                    progressBar.setVisibility(View.GONE);
                }
            }

            @Override
            public boolean onShowFileChooser(
                    WebView view,
                    ValueCallback<Uri[]> filePathCallback,
                    FileChooserParams fileChooserParams
            ) {
                if (fileUploadCallback != null) {
                    fileUploadCallback.onReceiveValue(null);
                }
                fileUploadCallback = filePathCallback;
                try {
                    Intent intent = fileChooserParams.createIntent();
                    startActivityForResult(intent, FILE_CHOOSER_REQUEST);
                } catch (Exception e) {
                    fileUploadCallback = null;
                    Intent fallback = new Intent(Intent.ACTION_GET_CONTENT);
                    fallback.addCategory(Intent.CATEGORY_OPENABLE);
                    fallback.setType("*/*");
                    startActivityForResult(Intent.createChooser(fallback, "Al-Mohader"), FILE_CHOOSER_REQUEST);
                }
                return true;
            }

            @Override
            public void onPermissionRequest(PermissionRequest request) {
                List<String> needed = new ArrayList<>();
                for (String res : request.getResources()) {
                    if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)
                            && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.RECORD_AUDIO)
                            != PackageManager.PERMISSION_GRANTED) {
                        needed.add(Manifest.permission.RECORD_AUDIO);
                    }
                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)
                            && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA)
                            != PackageManager.PERMISSION_GRANTED) {
                        needed.add(Manifest.permission.CAMERA);
                    }
                }
                if (needed.isEmpty()) {
                    request.grant(request.getResources());
                } else {
                    pendingPermissionRequest = request;
                    ActivityCompat.requestPermissions(
                            MainActivity.this,
                            needed.toArray(new String[0]),
                            MEDIA_PERMISSION_REQUEST
                    );
                }
            }

            @Override
            public void onPermissionRequestCanceled(PermissionRequest request) {
                if (pendingPermissionRequest == request) {
                    pendingPermissionRequest = null;
                }
            }
        });

        webView.setDownloadListener(new DownloadListener() {
            @Override
            public void onDownloadStart(String url, String userAgent, String contentDisposition, String mimetype, long contentLength) {
                try {
                    DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
                    req.setMimeType(mimetype);
                    String cookies = CookieManager.getInstance().getCookie(url);
                    if (cookies != null) {
                        req.addRequestHeader("cookie", cookies);
                    }
                    req.addRequestHeader("User-Agent", userAgent);
                    String fileName = URLUtil.guessFileName(url, contentDisposition, mimetype);
                    req.setTitle(fileName);
                    req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                    req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                    DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                    if (dm != null) {
                        dm.enqueue(req);
                        Toast.makeText(MainActivity.this, fileName, Toast.LENGTH_SHORT).show();
                    }
                } catch (Exception e) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
                    } catch (Exception ignored) {
                    }
                }
            }
        });

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                if (webView.canGoBack()) {
                    webView.goBack();
                } else {
                    setEnabled(false);
                    getOnBackPressedDispatcher().onBackPressed();
                }
            }
        });

        if (savedInstanceState != null) {
            webView.restoreState(savedInstanceState);
        } else {
            webView.loadUrl(APP_URL);
        }
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle outState) {
        super.onSaveInstanceState(outState);
        webView.saveState(outState);
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == FILE_CHOOSER_REQUEST && fileUploadCallback != null) {
            Uri[] results = null;
            if (resultCode == Activity.RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int count = data.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        results[i] = data.getClipData().getItemAt(i).getUri();
                    }
                } else if (data.getData() != null) {
                    results = new Uri[]{data.getData()};
                }
            }
            fileUploadCallback.onReceiveValue(results);
            fileUploadCallback = null;
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == MEDIA_PERMISSION_REQUEST && pendingPermissionRequest != null) {
            boolean allGranted = grantResults.length > 0;
            for (int gr : grantResults) {
                if (gr != PackageManager.PERMISSION_GRANTED) {
                    allGranted = false;
                    break;
                }
            }
            if (allGranted) {
                pendingPermissionRequest.grant(pendingPermissionRequest.getResources());
            } else {
                pendingPermissionRequest.deny();
            }
            pendingPermissionRequest = null;
        }
    }

    private void showSplashForRetry() {
        splashDismissed = false;
        splashStartedAt = System.currentTimeMillis();
        if (splashOverlay != null) {
            splashOverlay.animate().cancel();
            splashOverlay.setAlpha(1f);
            splashOverlay.setVisibility(View.VISIBLE);
        }
        startSplashReadyPoll();
    }

    private void dismissSplashImmediate() {
        splashDismissed = true;
        splashPolling = false;
        splashHandler.removeCallbacksAndMessages(null);
        if (splashOverlay != null) {
            splashOverlay.animate().cancel();
            splashOverlay.setVisibility(View.GONE);
        }
    }

    private void dismissSplashSmoothly() {
        if (splashDismissed) return;
        splashDismissed = true;
        splashPolling = false;
        splashHandler.removeCallbacksAndMessages(null);
        if (splashOverlay == null) return;
        splashOverlay.animate()
                .alpha(0f)
                .setDuration(260)
                .withEndAction(() -> splashOverlay.setVisibility(View.GONE))
                .start();
    }

    private void startSplashReadyPoll() {
        if (splashDismissed || splashPolling || webView == null) return;
        splashPolling = true;
        splashHandler.postDelayed(this::pollAppMounted, 200);
    }

    private void pollAppMounted() {
        if (splashDismissed || webView == null) {
            splashPolling = false;
            return;
        }
        long elapsed = System.currentTimeMillis() - splashStartedAt;
        if (elapsed >= 20000L) {
            dismissSplashSmoothly();
            return;
        }
        webView.evaluateJavascript(
                "(function(){try{var r=document.getElementById('root');if(r&&r.children&&r.children.length>0)return 'READY';return 'WAIT';}catch(e){return 'WAIT';}})()",
                value -> {
                    if (splashDismissed) return;
                    if (value != null && value.contains("READY")) {
                        splashHandler.postDelayed(this::dismissSplashSmoothly, 150);
                    } else {
                        splashHandler.postDelayed(this::pollAppMounted, 260);
                    }
                }
        );
    }

    @Override
    protected void onDestroy() {
        splashHandler.removeCallbacksAndMessages(null);
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }
}
