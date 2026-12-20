package com.vihenmaxxing.apex.alarm;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.security.SecureRandom;
import java.text.DateFormat;
import java.util.Date;
import java.util.HashSet;
import java.util.List;

/**
 * The maths screen. Three questions, all answered correctly, stop the alarm.
 * A wrong answer says so and swaps in a new question (progress is kept), so
 * guessing the same question repeatedly does not work. Back does not dismiss
 * it. Shown over the lock screen. In practice mode (from Settings) there is
 * no sound and the screen can be closed.
 */
public class RingActivity extends Activity {
    static final String EXTRA_PRACTICE = "apex_practice", EXTRA_DIFFICULTY = "apex_difficulty";
    private static final int NEEDED = 3;
    private int alarmId, solved = 0;
    private boolean practice;
    private String difficulty;
    private AlarmMath.Question current;
    private final SecureRandom random = new SecureRandom();
    private final HashSet<String> asked = new HashSet<>();
    private TextView progress, question, feedback;
    private EditText answer;

    static Intent intent(Context c, int alarmId) {
        return new Intent(c, RingActivity.class).putExtra(AlarmScheduler.EXTRA_ID, alarmId)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
    }

    private int dp(float v) { return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()); }
    private TextView text(String s, float sp, int color, boolean bold) {
        TextView t = new TextView(this); t.setText(s); t.setTextSize(sp); t.setTextColor(color); t.setGravity(Gravity.CENTER);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }
    private GradientDrawable rounded(int fill, int stroke) {
        GradientDrawable g = new GradientDrawable(); g.setColor(fill); g.setCornerRadius(dp(14));
        if (stroke != 0) g.setStroke(dp(1), stroke);
        return g;
    }

    @Override
    protected void onCreate(Bundle saved) {
        super.onCreate(saved);
        practice = getIntent().getBooleanExtra(EXTRA_PRACTICE, false);
        alarmId = getIntent().getIntExtra(AlarmScheduler.EXTRA_ID, -1);
        Alarm a = alarmId == AlarmScheduler.TEST_ID ? AlarmScheduler.testAlarm(this) : AlarmStore.get(this, alarmId);
        if (!practice && (a == null || AlarmService.ringingId != alarmId)) {
            /* Opened from an old notification after the alarm stopped. */
            finish(); return;
        }
        difficulty = practice ? getIntent().getStringExtra(EXTRA_DIFFICULTY) : a.difficulty;
        if (difficulty == null) difficulty = "medium";

        if (Build.VERSION.SDK_INT >= 27) { setShowWhenLocked(true); setTurnScreenOn(true); }
        else getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        int bg = Color.rgb(9, 13, 22), panel = Color.rgb(20, 26, 38), white = Color.rgb(242, 245, 249), muted = Color.rgb(160, 168, 182),
            red = Color.rgb(239, 51, 64);
        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL); root.setGravity(Gravity.CENTER_HORIZONTAL);
        root.setBackgroundColor(bg); root.setPadding(dp(24), dp(56), dp(24), dp(32));

        String time = DateFormat.getTimeInstance(DateFormat.SHORT).format(new Date());
        root.addView(text(practice ? "Practice" : time, practice ? 28 : 56, white, true));
        String label = practice ? "Answer three questions, just as an alarm would ask." : (a.label.isEmpty() ? "Time to get up." : a.label);
        TextView lab = text(label, 17, muted, false); lab.setPadding(0, dp(6), 0, dp(28)); root.addView(lab);

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL); card.setGravity(Gravity.CENTER_HORIZONTAL);
        card.setBackground(rounded(panel, Color.argb(30, 255, 255, 255))); card.setPadding(dp(20), dp(22), dp(20), dp(22));
        progress = text("", 14, muted, false); card.addView(progress);
        question = text("", 40, white, true); question.setPadding(0, dp(14), 0, dp(18)); card.addView(question);
        answer = new EditText(this);
        answer.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_SIGNED);
        answer.setTextSize(28); answer.setTextColor(white); answer.setHint("Your answer"); answer.setHintTextColor(Color.rgb(110, 118, 132));
        answer.setGravity(Gravity.CENTER); answer.setBackground(rounded(Color.rgb(13, 18, 28), Color.argb(50, 255, 255, 255)));
        answer.setPadding(dp(12), dp(12), dp(12), dp(12)); answer.setImeOptions(EditorInfo.IME_ACTION_DONE);
        answer.setContentDescription("Answer");
        answer.setOnEditorActionListener((v, id, ev) -> { if (id == EditorInfo.IME_ACTION_DONE || (ev != null && ev.getKeyCode() == KeyEvent.KEYCODE_ENTER)) { submit(); return true; } return false; });
        card.addView(answer, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        Button check = new Button(this); check.setText("Check"); check.setAllCaps(false); check.setTextSize(17); check.setTextColor(Color.WHITE);
        check.setBackground(rounded(red, 0)); check.setOnClickListener(v -> submit());
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(52)); lp.topMargin = dp(14);
        card.addView(check, lp);
        feedback = text("", 15, muted, false); feedback.setPadding(0, dp(14), 0, 0); feedback.setMinHeight(dp(40));
        feedback.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        card.addView(feedback);
        root.addView(card, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));

        if (practice) {
            Button close = plainButton("Close", muted); close.setOnClickListener(v -> finish()); root.addView(close);
        } else if (a.snoozeMinutes > 0 && a.snoozesUsed < a.maxSnoozes) {
            Button snooze = plainButton("Snooze " + a.snoozeMinutes + " min (" + (a.maxSnoozes - a.snoozesUsed) + " left)", muted);
            snooze.setOnClickListener(v -> { startService(new Intent(this, AlarmService.class).setAction(AlarmService.ACTION_SNOOZE)); finish(); });
            root.addView(snooze);
        }
        setContentView(root);
        next(false);
    }
    private Button plainButton(String s, int color) {
        Button b = new Button(this); b.setText(s); b.setAllCaps(false); b.setTextColor(color); b.setBackgroundColor(Color.TRANSPARENT);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        lp.topMargin = 24; b.setLayoutParams(lp); return b;
    }

    private void next(boolean afterWrong) {
        HashSet<String> avoid = new HashSet<>(asked);
        List<String> recent = AlarmStore.recentQuestions(this);
        avoid.addAll(recent);
        current = AlarmMath.fresh(difficulty, random, avoid);
        asked.add(current.key());
        AlarmStore.rememberQuestion(this, current.key());
        progress.setText("Question " + (solved + 1) + " of " + NEEDED);
        question.setText(current.text + " = ?");
        question.setContentDescription(current.text.replace("×", " times ").replace("−", " minus ").replace("÷", " divided by ").replace("²", " squared"));
        answer.setText("");
        answer.requestFocus();
        if (!afterWrong) feedback.setText(solved == 0 ? "" : "Correct. " + (NEEDED - solved) + " to go.");
    }
    private void submit() {
        String typed = answer.getText().toString();
        if (typed.trim().isEmpty()) { feedback.setTextColor(Color.rgb(255, 181, 71)); feedback.setText("Type an answer first."); return; }
        if (AlarmMath.check(current, typed)) {
            solved++;
            feedback.setTextColor(Color.rgb(53, 207, 136));
            if (solved >= NEEDED) { done(); return; }
            next(false);
        } else {
            feedback.setTextColor(Color.rgb(255, 143, 152));
            feedback.setText("Not quite: " + current.text + " = " + current.answer + ". Here’s a new one. " + (NEEDED - solved) + " still to go.");
            question.animate().translationX(dp(10)).setDuration(60).withEndAction(() -> question.animate().translationX(0).setDuration(120).start()).start();
            next(true);
        }
    }
    private void done() {
        if (!practice) startService(new Intent(this, AlarmService.class).setAction(AlarmService.ACTION_STOP));
        feedback.setText(practice ? "All three correct. That would have stopped the alarm." : "Alarm stopped. Good morning.");
        answer.setEnabled(false);
        question.postDelayed(this::finish, practice ? 1500 : 900);
    }
    @Override public void onBackPressed() {
        if (practice) super.onBackPressed();
        /* While an alarm rings, Back does nothing: answer three questions, or snooze if it is on. */
    }
}
