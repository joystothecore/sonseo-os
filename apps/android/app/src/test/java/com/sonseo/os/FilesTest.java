package com.sonseo.os;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebView;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35)
public class FilesTest {
    private static final Uri ONE = Uri.parse("content://syn/1");
    private static final Uri TWO = Uri.parse("content://syn/2");
    private MainActivity app;
    private WebView web;
    private Uri[] got;
    private int answers;

    @Before
    public void open() {
        app = Robolectric.buildActivity(MainActivity.class).setup().get();
        web = find(app.findViewById(android.R.id.content));
    }

    private static WebView find(View v) {
        if (v instanceof WebView w) return w;
        if (v instanceof ViewGroup g) {
            for (int i = 0; i < g.getChildCount(); i++) {
                WebView w = find(g.getChildAt(i));
                if (w != null) return w;
            }
        }
        return null;
    }

    private Intent ask(String type) {
        web.getWebChromeClient().onShowFileChooser(web, files -> {
            got = files;
            answers++;
        }, new WebChromeClient.FileChooserParams() {
            @Override public int getMode() { return MODE_OPEN_MULTIPLE; }
            @Override public String[] getAcceptTypes() { return new String[] {type}; }
            @Override public boolean isCaptureEnabled() { return false; }
            @Override public CharSequence getTitle() { return null; }
            @Override public String getFilenameHint() { return null; }
            @Override public Intent createIntent() { return new Intent(); }
        });
        return shadowOf(app).getNextStartedActivityForResult().intent;
    }

    private void answer(Intent asked, int result, Intent data) {
        shadowOf(app).receiveResult(asked, result, data);
    }

    @Test
    public void severalPicturesReachThePageInOrder() {
        Intent list = ask("image/*");
        Intent pick = list.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
        // The gallery and Google Photos answer to this one, the phone's list of files does not.
        assertEquals(Intent.ACTION_PICK, pick.getAction());
        assertEquals("image/*", pick.getType());
        ClipData many = ClipData.newRawUri("", ONE);
        many.addItem(new ClipData.Item(TWO));
        Intent data = new Intent();
        data.setClipData(many);
        answer(list, Activity.RESULT_OK, data);
        assertArrayEquals(new Uri[] {ONE, TWO}, got);
    }

    @Test
    public void thePageAlwaysHearsBackOnce() {
        Intent list = ask("");
        assertEquals("*/*", list.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class).getType());
        assertNull(list.getParcelableArrayExtra(Intent.EXTRA_INITIAL_INTENTS, Intent.class));
        answer(list, Activity.RESULT_CANCELED, null);
        assertNull(got);
        assertEquals(1, answers);
        // Another app must not hand over a file that belongs to this one.
        answer(ask(""), Activity.RESULT_OK, new Intent().setData(Uri.parse("file:///data/data/com.sonseo.os/x")));
        assertNull(got);
        assertEquals(2, answers);
    }

    @Test
    public void onlyOurOwnFilesAreSaved() {
        var listener = shadowOf(web).getDownloadListener();
        var manager = shadowOf(app.getSystemService(DownloadManager.class));
        listener.onDownloadStart("https://other.test/a?name=a.png", "", "", "image/png", 1);
        assertEquals(0, manager.getRequestCount());
        listener.onDownloadStart("https://" + Sync.HOST + "/api/memos/files/syn?name=..%2F%EA%B2%AC%EB%B3%B8.png&save=1", "", "", "image/png", 1);
        assertEquals(1, manager.getRequestCount());
        assertEquals("file.. 견본.png", shadowOf(manager.getRequest(0)).getTitle().toString());
    }

    @Test
    public void aVideoFillsTheScreenAndBackBringsThePageBack() {
        View film = new View(app);
        int[] ended = {0};
        web.getWebChromeClient().onShowCustomView(film, () -> ended[0]++);
        assertNotNull(film.getParent());
        web.getWebChromeClient().onHideCustomView();
        assertNull(film.getParent());
        assertEquals(1, ended[0]);
    }
}
