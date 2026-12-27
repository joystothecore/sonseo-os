package com.sonseo.os;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.util.SizeF;

import java.time.Instant;
import java.time.ZonedDateTime;
import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * The widget as one picture, because a widget cannot use the app's pixel fonts in its
 * own text. All sizes are in dp. The approved drawing is 372 x 184 and 176 x 184.
 */
final class Picture {
    private static final int GROUND = 0xff3b2f4e;
    private static final int OUTLINE = 0xff1e1030;
    private static final int TEXT = 0xffeae2ee;
    private static final int TEXT_SUB = 0xffcbbbdd;
    private static final int ACCENT = 0xffc586ff;
    private static final int ACCENT_SOFT = 0xffd5a6ff;
    private static final int ACCENT_DEEP = 0xff7438ad;
    private static final int BEVEL = 0xffe3c2ff;
    private static final float EDGE = 4;
    private static final float BUTTON = 48;
    /** The approved sizes. A larger widget shows the same drawing larger, not emptier. */
    private static final SizeF WIDE = new SizeF(372, 184);
    private static final SizeF NARROW = new SizeF(176, 184);

    final Bitmap bitmap;
    /** The size of the drawing in its own units, which the places below are in. */
    final float w;
    final float h;
    /** Where the buttons are, or null when the picture has none. */
    RectF main;
    RectF other;

    private final Context c;
    private final Canvas canvas;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Typeface big;
    private final Typeface small;
    private final Typeface thin;

    /** @param zoom how large the owner wants the contents, 1 being as approved */
    Picture(Context c, Face face, SizeF size, float zoom, float density, long now) {
        this.c = c;
        big = c.getResources().getFont(R.font.title);
        small = font("pfstardust-extrabold.ttf");
        thin = font("pfstardust-regular.ttf");
        // By shape first: a fold may name the size on its large screen and show it on the small one.
        boolean wide = size.getWidth() >= 240 && size.getWidth() >= size.getHeight() * 1.25f;
        SizeF usual = wide ? WIDE : NARROW;
        float scale = Math.max(1, Math.min(size.getWidth() / usual.getWidth(), size.getHeight() / usual.getHeight()));
        scale *= zoom;
        // Never so large that the words or the button lose their place.
        scale = Math.min(scale, Math.min(size.getWidth() / (wide ? 240 : 110), size.getHeight() / 100));
        w = size.getWidth() / scale;
        h = size.getHeight() / scale;
        bitmap = Bitmap.createBitmap(Math.max(1, Math.round(size.getWidth() * density)),
                Math.max(1, Math.round(size.getHeight() * density)),
                Bitmap.Config.ARGB_8888);
        canvas = new Canvas(bitmap);
        canvas.scale(density * scale, density * scale);
        // The outline itself lies on top of the picture, with the phone's own round corners.
        canvas.drawColor(OUTLINE);
        fill(GROUND, EDGE, EDGE, w - EDGE, h - EDGE);
        if (wide) wide(face, now);
        else narrow(face, now);
    }

    /** These two may not be in a public repository, so a build may be without them. */
    private Typeface font(String name) {
        try {
            return Typeface.createFromAsset(c.getAssets(), name);
        } catch (RuntimeException e) {
            // A version that came through the app itself has them from the one before.
            File kept = new File(c.getFilesDir(), name);
            return kept.exists() ? Typeface.createFromFile(kept) : big;
        }
    }

    private void wide(Face f, long now) {
        float pane = 2 * Math.round(Math.max(72, Math.min(132, w * (w < 300 ? .29f : .323f))) / 2);
        window(new RectF(EDGE, EDGE, EDGE + pane, h - EDGE), f.plant(), now);
        float x = EDGE + pane + 16;
        float room = w - EDGE - 10 - x;
        // A low one gives up air first, then the small line, and never a button.
        boolean low = h < 150;
        float pad = low ? 6 : 12;
        float bottom = h - EDGE - pad;
        if (f.main() != null) {
            float top = bottom - BUTTON;
            String[] words = {f.main().text(), f.other() == null ? "" : f.other().text()};
            float size = 17;
            float rest = 14;
            while (size > 12 && 34 + width(big, size, words[0])
                    + (words[1].isEmpty() ? 0 : 16 + width(small, rest, words[1])) > room) {
                size--;
                rest = Math.max(11, rest - .5f);
            }
            main = new RectF(x, top, x + 34 + width(big, size, words[0]), bottom);
            button(main, words[0], size);
            // Left out rather than cut; the rest of the widget still opens the app.
            float wide = width(small, rest, words[1]);
            if (f.other() != null && main.width() + 16 + wide <= room) {
                other = new RectF(main.right + 4, top, Math.min(w - EDGE, main.right + 16 + wide + 12), bottom);
                text(small, rest, ACCENT_SOFT, words[1], main.right + 16, middle(small, rest, other));
            }
            bottom = top - 4;
        }
        float y = EDGE + pad;
        float note = low ? 12 : 14;
        if (!f.note().isEmpty() && bottom - y >= note * 1.3f + 22) {
            y = line(small, note, f.stale() ? TEXT_SUB : ACCENT_SOFT, f.note(), x, y, room) + (low ? 0 : 3);
        }
        y = title(f.title(), x, y, room, bottom - y - (f.line().isEmpty() ? 0 : 24), 27, 17);
        if (!f.line().isEmpty()) line(thin, 14, TEXT_SUB, f.line(), x, y + 4, room);
    }

    private void narrow(Face f, long now) {
        // A low one keeps a window worth looking at and one line of words.
        float words = h >= 160 ? 72 : 48;
        window(new RectF(EDGE, EDGE, w - EDGE, h - EDGE - words), f.plant(), now);
        float x = EDGE + 11;
        float room = w - 2 * x;
        float y = h - EDGE - words + 6;
        if (!f.note().isEmpty()) y = line(small, 12, f.stale() ? TEXT_SUB : ACCENT_SOFT, f.note(), x, y, room) + 1;
        title(f.title(), x, y, room, h - EDGE - 2 - y, 19, 15);
    }

    // Words

    private float width(Typeface font, float size, String text) {
        paint.setTypeface(font);
        paint.setTextSize(size);
        return paint.measureText(text);
    }

    private float middle(Typeface font, float size, RectF in) {
        width(font, size, "");
        return in.centerY() - (paint.ascent() + paint.descent()) / 2;
    }

    private void text(Typeface font, float size, int color, String text, float x, float baseline) {
        width(font, size, "");
        paint.setColor(color);
        canvas.drawText(text, x, baseline, paint);
    }

    /** One line that shrinks a little and is cut only then. Returns where it ends. */
    private float line(Typeface font, float size, int color, String text, float x, float y, float room) {
        float s = size;
        while (s > size - 3 && width(font, s, text) > room) s -= .5f;
        text(font, s, color, cut(font, s, text, room), x, y + size);
        return y + size * 1.3f;
    }

    private String cut(Typeface font, float size, String text, float room) {
        if (width(font, size, text) <= room) return text;
        int n = paint.breakText(text, true, room - paint.measureText("…"), null);
        if (n > 0 && Character.isHighSurrogate(text.charAt(n - 1))) n--;
        return text.substring(0, n).stripTrailing() + "…";
    }

    /** At most two lines, as big as fits; low places get one. Returns where it ends. */
    private float title(String text, float x, float y, float room, float high, float most, float least) {
        String words = text.strip().replaceAll("\\s+", " ");
        float size = most;
        List<String> lines = wrap(words, size, room);
        while (size > least && (lines.size() > 2 || lines.size() * size * 1.2f > high)) {
            size--;
            lines = wrap(words, size, room);
        }
        int fit = Math.max(1, Math.min(2, (int) (high / (size * 1.2f))));
        if (lines.size() > fit) {
            String tail = String.join(" ", lines.subList(fit - 1, lines.size()));
            lines = new ArrayList<>(lines.subList(0, fit - 1));
            lines.add(cut(big, size, tail, room));
        }
        for (String s : lines) {
            text(big, size, TEXT, s, x, y + size);
            y += size * 1.2f;
        }
        return y;
    }

    /** Breaks between words; inside one only when it is longer than the line. */
    private List<String> wrap(String text, float size, float room) {
        width(big, size, "");
        List<String> out = new ArrayList<>();
        String line = "";
        for (String word : text.split(" ")) {
            String longer = line.isEmpty() ? word : line + " " + word;
            if (paint.measureText(longer) <= room) {
                line = longer;
                continue;
            }
            if (!line.isEmpty()) out.add(line);
            while (paint.measureText(word) > room) {
                int n = Math.max(1, paint.breakText(word, true, room, null));
                if (n < word.length() && Character.isLowSurrogate(word.charAt(n))) n += n > 1 ? -1 : 1;
                out.add(word.substring(0, n));
                word = word.substring(n);
            }
            line = word;
        }
        if (!line.isEmpty()) out.add(line);
        return out;
    }

    // Shapes

    private void fill(int color, float left, float top, float right, float bottom) {
        paint.setColor(color);
        paint.setAntiAlias(false);
        canvas.drawRect(left, top, right, bottom, paint);
        paint.setAntiAlias(true);
    }

    private void button(RectF at, String text, float size) {
        fill(OUTLINE, at.left, at.top + 3, at.right, at.bottom - 3);
        fill(OUTLINE, at.left + 3, at.top, at.right - 3, at.bottom);
        fill(ACCENT, at.left + 3, at.top + 3, at.right - 3, at.bottom - 3);
        fill(BEVEL, at.left + 3, at.top + 3, at.right - 3, at.top + 5);
        fill(ACCENT_DEEP, at.left + 3, at.bottom - 7, at.right - 3, at.bottom - 3);
        text(big, size, OUTLINE, text, at.left + 17, middle(big, size, at) - 1);
    }

    private void window(RectF at, int plant, long now) {
        int w = Math.max(24, Math.round(at.width() / 2));
        int h = Math.max(24, Math.round(at.height() / 2));
        paint.setFilterBitmap(false);
        canvas.drawBitmap(view(w, h, now), null, at, paint);
        int[] drawings = {R.drawable.plant_1, R.drawable.plant_2, R.drawable.plant_3, R.drawable.plant_4,
                R.drawable.plant_5, R.drawable.plant_6, R.drawable.plant_7, R.drawable.plant_8, R.drawable.plant_9};
        Bitmap pot = BitmapFactory.decodeResource(c.getResources(), drawings[plant - 1]);
        float wide = Math.min(60, at.height() * .72f);
        float left = at.centerX() - wide / 2;
        float bottom = at.bottom - 9;
        canvas.drawBitmap(pot, null, new RectF(left, bottom - wide * 1.25f, left + wide, bottom), paint);
        paint.setFilterBitmap(true);
    }

    /** The window alone, one pixel for each dot. The sky follows sky.js of the page. */
    private static Bitmap view(int w, int h, long now) {
        Bitmap out = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
        Canvas c = new Canvas(out);
        Paint p = new Paint();
        ZonedDateTime t = Instant.ofEpochMilli(now).atZone(Phone.ZONE);
        double hour = t.getHour() + t.getMinute() / 60.0;
        double k = Math.cos(2 * Math.PI * (t.getDayOfYear() + 10) / 365);
        double rise = 6.45 + 1.25 * k;
        double set = 18.6 - 1.3 * k;
        boolean day = hour > rise - .4 && hour < set + .4;

        double[][] sky = colours(hour, rise, set);
        int bands = (h + 3) / 4;
        for (int i = 0; i < bands; i++) {
            double u = Math.max(0, Math.min(1, (2 + Math.round(i * 150.0 / bands)) / 186.0));
            double[] at = u < .55 ? mix(sky[0], sky[1], u / .55) : mix(sky[1], sky[2], (u - .55) / .45);
            rect(c, p, Color.rgb((int) Math.round(at[0]), (int) Math.round(at[1]), (int) Math.round(at[2])),
                    0, i * 4, w, 4);
        }
        if (hour < rise - .8 || hour > set + .9) {
            for (int n = 0; n < 26; n++) {
                rect(c, p, n % 4 != 0 ? 0x8cfffaeb : 0xfffffaeb, (n * 37 + 9) % w, (n * 23 + 5) % Math.max(1, h - 22), 1, 1);
            }
        }

        double u = day ? (hour - rise + .4) / (set - rise + .8)
                : ((hour - set + 24) % 24) / ((rise - set + 24) % 24);
        int x0 = (int) Math.round(9 + u * (w - 18));
        int y0 = (int) Math.round(13 + h * .38 * Math.pow(Math.abs(2 * u - 1), 3));
        for (int j = -5; j <= 5; j++) {
            for (int q = -5; q <= 5; q++) {
                if (q * q + j * j <= 27 && (day || (q + 3) * (q + 3) + (j + 1) * (j + 1) > 25)) {
                    rect(c, p, day ? 0xffffefc0 : 0xfff6e2ae, x0 + q, y0 + j, 1, 1);
                }
            }
        }

        int cloud = day ? 0x99ffffff : 0x66967da5;
        for (int[] a : new int[][] {{(int) (w * .55), (int) (h * .42), 16}, {(int) (w * .1), (int) (h * .56), 12}}) {
            rect(c, p, cloud, a[0], a[1], a[2], 2);
            rect(c, p, cloud, a[0] + 3, a[1] - 2, a[2] - 7, 2);
        }

        for (int n = 0; n < w / 7.0; n++) {
            int top = h - 17 - (n * 37) % 9;
            rect(c, p, day ? 0xff6a5b86 : 0xff2a1b3e, n * 7, top, 6 + n % 3, h - top);
            for (int b = 0; !day && b < 3; b++) {
                if ((n * 5 + b * 3) % 4 < 2) rect(c, p, 0xffffd982, n * 7 + 2, top + 3 + b * 4, 1, 2);
            }
        }

        if (w > h) {
            bar(c, p, w / 3 - 2, 0, 4, h);
            bar(c, p, w * 2 / 3 - 2, 0, 4, h);
        } else {
            bar(c, p, w / 2 - 2, 0, 4, h);
        }
        bar(c, p, 0, w > h ? 16 : (int) (h * .34), w, 4);
        bar(c, p, 0, 0, w, 4);
        bar(c, p, 0, 0, 4, h);
        bar(c, p, w - 4, 0, 4, h);
        rect(c, p, 0xff2b1930, 0, h - 8, w, 8);
        rect(c, p, 0xff8a6070, 0, h - 7, w, 2);
        rect(c, p, 0xff5a3a50, 0, h - 5, w, 5);
        return out;
    }

    private static void rect(Canvas c, Paint p, int color, int x, int y, int w, int h) {
        p.setColor(color);
        c.drawRect(new Rect(x, y, x + w, y + h), p);
    }

    private static void bar(Canvas c, Paint p, int x, int y, int w, int h) {
        rect(c, p, 0xff2b1930, x, y, w, h);
        if (w > h) rect(c, p, 0xff5a3a50, x, y + 1, w, h - 2);
        else rect(c, p, 0xff5a3a50, x + 1, y, w - 2, h);
    }

    private static double[] mix(double[] a, double[] b, double t) {
        return new double[] {a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t};
    }

    private static double[] rgb(int color) {
        return new double[] {Color.red(color), Color.green(color), Color.blue(color)};
    }

    /** Three colours, top to horizon, for any hour: `colours` in sky.js. */
    private static double[][] colours(double hour, double rise, double set) {
        int[] night = {0x241a3a, 0x3b2b55, 0x5f4169};
        double[] at = {0, rise - 1.6, rise - .5, rise + .5, rise + 2, 12.5, set - 2, set - .6, set + .2, set + 1,
                set + 2.2, 24};
        int[][] keys = {night, night, {0x332a5c, 0x7c5286, 0xd98a86}, {0x5a6cae, 0xb08cb8, 0xf2b894},
                {0x5a7cc0, 0x93a6da, 0xd9cbe0}, {0x4c74c2, 0x80a3e0, 0xbcd0ee}, {0x5878bc, 0x98a2d4, 0xdcc4cc},
                {0x5560a4, 0xb27ea8, 0xf4b07c}, {0x423a78, 0xa4587e, 0xee8a62}, {0x2f2553, 0x5f3d72, 0x97547a},
                night, night};
        int i = 0;
        while (i < at.length - 2 && hour >= at[i + 1]) i++;
        double f = Math.max(0, Math.min(1, (hour - at[i]) / (at[i + 1] - at[i])));
        double[][] out = new double[3][];
        for (int j = 0; j < 3; j++) out[j] = mix(rgb(keys[i][j]), rgb(keys[i + 1][j]), f);
        return out;
    }
}
