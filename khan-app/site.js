// The app's own screen for Khan Academy's website (SiteActivity.java), for what the app has no screen for.
(() => {
  // A course picked for the feed: feed.js reads its skills off this page, which stays
  // covered, and then courses.js starts. Their levels come later, or not at all in a new
  // course. The mark is in the session's storage because Khan Academy may clean the
  // address, and load the page twice.
  const course = location.pathname, picked = sessionStorage.getItem("ka-course") === course;
  if (!picked) KaNative.ready(KA_TOKEN);
  else {
    const LOOK_MS = 400, LEVELS_MS = 3000, NONE_MS = 5000, GIVE_UP_MS = 45000, since = Date.now();
    let had = 0, steadyAt = 0, titledAt = 0;
    const timer = setInterval(() => {
      const items = [...document.querySelectorAll('[data-testid="m8z-skill-item"]')], read = JSON.parse(localStorage.getItem("ka-stylus-eraser:courses"))?.[course]?.skills.length ?? 0;
      if (!read || items.length !== had) steadyAt = Date.now();
      had = items.length;
      const levels = items.some((item) => /: (mastered|proficient|familiar|attempted)/i.test(item.textContent));
      if (read && Date.now() - steadyAt >= (levels ? 2 * LOOK_MS : LEVELS_MS)) { clearInterval(timer); location.replace("/ka-stylus/courses.html?open"); }
      // A page that's there without skills, which come right after its title, has none. Otherwise it's slow.
      if (!titledAt && document.querySelector('[data-testid="course-unit-title"]')) titledAt = Date.now();
      const none = !items.length && titledAt && Date.now() - titledAt > NONE_MS;
      if (!read && (none || Date.now() - since > GIVE_UP_MS)) {
        clearInterval(timer);
        location.replace(`/ka-stylus/courses.html?${new URLSearchParams({ [none ? "none" : "slow"]: course })}`);
      }
    }, LOOK_MS);
  }
  // Khan Academy's cookie notice would cover the page. Unanswered, it allows nothing.
  document.head.append(Object.assign(document.createElement("style"), { textContent: "#consent-banner { display: none !important; }" }));
})();
