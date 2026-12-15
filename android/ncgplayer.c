/*
 * NCG Player for Android. Built without the Android SDK: a NativeActivity whose native code uses JNI to
 * replace the native surface with a full-screen WebView that opens the built-in start page
 * (file:///android_asset/index.html). That page pairs the screen and then opens the passenger display.
 */
#include <jni.h>

struct ANativeActivity;
typedef struct ANativeActivityCallbacks {
  void (*onStart)(struct ANativeActivity*);
  void (*onResume)(struct ANativeActivity*);
  void* (*onSaveInstanceState)(struct ANativeActivity*, __SIZE_TYPE__*);
  void (*onPause)(struct ANativeActivity*);
  void (*onStop)(struct ANativeActivity*);
  void (*onDestroy)(struct ANativeActivity*);
  void (*onWindowFocusChanged)(struct ANativeActivity*, int);
  void (*onNativeWindowCreated)(struct ANativeActivity*, void*);
  void (*onNativeWindowResized)(struct ANativeActivity*, void*);
  void (*onNativeWindowRedrawNeeded)(struct ANativeActivity*, void*);
  void (*onNativeWindowDestroyed)(struct ANativeActivity*, void*);
  void (*onInputQueueCreated)(struct ANativeActivity*, void*);
  void (*onInputQueueDestroyed)(struct ANativeActivity*, void*);
  void (*onContentRectChanged)(struct ANativeActivity*, const void*);
  void (*onConfigurationChanged)(struct ANativeActivity*);
  void (*onLowMemory)(struct ANativeActivity*);
} ANativeActivityCallbacks;
typedef struct ANativeActivity {
  ANativeActivityCallbacks* callbacks;
  JavaVM* vm;
  JNIEnv* env;
  jobject clazz;              /* the NativeActivity instance */
  const char* internalDataPath;
  const char* externalDataPath;
  int sdkVersion;
  void* instance;
  void* assetManager;
  const char* obbPath;
} ANativeActivity;

static jobject g_web = 0;

/* Any Java exception is cleared so one failed optional call never crashes the app. */
static int ok(JNIEnv* e) { if ((*e)->ExceptionCheck(e)) { (*e)->ExceptionDescribe(e); (*e)->ExceptionClear(e); return 0; } return 1; }
static jmethodID mid(JNIEnv* e, jclass c, const char* n, const char* s) { jmethodID m = c ? (*e)->GetMethodID(e, c, n, s) : 0; ok(e); return m; }
static jclass cls(JNIEnv* e, const char* n) { jclass c = (*e)->FindClass(e, n); ok(e); return c; }

static void call_void_i(JNIEnv* e, jobject o, jclass c, const char* n, jint v) { jmethodID m = mid(e, c, n, "(I)V"); if (o && m) { (*e)->CallVoidMethod(e, o, m, v); ok(e); } }
static void call_void_z(JNIEnv* e, jobject o, jclass c, const char* n, jboolean v) { jmethodID m = mid(e, c, n, "(Z)V"); if (o && m) { (*e)->CallVoidMethod(e, o, m, v); ok(e); } }
static void call_void_o(JNIEnv* e, jobject o, jclass c, const char* n, const char* sig, jobject v) { jmethodID m = mid(e, c, n, sig); if (o && m) { (*e)->CallVoidMethod(e, o, m, v); ok(e); } }

static jobject window_of(JNIEnv* e, jobject act) {
  jclass A = (*e)->GetObjectClass(e, act);
  jmethodID m = mid(e, A, "getWindow", "()Landroid/view/Window;");
  jobject w = m ? (*e)->CallObjectMethod(e, act, m) : 0; ok(e); return w;
}

/* Full screen with the status and navigation bars hidden ("sticky immersive"). */
static void immersive(JNIEnv* e, jobject act) {
  jobject win = window_of(e, act); if (!win) return;
  jclass W = cls(e, "android/view/Window");
  jmethodID gd = mid(e, W, "getDecorView", "()Landroid/view/View;");
  jobject decor = gd ? (*e)->CallObjectMethod(e, win, gd) : 0; ok(e);
  call_void_i(e, decor, cls(e, "android/view/View"), "setSystemUiVisibility", 0x1706);
}

static void onFocus(ANativeActivity* a, int has) { if (has) immersive(a->env, a->clazz); }
static void onResume(ANativeActivity* a) {
  JNIEnv* e = a->env; immersive(e, a->clazz);
  if (g_web) { jclass WV = cls(e, "android/webkit/WebView"); jmethodID m = mid(e, WV, "onResume", "()V"); if (m) { (*e)->CallVoidMethod(e, g_web, m); ok(e); } }
}
static void onDestroy(ANativeActivity* a) { if (g_web) { (*a->env)->DeleteGlobalRef(a->env, g_web); g_web = 0; } }

__attribute__((visibility("default")))
void ANativeActivity_onCreate(ANativeActivity* a, void* saved, __SIZE_TYPE__ savedSize) {
  (void)saved; (void)savedSize;
  JNIEnv* e = a->env; jobject act = a->clazz;
  a->callbacks->onWindowFocusChanged = onFocus;
  a->callbacks->onResume = onResume;
  a->callbacks->onDestroy = onDestroy;

  /* 1. Give the window back to normal views: NativeActivity claimed its surface and input before calling us. */
  jobject win = window_of(e, act);
  jclass W = cls(e, "android/view/Window");
  call_void_o(e, win, W, "takeSurface", "(Landroid/view/SurfaceHolder$Callback2;)V", 0);
  call_void_o(e, win, W, "takeInputQueue", "(Landroid/view/InputQueue$Callback;)V", 0);
  call_void_i(e, win, W, "setFormat", 0);              /* PixelFormat.UNKNOWN: back to the default format */
  call_void_i(e, win, W, "addFlags", 0x80 | 0x400);   /* FLAG_KEEP_SCREEN_ON | FLAG_FULLSCREEN */

  /* 2. The WebView. */
  jclass WV = cls(e, "android/webkit/WebView");
  jmethodID dbg = WV ? (*e)->GetStaticMethodID(e, WV, "setWebContentsDebuggingEnabled", "(Z)V") : 0; ok(e);
  if (dbg) { (*e)->CallStaticVoidMethod(e, WV, dbg, JNI_TRUE); ok(e); }
  jmethodID ctor = mid(e, WV, "<init>", "(Landroid/content/Context;)V");
  jobject web = ctor ? (*e)->NewObject(e, WV, ctor, act) : 0;
  if (!ok(e) || !web) return;
  g_web = (*e)->NewGlobalRef(e, web);

  jmethodID gs = mid(e, WV, "getSettings", "()Landroid/webkit/WebSettings;");
  jobject st = gs ? (*e)->CallObjectMethod(e, web, gs) : 0; ok(e);
  jclass S = cls(e, "android/webkit/WebSettings");
  call_void_z(e, st, S, "setJavaScriptEnabled", JNI_TRUE);
  call_void_z(e, st, S, "setDomStorageEnabled", JNI_TRUE);
  call_void_z(e, st, S, "setDatabaseEnabled", JNI_TRUE);
  call_void_z(e, st, S, "setMediaPlaybackRequiresUserGesture", JNI_FALSE);
  call_void_z(e, st, S, "setAllowFileAccess", JNI_TRUE);
  call_void_z(e, st, S, "setLoadWithOverviewMode", JNI_TRUE);
  call_void_z(e, st, S, "setUseWideViewPort", JNI_TRUE);
  call_void_i(e, st, S, "setMixedContentMode", 0);    /* MIXED_CONTENT_ALWAYS_ALLOW */
  call_void_i(e, st, S, "setTextZoom", 100);          /* ignore the phone's font-size setting */
  call_void_i(e, st, S, "setCacheMode", -1);          /* LOAD_DEFAULT */

  /* Plain WebViewClient / WebChromeClient: every link and redirect stays inside the app. */
  jclass VC = cls(e, "android/webkit/WebViewClient");
  jmethodID vcc = mid(e, VC, "<init>", "()V");
  if (vcc) { jobject c = (*e)->NewObject(e, VC, vcc); if (ok(e)) call_void_o(e, web, WV, "setWebViewClient", "(Landroid/webkit/WebViewClient;)V", c); }
  jclass CC = cls(e, "android/webkit/WebChromeClient");
  jmethodID ccc = mid(e, CC, "<init>", "()V");
  if (ccc) { jobject c = (*e)->NewObject(e, CC, ccc); if (ok(e)) call_void_o(e, web, WV, "setWebChromeClient", "(Landroid/webkit/WebChromeClient;)V", c); }

  jclass V = cls(e, "android/view/View");
  call_void_i(e, web, WV, "setBackgroundColor", (jint)0xFF070C17);
  call_void_z(e, web, V, "setKeepScreenOn", JNI_TRUE);
  call_void_z(e, web, V, "setFocusable", JNI_TRUE);
  call_void_z(e, web, V, "setFocusableInTouchMode", JNI_TRUE);

  jclass A = (*e)->GetObjectClass(e, act);
  call_void_o(e, act, A, "setContentView", "(Landroid/view/View;)V", web);
  jmethodID rf = mid(e, V, "requestFocus", "()Z"); if (rf) { (*e)->CallBooleanMethod(e, web, rf); ok(e); }

  jstring url = (*e)->NewStringUTF(e, "file:///android_asset/index.html");
  call_void_o(e, web, WV, "loadUrl", "(Ljava/lang/String;)V", url);
  immersive(e, act);
}
