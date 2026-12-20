package com.vihenmaxxing.apex.alarm;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Random;
import java.util.Set;

/**
 * The questions that stop an alarm. Pure Java so it can be unit tested.
 *
 *   easy    two-digit addition and subtraction, single-digit times tables
 *   medium  teen × single digit, two-step sums such as 7 × 8 + 23
 *   hard    two-digit × two-digit, 17 × 9 − 46, exact division, squares
 *
 * Every answer is a whole number (no remainders, no negatives), and a
 * question seen recently is avoided: the caller passes the keys of recent
 * questions and gets back questions not among them whenever possible.
 */
public final class AlarmMath {
    private AlarmMath() {}

    public static final class Question {
        public final String text;
        public final long answer;
        public Question(String text, long answer) { this.text = text; this.answer = answer; }
        public String key() { return text; }
    }

    private static int between(Random r, int lo, int hi) { return lo + r.nextInt(hi - lo + 1); }

    public static Question one(String difficulty, Random r) {
        switch (difficulty == null ? "medium" : difficulty) {
            case "easy": {
                int kind = r.nextInt(3);
                if (kind == 0) { int a = between(r, 12, 69), b = between(r, 11, 39); return new Question(a + " + " + b, a + b); }
                if (kind == 1) { int a = between(r, 40, 99), b = between(r, 11, a - 10); return new Question(a + " − " + b, a - b); }
                int a = between(r, 3, 9), b = between(r, 3, 9); return new Question(a + " × " + b, (long) a * b);
            }
            case "hard": {
                int kind = r.nextInt(4);
                if (kind == 0) { int a = between(r, 12, 29), b = between(r, 11, 19); return new Question(a + " × " + b, (long) a * b); }
                if (kind == 1) { int a = between(r, 13, 25), b = between(r, 6, 12), c = between(r, 10, 60); return new Question(a + " × " + b + " − " + c, (long) a * b - c); }
                if (kind == 2) { int b = between(r, 6, 15), q = between(r, 12, 30); return new Question((b * q) + " ÷ " + b, q); }
                int a = between(r, 13, 25); return new Question(a + "²", (long) a * a);
            }
            default: {
                int kind = r.nextInt(3);
                if (kind == 0) { int a = between(r, 11, 19), b = between(r, 3, 9); return new Question(a + " × " + b, (long) a * b); }
                if (kind == 1) { int a = between(r, 3, 12), b = between(r, 3, 12), c = between(r, 5, 30); return new Question(a + " × " + b + " + " + c, (long) a * b + c); }
                int a = between(r, 35, 99), b = between(r, 12, 39), c = between(r, 10, a + b - 5); return new Question(a + " + " + b + " − " + c, a + b - c);
            }
        }
    }

    /** One fresh question, avoiding the given keys (up to 60 attempts). */
    public static Question fresh(String difficulty, Random r, Set<String> avoid) {
        Question q = one(difficulty, r);
        for (int i = 0; i < 60 && avoid.contains(q.key()); i++) q = one(difficulty, r);
        return q;
    }

    /** n distinct questions, none in recent (when possible). */
    public static List<Question> set(String difficulty, int n, Random r, Set<String> recent) {
        List<Question> out = new ArrayList<>();
        Set<String> avoid = new HashSet<>(recent);
        for (int i = 0; i < n; i++) { Question q = fresh(difficulty, r, avoid); avoid.add(q.key()); out.add(q); }
        return out;
    }

    /** Accepts "42", " 42 ", "+42" and "−42"/"-42"; anything else is wrong. */
    public static boolean check(Question q, String typed) {
        if (typed == null) return false;
        String t = typed.trim().replace('−', '-').replace("+", "");
        if (!t.matches("-?\\d{1,9}")) return false;
        return Long.parseLong(t) == q.answer;
    }
}
