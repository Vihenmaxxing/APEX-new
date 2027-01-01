# APEX test suite

```bash
pip install playwright && playwright install chromium
cd src && python3 -m http.server 8777 &
python3 tests/suite.py
```

5.8: `python3 tests/suite_58.py` (131, serves `src/` itself), `python3 tests/cloud/test_58_server.py` (76),
`python3 tests/cloud/test_58_app.py` (36; also with `APEX_TEST_KEY=publishable`). The local stack now also
loads `supabase/apex-5.8.sql`, so every cloud suite runs against the 5.8 database. Older suites were updated
where 5.8 changed what they checked on purpose (Task Control removed, prices, challenge counts, the token).

5.7: `python3 tests/suite_57_parts2to5.py` (135), `python3 tests/cloud/test_57_cloud.py` (27),
`python3 tests/suite_57_part1.py` (41), `python3 tests/cloud/test_57_server.py` (35),
`python3 tests/cloud/test_57_app.py` (21). Add `APEX_TEST_KEY=publishable` before any app suite in
tests/cloud to test with a newer Supabase publishable key (the test server then refuses a key sent as a
bearer token, and logs refusals to /tmp/apex-refused.log).

5.6 Part 1: `python3 tests/suite_56_part1.py` (113 checks, serves `src/` itself).

5.6 Part 2 (needs PostgreSQL 16 and the PostgREST and Supabase Auth binaries; see `tests/cloud/stack.py`):
`python3 tests/cloud/test_database.py` (65), `python3 tests/cloud/test_app_sync.py` (65), `python3 tests/cloud/test_admin.py` (8).

5.6 Part 3: `python3 tests/cloud/test_progression.py` (51), `python3 tests/cloud/test_rewards_app.py` (51).

5.6 Part 4: `python3 tests/suite_56_part4.py` (38).

5.6 hide-sidebar button: `python3 tests/suite_56_sidebar.py` (20, needs the server on port 8777 from the first block).

5.6 Part 5: `python3 tests/suite_56_part5.py` (41). Alarm logic on the JVM:
`cd android-plugins/apex-alarm/test-jvm && javac -encoding UTF-8 -d out ../android/src/main/java/com/vihenmaxxing/apex/alarm/Alarm{Time,Math}.java AlarmLogicTest.java && java -cp out AlarmLogicTest` (31).

Legacy 5.1 suite: 121 assertions in headless Chromium, timezone `Asia/Kolkata` so local-vs-UTC
date bugs surface. Results and the list of what is **not** covered are in
`docs/TEST-REPORT-5.1.md`.
