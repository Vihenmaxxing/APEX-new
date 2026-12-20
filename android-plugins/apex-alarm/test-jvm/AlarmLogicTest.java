import com.vihenmaxxing.apex.alarm.AlarmMath;
import com.vihenmaxxing.apex.alarm.AlarmTime;
import java.util.*;

/** Runs on any JDK:  javac -d out ../android/src/main/java/com/vihenmaxxing/apex/alarm/Alarm{Time,Math}.java AlarmLogicTest.java && java -cp out AlarmLogicTest */
public class AlarmLogicTest {
    static int pass = 0, fail = 0;
    static void check(String name, boolean ok, String detail) {
        if (ok) pass++; else fail++;
        System.out.println("  [" + (ok ? "PASS" : "FAIL") + "] " + name + (detail.isEmpty() ? "" : "  — " + detail));
    }
    static long at(TimeZone tz, int y, int mo, int d, int h, int mi) {
        Calendar c = Calendar.getInstance(tz); c.clear(); c.set(y, mo - 1, d, h, mi, 0); return c.getTimeInMillis();
    }
    static String fmt(TimeZone tz, long t) {
        Calendar c = Calendar.getInstance(tz); c.setTimeInMillis(t);
        return String.format("%04d-%02d-%02d %02d:%02d %s", c.get(Calendar.YEAR), c.get(Calendar.MONTH) + 1, c.get(Calendar.DAY_OF_MONTH),
                c.get(Calendar.HOUR_OF_DAY), c.get(Calendar.MINUTE), new String[]{"", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"}[c.get(Calendar.DAY_OF_WEEK)]);
    }
    static final int MON = 1, TUE = 2, WED = 4, THU = 8, FRI = 16, SAT = 32, SUN = 64, WEEKDAYS = 31;

    /** Independent evaluation of a question's text. */
    static long eval(String s) {
        s = s.replace("−", "-");
        if (s.endsWith("²")) { long a = Long.parseLong(s.substring(0, s.length() - 1)); return a * a; }
        String[] t = s.split(" ");
        List<String> toks = new ArrayList<>(Arrays.asList(t));
        for (int i = 1; i < toks.size(); i += 2) {
            String op = toks.get(i);
            if (op.equals("×") || op.equals("÷")) {
                long a = Long.parseLong(toks.get(i - 1)), b = Long.parseLong(toks.get(i + 1));
                if (op.equals("÷") && a % b != 0) throw new IllegalStateException("inexact division " + s);
                long v = op.equals("×") ? a * b : a / b;
                toks.set(i - 1, String.valueOf(v)); toks.remove(i); toks.remove(i); i -= 2;
            }
        }
        long v = Long.parseLong(toks.get(0));
        for (int i = 1; i < toks.size(); i += 2) { long b = Long.parseLong(toks.get(i + 1)); v = toks.get(i).equals("+") ? v + b : v - b; }
        return v;
    }

    public static void main(String[] args) {
        System.out.println("\n=== ALARM TIMING ===");
        TimeZone ist = TimeZone.getTimeZone("Asia/Kolkata"), ny = TimeZone.getTimeZone("America/New_York");
        long now = at(ist, 2026, 12, 11, 7, 0);   // Friday 07:00
        check("Once, later today", fmt(ist, AlarmTime.nextTrigger(now, ist, 7, 30, 0)).equals("2026-12-11 07:30 Fri"), fmt(ist, AlarmTime.nextTrigger(now, ist, 7, 30, 0)));
        check("Once, time already passed → tomorrow", fmt(ist, AlarmTime.nextTrigger(now, ist, 6, 30, 0)).equals("2026-12-12 06:30 Sat"), "");
        check("Exactly now rings tomorrow, never immediately", fmt(ist, AlarmTime.nextTrigger(now, ist, 7, 0, 0)).equals("2026-12-12 07:00 Sat"), "");
        check("Weekdays from Friday morning (passed) → Monday", fmt(ist, AlarmTime.nextTrigger(at(ist, 2026, 12, 11, 8, 0), ist, 7, 0, WEEKDAYS)).equals("2026-12-14 07:00 Mon"), fmt(ist, AlarmTime.nextTrigger(at(ist, 2026, 12, 11, 8, 0), ist, 7, 0, WEEKDAYS)));
        check("Weekdays on Friday before the time → today", fmt(ist, AlarmTime.nextTrigger(at(ist, 2026, 12, 11, 6, 0), ist, 7, 0, WEEKDAYS)).equals("2026-12-11 07:00 Fri"), "");
        check("Weekends only from a Wednesday → Saturday", fmt(ist, AlarmTime.nextTrigger(at(ist, 2026, 12, 9, 12, 0), ist, 9, 0, SAT | SUN)).equals("2026-12-12 09:00 Sat"), "");
        check("One day a week, already passed today → next week", fmt(ist, AlarmTime.nextTrigger(at(ist, 2026, 12, 11, 9, 0), ist, 8, 0, FRI)).equals("2026-12-18 08:00 Fri"), "");
        check("Sunday-only on a Sunday before the time", fmt(ist, AlarmTime.nextTrigger(at(ist, 2026, 12, 13, 5, 0), ist, 6, 30, SUN)).equals("2026-12-13 06:30 Sun"), "");
        check("Across the new year", fmt(ist, AlarmTime.nextTrigger(at(ist, 2026, 12, 31, 23, 0), ist, 6, 0, 0)).equals("2027-01-01 06:00 Fri"), "");
        check("Across a leap day", fmt(ist, AlarmTime.nextTrigger(at(ist, 2028, 2, 28, 23, 0), ist, 6, 0, 0)).equals("2028-02-29 06:00 Tue"), "");
        long spring = AlarmTime.nextTrigger(at(ny, 2026, 3, 8, 0, 0), ny, 2, 30, 0);   // 02:30 does not exist that night
        check("Clocks jump forward: a missing 02:30 still rings that morning", fmt(ny, spring).startsWith("2026-03-08 03:30"), fmt(ny, spring));
        long fall = AlarmTime.nextTrigger(at(ny, 2026, 11, 1, 0, 0), ny, 1, 30, 0);     // 01:30 happens twice
        check("Clocks go back: an hour that happens twice rings once, the first time", fmt(ny, fall).startsWith("2026-11-01 01:30") && fall - at(ny, 2026, 11, 1, 0, 0) == 90 * 60000L, fmt(ny, fall));
        long t1 = AlarmTime.nextTrigger(now, ist, 7, 0, WEEKDAYS);
        long t2 = AlarmTime.nextTrigger(t1, ist, 7, 0, WEEKDAYS);
        check("A repeating alarm's next trigger comes strictly after the one that just rang", t2 > t1 && fmt(ist, t2).equals("2026-12-15 07:00 Tue"), fmt(ist, t1) + " → " + fmt(ist, t2));
        boolean threw = false; try { AlarmTime.nextTrigger(now, ist, 24, 0, 0); } catch (IllegalArgumentException e) { threw = true; }
        check("Invalid times are refused", threw, "");
        boolean allDays = true;
        for (int m = 1; m < 128; m++) { long t = AlarmTime.nextTrigger(now, ist, 7, 0, m); allDays &= t > now && t - now <= 7L * 86400000; }
        check("Every one of the 127 day combinations rings within a week", allDays, "");

        System.out.println("\n=== MATHS DISMISSAL ===");
        Random r = new Random(42);
        for (String d : new String[]{"easy", "medium", "hard"}) {
            boolean ok = true, nonNeg = true; long max = 0; String bad = "";
            Set<String> kinds = new HashSet<>();
            for (int i = 0; i < 3000; i++) {
                AlarmMath.Question q = AlarmMath.one(d, r);
                long v;
                try { v = eval(q.text); } catch (Exception e) { ok = false; bad = q.text + " " + e.getMessage(); break; }
                if (v != q.answer) { ok = false; bad = q.text + " = " + v + " not " + q.answer; break; }
                if (q.answer < 0) { nonNeg = false; bad = q.text; }
                max = Math.max(max, q.answer);
                kinds.add(q.text.replaceAll("\\d+", "n"));
            }
            check(d + ": every answer is right (3,000 questions checked independently)", ok, bad);
            check(d + ": answers are whole numbers, never negative", nonNeg, bad);
            check(d + ": several kinds of question", kinds.size() >= (d.equals("hard") ? 4 : 3), kinds.toString());
            if (d.equals("easy")) check("easy: answers stay small (at most 200)", max <= 200, "max " + max);
            if (d.equals("hard")) check("hard: answers need real work (some above 300)", max > 300, "max " + max);
        }
        boolean distinct = true;
        for (int i = 0; i < 500; i++) { List<AlarmMath.Question> s = AlarmMath.set("medium", 3, r, new HashSet<>()); distinct &= new HashSet<>(Arrays.asList(s.get(0).key(), s.get(1).key(), s.get(2).key())).size() == 3; }
        check("Each alarm gets 3 different questions", distinct, "");
        Set<String> recent = new HashSet<>();
        for (AlarmMath.Question q : AlarmMath.set("hard", 40, r, new HashSet<>())) recent.add(q.key());
        boolean avoided = true;
        for (int i = 0; i < 300; i++) for (AlarmMath.Question q : AlarmMath.set("hard", 3, r, recent)) avoided &= !recent.contains(q.key());
        check("Recent questions are not repeated", avoided, "");
        AlarmMath.Question q = AlarmMath.one("easy", new Random(7));
        String a = String.valueOf(q.answer);
        check("Accepts the answer typed plainly, with spaces or with +", AlarmMath.check(q, a) && AlarmMath.check(q, "  " + a + " ") && AlarmMath.check(q, "+" + a), q.text + " = " + a);
        check("Refuses wrong, empty, decimal or split answers", !AlarmMath.check(q, String.valueOf(q.answer + 1)) && !AlarmMath.check(q, "") && !AlarmMath.check(q, a + ".0") && !AlarmMath.check(q, a.charAt(0) + " " + a.substring(1)) && !AlarmMath.check(q, null), "");
        AlarmMath.Question neg = new AlarmMath.Question("5 − 9", -4);
        check("A minus sign typed either way is understood", AlarmMath.check(neg, "-4") && AlarmMath.check(neg, "−4"), "");

        System.out.println("\n" + pass + "/" + (pass + fail) + " passed");
        System.exit(fail == 0 ? 0 : 1);
    }
}
