package com.sonseo.os;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Application;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;

import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.annotation.Config;

import java.io.File;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 35)
public class UpdaterTest {
    private final Application c = RuntimeEnvironment.getApplication();

    @Before
    public void rest() {
        Updater.set("");
    }

    private File found(String name, long version) {
        File file = new File(c.getCacheDir(), "found.apk");
        PackageInfo info = new PackageInfo();
        info.packageName = name;
        info.setLongVersionCode(version);
        shadowOf(c.getPackageManager()).setPackageArchiveInfo(file.getPath(), info);
        return file;
    }

    private void answer(int status, Intent more) {
        Intent answer = new Intent(Updater.RESULT).putExtra(PackageInstaller.EXTRA_STATUS, status);
        if (more != null) answer.putExtra(Intent.EXTRA_INTENT, more);
        new AlarmReceiver().onReceive(c, answer);
    }

    @Test
    public void onlyALaterVersionOfThisAppIsTaken() {
        long now = Updater.version(c);
        assertTrue(Updater.newer(c, found(c.getPackageName(), now + 1)));
        assertFalse(Updater.newer(c, found(c.getPackageName(), now)));
        assertFalse(Updater.newer(c, found("com.other", now + 1)));
        assertFalse(Updater.newer(c, new File(c.getCacheDir(), "page.html")));
    }

    @Test
    public void thePhonesOwnQuestionIsShownAndANoEndsQuietly() {
        Updater.set("install");
        answer(PackageInstaller.STATUS_PENDING_USER_ACTION, new Intent("ask"));
        assertEquals("ask", shadowOf(c).getNextStartedActivity().getAction());
        assertEquals("install", Updater.step());
        answer(PackageInstaller.STATUS_FAILURE_ABORTED, null);
        assertEquals("", Updater.step());
        Updater.set("install");
        answer(PackageInstaller.STATUS_FAILURE_CONFLICT, null);
        assertEquals("fail:phone", Updater.step());
        // A given-up try answers while the next one is on its way.
        Updater.set("get");
        answer(PackageInstaller.STATUS_FAILURE_ABORTED, null);
        assertEquals("get", Updater.step());
    }

    @Test
    public void theNoticeComesOnceAndOnlyAfterTheButton() {
        NotificationManager notices = c.getSystemService(NotificationManager.class);
        Intent replaced = new Intent(Intent.ACTION_MY_PACKAGE_REPLACED);
        new AlarmReceiver().onReceive(c, replaced);
        assertNull(shadowOf(notices).getNotification(Phone.UPDATED));
        Phone.store(c).edit().putBoolean("updating", true).commit();
        new AlarmReceiver().onReceive(c, replaced);
        assertNotNull(shadowOf(notices).getNotification(Phone.UPDATED));
        notices.cancelAll();
        new AlarmReceiver().onReceive(c, replaced);
        assertNull(shadowOf(notices).getNotification(Phone.UPDATED));
    }

    @Test
    public void aBuildWithoutTheSmallFontsKeepsTheOnesItHas() throws Exception {
        File kept = new File(c.getFilesDir(), Updater.FONTS[0]);
        java.nio.file.Files.write(kept.toPath(), new byte[] {7});
        Updater.keepFonts(c);
        assertEquals(1, kept.length());
        assertFalse(new File(c.getFilesDir(), Updater.FONTS[0] + ".part").exists());
    }
}
