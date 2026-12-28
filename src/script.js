/* ==========================================
   APEX — STUDY COMMAND CENTRE + APEX LIFE
   5.2 — Tests category and Tests page, Finance page, double XP past 6 h a day;
   focus timer, Garage, Emirates and Monaco removed.
   4.6 — module tile colours aligned; APEX Garage 360° car viewer,
   preset watch dials and hand styles, planner card row
   4.3 — iPhone-style countdown on the watch, day planner + event alerts
   Existing storage keys and APEXDB are preserved.
   ========================================== */

const STORAGE_KEYS = {
    tasks: "apexTasks", sessions: "apexSessions",
    study: "apexStudyRecords", timer: "apexTimerState",
    habits: "apexHabits", habitLogs: "apexHabitLogs",
    quotes: "apexQuoteLibrary", dailyQuote: "apexDailyQuote",
    events: "apexEvents", notify: "apexNotifyPrefs"
};
var watchReady = false;

/* ---- FIX 1 of 3 for the midnight data loss ----
   `$` used to be declared with `const` at line ~274, but toast() — which is
   reachable from top-level code at line ~216 — reads it. A hoisted function
   calling a `const` that has not been initialised yet throws
   "Cannot access '$' before initialization", which killed the whole file.
   It is a pure one-line helper with no dependencies, so it belongs up here,
   before anything can call it. Declared with `var` so that even a future
   re-ordering cannot put it back in a temporal dead zone. */
var $ = function (id) { return document.getElementById(id); };

/* Storage now delegates to ApexStore (core.js), which verifies every write,
   mirrors to IndexedDB, quarantines corrupt values instead of discarding
   them, and never reports "empty" when it actually means "failed".
   The signatures are unchanged, so every existing caller keeps working. */
function readStorage(key, fallback) {
    if (window.ApexStore) return ApexStore.read(key, fallback);
    try { const value = JSON.parse(localStorage.getItem(key)); return value === null ? fallback : value; }
    catch { return fallback; }
}
function writeStorage(key, value) {
    if (window.ApexStore) return ApexStore.write(key, value);
    try { localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch (error) { console.error("Storage error:", error); return false; }
}
function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
}
/* One definition of "what day is it" for the whole application, in the
   device's local timezone. See core.js. Kept as a wrapper so the dozens of
   existing callers in this file do not have to change. */
function localDateKey(date = new Date()) {
    if (window.ApexDate) return ApexDate.key(date);
    return `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
}
function formatStudyTime(minutes) {
    const h = Math.floor(minutes / 60), m = minutes % 60;
    return `${h}h ${m}m`;
}

/* 1. TASK MANAGER */
let tasks = readStorage(STORAGE_KEYS.tasks, []);
if (!Array.isArray(tasks)) tasks = [];
tasks = tasks.filter(t => t && typeof t.text === "string");
/* XP migration: every task needs a stable identifier so XP can be awarded exactly once.
   Existing tasks keep their text and completed state; they only gain an id and a day
   stamp. The day stamp is set to today so older tasks are never counted as missed. */
(function migrateTaskIds(){
    let changed = false;
    const today = localDateKey();
    tasks.forEach(t => {
        if (!t.id) { t.id = "task-" + Date.now() + "-" + Math.random().toString(16).slice(2); changed = true; }
        if (!t.day) { t.day = today; changed = true; }
    });
    if (changed) writeStorage(STORAGE_KEYS.tasks, tasks);
})();
const taskInput = document.getElementById("taskInput");
const taskList = document.getElementById("taskList");
function saveTasks() { writeStorage(STORAGE_KEYS.tasks, tasks); }
function updateTaskProgress() {
    const total = tasks.length, completed = tasks.filter(t => t.completed).length;
    const pct = total ? Math.round(completed / total * 100) : 0;
    document.getElementById("progressNumber").textContent = pct + "%";
    document.getElementById("taskProgress").style.width = pct + "%";
    document.getElementById("progressText").textContent = `${completed} of ${total} tasks completed`;
}
function renderTasks() {
    taskList.replaceChildren();
    tasks.forEach((task, index) => {
        const li = el("li", task.completed ? "completed" : "");
        const box = document.createElement("input"); box.type = "checkbox"; box.checked = !!task.completed; box.setAttribute("aria-label", "Complete task");
        box.addEventListener("change", () => { setTaskCompleted(index, box.checked); });
        const label = el("span", "task-label", task.text);
        label.addEventListener("click", () => { setTaskCompleted(index, !tasks[index].completed); });
        const edit = el("button", "task-edit", "Edit"); edit.type = "button";
        edit.addEventListener("click", async () => {
            const v = await ApexDialog.form({ title: "Edit task", record: { label: task.text, lines: [task.completed ? "Completed" : "Not completed yet"] },
                                              fields: [{ name: "text", label: "Task", value: task.text, required: true, maxlength: 300 }] });
            if (!v) return;
            const i = tasks.findIndex(t => t.id === task.id); if (i < 0) return;
            tasks[i].text = v.text; tasks[i].updatedAt = new Date().toISOString(); saveTasks(); renderTasks();
            ApexDialog.notify("Task updated.", "ok");
        });
        const del = el("button", "record-delete", "×"); del.type = "button"; del.setAttribute("aria-label", "Delete task");
        del.addEventListener("click", async () => {
            const ok = await ApexDialog.confirm({ title: "Delete this task?", danger: true, confirmLabel: "Delete task",
                                                  record: { label: task.text, lines: [task.completed ? "Completed" : "Not completed yet"] } });
            if (!ok) return;
            const i = tasks.findIndex(t => t.id === task.id); if (i < 0) return;
            tasks.splice(i, 1); saveTasks(); renderTasks();
            ApexDialog.notify("Task deleted.", "ok");
        });
        const acts = el("div", "task-row-actions"); acts.append(edit, del);
        li.append(box, label, acts); taskList.appendChild(li);
    });
    updateTaskProgress();
}
/* Single place where a task changes state, so XP is awarded from exactly one path.
   Re-ticking a task that was already counted awards nothing — the XP engine keys
   the award on the task id, so toggling cannot generate XP more than once. */
function setTaskCompleted(index, completed) {
    const task = tasks[index]; if (!task) return;
    const wasCompleted = !!task.completed;
    task.completed = !!completed;
    /* 5.7: the day a task was ticked off, so it can count towards that day's
       targets and rewards. Unticking removes it. */
    if (task.completed && !wasCompleted) task.doneDay = localDateKey();
    else if (!task.completed) delete task.doneDay;
    saveTasks(); renderTasks();
    if (task.completed && !wasCompleted && window.APEXXP) {
        window.APEXXP.task(task);
        window.APEXXP.checkMilestones();
    }
}
function addTask() {
    const text = taskInput.value.trim(); if (!text) return;
    tasks.push({ id: "task-" + Date.now() + "-" + Math.random().toString(16).slice(2),
                 text, completed: false, day: localDateKey() });
    saveTasks(); taskInput.value = ""; renderTasks();
}
document.getElementById("addTaskButton").addEventListener("click", addTask);
taskInput.addEventListener("keydown", e => { if (e.key === "Enter") addTask(); });
renderTasks();

/* 2. FOCUS TIMER — REMOVED IN 5.2
   Only the old completed-sessions counter is read, so the XP engine's history
   and its one-time legacy credit still see the same number as before. */
let sessions = Number(readStorage(STORAGE_KEYS.sessions, 0)) || 0;

/* 3. STUDY DATABASE — KEEP EXISTING DATABASE AND STORE
   ---- 5.6 FIX: the study log was never reaching IndexedDB ----
   core.js upgraded APEXDB to version 2 (it added the kv mirror and the
   snapshot store). This file still asked for version 1. A browser refuses to
   open a database at a LOWER version than it already has, so every launch
   threw a VersionError, fell into the catch block and silently switched the
   study log to localStorage ("Using backup browser storage.").

   The result was two copies of the study log:
     * IndexedDB `studyRecords` — everything logged before the upgrade, plus
       anything a backup import restored (imports always write there);
     * localStorage `apexStudyRecords` — everything logged since.
   The app only ever showed the second one.

   5.6 opens the shared version-2 connection from ApexStore, and on the first
   launch merges the localStorage copy INTO IndexedDB. Nothing is deleted:
   records are matched on date, subject, chapter, minutes and creation time,
   so a record present in both is kept once, and the localStorage copy is left
   in place untouched as an archive. A marker records that the merge ran, so
   records you delete later cannot be resurrected from the archive. */
let studyDB=null,studyRecords=[],studyStorageMode="pending";
const STUDY_MERGE_KEY="apexStudyMerge56";
/* Resolves once the study log has finished loading. A save attempted during
   the first moments of a launch waits for it instead of landing in the wrong
   store. */
let studyReadyResolve;const studyReady=new Promise(r=>{studyReadyResolve=r;});
function openStudyDatabase(){
    if(window.ApexStore&&typeof ApexStore.openDB==="function")return ApexStore.openDB();
    return Promise.reject(new Error("ApexStore unavailable"));
}
function databaseRequest(mode,operation,data){return new Promise((resolve,reject)=>{if(!studyDB){reject(new Error("Database unavailable"));return;}const tx=studyDB.transaction("studyRecords",mode),store=tx.objectStore("studyRecords");let req;if(operation==="getAll")req=store.getAll();if(operation==="add")req=store.add(data);if(operation==="delete")req=store.delete(data);if(operation==="put")req=store.put(data);if(!req){reject(new Error("Unknown operation"));return;}let result;req.onsuccess=()=>{result=req.result;};req.onerror=()=>reject(req.error);tx.oncomplete=()=>resolve(result);tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error||new Error("Transaction aborted"));});}
function activateFallback(){studyStorageMode="localstorage";studyRecords=readStorage(STORAGE_KEYS.study,[]);if(!Array.isArray(studyRecords))studyRecords=[];}
function studyFingerprint(r){return `${r.date}|${r.subject}|${r.chapter}|${Number(r.minutes)}|${r.createdAt||""}`;}
function studyRecordUsable(r){return !!(r&&typeof r==="object"&&r.date&&Number.isFinite(Number(r.minutes))&&Number(r.minutes)>0);}
/* One-time merge of the localStorage study log into IndexedDB. Returns the
   number of records copied. Never deletes anything from either store. */
async function mergeFallbackStudyRecords(existing){
    if(readStorage(STUDY_MERGE_KEY,null))return 0;
    const legacy=readStorage(STORAGE_KEYS.study,[]);
    const list=Array.isArray(legacy)?legacy:[];
    const seen=new Set(existing.map(studyFingerprint)),ids=new Set(existing.map(r=>r.id));
    let added=0,skipped=0,failed=0;
    for(const r of list){
        if(!studyRecordUsable(r)){skipped++;continue;}
        const fp=studyFingerprint(r);
        if(seen.has(fp))continue;
        const copy={...r};
        /* Keep the original id where it is free: XP awards are keyed by it, so
           keeping it means the record can never be awarded twice. */
        if(copy.id===undefined||copy.id===null||ids.has(copy.id))delete copy.id;
        try{const id=await databaseRequest("readwrite",copy.id===undefined?"add":"put",copy);ids.add(copy.id!==undefined?copy.id:id);seen.add(fp);added++;}
        catch(error){console.error("APEX: could not merge a study record",error);failed++;}
    }
    /* Only mark the merge done when every usable record made it across.
       A partial failure is retried on the next launch (duplicates are
       impossible because of the fingerprint check). */
    if(!failed)writeStorage(STUDY_MERGE_KEY,{at:new Date().toISOString(),copied:added,skipped,fromLocal:list.length,alreadyInDB:existing.length});
    return added;
}
async function initialiseStudyDatabase(){
    try{
        studyDB=await openStudyDatabase();
        let records=await databaseRequest("readonly","getAll");
        const copied=await mergeFallbackStudyRecords(records);
        if(copied)records=await databaseRequest("readonly","getAll");
        studyRecords=Array.isArray(records)?records:[];studyStorageMode="indexeddb";
        if(copied){const m=document.getElementById("studyMessage");if(m)m.textContent=`${copied} study record${copied===1?"":"s"} from this device's backup storage were brought back into your study log.`;}
    }catch(error){console.warn(error);activateFallback();document.getElementById("studyMessage").textContent="Using backup browser storage.";}
    studyReadyResolve();
    await renameStudySubjects();renderAnalytics();
    /* Study history is now loaded, so the XP engine can safely seed and sweep. */
    if(typeof window.xpStudyReady==="function")window.xpStudyReady();}
/* ONE-TIME CORRECTION. Sessions that were logged under a wrong subject name
   are renamed here, in the saved records themselves, every time APEX starts.
   Add more pairs if you ever need them (keys in lower case). */
const SUBJECT_RENAMES={marathi:"Hindi"};
async function renameStudySubjects(){
    const changed=[];
    studyRecords.forEach(r=>{const to=SUBJECT_RENAMES[String(r.subject||"").trim().toLowerCase()];if(to&&r.subject!==to){r.subject=to;changed.push(r);}});
    if(!changed.length)return;
    try{
        if(studyStorageMode==="indexeddb"){for(const r of changed)await databaseRequest("readwrite","put",r);}
        else writeStorage(STORAGE_KEYS.study,studyRecords);
    }catch(error){console.warn("APEX: could not save renamed subjects",error);}
}
async function saveStudyRecord(record){if(!record.uid)record.uid="s-"+Date.now().toString(36)+Math.random().toString(36).slice(2,10);if(studyStorageMode==="pending")await studyReady;if(studyStorageMode==="indexeddb"){try{const id=await databaseRequest("readwrite","add",record);studyRecords.push({...record,id});return true;}catch(error){console.error(error);studyStorageMode="localstorage";}}record.id="local-"+Date.now()+"-"+Math.random().toString(16).slice(2);studyRecords.push(record);return writeStorage(STORAGE_KEYS.study,studyRecords);}
async function removeStudyRecord(id){if(studyStorageMode==="indexeddb"){try{await databaseRequest("readwrite","delete",id);studyRecords=studyRecords.filter(r=>r.id!==id);return true;}catch(error){console.error(error);return false;}}studyRecords=studyRecords.filter(r=>r.id!==id);return writeStorage(STORAGE_KEYS.study,studyRecords);}
/* New in 5.6: edit a saved record in place. The id is unchanged, so XP that
   was awarded for it is neither repeated nor removed. */
async function updateStudyRecord(id,changes){
    const index=studyRecords.findIndex(r=>r.id===id);if(index<0)return false;
    const next={...studyRecords[index],...changes,id,updatedAt:new Date().toISOString()};
    if(studyStorageMode==="indexeddb"){try{await databaseRequest("readwrite","put",next);}catch(error){console.error(error);return false;}studyRecords[index]=next;return true;}
    const before=studyRecords[index];studyRecords[index]=next;
    if(writeStorage(STORAGE_KEYS.study,studyRecords))return true;
    studyRecords[index]=before;return false;
}

/* 4. STUDY LOGGER */
const studySubject=document.getElementById("studySubject"),studyChapter=document.getElementById("studyChapter"),studyDuration=document.getElementById("studyDuration"),studyDate=document.getElementById("studyDate"),studyType=document.getElementById("studyType"),studyNotes=document.getElementById("studyNotes"),addStudyButton=document.getElementById("addStudyButton"),studyMessage=document.getElementById("studyMessage");
studyDate.value=localDateKey();
/* A "Test" session is test time, not subject time. Say so while logging it. */
/* Paper Solving is studying, so it counts towards its subject like any other
   session; the Subject Comparison chart also shows it on a bar of its own. */
const STUDY_TYPE_HINTS={
    test:"Tests are counted as <strong>test time</strong>. They are kept out of your subject totals, so your subject hours show only the studying you did.",
    "paper solving":"Paper solving counts towards this subject and your total study time, and is also shown on its own <strong>Paper Solving</strong> bar in Subject Comparison. It is never counted twice."
};
function updateStudyTypeHint(){const hint=document.getElementById("studyTypeHint");if(!hint)return;const text=STUDY_TYPE_HINTS[String(studyType.value||"").trim().toLowerCase()];hint.hidden=!text;if(text)hint.innerHTML=text;}
studyType.addEventListener("change",updateStudyTypeHint);
addStudyButton.addEventListener("click",async()=>{
    const subject=studySubject.value,chapter=studyChapter.value.trim(),minutes=Number(studyDuration.value),date=studyDate.value,type=studyType.value,notes=studyNotes.value.trim();
    if(!chapter){studyMessage.textContent="Enter a chapter or topic.";return;}if(!Number.isInteger(minutes)||minutes<1||minutes>1440){studyMessage.textContent="Enter a duration between 1 and 1440 minutes.";return;}if(!date){studyMessage.textContent="Select a study date.";return;}
    const chapterBox=document.getElementById("studyChapterDone");
    const record={subject,chapter,minutes,date,type,notes,createdAt:new Date().toISOString()};if(chapterBox&&chapterBox.checked)record.chapterDone=true;addStudyButton.disabled=true;addStudyButton.textContent="Saving...";const saved=await saveStudyRecord(record);addStudyButton.disabled=false;addStudyButton.textContent="Save study record";
    if(!saved){studyMessage.textContent="Could not save this record.";return;}
    /* XP: the saved record carries its own storage id, which keys the award. */
    const chapterDone=document.getElementById("studyChapterDone"),finished=!!(chapterDone&&chapterDone.checked);
    if(window.APEXXP){
        const stored=studyRecords[studyRecords.length-1];
        window.APEXXP.study(stored);
        if(finished)window.APEXXP.chapter(subject,chapter);
        window.APEXXP.checkMilestones();
    }
    if(chapterDone)chapterDone.checked=false;
    studyChapter.value="";studyDuration.value="";studyNotes.value="";studyMessage.textContent=(finished?"Study record saved. Chapter marked as finished.":"Study record saved.")+(isTestRecord(record)?" Counted as test time, not subject time.":"")+(isPaperSolvingRecord(record)?` Added to ${subject} and to Paper Solving.`:"");renderAnalytics();
});

/* 5. STUDY ANALYTICS — INCLUDING WEEKLY GRAPH */
function getLastSevenDays(){const days=[];for(let i=6;i>=0;i--){const d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()-i);days.push({key:localDateKey(d),label:d.toLocaleDateString("en-IN",{weekday:"short"})});}return days;}
/* TESTS ARE THEIR OWN CATEGORY.
   A study record whose type is "Test" is counted as test time. It is kept out
   of every per-subject figure, the weekly trend and the consistency map, so
   a 2-hour physics exam shows up under Tests and never inflates Physics. */
function isTestRecord(r){return String(r&&r.type||"").trim().toLowerCase()==="test";}
function studyOnlyRecords(){return studyRecords.filter(r=>!isTestRecord(r));}
function testTotalMinutes(){return studyRecords.filter(isTestRecord).reduce((s,r)=>s+Number(r.minutes||0),0);}
/* PAPER SOLVING (5.6). A paper-solving session is ordinary study time for its
   subject: it is in that subject's bar, the total, the weekly trend and the
   heat map exactly once. The Paper Solving bar in Subject Comparison is a
   second VIEW of the same minutes, not extra minutes, so it is never added to
   any total. */
function isPaperSolvingRecord(r){return String(r&&r.type||"").trim().toLowerCase()==="paper solving";}
function paperSolvingRecords(){return studyRecords.filter(isPaperSolvingRecord);}
function paperSolvingMinutes(){return paperSolvingRecords().reduce((s,r)=>s+Number(r.minutes||0),0);}
const PAPER_COLOUR="#2fc7b8";
function getDailyMinutes(key){return studyOnlyRecords().filter(r=>r.date===key).reduce((sum,r)=>sum+Number(r.minutes||0),0);}
const TEST_COLOUR="#ffb547";
function renderSubjectChart(){
    const box=document.getElementById("subjectChart");box.replaceChildren();
    const totals={};studyOnlyRecords().forEach(r=>totals[r.subject]=(totals[r.subject]||0)+Number(r.minutes||0));
    const list=Object.entries(totals).sort((a,b)=>b[1]-a[1]),paper=paperSolvingMinutes();
    if(!list.length){box.textContent="No study data yet.";return;}
    /* One scale for every row, the Paper Solving bar included, so its length
       can be compared directly with the subjects above it. */
    const max=Math.max(...list.map(x=>x[1]),paper,1);
    const addRow=(parent,name,mins,colour,cls)=>{const row=el("div","chart-row"+(cls?" "+cls:"")),label=el("span","chart-name",name),track=el("div","chart-track"),fill=el("div","chart-fill"),value=el("span","chart-value",formatStudyTime(mins));fill.style.width=(mins/max*100)+"%";if(colour)fill.style.background=colour;track.appendChild(fill);row.append(label,track,value);parent.appendChild(row);return row;};
    list.forEach(([name,mins])=>addRow(box,name,mins));
    /* The bottom bar. It sits under the subjects, separated by a rule, so it
       reads as a summary of them rather than one more subject. */
    const foot=el("div","chart-foot");
    const row=addRow(foot,"Paper Solving",paper,PAPER_COLOUR,"chart-row-paper");
    const bySubject={};paperSolvingRecords().forEach(r=>bySubject[r.subject]=(bySubject[r.subject]||0)+Number(r.minutes||0));
    const parts=Object.entries(bySubject).sort((a,b)=>b[1]-a[1]);
    row.title=parts.length?"Paper solving: "+parts.map(([n,m])=>`${n} ${formatStudyTime(m)}`).join(", "):"No paper solving logged yet.";
    foot.appendChild(el("p","chart-foot-note",parts.length?"Already included in the subjects above. Not added to your total again.":"Log a session with the study type “Paper Solving” to fill this bar."));
    box.appendChild(foot);
}
function svgNode(tag,attrs={}){const n=document.createElementNS("http://www.w3.org/2000/svg",tag);Object.entries(attrs).forEach(([k,v])=>n.setAttribute(k,v));return n;}
/* AVERAGE REFERENCE LINE for the weekly study graph.
   The average is taken over EXACTLY the values the graph plots (the same seven
   days, the same getDailyMinutes() figures, days with no records counting as
   zero), and it is positioned with the graph's own scale (max, top, plot
   height), so it cannot disagree with the data and re-positions itself
   whenever the scale changes. With no study time in range there is nothing
   to average, so no line is drawn. */
function studyAverageMinutes(values){
    const list=(Array.isArray(values)?values:[]).map(Number);
    if(!list.length||list.some(v=>!Number.isFinite(v)))return null;
    return list.reduce((a,b)=>a+b,0)/list.length;
}
function drawWeeklyAverage(svg,values,pts,g){
    const avg=studyAverageMinutes(values);
    if(avg===null||avg<=0||!(g.max>0))return;
    const y=g.t+g.ch-avg/g.max*g.ch,x1=g.l,x2=g.w-g.r;
    const tip=`Average: ${formatStudyTime(Math.round(avg))} per day (last ${values.length} days)`;
    /* Just the line, no text on the graph; hovering it shows the value as a tooltip. */
    const group=svgNode("g",{class:"chart-avg"}),groupTitle=svgNode("title");groupTitle.textContent=tip;group.appendChild(groupTitle);
    const line=svgNode("line",{x1,x2,y1:y,y2:y,class:"chart-avg-line"});group.appendChild(line);
    svg.appendChild(group);
}
function renderWeeklyChart(){const box=document.getElementById("weeklyChart");box.replaceChildren();const days=getLastSevenDays(),values=days.map(d=>getDailyMinutes(d.key)),max=Math.max(...values,60),w=520,h=210,l=42,r=14,t=18,b=38,cw=w-l-r,ch=h-t-b;const pts=values.map((v,i)=>({x:l+i/6*cw,y:t+ch-v/max*ch,v}));const svg=svgNode("svg",{viewBox:`0 0 ${w} ${h}`,class:"line-chart",role:"img","aria-label":"Study minutes over the last seven days"});
    for(let i=0;i<=4;i++){const y=t+i/4*ch;svg.appendChild(svgNode("line",{x1:l,x2:w-r,y1:y,y2:y,class:"chart-grid-line"}));const lab=svgNode("text",{x:l-8,y:y+4,"text-anchor":"end",class:"chart-y-label"});lab.textContent=Math.round(max*(1-i/4))+"m";svg.appendChild(lab);}
    const points=pts.map(p=>`${p.x},${p.y}`).join(" ");const area=svgNode("polygon",{points:`${l},${t+ch} ${points} ${w-r},${t+ch}`,class:"chart-area"});svg.appendChild(area);svg.appendChild(svgNode("polyline",{points,class:"chart-line"}));drawWeeklyAverage(svg,values,pts,{w,l,r,t,ch,max});
    pts.forEach((p,i)=>{const c=svgNode("circle",{cx:p.x,cy:p.y,r:4,class:"chart-point"}),title=svgNode("title");title.textContent=`${days[i].label}: ${formatStudyTime(p.v)}`;c.appendChild(title);svg.appendChild(c);const label=svgNode("text",{x:p.x,y:h-9,"text-anchor":"middle",class:"chart-axis-label"});label.textContent=days[i].label;svg.appendChild(label);});box.appendChild(svg);}
function renderDistributionChart(){
    const box=document.getElementById("distributionChart");box.replaceChildren();
    const totals={};studyOnlyRecords().forEach(r=>totals[r.subject]=(totals[r.subject]||0)+Number(r.minutes||0));
    const colours=["#3678ff","#ef3340","#35cf88","#a78bfa","#43d9e8","#f15bb5","#a8dadc","#8ab4ff"];
    const list=Object.entries(totals).sort((a,b)=>b[1]-a[1]).map(([name,val],i)=>[name,val,colours[i%colours.length]]);
    const tests=testTotalMinutes();if(tests)list.push(["Tests",tests,TEST_COLOUR]);
    const total=list.reduce((s,x)=>s+x[1],0);
    if(!total){box.textContent="No study data yet.";return;}
    let angle=0;const slices=list.map(([name,val,colour])=>{const start=angle;angle+=val/total*360;return `${colour} ${start}deg ${angle}deg`;});
    const wrap=el("div","donut-wrap"),donut=el("div","donut"),centre=el("div","donut-centre",formatStudyTime(total)),legend=el("div","donut-legend");
    donut.style.background=`conic-gradient(${slices.join(",")})`;donut.appendChild(centre);
    list.forEach(([name,val,colour])=>{const row=el("div","legend-item"),dot=el("i","legend-dot"),label=el("span","legend-name",name),pct=el("span","legend-value",Math.round(val/total*100)+"%");dot.style.background=colour;row.append(dot,label,pct);legend.appendChild(row);});
    wrap.append(donut,legend);box.appendChild(wrap);
}
function renderStudyHeatmap(){const box=document.getElementById("heatmap");box.replaceChildren();const grid=el("div","heatmap"),today=new Date();today.setHours(12,0,0,0);for(let i=34;i>=0;i--){const d=new Date(today);d.setDate(today.getDate()-i);const key=localDateKey(d),mins=getDailyMinutes(key),cell=el("div","heat-cell");if(mins>=120)cell.classList.add("heat-3");else if(mins>=60)cell.classList.add("heat-2");else if(mins>0)cell.classList.add("heat-1");cell.title=`${key}: ${formatStudyTime(mins)}`;grid.appendChild(cell);}box.append(grid,legend([["heat-0","No study"],["heat-1","Under 1 h"],["heat-2","1–2 H"],["heat-3","2 H +"]]));}
async function deleteRecord(id){if(await removeStudyRecord(id))renderAnalytics();else studyMessage.textContent="Could not delete this record.";}
let editingStudyId=null;
function studyOptionsFrom(select,current){const out=el("select");[...select.options].forEach(o=>out.appendChild(new Option(o.textContent.trim(),o.value)));if(current&&![...out.options].some(o=>o.value===current))out.appendChild(new Option(current,current));out.value=current||out.options[0]?.value||"";return out;}
function studyEditor(r){
    const form=el("div","study-edit"),f={};
    const field=(label,node)=>{const w=el("label","study-edit-field");w.append(el("span","",label),node);form.appendChild(w);return node;};
    f.subject=field("Subject",studyOptionsFrom(studySubject,r.subject));
    f.chapter=field("Chapter or topic",Object.assign(el("input"),{value:r.chapter||"",maxLength:120}));
    f.minutes=field("Minutes",Object.assign(el("input"),{type:"number",min:"1",max:"1440",value:String(Number(r.minutes)||"")}));
    f.date=field("Date",Object.assign(el("input"),{type:"date",value:r.date||""}));
    f.type=field("Study type",studyOptionsFrom(studyType,r.type));
    f.notes=field("Notes",Object.assign(el("textarea"),{value:r.notes||"",rows:2}));
    /* 5.7: chapter completion is kept on the record, so monthly targets and analytics can date it. */
    const doneWrap=el("label","study-edit-field study-edit-check");f.done=Object.assign(el("input"),{type:"checkbox",checked:!!r.chapterDone});doneWrap.append(f.done,el("span","","I finished this chapter"));form.appendChild(doneWrap);
    const msg=el("p","study-edit-msg");msg.setAttribute("role","status");
    const actions=el("div","study-edit-actions");
    actions.append(btn("Save changes","",async()=>{
        const chapter=f.chapter.value.trim(),minutes=Number(f.minutes.value),date=f.date.value;
        if(!chapter){msg.textContent="Enter a chapter or topic.";return;}
        if(!Number.isInteger(minutes)||minutes<1||minutes>1440){msg.textContent="Enter a duration between 1 and 1440 minutes.";return;}
        if(!date){msg.textContent="Select a date.";return;}
        const ok=await updateStudyRecord(r.id,{subject:f.subject.value,chapter,minutes,date,type:f.type.value,notes:f.notes.value.trim(),chapterDone:!!f.done.checked});
        if(!ok){msg.textContent="Could not save the changes. The original record is unchanged.";return;}
        editingStudyId=null;studyMessage.textContent="Study record updated.";renderAnalytics();
    }),btn("Cancel","secondary",()=>{editingStudyId=null;renderStudyRecords();}));
    form.append(actions,msg);return form;
}
function renderStudyRecords(){const box=document.getElementById("studyRecords");box.replaceChildren();const list=[...studyRecords].sort((a,b)=>String(b.date).localeCompare(String(a.date))||String(b.createdAt||"").localeCompare(String(a.createdAt||"")));if(!list.length){box.appendChild(el("p","empty-state","No study records yet. Log your first session above."));return;}list.slice(0,30).forEach(r=>{const row=el("div","record-row");if(editingStudyId===r.id){row.classList.add("is-editing");row.appendChild(studyEditor(r));box.appendChild(row);return;}const details=el("div","record-details"),title=el("strong","",`${r.subject} — ${r.chapter}`),meta=el("p","",`${r.date} · ${r.type||"Learning"} · ${formatStudyTime(Number(r.minutes))}${r.chapterDone?" · chapter finished":""}`),actions=el("div","record-actions"),edit=el("button","secondary record-edit","Edit"),del=el("button","record-delete","Delete");details.append(title,meta);if(r.notes)details.appendChild(el("p","record-notes",r.notes));edit.type="button";edit.addEventListener("click",()=>{editingStudyId=r.id;renderStudyRecords();});del.type="button";del.addEventListener("click",async()=>{const ok=await ApexDialog.confirm({title:"Delete this study record?",danger:true,confirmLabel:"Delete record",message:"It is removed from your study totals and analytics on every device. This cannot be undone.",record:{label:`${r.subject} — ${r.chapter}`,lines:[`${r.date} · ${r.type||"Learning"} · ${formatStudyTime(Number(r.minutes))}`,r.notes]}});if(ok)deleteRecord(r.id);});actions.append(edit,del);row.append(details,actions);box.appendChild(row);});}
function renderStatistics(){
    const only=studyOnlyRecords();
    const total=only.reduce((s,r)=>s+Number(r.minutes||0),0),weekly=getLastSevenDays().reduce((s,d)=>s+getDailyMinutes(d.key),0),subjects={};
    only.forEach(r=>subjects[r.subject]=(subjects[r.subject]||0)+Number(r.minutes||0));
    const top=Object.entries(subjects).sort((a,b)=>b[1]-a[1])[0];
    document.getElementById("totalStudyTime").textContent=formatStudyTime(total);
    document.getElementById("weeklyAverage").textContent=formatStudyTime(Math.round(weekly/7));
    document.getElementById("loggedSessions").textContent=studyRecords.length;
    document.getElementById("topSubject").textContent=top?top[0]:"—";
    const tt=document.getElementById("testTime");if(tt)tt.textContent=formatStudyTime(testTotalMinutes());
}
function renderAnalytics(){renderStatistics();renderSubjectChart();renderWeeklyChart();renderDistributionChart();renderStudyHeatmap();renderStudyRecords();}

/* 6. APEX QUOTES — built-in library + personal imports.
   The engine lives in quotes.js. This section is only the home-card wiring.
   The old version read a single localStorage array and, if it was missing,
   printed "Import your quote library to begin." A fresh install had nothing
   to show and an initialisation failure looked like a deleted library. */
const quoteFile=document.getElementById("quoteFile");

/* Kept for backwards compatibility: platform.js and older code may call it. */
function parseQuoteFile(text){return ApexQuotes.parse(text);}

function showDailyQuote(){
  const dateBox=$("quoteDate"),body=$("dailyQuote"),who=$("quoteAuthor");
  if(!body)return;
  const today=localDateKey();
  if(dateBox)dateBox.textContent=new Date().toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"short"});

  const chosen=ApexQuotes.ofTheDay(today);
  /* ApexQuotes always returns something, because the built-in library is
     compiled into the application rather than stored. The empty-library
     dead end from 5.0 cannot happen any more. */
  if(!chosen){body.textContent="APEX is ready.";if(who)who.textContent="— APEX";return;}
  body.textContent=`\u201c${chosen.text}\u201d`;
  if(who)who.textContent=chosen.author?`— ${chosen.author}`:"— APEX quotes";
}

/* ---- Personal quotes.txt import ----
   Reads the file as UTF-8, stores the parsed CONTENT, and never needs the
   original file again. Merging is the default so an import cannot silently
   destroy the quotes already there. */
if(quoteFile)quoteFile.addEventListener("change",async()=>{
  const file=quoteFile.files&&quoteFile.files[0];
  const msg=$("quoteMessage");
  if(!file)return;
  const existing=ApexQuotes.loadPersonal().length;
  let mode="merge";
  if(existing>0){
    mode=await ApexDialog.choose({title:"Import quotes",message:`You already have ${existing} personal quote${existing===1?"":"s"}. Either way the ${ApexQuotes.BUILTIN.length} built-in quotes are kept.`,
      options:[{value:"merge",label:"Add to my quotes",hint:"keeps everything you have",primary:true},{value:"replace",label:"Replace my quotes",hint:"your personal quotes are replaced by the file",danger:true}]});
    if(mode==="replace"&&!(await ApexDialog.confirm({title:`Replace all ${existing} personal quotes?`,danger:true,confirmLabel:"Replace",message:"This cannot be undone from here, though your last daily backup still has them."})))mode=null;
    if(!mode){quoteFile.value="";if(msg)msg.textContent="Import cancelled. Nothing was changed.";return;}
  }
  const reader=new FileReader();
  reader.onload=()=>{
    const result=ApexQuotes.import(String(reader.result||""),mode);
    if(msg)msg.textContent=result.message;
    if(result.ok){showDailyQuote();if(typeof renderQuoteSettings==="function")renderQuoteSettings();}
    quoteFile.value="";
  };
  reader.onerror=()=>{if(msg)msg.textContent="Could not read that file. Save it as plain UTF-8 text and try again.";quoteFile.value="";};
  reader.readAsText(file,"utf-8");
});

showDailyQuote();

/* 7. APEX LIFE v4.2 — WEEKLY HABIT TABLE, MANAGEMENT, ANALYTICS
   Same storage keys: apexHabits (habit list) + apexHabitLogs ({habitId,date,completed,note}). */
/* `$` is now declared at the top of this file (see FIX 1). This line used to
   live here, which is what put it in the temporal dead zone for any code
   that ran earlier. Intentionally left as a comment so the cause is visible
   to the next person reading this file. */
function btn(text,cls,fn){const b=el("button",cls||"",text);b.type="button";b.addEventListener("click",fn);return b;}
function addDays(d,n){const x=new Date(d);x.setDate(x.getDate()+n);return x;}
function mondayOf(d){const x=new Date(d);x.setHours(12,0,0,0);x.setDate(x.getDate()-(x.getDay()+6)%7);return x;}
function dateFromKey(key){const [y,m,d]=String(key).split("-").map(Number);return new Date(y,(m||1)-1,d||1,12);}
const DAYS=["Mon","Tue","Wed","Thu","Fri","Sat","Sun"],DAYS_FULL=["Monday","Tuesday","Wednesday","Thursday","Friday","Saturday","Sunday"];
let habits=readStorage(STORAGE_KEYS.habits,[]),habitLogs=readStorage(STORAGE_KEYS.habitLogs,[]);
if(!Array.isArray(habits))habits=[];if(!Array.isArray(habitLogs))habitLogs=[];
habits=habits.filter(h=>h&&h.id&&h.name);habitLogs=habitLogs.filter(l=>l&&l.habitId&&l.date);
let hWeek=mondayOf(new Date()),hMonth=new Date(),hSel="all",hRange="week";hMonth.setDate(1);hMonth.setHours(12,0,0,0);
const saveHabits=()=>writeStorage(STORAGE_KEYS.habits,habits),saveHabitLogs=()=>writeStorage(STORAGE_KEYS.habitLogs,habitLogs);
const todayKey=()=>localDateKey(),pct=(d,t)=>t?Math.round(d/t*100):0;
function logFor(id,k){return habitLogs.find(l=>l.habitId===id&&l.date===k);}
function isDone(id,k){const l=logFor(id,k);return !!(l&&l.completed);}
function startKey(h){let s=h.createdAt&&!isNaN(new Date(h.createdAt))?localDateKey(new Date(h.createdAt)):todayKey();habitLogs.forEach(l=>{if(l.habitId===h.id&&l.completed&&l.date<s)s=l.date;});return s;}
function tracked(h,k){return k>=startKey(h)&&k<=todayKey();}
const liveHabits=()=>habits.filter(h=>!h.archived&&!h.paused);
function selHabits(){const l=liveHabits();return hSel==="all"?l:l.filter(h=>h.id===hSel);}
function tally(hs,keys){let d=0,t=0;hs.forEach(h=>keys.forEach(k=>{if(tracked(h,k)){t++;if(isDone(h.id,k))d++;}}));return{d,t};}
const weekDays=()=>Array.from({length:7},(_,i)=>localDateKey(addDays(hWeek,i)));
function monthKeys(m){const n=new Date(m.getFullYear(),m.getMonth()+1,0).getDate();return Array.from({length:n},(_,i)=>localDateKey(new Date(m.getFullYear(),m.getMonth(),i+1,12)));}
function allKeys(){const hs=liveHabits();if(!hs.length)return[];const s=hs.map(startKey).sort()[0],out=[];for(let d=dateFromKey(s);localDateKey(d)<=todayKey();d=addDays(d,1))out.push(localDateKey(d));return out;}
const periodKeys=()=>hRange==="week"?weekDays():hRange==="month"?monthKeys(hMonth):allKeys();
const fmtDay=k=>dateFromKey(k).toLocaleDateString("en-IN",{day:"numeric",month:"short"});
function toggleLog(id,k){
  const l=logFor(id,k);const turningOn=l?!l.completed:true;
  if(l)l.completed=!l.completed;else habitLogs.push({habitId:id,date:k,completed:true,note:""});
  saveHabitLogs();renderWeek();renderHabitAnalytics();
  /* XP is keyed on habit id + date, so un-ticking and re-ticking never pays twice. */
  if(turningOn&&window.APEXXP){const h=habits.find(x=>x.id===id);window.APEXXP.habit(id,k,h&&h.name);window.APEXXP.checkMilestones();}
}

function renderWeek(){
  const box=$("habWeek");box.replaceChildren();const keys=weekDays(),today=todayKey(),hs=liveHabits(),nav=el("div","hab-nav");
  nav.append(btn("‹ Prev","secondary",()=>{hWeek=addDays(hWeek,-7);renderHabits();}),el("strong","hab-range",`${fmtDay(keys[0])} – ${fmtDay(keys[6])} ${dateFromKey(keys[6]).getFullYear()}`),btn("Next ›","secondary",()=>{hWeek=addDays(hWeek,7);renderHabits();}),btn("This week","secondary",()=>{hWeek=mondayOf(new Date());renderHabits();}));
  box.appendChild(nav);
  if(!hs.length){box.appendChild(el("p","empty-state","No active habits. Add one below, or restore a paused/archived habit."));return;}
  const wrap=el("div","hab-table-wrap"),t=el("table","hab-table"),head=el("tr");head.appendChild(el("th","","Habit"));
  keys.forEach((k,i)=>{const th=el("th",k===today?"is-today":"",DAYS_FULL[i]);th.appendChild(el("small","",String(dateFromKey(k).getDate())));head.appendChild(th);});head.appendChild(el("th","","Week"));t.appendChild(head);
  hs.forEach(h=>{const tr=el("tr"),nm=el("td","hab-name");nm.append(el("strong","",h.name),el("small","",h.category||""));tr.appendChild(nm);let done=0;
    keys.forEach(k=>{const td=el("td"),on=isDone(h.id,k),fut=k>today,miss=!on&&!fut&&tracked(h,k);if(on)done++;
      const b=el("button","hcell"+(on?" done":miss?" missed":""),on?"✓":miss?"✕":"");b.type="button";b.disabled=fut;b.setAttribute("aria-pressed",String(on));b.setAttribute("aria-label",`${h.name}, ${k}`);b.addEventListener("click",()=>toggleLog(h.id,k));td.appendChild(b);tr.appendChild(td);});
    tr.appendChild(el("td","hab-total",`${done}/7`));t.appendChild(tr);});
  wrap.appendChild(t);box.appendChild(wrap);const w=tally(hs,keys);
  box.append(el("p","muted-small",`Week completion: ${pct(w.d,w.t)}%  ·  ${w.d} of ${w.t} tracked check-offs`),legend([["hc-done","Done","✓"],["hc-missed","Missed","✕"],["hc-empty","Not tracked yet / future"]]));
}
function persistHabits(){saveHabits();renderHabits();}
async function editHabit(h){const v=await ApexDialog.form({title:"Edit habit",record:{label:h.name,lines:[h.description]},fields:[{name:"name",label:"Habit name",value:h.name,required:true,maxlength:80},{name:"description",label:"Description",type:"textarea",value:h.description||"",maxlength:300}]});if(!v)return;h.name=v.name;h.description=String(v.description||"").trim();persistHabits();ApexDialog.notify("Habit updated.","ok");}
async function askDelete(h){const logs=habitLogs.filter(l=>l.habitId===h.id&&l.completed).length;const ok=await ApexDialog.confirm({title:"Delete this habit?",danger:true,confirmLabel:"Delete permanently",message:"The habit and all of its check-off history are removed on every device. This cannot be undone.",record:{label:h.name,lines:[h.description,`${logs} completed check-in${logs===1?"":"s"}`]}});if(ok){doDelete(h.id);ApexDialog.notify("Habit deleted.","ok");}}
function doDelete(id){habits=habits.filter(h=>h.id!==id);habitLogs=habitLogs.filter(l=>l.habitId!==id);if(hSel===id)hSel="all";saveHabits();saveHabitLogs();renderHabits();}

function renderManage(){
  const box=$("habList");box.replaceChildren();if(!habits.length){box.appendChild(el("p","empty-state","No habits yet. Add your first one above."));return;}
  habits.forEach(h=>{const row=el("div","record-row"),d=el("div","record-details"),st=h.archived?"Archived":h.paused?"Paused":"Active";
    d.append(el("strong","",h.name),el("p","",`${h.category||"Other"} · ${st}${h.description?" · "+h.description:""}`));
    const acts=el("div","habit-actions");acts.appendChild(btn("Edit","secondary",()=>editHabit(h)));
    if(h.archived)acts.appendChild(btn("Restore","secondary",()=>{h.archived=false;h.paused=false;persistHabits();}));
    else{acts.appendChild(btn(h.paused?"Resume":"Pause","secondary",()=>{h.paused=!h.paused;persistHabits();}));acts.appendChild(btn("Archive","secondary",()=>{h.archived=true;persistHabits();}));}
    acts.appendChild(btn("Delete","record-delete",()=>askDelete(h)));row.append(d,acts);box.appendChild(row);});
}
function graphBuckets(){
  if(hRange==="all"){const m={};allKeys().forEach(k=>(m[k.slice(0,7)]=m[k.slice(0,7)]||[]).push(k));return Object.entries(m).map(([k,v])=>({label:k.slice(2),keys:v}));}
  const keys=hRange==="week"?weekDays():monthKeys(hMonth);return keys.map(k=>({label:hRange==="week"?DAYS[(dateFromKey(k).getDay()+6)%7]:String(+k.slice(8)),keys:[k]}));
}
function renderGraph(card){
  const hs=selHabits(),b=graphBuckets(),n=b.length;card.appendChild(el("h3","","Completion graph"));
  if(!n||!hs.length){card.appendChild(el("p","empty-state","No tracked data for this selection yet."));return;}
  const w=640,h=230,l=40,r=12,t=14,bt=30,cw=w-l-r,ch=h-t-bt,svg=svgNode("svg",{viewBox:`0 0 ${w} ${h}`,class:"line-chart",role:"img","aria-label":"Habit completion percentage"});
  for(let i=0;i<=4;i++){const y=t+i/4*ch;svg.appendChild(svgNode("line",{x1:l,x2:w-r,y1:y,y2:y,class:"chart-grid-line"}));const lb=svgNode("text",{x:l-6,y:y+4,"text-anchor":"end",class:"chart-y-label"});lb.textContent=(100-i*25)+"%";svg.appendChild(lb);}
  const pts=b.map((x,i)=>{const s=tally(hs,x.keys);return{x:l+(n>1?i/(n-1):.5)*cw,v:s.t?pct(s.d,s.t):null,s,label:x.label};});
  let seg=[];const flush=()=>{if(seg.length>1)svg.appendChild(svgNode("polyline",{points:seg.map(p=>`${p.x},${t+ch-p.v/100*ch}`).join(" "),class:"chart-line"}));seg=[];};
  pts.forEach(p=>{if(p.v===null)flush();else seg.push(p);});flush();
  pts.forEach((p,i)=>{if(p.v!==null){const c=svgNode("circle",{cx:p.x,cy:t+ch-p.v/100*ch,r:n>20?3:4,class:"chart-point"}),tt=svgNode("title");tt.textContent=`${p.label}: ${p.v}% (${p.s.d}/${p.s.t})`;c.appendChild(tt);svg.appendChild(c);}
    if(n<=12||i%Math.ceil(n/10)===0){const lb=svgNode("text",{x:p.x,y:h-9,"text-anchor":"middle",class:"chart-axis-label"});lb.textContent=p.label;svg.appendChild(lb);}});
  card.appendChild(svg);
}
function renderPie(card){
  card.appendChild(el("h3","","Completed vs missed"));const s=tally(selHabits(),periodKeys());
  if(!s.t){card.appendChild(el("p","empty-state","No tracked check-offs in this period."));return;}
  const p=pct(s.d,s.t),wrap=el("div","donut-wrap"),donut=el("div","donut"),lg=el("div","donut-legend");donut.style.background=`conic-gradient(var(--green) 0 ${p}%,var(--red) ${p}% 100%)`;donut.appendChild(el("div","donut-centre",p+"%"));
  [["var(--green)","Completed",s.d],["var(--red)","Missed",s.t-s.d]].forEach(([c,nm,v])=>{const row=el("div","legend-item"),dot=el("i","legend-dot");dot.style.background=c;row.append(dot,el("span","legend-name",nm),el("span","legend-value",String(v)));lg.appendChild(row);});
  wrap.append(donut,lg);card.appendChild(wrap);
}
function renderLeaderboard(card){
  card.appendChild(el("h3","","Leaderboard — completion rate"));const keys=periodKeys();
  const rows=liveHabits().map(h=>{const s=tally([h],keys);return{h,s,p:pct(s.d,s.t)};}).sort((a,b)=>(b.s.t>0)-(a.s.t>0)||b.p-a.p||b.s.d-a.s.d);
  if(!rows.length){card.appendChild(el("p","empty-state","No active habits."));return;}
  rows.forEach((r,i)=>{const row=el("div","lb-row"),track=el("div","chart-track"),fill=el("div","chart-fill");fill.style.width=r.p+"%";track.appendChild(fill);
    row.append(el("span","lb-rank",String(i+1)),el("span","chart-name",r.h.name),track,el("span","chart-value",r.s.t?`${r.p}%  (${r.s.d}/${r.s.t})`:"—"));card.appendChild(row);});
}
function renderHeatmap(card){
  const head=el("div","hab-nav");head.append(el("h3","","Monthly heatmap"),btn("‹","secondary",()=>{hMonth=new Date(hMonth.getFullYear(),hMonth.getMonth()-1,1,12);renderHabitAnalytics();}),el("strong","hab-range",hMonth.toLocaleDateString("en-IN",{month:"long",year:"numeric"})),btn("›","secondary",()=>{hMonth=new Date(hMonth.getFullYear(),hMonth.getMonth()+1,1,12);renderHabitAnalytics();}));card.appendChild(head);
  const grid=el("div","hab-heat");DAYS.forEach(d=>grid.appendChild(el("span","heat-dow",d[0])));
  for(let i=0;i<(hMonth.getDay()+6)%7;i++)grid.appendChild(el("span","heat-blank"));
  const hs=selHabits();monthKeys(hMonth).forEach(k=>{const s=tally(hs,[k]),st=!s.t?"untracked":s.d===s.t?"full":s.d===0?"miss":"part",c=el("span","hday "+st,String(+k.slice(8)));c.title=s.t?`${k}: ${s.d}/${s.t} completed`:`${k}: untracked`;grid.appendChild(c);});
  card.append(grid,legend([["full","All completed"],["part","Partially completed"],["miss","Missed"],["untracked","Untracked"]]));
}
function renderHabitAnalytics(){
  const box=$("habAnalytics");box.replaceChildren();const live=liveHabits();if(hSel!=="all"&&!live.some(h=>h.id===hSel))hSel="all";
  const ctl=el("div","card hab-controls"),sel=el("select");sel.setAttribute("aria-label","Habit");sel.appendChild(new Option("All Habits","all"));live.forEach(h=>sel.appendChild(new Option(h.name,h.id)));sel.value=hSel;sel.addEventListener("change",()=>{hSel=sel.value;renderHabitAnalytics();});
  const seg=el("div","seg");[["week","Weekly"],["month","Monthly"],["all","All-time"]].forEach(([v,t])=>seg.appendChild(btn(t,"secondary"+(hRange===v?" on":""),()=>{hRange=v;renderHabitAnalytics();})));
  const note=el("span","muted-small",hRange==="week"?`Week of ${fmtDay(weekDays()[0])}`:hRange==="month"?hMonth.toLocaleDateString("en-IN",{month:"long",year:"numeric"}):"Since first habit");
  ctl.append(el("h3","","Habit analytics"),sel,seg,note);box.appendChild(ctl);
  const grid=el("div","hab-grid");["card hab-graph","card","card","card hab-heatcard"].forEach((c,i)=>{const card=el("div",c);[renderGraph,renderPie,renderLeaderboard,renderHeatmap][i](card);grid.appendChild(card);});box.appendChild(grid);
}
function renderHabits(){renderWeek();renderManage();renderHabitAnalytics();}
$("habitForm").addEventListener("submit",e=>{e.preventDefault();const name=$("habitName").value.trim();if(!name)return;
  habits.push({id:"habit-"+Date.now()+"-"+Math.random().toString(16).slice(2),name,description:$("habitDescription").value.trim(),category:$("habitCategory").value,frequency:"daily",weekdays:[],weeklyTarget:7,createdAt:new Date().toISOString(),paused:false,archived:false});
  saveHabits();e.target.reset();$("habitFormMessage").textContent="Habit added.";renderHabits();});
renderHabits();

/* 8. FITNESS v4.2 — FOUR SYSTEMS + REST DAYS. Same key: apexFitnessRecords.
   v4.1 records (no "kind") are kept untouched and shown as legacy in the Overview history. */
const FIT_KEY="apexFitnessRecords";let fit=readStorage(FIT_KEY,[]);if(!Array.isArray(fit))fit=[];fit=fit.filter(r=>r&&r.date);
let fitTab="overview",fitFilter="all";
const saveFit=()=>writeStorage(FIT_KEY,fit),num=v=>Number(v)||0,fitId=()=>"fitness-"+Date.now()+"-"+Math.random().toString(16).slice(2);
const FIT_TABS=[["overview","Overview"],["strength","Strength"],["endurance","Endurance"],["football","Football"],["other","Other sports"],["advanced","Advanced ◆"]];
const EXERCISES=["Pull-ups","Chin-ups","Push-ups","Dips","Bodyweight Squats","Sit-ups","Pike Push-ups","Inverted Rows"];
const POSITIONS=["Goalkeeper","Centre Back","Full Back","Defensive Mid","Central Mid","Attacking Mid","Winger","Striker"];
const SPORTS=["Badminton","Basketball","Cricket","Swimming","Table Tennis","Tennis","Volleyball","Other"];
function fld(label,node){const w=el("label","fit-field");w.append(el("span","",label),node);return w;}
function inp(type,id,o={}){const n=el(type==="textarea"?"textarea":"input");if(type!=="textarea")n.type=type;n.id=id;Object.entries(o).forEach(([k,v])=>n.setAttribute(k,v));return n;}
function sel2(id,opts){const n=el("select");n.id=id;opts.forEach(o=>n.appendChild(new Option(o,o)));return n;}
const bar=(vals,fmt,cap)=>{const w=el("div","mini-bars"),mx=Math.max(...vals.map(v=>v.v),.0001);vals.forEach(v=>{const c=el("div","mini-col"),b=el("i");b.style.height=Math.max(4,v.v/mx*100)+"%";c.title=`${v.l}: ${fmt(v.v)}`;c.append(b,el("small","",v.l));w.appendChild(c);});return w;};
const fmtPace=m=>{if(!isFinite(m)||m<=0)return"—";const mm=Math.floor(m),ss=Math.round((m-mm)*60);return ss===60?`${mm+1}:00`:`${mm}:${String(ss).padStart(2,"0")}`;};
const byKind=k=>fit.filter(r=>r.kind===k).sort((a,b)=>b.date.localeCompare(a.date)||String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
function statCard(label,value){const c=el("div","card stat-card");c.append(el("p","",label),el("strong","",String(value)));return c;}
function section(title){const c=el("div","card");c.appendChild(el("h3","",title));return c;}
function msgLine(id){const p=el("p","form-message");p.id=id;p.setAttribute("role","status");return p;}
function prSet(){const ids=new Set(),max={};fit.filter(r=>r.kind==="strength").sort((a,b)=>a.date.localeCompare(b.date)||String(a.createdAt||"").localeCompare(String(b.createdAt||""))).forEach(r=>{if(r.totalReps>(max[r.exercise]||0)){ids.add(r.id);max[r.exercise]=r.totalReps;}});return ids;}
function describe(r){
  const k=r.kind;
  if(k==="strength")return[`${r.exercise} — ${r.totalReps} reps`,`${r.date} · ${r.sets.length} ${r.sets.length===1?"set":"sets"}: ${r.sets.join(" · ")}`,[r.notes]];
  if(k==="endurance")return[`${r.activity} — ${r.distance} km in ${r.minutes} min`,`${r.date} · pace ${fmtPace(r.minutes/r.distance)} /km · ${(r.distance/(r.minutes/60)).toFixed(1)} km/h`,[r.notes]];
  if(k==="football")return[`Football ${r.session} — ${r.position}`,`${r.date} · ${r.minutes} min${r.rating?" · rating "+r.rating+"/10":""}${r.details?" · "+r.details:""}`,[r.strengths&&"Strengths: "+r.strengths,r.weaknesses&&"Weaknesses: "+r.weaknesses,r.notes]];
  if(k==="other")return[`${r.sport}${r.minutes?" — "+r.minutes+" min":""}`,`${r.date}${r.details?" · "+r.details:""}`,[r.notes]];
  if(k==="rest")return["Rest day",r.date,[r.notes]];
  return[`${r.category||"Session"} — ${r.activity||""}`,`${r.date} · ${r.minutes||0} min · v4.1 record`,[r.notes]];
}
function fitRow(r,prs){
  const [title,meta,extra]=describe(r),row=el("div","record-row"),d=el("div","record-details"),st=el("strong","",title);
  if(prs&&prs.has(r.id))st.appendChild(el("span","pr-badge","Pr"));d.append(st,el("p","",meta));extra.filter(Boolean).forEach(x=>d.appendChild(el("p","record-notes",x)));
  row.append(d,btn("Delete","record-delete",async()=>{const ok=await ApexDialog.confirm({title:"Delete this fitness record?",danger:true,confirmLabel:"Delete record",message:"It is removed from your fitness history, personal records and analytics on every device. This cannot be undone.",record:{label:title,lines:[meta]}});if(!ok)return;fit=fit.filter(x=>x.id!==r.id);saveFit();renderFitness();ApexDialog.notify("Fitness record deleted.","ok");}));return row;
}
function history(title,list,prs){const c=section(title);if(!list.length)c.appendChild(el("p","empty-state","Nothing logged yet."));list.slice(0,60).forEach(r=>c.appendChild(fitRow(r,prs)));return c;}
function formCard(title,fields,onSave,msgId){
  const c=section(title),f=el("form","fit-form");fields.forEach(x=>f.appendChild(x));const sb=el("button","","Save");sb.type="submit";f.append(sb,msgLine(msgId));
  f.addEventListener("submit",e=>{e.preventDefault();const m=onSave();$(msgId).textContent=m.msg;
    if(m.ok){saveFit();
      /* Every fitness form pushes exactly one record, so the new one is the last. */
      if(window.APEXXP){window.APEXXP.fitness(fit[fit.length-1]);window.APEXXP.checkMilestones();}
      renderFitness();const n=$(msgId);if(n)n.textContent=m.msg;}});c.appendChild(f);return c;
}
const today0=()=>localDateKey();
function legend(items){const w=el("div","key-legend");items.forEach(([cls,text,glyph])=>{const i=el("span","key-item");i.append(el("i","key-swatch "+cls,glyph||""),el("span","",text));w.appendChild(i);});return w;}
const CATCOL={strength:"#3678ff",endurance:"#22b573",football:"#ef3340",other:"#e8a02f"},CATNAME={strength:"Strength",endurance:"Endurance",football:"Football",other:"Other Sports"};
function kindBucket(r){if(CATNAME[r.kind])return r.kind;const c=String(r.category||"").toLowerCase();return CATNAME[c]&&c!=="other"?c:"other";}
function activityOf(r){const k=r.kind;if(k==="strength")return r.exercise;if(k==="endurance")return r.activity;if(k==="football")return"Football "+String(r.session||"training").toLowerCase();if(k==="other")return r.sport;return r.activity||r.category||"Session";}
let fitPieMode="category";
function panelPie(root){
  const c=section("What you train most"),acts=fit.filter(r=>r.kind!=="rest"),seg=el("div","seg");
  [["category","By category"],["activity","By activity"]].forEach(([v,t])=>seg.appendChild(btn(t,"secondary"+(fitPieMode===v?" on":""),()=>{fitPieMode=v;renderFitness();})));c.appendChild(seg);
  if(!acts.length){c.appendChild(el("p","empty-state","Log a session to see your training split."));root.appendChild(c);return;}
  const m={};acts.forEach(r=>{const name=fitPieMode==="category"?CATNAME[kindBucket(r)]:String(activityOf(r)).trim(),key=name.toLowerCase();(m[key]=m[key]||{name,n:0,bucket:kindBucket(r)}).n++;});
  let list=Object.values(m).sort((a,b)=>b.n-a.n);const pal=["#3678ff","#35cf88","#ef3340","#ffb547","#a78bfa","#43d9e8","#f15bb5","#6b7a90"];
  if(fitPieMode==="activity"&&list.length>8){const rest=list.slice(7).reduce((a,x)=>a+x.n,0);list=list.slice(0,7).concat([{name:"Everything else",n:rest}]);}
  list.forEach((x,i)=>{x.col=fitPieMode==="category"?CATCOL[x.bucket]:pal[i%pal.length];});
  const total=list.reduce((a,x)=>a+x.n,0);let ang=0;const slices=list.map(x=>{const a=ang;ang+=x.n/total*360;return`${x.col} ${a}deg ${ang}deg`;});
  const wrap=el("div","donut-wrap"),donut=el("div","donut"),centre=el("div","donut-centre"),lg=el("div","donut-legend");donut.style.background=`conic-gradient(${slices.join(",")})`;
  centre.append(String(total),document.createElement("br"),el("small","muted-small","Sessions"));donut.appendChild(centre);
  list.forEach(x=>{const row=el("div","legend-item"),dot=el("i","legend-dot");dot.style.background=x.col;row.append(dot,el("span","legend-name",x.name),el("span","legend-value",`${x.n} · ${Math.round(x.n/total*100)}%`));lg.appendChild(row);});
  wrap.append(donut,lg);c.appendChild(wrap);root.appendChild(c);
}
function streakCard(n,doneToday){const c=el("div","card stat-card streak-card"+(n?" hot":" cold")),row=el("div","streak-row");row.append(el("span","flame","🔥"),el("strong","",String(n)));
  c.append(el("p","","Training streak"),row,el("p","muted-small",n?(doneToday?(n===1?"Day · keep it burning":"Days · keep it burning"):"Days · train today to keep it"):"Log a session to light it"));return c;}

function panelOverview(root){
  const t=today0(),acts=fit.filter(r=>r.kind!=="rest"),days=n=>Array.from({length:n},(_,i)=>localDateKey(addDays(new Date(),-i)));
  const last7=new Set(days(7)),a7=acts.filter(r=>last7.has(r.date)).length,rest=fit.filter(r=>r.kind==="rest").length;
  const has=k=>fit.some(r=>r.date===k&&r.kind!=="rest"),hasRest=k=>fit.some(r=>r.date===k&&r.kind==="rest");
  let streak=0;for(const k of days(400)){if(has(k))streak++;else if(hasRest(k))continue;else if(k===t)continue;else break;}
  const g=el("div","stats-grid");g.append(statCard("Sessions logged",acts.length),statCard("Last 7 days",a7),statCard("Rest days",rest),streakCard(streak,has(t)));root.appendChild(g);
  const cal=section("Last 28 days"),strip=el("div","cal-strip");days(28).reverse().forEach(k=>{const rs=fit.filter(r=>r.date===k),act=rs.find(r=>r.kind!=="rest"),c=el("span","cal-day"+(act?" k-"+kindBucket(act):rs.length?" k-rest":""),String(+k.slice(8)));c.title=`${k}: ${rs.length?rs.map(r=>describe(r)[0]).join(", "):"no record"}`;strip.appendChild(c);});
  cal.append(strip,legend([["k-strength","Strength"],["k-endurance","Endurance"],["k-football","Football"],["k-other","Other sports"],["k-rest","Rest day"],["k-none","Nothing logged"]]));
  const rf=formCard("Log a rest day",[fld("Date",inp("date","restDate",{value:t,required:""})),fld("Note (optional)",inp("text","restNote",{maxlength:200,placeholder:"Recovery, sore legs, travel..."}))],()=>{const d=$("restDate").value;if(!d)return{ok:false,msg:"Select a date."};fit.push({id:fitId(),kind:"rest",date:d,notes:$("restNote").value.trim(),createdAt:new Date().toISOString()});return{ok:true,msg:"Rest day saved."};},"restMsg");
  const hc=section("Training history — all systems"),fs=el("select");fs.setAttribute("aria-label","Filter history");[["all","All records"],["strength","Strength"],["endurance","Endurance"],["football","Football"],["other","Other sports"],["rest","Rest days"],["legacy","v4.1 records"]].forEach(([v,l])=>fs.appendChild(new Option(l,v)));fs.value=fitFilter;fs.addEventListener("change",()=>{fitFilter=fs.value;renderFitness();});hc.appendChild(fs);
  const list=fit.filter(r=>fitFilter==="all"||(r.kind||"legacy")===fitFilter).sort((a,b)=>b.date.localeCompare(a.date)||String(b.createdAt||"").localeCompare(String(a.createdAt||"")));
  if(!list.length)hc.appendChild(el("p","empty-state","No records for this filter."));const prs=prSet();list.slice(0,80).forEach(r=>hc.appendChild(fitRow(r,prs)));
  panelPie(root);root.append(cal,rf,hc);
}
function panelStrength(root){
  const ex=sel2("sExercise",EXERCISES);
  const f=formCard("Log strength session",[fld("Exercise",ex),fld("Or custom exercise",inp("text","sCustom",{maxlength:40,placeholder:"e.g. Archer push-ups"})),fld("Date",inp("date","sDate",{value:today0(),required:""})),fld("Reps per set",inp("text","sReps",{placeholder:"e.g. 10, 8, 8, 6 (comma separated)",required:""})),fld("Notes",inp("textarea","sNotes",{rows:2,maxlength:300}))],()=>{
    const sets=$("sReps").value.split(/[,\s]+/).filter(Boolean).map(Number);if(!sets.length||sets.some(n=>!Number.isInteger(n)||n<1||n>1000))return{ok:false,msg:"Enter whole numbers of reps, e.g. 10, 8, 6."};
    const exercise=$("sCustom").value.trim()||$("sExercise").value;if(!$("sDate").value)return{ok:false,msg:"Select a date."};
    fit.push({id:fitId(),kind:"strength",exercise,date:$("sDate").value,sets,totalReps:sets.reduce((a,b)=>a+b,0),notes:$("sNotes").value.trim(),createdAt:new Date().toISOString()});return{ok:true,msg:"Strength session saved."};},"sMsg");
  const an=section("Personal records & progress"),all=byKind("strength"),groups={};all.slice().reverse().forEach(r=>(groups[r.exercise]=groups[r.exercise]||[]).push(r));
  if(!all.length)an.appendChild(el("p","empty-state","Log a session to see records and trends."));
  Object.entries(groups).forEach(([name,rs])=>{const row=el("div","pr-card"),best=Math.max(...rs.map(r=>Math.max(...r.sets))),bt=Math.max(...rs.map(r=>r.totalReps)),tot=rs.reduce((a,r)=>a+r.totalReps,0);
    const info=el("div");info.append(el("strong","",name),el("p","muted-small",`Best set ${best} · best session ${bt} · total ${tot} · ${rs.length} sessions`));row.append(info,bar(rs.slice(-8).map(r=>({l:r.date.slice(5),v:r.totalReps})),v=>v+" reps"));an.appendChild(row);});
  root.append(f,an,history("Strength history",all,prSet()));
}
function panelEndurance(root){
  const f=formCard("Log run / ride",[fld("Activity",sel2("eType",["Running","Cycling"])),fld("Distance (km)",inp("number","eDist",{min:"0.1",max:"1000",step:"0.01",required:""})),fld("Duration (minutes)",inp("number","eMin",{min:"1",max:"2000",step:"0.1",required:""})),fld("Date",inp("date","eDate",{value:today0(),required:""})),fld("Notes",inp("textarea","eNotes",{rows:2,maxlength:300}))],()=>{
    const distance=num($("eDist").value),minutes=num($("eMin").value);if(distance<=0||minutes<=0||!$("eDate").value)return{ok:false,msg:"Enter distance, duration and date."};
    fit.push({id:fitId(),kind:"endurance",activity:$("eType").value,distance,minutes,date:$("eDate").value,notes:$("eNotes").value.trim(),createdAt:new Date().toISOString()});return{ok:true,msg:"Session saved."};},"eMsg");
  const all=byKind("endurance"),an=section("Endurance progress");
  if(!all.length)an.appendChild(el("p","empty-state","Log a run or ride to see pace and trends."));
  ["Running","Cycling"].forEach(t=>{const rs=all.filter(r=>r.activity===t);if(!rs.length)return;const km=rs.reduce((a,r)=>a+r.distance,0),mn=rs.reduce((a,r)=>a+r.minutes,0),best=Math.min(...rs.map(r=>r.minutes/r.distance));
    const info=el("div");info.append(el("strong","",t),el("p","muted-small",`${rs.length} sessions · ${km.toFixed(1)} km · avg pace ${fmtPace(mn/km)}/km · best pace ${fmtPace(best)}/km`));const row=el("div","pr-card");row.append(info,bar(rs.slice(0,8).reverse().map(r=>({l:r.date.slice(5),v:r.minutes/r.distance})),v=>fmtPace(v)+" /km (lower is faster)"));an.appendChild(row);});
  if(all.length){const wk=[];for(let i=7;i>=0;i--){const s=mondayOf(addDays(new Date(),-7*i)),a=localDateKey(s),b=localDateKey(addDays(s,6));wk.push({l:a.slice(5),v:all.filter(r=>r.date>=a&&r.date<=b).reduce((x,r)=>x+r.distance,0)});}
    an.append(el("p","muted-small","Weekly distance — last 8 weeks (km)"),bar(wk,v=>v.toFixed(1)+" km"));}
  root.append(f,an,history("Endurance history",all));
}
/* MAIN POSITION (5.6). The position played for the most total minutes,
   across every football record ever logged. Session ratings play no part.
   Ties: the tied position played most recently wins; if that is also equal,
   the earlier position in the POSITIONS list wins. Sessions without a
   recorded position are left out rather than counted as a position. It is
   recomputed from the records on every render, so adding, editing or
   deleting a record updates it immediately. */
function footballMainPosition(records){
  const mins={},last={};let unrecordedMinutes=0;
  (records||[]).forEach(r=>{
    if(!r||r.kind!=="football")return;
    const m=Math.max(0,Number(r.minutes)||0),p=String(r.position||"").trim();
    if(!p){unrecordedMinutes+=m;return;}
    mins[p]=(mins[p]||0)+m;
    const when=String(r.date||"")+"|"+String(r.createdAt||"");
    if(!last[p]||when>last[p])last[p]=when;
  });
  const order=p=>{const i=POSITIONS.indexOf(p);return i<0?POSITIONS.length:i;};
  const ranked=Object.entries(mins).sort((a,b)=>b[1]-a[1]||String(last[b[0]]).localeCompare(String(last[a[0]]))||order(a[0])-order(b[0])||a[0].localeCompare(b[0]));
  const main=ranked.length&&ranked[0][1]>0?ranked[0][0]:null;
  return {main,ranked,unrecordedMinutes};
}
function panelFootball(root){
  const f=formCard("Log football session",[fld("Type",sel2("fType",["Training","Match"])),fld("Position played",sel2("fPos",POSITIONS)),fld("Date",inp("date","fDate",{value:today0(),required:""})),fld("Minutes",inp("number","fMin",{min:"1",max:"240",required:""})),fld("Details",inp("text","fDetails",{maxlength:120,placeholder:"Opponent, score or drill focus"})),fld("Rating (1–10)",inp("number","fRate",{min:"1",max:"10"})),fld("Strengths",inp("textarea","fStr",{rows:2,maxlength:300})),fld("Weaknesses",inp("textarea","fWeak",{rows:2,maxlength:300})),fld("Notes",inp("textarea","fNotes",{rows:2,maxlength:300}))],()=>{
    const minutes=num($("fMin").value),rating=num($("fRate").value);if(minutes<1||!$("fDate").value)return{ok:false,msg:"Enter minutes and date."};if($("fRate").value&&(rating<1||rating>10))return{ok:false,msg:"Rating must be 1–10."};
    fit.push({id:fitId(),kind:"football",session:$("fType").value,position:$("fPos").value,date:$("fDate").value,minutes,details:$("fDetails").value.trim(),rating:rating||0,strengths:$("fStr").value.trim(),weaknesses:$("fWeak").value.trim(),notes:$("fNotes").value.trim(),createdAt:new Date().toISOString()});return{ok:true,msg:"Football session saved."};},"fMsg");
  const all=byKind("football"),an=section("Football summary");
  if(!all.length)an.appendChild(el("p","empty-state","Log training or a match to see your summary."));
  else{const rated=all.filter(r=>r.rating),avg=rated.length?(rated.reduce((a,r)=>a+r.rating,0)/rated.length).toFixed(1):"—",mp=footballMainPosition(all);
    const g=el("div","stats-grid");g.append(statCard("Sessions",all.length),statCard("Matches",all.filter(r=>r.session==="Match").length),statCard("Avg rating",avg),statCard("Main position",mp.main||"—"));an.appendChild(g);
    if(mp.ranked.length){const wrap=el("div","fb-minutes");wrap.appendChild(el("p","muted-small","Minutes by position — your main position is the one you have played longest"));const top=mp.ranked[0][1]||1;mp.ranked.forEach(([p,m])=>{const row=el("div","chart-row"+(p===mp.main?" is-main":"")),track=el("div","chart-track"),fill=el("div","chart-fill");fill.style.width=(m/top*100)+"%";track.appendChild(fill);row.append(el("span","chart-name",p),track,el("span","chart-value",m+" min"));wrap.appendChild(row);});if(mp.unrecordedMinutes)wrap.appendChild(el("p","muted-small",`${mp.unrecordedMinutes} min from sessions with no position recorded are not counted.`));an.appendChild(wrap);}
    if(rated.length)an.append(el("p","muted-small","Rating trend — last 8 rated sessions"),bar(rated.slice(0,8).reverse().map(r=>({l:r.date.slice(5),v:r.rating})),v=>v+"/10"));
    const lists=el("div","two-col");[["Recent strengths","strengths"],["Recent weaknesses","weaknesses"]].forEach(([t,k])=>{const c=el("div");c.appendChild(el("p","muted-small",t));all.filter(r=>r[k]).slice(0,4).forEach(r=>c.appendChild(el("p","record-notes",`${r.date.slice(5)} — ${r[k]}`)));lists.appendChild(c);});an.appendChild(lists);}
  root.append(f,an,history("Football history",all));
}
function panelOther(root){
  const f=formCard("Log other sport",[fld("Sport",sel2("oSport",SPORTS)),fld("Or custom sport",inp("text","oCustom",{maxlength:40})),fld("Date",inp("date","oDate",{value:today0(),required:""})),fld("Duration (minutes)",inp("number","oMin",{min:"1",max:"600",required:""})),fld("Details",inp("text","oDetails",{maxlength:120,placeholder:"Score, result or intensity"})),fld("Notes",inp("textarea","oNotes",{rows:2,maxlength:300}))],()=>{
    const minutes=num($("oMin").value);if(minutes<1||!$("oDate").value)return{ok:false,msg:"Enter duration and date."};
    fit.push({id:fitId(),kind:"other",sport:$("oCustom").value.trim()||$("oSport").value,date:$("oDate").value,minutes,details:$("oDetails").value.trim(),notes:$("oNotes").value.trim(),createdAt:new Date().toISOString()});return{ok:true,msg:"Session saved."};},"oMsg");
  const all=byKind("other"),an=section("Sport summary"),g={};all.forEach(r=>{g[r.sport]=g[r.sport]||{n:0,m:0};g[r.sport].n++;g[r.sport].m+=r.minutes;});
  if(!all.length)an.appendChild(el("p","empty-state","Log a session to see time per sport."));const mx=Math.max(1,...Object.values(g).map(x=>x.m));
  Object.entries(g).sort((a,b)=>b[1].m-a[1].m).forEach(([n,v])=>{const row=el("div","chart-row"),tr=el("div","chart-track"),fl=el("div","chart-fill");fl.style.width=v.m/mx*100+"%";tr.appendChild(fl);row.append(el("span","chart-name",n),tr,el("span","chart-value",`${v.n}× · ${formatStudyTime(v.m)}`));an.appendChild(row);});
  root.append(f,an,history("Other sports history",all));
}
function renderFitness(){
  const root=$("fitRoot");if(!root)return;root.replaceChildren();const tabs=el("div","fit-tabs");
  FIT_TABS.forEach(([id,label])=>tabs.appendChild(btn(label,"secondary"+(fitTab===id?" on":""),()=>{fitTab=id;renderFitness();})));root.appendChild(tabs);
  const panel=el("div","fit-panel");({overview:panelOverview,strength:panelStrength,endurance:panelEndurance,football:panelFootball,other:panelOther,advanced:p=>{if(typeof window.renderAdvancedFitness==="function")window.renderAdvancedFitness(p);else p.appendChild(el("p","empty-state","Advanced analytics are loading."));}})[fitTab](panel);root.appendChild(panel);
}
renderFitness();


/* 10. WATCH — preset dials, preset hand styles, or your own photo. Key: apexWatch
   Click the watch at any time to open the editor. */
const WATCH_KEY="apexWatch",WD=280,WC=300;
const HAND_COLOURS=[["#ffffff","White"],["#0b0f17","Black"],["#d4af37","Gold"],["#56b5ff","Blue"],["#ef3340","Red"],["#35cf88","Green"]];
const HAND_STYLES=[["baton","Baton"],["dauphine","Dauphine"],["sword","Sword"],["pencil","Pencil"],["skeleton","Skeleton"]];
const DIAL_PRESETS=[
  {id:"onyx",name:"Onyx",face:["#232a35","#070a10"],ring:"#2b3648",marks:"#dbe2ec"},
  {id:"apex",name:"APEX Blue",face:["#1b3a6b","#070d18"],ring:"#3678ff",marks:"#d6e6ff"},
  {id:"crimson",name:"Crimson",face:["#6c1720","#190407"],ring:"#a91e2a",marks:"#ffdfe2"},
  {id:"emerald",name:"Emerald",face:["#156245","#04170f"],ring:"#16845c",marks:"#d8f6e8"},
  {id:"gold",name:"Midnight Gold",face:["#1a1d26","#06080c"],ring:"#d4af37",marks:"#e8cd7a"},
  {id:"silver",name:"Silver",face:["#eef1f6","#9aa6b6"],ring:"#8d99a8",marks:"#1b2330",light:true},
  {id:"cream",name:"Vintage",face:["#f5ecd7","#c9b892"],ring:"#9a8762",marks:"#2b2317",light:true,numerals:true},
  {id:"carbon",name:"Carbon",face:["#2a313c","#0a0e14"],ring:"#39424f",marks:"#9fb0c6"},
  {id:"violet",name:"Violet",face:["#3b2a6b","#0b0718"],ring:"#a78bfa",marks:"#e4dcff"},
  {id:"teal",name:"Teal",face:["#10404c","#03141a"],ring:"#43d9e8",marks:"#d4f4f9",numerals:true}
];
let watch=normaliseWatch(readStorage(WATCH_KEY,null)),wDraft=null,wDrag=null,watchTab="preset",dialUid=0;
function validStyle(style){ return HAND_STYLES.some(s=>s[0]===style)?style:"baton"; }
function validColour(colour){ return HAND_COLOURS.some(c=>c[0]===colour)?colour:"#ffffff"; }
function presetById(id){ return DIAL_PRESETS.find(d=>d.id===id)||DIAL_PRESETS[0]; }
function normaliseWatch(saved){
  if(!saved||typeof saved!=="object")return null;
  const style=validStyle(saved.style),hands=validColour(saved.hands);
  if(saved.kind==="preset"&&DIAL_PRESETS.some(d=>d.id===saved.dial))return{kind:"preset",dial:saved.dial,style,hands};
  if(typeof saved.image==="string"&&saved.image.startsWith("data:image/"))return{kind:"photo",image:saved.image,style,hands};
  return null;
}
function angles(d){d=d||new Date();const s=d.getSeconds()+d.getMilliseconds()/1000,m=d.getMinutes()+s/60,h=d.getHours()%12+m/60;return{h:h*30,m:m*6,s:s*6};}

/* --- Dial and hand drawing (pure SVG, nothing to download) --- */
function dialSvg(preset){
  const uid="apexDial"+(++dialUid),svg=svgNode("svg",{viewBox:"-50 -50 100 100",class:"dial-svg","aria-hidden":"true"});
  const defs=svgNode("defs"),grad=svgNode("radialGradient",{id:uid,cx:"40%",cy:"32%",r:"78%"});
  grad.append(svgNode("stop",{offset:"0%","stop-color":preset.face[0]}),svgNode("stop",{offset:"100%","stop-color":preset.face[1]}));
  defs.appendChild(grad);svg.appendChild(defs);
  svg.appendChild(svgNode("circle",{r:50,fill:`url(#${uid})`}));
  svg.appendChild(svgNode("circle",{r:46.5,fill:"none",stroke:preset.ring,"stroke-width":2.4}));
  for(let i=0;i<60;i++){
    const major=i%5===0,outer=42.5,len=major?6.5:3,angle=i*6*Math.PI/180;
    if(preset.numerals&&major&&i%15===0)continue;
    svg.appendChild(svgNode("line",{x1:Math.sin(angle)*outer,y1:-Math.cos(angle)*outer,x2:Math.sin(angle)*(outer-len),y2:-Math.cos(angle)*(outer-len),
      stroke:preset.marks,"stroke-opacity":major?.95:.45,"stroke-width":major?2.1:.8,"stroke-linecap":"round"}));
  }
  if(preset.numerals)[["12",0,-36],["3",36,0],["6",0,37],["9",-36,0]].forEach(([n,x,y])=>{
    const t=svgNode("text",{x,y,"text-anchor":"middle","dominant-baseline":"central",fill:preset.marks,"font-size":11,"font-family":"'Barlow Condensed',sans-serif","font-weight":600});
    t.textContent=n;svg.appendChild(t);
  });
  const brand=svgNode("text",{x:0,y:-20,"text-anchor":"middle",fill:preset.marks,"font-size":4.4,"letter-spacing":1.3,opacity:.7,"font-family":"'DM Mono',monospace"});
  brand.textContent="APEX";svg.appendChild(brand);
  return svg;
}
function handShape(style,len,width,colour){
  const tail=len*.2;
  if(style==="second")return svgNode("line",{x1:0,y1:tail,x2:0,y2:-len,stroke:colour,"stroke-width":width,"stroke-linecap":"round"});
  if(style==="dauphine")return svgNode("polygon",{points:`0,${-len} ${width},${-len*.55} 0,${tail} ${-width},${-len*.55}`,fill:colour});
  if(style==="sword")return svgNode("polygon",{points:`0,${-len} ${width*.9},${-len*.8} ${width*.9},${tail} ${-width*.9},${tail} ${-width*.9},${-len*.8}`,fill:colour});
  if(style==="pencil")return svgNode("rect",{x:-width*.8,y:-len,width:width*1.6,height:len+tail,rx:width*.5,fill:colour});
  if(style==="skeleton")return svgNode("polygon",{points:`0,${-len} ${width},${-len*.76} ${width},${tail} ${-width},${tail} ${-width},${-len*.76}`,fill:"none",stroke:colour,"stroke-width":.9,"stroke-linejoin":"round"});
  return svgNode("line",{x1:0,y1:tail,x2:0,y2:-len,stroke:colour,"stroke-width":width,"stroke-linecap":"round"});
}
function handsSvg(colour,style){
  colour=validColour(colour);style=validStyle(style);
  const svg=svgNode("svg",{viewBox:"-50 -50 100 100",class:"watch-hands","aria-hidden":"true"});
  svg.style.filter=colour==="#0b0f17"?"drop-shadow(0 0 1.4px rgba(255,255,255,.9))":"drop-shadow(0 0 1.4px rgba(0,0,0,.85))";
  const hour=svgNode("g",{class:"wh-hour"}),minute=svgNode("g",{class:"wh-min"}),second=svgNode("g",{class:"wh-sec"});
  hour.appendChild(handShape(style,25,3.4,colour));
  minute.appendChild(handShape(style,37,2.5,colour));
  second.appendChild(handShape("second",40,1,"#ef3340"));
  svg.append(hour,minute,second,svgNode("circle",{r:2.5,fill:colour}),svgNode("circle",{r:1.1,fill:"#ef3340"}));
  return svg;
}
function dialNode(config,extraClass){
  const node=el("div","watch-dial"+(extraClass?" "+extraClass:""));
  if(config.kind==="photo"&&config.image){node.style.backgroundImage=`url("${config.image}")`;}
  else{const preset=presetById(config.dial);node.appendChild(dialSvg(preset));node.style.borderColor=preset.ring;}
  return node;
}

/* --- Home slot --- */
let watchMode="";
function renderWatchSlot(){
  const slot=$("watchSlot");slot.replaceChildren();slot.style.removeProperty("border-color");
  if(!watch){watchMode="empty";slot.className="watch-slot empty";slot.append(el("span","watch-plus","\u231a"),el("small","","Add watch"));slot.setAttribute("aria-label","Add a watch. Click to choose a dial.");return;}
  watchMode="dial";slot.className="watch-slot";
  const dial=dialNode(watch);dial.appendChild(handsSvg(watch.hands,watch.style));
  slot.appendChild(dial);slot.setAttribute("aria-label","Watch. Click to change the dial or hands.");watchTick();
}
function watchTick(){
  const a=angles();
  document.querySelectorAll(".watch-hands").forEach(svg=>{
    const hour=svg.querySelector(".wh-hour"),minute=svg.querySelector(".wh-min"),second=svg.querySelector(".wh-sec");
    if(hour)hour.setAttribute("transform",`rotate(${a.h})`);
    if(minute)minute.setAttribute("transform",`rotate(${a.m})`);
    if(second)second.setAttribute("transform",`rotate(${a.s})`);
  });
}

/* --- Editor --- */
function draftConfig(){
  if(!wDraft)return null;
  if(watchTab==="photo")return wDraft.img||wDraft.image?{kind:"photo",image:wDraft.image||"",dial:wDraft.dial}:null;
  return{kind:"preset",dial:wDraft.dial};
}
function renderWatchPreview(){
  const box=$("watchPreview");if(!box)return;box.replaceChildren();
  const dial=dialNode({kind:"preset",dial:wDraft.dial},"preview-dial");
  dial.appendChild(handsSvg(wDraft.hands,wDraft.style));box.appendChild(dial);watchTick();
}
function renderCropHands(){
  const box=$("cropHands");if(!box)return;box.replaceChildren();
  box.appendChild(handsSvg(wDraft.hands,wDraft.style));watchTick();
}
function renderDialGrid(){
  const box=$("dialGrid");if(!box)return;box.replaceChildren();
  DIAL_PRESETS.forEach(preset=>{
    const choice=el("button","dial-choice"+(wDraft.dial===preset.id?" on":""));choice.type="button";
    choice.setAttribute("aria-label",preset.name+" dial");choice.title=preset.name;
    const face=el("span","dial-thumb");face.appendChild(dialSvg(preset));
    choice.append(face,el("small","",preset.name));
    choice.addEventListener("click",()=>{wDraft.dial=preset.id;renderDialGrid();renderWatchPreview();$("watchMsg").textContent=preset.name+" selected.";});
    box.appendChild(choice);
  });
}
function renderHandStyles(){
  const box=$("handStyles");if(!box)return;box.replaceChildren();
  HAND_STYLES.forEach(([id,name])=>{
    const choice=el("button","hand-choice"+(wDraft.style===id?" on":""));choice.type="button";
    choice.setAttribute("aria-label",name+" hands");choice.title=name+" hands";
    const svg=svgNode("svg",{viewBox:"-50 -50 100 100",class:"hand-preview","aria-hidden":"true"});
    svg.appendChild(svgNode("circle",{r:48,fill:"#0d1420",stroke:"#2b3648","stroke-width":2}));
    const hour=svgNode("g",{transform:"rotate(300)"}),minute=svgNode("g",{transform:"rotate(60)"});
    hour.appendChild(handShape(id,25,3.4,wDraft.hands));minute.appendChild(handShape(id,37,2.5,wDraft.hands));
    svg.append(hour,minute,svgNode("circle",{r:2.5,fill:wDraft.hands}));
    choice.append(svg,el("small","",name));
    choice.addEventListener("click",()=>{wDraft.style=id;renderHandStyles();renderWatchPreview();renderCropHands();});
    box.appendChild(choice);
  });
}
function renderSwatches(){
  const box=$("watchColors");if(!box)return;box.replaceChildren();
  HAND_COLOURS.forEach(([colour,name])=>{
    const swatch=el("button","swatch"+(wDraft.hands===colour?" on":""));swatch.type="button";
    swatch.style.background=colour;swatch.title=name+" hands";swatch.setAttribute("aria-label",name+" hands");
    swatch.addEventListener("click",()=>{wDraft.hands=colour;renderSwatches();renderHandStyles();renderWatchPreview();renderCropHands();});
    box.appendChild(swatch);
  });
}
function setWatchTab(tab){
  watchTab=tab;
  $("watchPresetPane").hidden=tab!=="preset";
  $("watchPhotoPane").hidden=tab!=="photo";
  $("watchPreview").hidden=tab!=="preset";
  $("watchCropWrap").hidden=tab!=="photo";
  [...$("watchTabs").children].forEach(b=>b.classList.toggle("on",b.dataset.wtab===tab));
  if(tab==="photo"){drawWatchPreview();renderCropHands();}else renderWatchPreview();
}
const wScale=()=>WD/Math.min(wDraft.img.width,wDraft.img.height)*wDraft.zoom;
function drawWatchPreview(){
  const canvas=$("watchCanvas");if(!canvas)return;
  const c=canvas.getContext("2d");c.clearRect(0,0,WC,WC);c.fillStyle="#0d1420";c.fillRect(0,0,WC,WC);
  if(!wDraft||!wDraft.img){
    c.fillStyle="#8b97a8";c.font="12px 'DM Mono',monospace";c.textAlign="center";
    c.fillText("Choose a watch photo to begin",WC/2,WC/2);return;
  }
  const s=wScale(),w=wDraft.img.width*s,h=wDraft.img.height*s;
  c.drawImage(wDraft.img,WC/2-w/2+wDraft.ox,WC/2-h/2+wDraft.oy,w,h);
  c.save();c.fillStyle="rgba(5,8,14,.74)";c.beginPath();c.rect(0,0,WC,WC);c.moveTo(WC/2+WD/2,WC/2);c.arc(WC/2,WC/2,WD/2,0,Math.PI*2);c.fill("evenodd");c.restore();
  c.strokeStyle="#56b5ff";c.lineWidth=2;c.beginPath();c.arc(WC/2,WC/2,WD/2,0,Math.PI*2);c.stroke();
}
function openWatchDialog(){
  wDraft={img:null,image:watch&&watch.kind==="photo"?watch.image:"",zoom:1,ox:0,oy:0,
    dial:watch&&watch.kind==="preset"?watch.dial:DIAL_PRESETS[0].id,
    style:watch?watch.style:"baton",hands:watch?watch.hands:"#ffffff"};
  $("watchZoom").value=1;$("watchMsg").textContent="";$("watchRemove").hidden=!watch;
  renderDialGrid();renderHandStyles();renderSwatches();
  setWatchTab(watch&&watch.kind==="photo"?"photo":"preset");
  if(watch&&watch.kind==="photo"){const image=new Image();image.onload=()=>{if(wDraft){wDraft.img=image;drawWatchPreview();}};image.src=watch.image;}
  $("watchDialog").showModal();
}
$("watchSlot").addEventListener("click",openWatchDialog);
[...$("watchTabs").children].forEach(b=>b.addEventListener("click",()=>setWatchTab(b.dataset.wtab)));
$("watchFile").addEventListener("change",e=>{
  const file=e.target.files&&e.target.files[0];e.target.value="";if(!file||!wDraft)return;
  if(!/^image\//.test(file.type)){$("watchMsg").textContent="Please choose an image file.";return;}
  const url=URL.createObjectURL(file),image=new Image();
  image.onload=()=>{wDraft.img=image;wDraft.zoom=1;wDraft.ox=wDraft.oy=0;$("watchZoom").value=1;URL.revokeObjectURL(url);
    $("watchMsg").textContent="Drag to centre the dial, then zoom until it fills the circle.";drawWatchPreview();};
  image.onerror=()=>{$("watchMsg").textContent="That image could not be read.";URL.revokeObjectURL(url);};
  image.src=url;
});
$("watchZoom").addEventListener("input",()=>{if(wDraft&&wDraft.img){wDraft.zoom=Number($("watchZoom").value);drawWatchPreview();}});
const wc=$("watchCanvas");
wc.addEventListener("pointerdown",e=>{if(!wDraft||!wDraft.img)return;wDrag={x:e.clientX,y:e.clientY,ox:wDraft.ox,oy:wDraft.oy};wc.setPointerCapture(e.pointerId);});
wc.addEventListener("pointermove",e=>{if(!wDrag)return;const k=WC/wc.getBoundingClientRect().width;wDraft.ox=wDrag.ox+(e.clientX-wDrag.x)*k;wDraft.oy=wDrag.oy+(e.clientY-wDrag.y)*k;drawWatchPreview();});
["pointerup","pointercancel"].forEach(t=>wc.addEventListener(t,()=>{wDrag=null;}));
wc.addEventListener("wheel",e=>{if(!wDraft||!wDraft.img)return;e.preventDefault();const z=$("watchZoom");z.value=Math.min(6,Math.max(1,Number(z.value)-e.deltaY*.002));wDraft.zoom=Number(z.value);drawWatchPreview();},{passive:false});
$("watchCancel").addEventListener("click",()=>$("watchDialog").close());
$("watchRemove").addEventListener("click",()=>{try{localStorage.removeItem(WATCH_KEY);}catch{}watch=null;renderWatchSlot();$("watchDialog").close();});
$("watchSave").addEventListener("click",()=>{
  let next;
  if(watchTab==="preset")next={kind:"preset",dial:wDraft.dial,style:wDraft.style,hands:wDraft.hands};
  else{
    if(!wDraft.img){
      if(wDraft.image)next={kind:"photo",image:wDraft.image,style:wDraft.style,hands:wDraft.hands};
      else{$("watchMsg").textContent="Choose a photo, or switch to the preset dials.";return;}
    }else{
      const out=document.createElement("canvas");out.width=out.height=360;
      const c=out.getContext("2d"),f=360/WD,scale=wScale()*f,w=wDraft.img.width*scale,h=wDraft.img.height*scale;
      c.fillStyle="#0d1420";c.fillRect(0,0,360,360);c.drawImage(wDraft.img,180-w/2+wDraft.ox*f,180-h/2+wDraft.oy*f,w,h);
      next={kind:"photo",image:out.toDataURL("image/jpeg",.88),style:wDraft.style,hands:wDraft.hands};
    }
  }
  if(!writeStorage(WATCH_KEY,next)){$("watchMsg").textContent="Could not save: browser storage is full.";return;}
  watch=next;renderWatchSlot();$("watchDialog").close();
});
watchReady=true;renderWatchSlot();setInterval(watchTick,250);

/* 11. APEX ALERTS — in-page toast, browser notification and a soft chime.
   Works offline. Browser notifications need the page served over http(s). */
let notifyPrefs=readStorage(STORAGE_KEYS.notify,{sound:true});
if(!notifyPrefs||typeof notifyPrefs!=="object")notifyPrefs={sound:true};
const saveNotifyPrefs=()=>writeStorage(STORAGE_KEYS.notify,notifyPrefs);
let audioContext=null;
function primeAudio(){ if(audioContext)return; try{ audioContext=new (window.AudioContext||window.webkitAudioContext)(); }catch{ audioContext=null; } }
document.addEventListener("pointerdown",primeAudio,{once:true});
function chime(tones=2){
  if(!notifyPrefs.sound)return; primeAudio(); if(!audioContext)return;
  if(audioContext.state==="suspended")audioContext.resume();
  const t0=audioContext.currentTime;
  for(let i=0;i<tones;i++){
    const osc=audioContext.createOscillator(),gain=audioContext.createGain(),at=t0+i*0.42;
    osc.type="sine"; osc.frequency.value=i%2?988:784;
    gain.gain.setValueAtTime(0.0001,at);
    gain.gain.exponentialRampToValueAtTime(0.2,at+0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001,at+0.34);
    osc.connect(gain); gain.connect(audioContext.destination); osc.start(at); osc.stop(at+0.36);
  }
}
function toast(title,body,category){
  const host=$("toastHost"); if(!host)return;
  const card=el("div","toast cat-"+(category||"other"));
  const copy=el("div","toast-copy"); copy.appendChild(el("strong","",title));
  if(body)copy.appendChild(el("span","",body));
  const close=el("button","toast-x","\u00d7"); close.type="button";
  close.addEventListener("click",()=>card.remove());
  card.append(copy,close); host.appendChild(card);
  setTimeout(()=>{card.classList.add("is-leaving");setTimeout(()=>card.remove(),400);},9000);
}
function apexNotify(title,body,category){
  toast(title,body,category);
  try{ if(notifySupport()==="granted") new Notification(title,{body:body||"",tag:"apex-"+Date.now()}); }catch{}
  chime();
}
function notifySupport(){ try{ if(typeof Notification==="undefined"||!Notification||typeof Notification.permission!=="string")return "unsupported"; return Notification.permission; }catch{ return "unsupported"; } }
function updateNotifyUI(){
  const status=$("notifStatus"); if(!status)return;
  const state=notifySupport(),enable=$("notifEnable");
  const text={ unsupported:"This browser cannot show system notifications. APEX will still pop an on-screen alert and play a sound.",
    granted:"System notifications are ON. Alerts appear even when this tab is in the background.",
    denied:"System notifications are blocked in your browser settings. On-screen alerts and sound still work.",
    default:"System notifications are off. Turn them on to be alerted when this tab is in the background." };
  status.textContent=text[state]||text.default;
  if(enable)enable.hidden=(state==="granted"||state==="unsupported");
  const sound=$("notifSound"); if(sound)sound.checked=!!notifyPrefs.sound;
}
if($("notifEnable"))$("notifEnable").addEventListener("click",async()=>{
  primeAudio();
  if(notifySupport()==="unsupported"){updateNotifyUI();return;}
  try{ await Notification.requestPermission(); }
  catch{ $("notifStatus").textContent="Your browser refused the request. This usually happens when the page is opened straight from a file. Serve the folder over http://localhost to enable system notifications."; return; }
  updateNotifyUI();
});
if($("notifTest"))$("notifTest").addEventListener("click",()=>{primeAudio();apexNotify("Test alert","This is exactly how an event reminder will look and sound.","study");});
if($("notifSound"))$("notifSound").addEventListener("change",e=>{notifyPrefs.sound=e.target.checked;saveNotifyPrefs();if(e.target.checked)chime(1);});

/* 12. DAY PLANNER — REMOVED IN 5.6.
   Replaced by Special Days (specialdays.js). The planner's storage key,
   apexEvents, is deliberately left untouched and is still part of every
   backup; on the first 5.6 launch its events are copied into Special Days.
   The alert helpers above (toast, apexNotify, chime) are still used by the
   rest of APEX and are unchanged. */


/* 9. STARTUP
   ---- FIX 3 of 3 for the midnight data loss ----
   Every startup step is isolated. If one throws, the others still run and
   the user still has an application. Previously a single throw anywhere
   above this line meant initialiseStudyDatabase() — the very last statement
   in the file — never ran at all, so the study database never even opened. */
ApexBoot.step("study-database", () => initialiseStudyDatabase());

/* Recover anything localStorage lost (iOS eviction, cleared site data) from
   the IndexedDB mirror, then re-render whatever came back. Additive only. */
ApexBoot.step("storage-recovery", () => {
  ApexStore.recover().then(restored => {
    if (!restored.length) return;
    toast("Data recovered", `${restored.length} data set${restored.length===1?"":"s"} restored from the local backup mirror.`, "study");
    setTimeout(() => location.reload(), 2500);
  });
});

/* A daily snapshot, taken once per local day, kept in IndexedDB.
   Non-destructive. Deferred to `load` because APEX_BACKUP_KEYS is defined by
   platform.js, which the HTML loads after this file — taking the snapshot
   here and now would silently capture nothing. */
ApexBoot.step("daily-snapshot", () => {
  const take = () => {
    if (!window.APEX_BACKUP_KEYS) {
      console.warn("APEX: snapshot skipped — the backup key list is not available.");
      return;
    }
    ApexStore.snapshot(window.APEX_BACKUP_KEYS, "daily");
  };
  if (document.readyState === "complete") setTimeout(take, 0);
  else window.addEventListener("load", () => setTimeout(take, 0), { once: true });
});

/* ---- LOCAL MIDNIGHT ROLLOVER ----
   A new day re-renders the views that are date-sensitive. It does NOT
   delete, reset or reinitialise anything. Study, fitness, special days, habit
   logs, task definitions, XP and levels are all historical records and are
   untouched by a day change.

   What legitimately changes on a new day:
     * the daily quote may be re-picked
     * "today" moves in the habit tracker, planner and heat map
     * the +XP TODAY counter restarts
   Nothing else. */
ApexBoot.step("day-rollover", () => {
  ApexDate.onDayChange(detail => {
    console.info(`APEX: local day changed ${detail.previous} -> ${detail.current} (${detail.reason}). ` +
                 `Historical data is untouched.`);
    const safe = (name, fn) => { try { fn(); } catch (e) { console.error(`APEX rollover: ${name} failed.`, e); } };

    safe("snapshot",  () => { if (window.APEX_BACKUP_KEYS) ApexStore.snapshot(window.APEX_BACKUP_KEYS, "daily"); });
    safe("quote",     () => showDailyQuote());
    safe("habits",    () => { hWeek = mondayOf(new Date()); if (typeof renderHabits === "function") renderHabits(); });
    safe("specialDays", () => { if (typeof renderSpecialDays === "function") renderSpecialDays(); });
    safe("analytics", () => { if (typeof renderAnalytics === "function") renderAnalytics(); });
    safe("fitness",   () => { if (typeof renderFitness === "function") renderFitness(); });
    safe("studyDate", () => { const sd = $("studyDate"); if (sd && sd.value < detail.current) sd.value = detail.current; });
    safe("xp",        () => { if (window.APEXXP) window.APEXXP.refresh(); });

    toast("A new day", detail.current + " · your history is all still here.", "other");
  });
});
