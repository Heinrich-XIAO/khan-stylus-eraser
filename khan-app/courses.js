// Start, in the app. This page is never seen: it works out the next problem from the
// pages' storage, and Java opens that on the app's own exercise screen. Without a course
// to take it from, it lists them on the app's screen (Screen.java). feed.js carries on from there, on the exercise.
if (location.pathname.endsWith("/courses.html")) {
  const STALE_MS = 30 * 60e3; // as in feed.js
  const SHEET_MS = 3000;
  const KEYS = ["courses", "skills", "session", "log", "plan"];
  const store = pageChrome.storage.local, ask = (type) => pageChrome.runtime.sendMessage({ type }).catch(() => null);
  const load = async () => ({ courses: {}, skills: {}, session: null, log: [], plan: null, ...await store.get(KEYS) });
  const save = (state, by) => store.set({ ...state, session: state.session && { ...state.session, by } });
  const asked = new URLSearchParams(location.search); // ?open, ?add, or what became of a picked course: ?none=, ?slow=
  let failed = ""; // its title
  const ME = "start"; // another hand than any exercise's, so that one still open takes this over

  // first: a course picked just now, whose next problem comes first.
  async function start({ first = null, past = false } = {}) {
    const state = await load(), now = Date.now();
    if (!Object.values(state.courses).some((c) => c.on && c.skills.length)) return choose();
    if (state.session && (first || now - state.session.lastAt > STALE_MS)) KaFeedCore.endSession(state, first ? now : state.session.lastAt);
    const cur = state.session?.current;
    if (cur?.over) {
      KaFeedCore.finishSet(state, cur, { ...KaFeedCore.kept(cur), ms: KaFeedCore.cardMs(state.session) });
      state.session.lastAt = now;
    } else if (cur) return KaNative.exercise(KA_TOKEN, cur.path);
    if (!state.session) {
      const results = await ask("history:results");
      if (Array.isArray(results)) KaFeedCore.importHistory(state.skills, results);
      await Promise.race([ask("sheet:read"), new Promise((r) => setTimeout(r, SHEET_MS))]);
      state.plan = (await load()).plan;
      state.session = KaFeedCore.newSession(now);
    }
    state.session.past ||= past;
    const course = state.courses[first];
    const card = (course && KaFeedCore.pickNext({ ...state, courses: { [first]: course } })) ?? KaFeedCore.pickToday(state);
    if (card) state.session.current = { ...card, set: null, fromMs: state.session.activeMs };
    await save(state, ME);
    if (card) return KaNative.exercise(KA_TOKEN, card.path);
    const more = KaFeedCore.doneToday(state) && KaFeedCore.pickNext(state);
    choose(more ? "Today’s target is reached." : "That’s every problem for now. Choose another course to go on.", more ? "Keep going" : "");
  }

  // What Khan Academy's own "My courses" asks. It answers only its own queries, to the letter.
  const MY_COURSES = "{\"operationName\":\"MyCourses\",\"variables\":{},\"query\":\"query MyCourses {\\n  classPicker {\\n    enabled\\n    classesInGradeLevels {\\n      id\\n      subjects {\\n        id\\n        __typename\\n      }\\n      __typename\\n    }\\n    gradeLevelGroups {\\n      title\\n      levels {\\n        id\\n        title\\n        __typename\\n      }\\n      __typename\\n    }\\n    domains {\\n      slug\\n      title\\n      subjects {\\n        id\\n        key\\n        slug\\n        title: translatedTitle\\n        __typename\\n      }\\n      __typename\\n    }\\n    __typename\\n  }\\n  user {\\n    id\\n    selfSelectedGradeLevel\\n    districtGradeLevel\\n    cleverId\\n    isDistrictSynced\\n    classPickerCourseProgresses {\\n      ...CourseProgress\\n      __typename\\n    }\\n    recentTopics(limit: 4) {\\n      id\\n      slug\\n      title: translatedTitle\\n      unit: parent {\\n        id\\n        title: translatedTitle\\n        thumbnailUrl: largeIconPath\\n        domain: domainSlug\\n        nodeUrl: relativeUrl\\n        __typename\\n      }\\n      __typename\\n    }\\n    __typename\\n  }\\n}\\n\\nfragment CourseProgress on CourseProgress {\\n  curationNode {\\n    domainSlug\\n    iconPath\\n    id\\n    slug\\n    title: translatedTitle\\n    relativeUrl\\n    __typename\\n  }\\n  unitProgresses {\\n    lastWorkedOn\\n    currentMastery: currentMasteryV2 {\\n      percentage\\n      skillsProficient\\n      skillsTotal\\n      __typename\\n    }\\n    curationNode {\\n      id\\n      iconPath\\n      title: translatedTitle\\n      relativeUrl\\n      masteryEnabled\\n      courseMasteryEnabled\\n      __typename\\n    }\\n    __typename\\n  }\\n  __typename\\n}\"}";
  async function choose(message = "", button = "") {
    const row = ({ path, title }) => ({ title, do: () => picked(path, title) });
    const show = ({ mine = [], groups = [], message: text = message, button: act = button }) => KaNative.screen(KA_TOKEN, screenJson({ key: "courses", title: "Problem feed", other: { text: "History", do: () => { location.href = "screens.html?at=history"; } }, items: [
      ...(text ? [{ text }] : []),
      ...(act ? [{ buttons: [{ text: act, primary: true, do: () => pressed(act) }] }] : []),
      ...(mine.length ? [{ heading: "Your courses" }, ...mine.map(row)] : []),
      ...(groups.length ? [{ heading: mine.length ? "All courses" : "Choose a course" }, ...groups.map((g) => ({ fold: g.title, items: g.courses.map(row) }))] : []),
    ] }));
    try {
      const res = await fetch("/api/internal/graphql/MyCourses", { method: "POST", headers: { "content-type": "application/json", "x-ka-fkey": "1" }, body: MY_COURSES });
      const { user, classPicker } = (await res.json()).data;
      const groups = classPicker.domains.map((d) => ({ title: d.title, courses: d.subjects.map((s) => ({ path: `/${d.slug}/${s.slug}`, title: s.title.trim() })) }));
      const known = new Map(groups.flatMap((g) => g.courses).map((c) => [c.path, c]));
      // The learner's, by when they last worked on each. An address below a course starts with the course's.
      const mine = [
        ...(user?.classPickerCourseProgresses ?? []).flatMap((p) => p.unitProgresses.map((u) => [u.lastWorkedOn ?? "", u.curationNode?.relativeUrl])).sort(([a], [b]) => (a < b) - (a > b)),
        ...(user?.recentTopics ?? []).map((t) => ["", t.unit?.nodeUrl]),
      ].map(([, path]) => known.get(path?.match(/^\/[^/]+\/[^/]+/)?.[0])).filter(Boolean);
      show({ mine: [...new Set(mine)], groups });
    } catch (e) {
      console.warn("courses", e);
      show({ message: "We couldn’t load the courses. Check your internet connection.", button: "Try again" });
    }
  }

  // The course's skills are only on its page: site.js reads them there, unseen, and comes back here.
  async function picked(path, title) {
    KaNative.wait(KA_TOKEN);
    const { courses } = await load();
    courses[path] = { skills: [], seenAt: 0, ...courses[path], id: path, path, title, on: true };
    await store.set({ courses });
    sessionStorage.setItem("ka-course", path);
    if (courses[path].skills.length) begin(); else location.href = `${path}#ka-course`;
  }
  function pressed(button) {
    KaNative.wait(KA_TOKEN);
    if (button === "Keep going") start({ past: true }); else if (asked.has("slow")) picked(asked.get("slow"), failed); else begin();
  }

  async function begin() {
    const course = sessionStorage.getItem("ka-course");
    sessionStorage.removeItem("ka-course");
    const { courses } = await load(), read = Object.entries(courses).filter(([, c]) => c.skills.length);
    failed = courses[asked.get("none") ?? asked.get("slow")]?.title ?? "That course";
    if (read.length < Object.keys(courses).length) await store.set({ courses: Object.fromEntries(read) }); // picked, but left before its skills were there
    if (asked.has("none")) choose(`${failed} has no exercises for the problem feed. Choose another course.`);
    else if (asked.has("slow")) choose(`We couldn’t load ${failed}. Check your internet connection.`, "Try again");
    else if (location.search === "?add" && !course) choose();
    else start({ first: course });
  }
  document.addEventListener("DOMContentLoaded", begin);
}
