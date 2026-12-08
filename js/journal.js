/* ============================================================
   The Hair, Heart, & Happiness Journal — on-device entries
   cspell:ignore Voss voss

   There are no accounts. Each calendar day is one record in
   localStorage under STORAGE_KEY. The day-of-week circles and
   the day 1–7 picker are fields inside that record (a wash week
   is not the same thing as the calendar date).

   Yes/no pills are exclusive. The open circles in the original
   journal are independent, so those groups are checkboxes.

   A brand-new day preselects the weekday that matches the date,
   but that default alone is not written to storage. The first
   real edit saves the whole day. Clearing every field removes
   the day so the history calendar stays honest.
   ============================================================ */

(function () {
  "use strict";

  var STORAGE_KEY = "casey-voss-hhh-journal";
  var WEEKDAYS = ["sun", "mon", "tues", "wed", "thurs", "fri", "sat"];

  var dateInput = document.getElementById("entry-date");
  var saveState = document.getElementById("save-state");
  var printDate = document.getElementById("print-date");
  var form = document.getElementById("journal");
  var dialog = document.getElementById("confirm-dialog");
  var dialogMessage = document.getElementById("confirm-message");
  var dialogOk = document.getElementById("confirm-ok");
  var importInput = document.getElementById("import-file");
  var banner = document.getElementById("storage-banner");
  var historyCount = document.getElementById("history-count");
  var calTitle = document.getElementById("cal-title");
  var calGrid = document.getElementById("cal-grid");

  var memoryStore = null;
  var canStore = probeStorage();
  var hydrating = false;
  var saveTimer = 0;
  var viewYear = 0;
  var viewMonth = 0;

  if (!canStore && banner) banner.hidden = false;

  function probeStorage() {
    try {
      var k = STORAGE_KEY + ":probe";
      localStorage.setItem(k, "1");
      localStorage.removeItem(k);
      return true;
    } catch (err) {
      return false;
    }
  }

  function todayISO() {
    var d = new Date();
    return toISO(d.getFullYear(), d.getMonth(), d.getDate());
  }

  function toISO(year, month, day) {
    var m = String(month + 1).padStart(2, "0");
    var dd = String(day).padStart(2, "0");
    return year + "-" + m + "-" + dd;
  }

  function parseISO(iso) {
    var parts = String(iso || "").split("-");
    if (parts.length !== 3) return null;
    var y = Number(parts[0]);
    var m = Number(parts[1]) - 1;
    var d = Number(parts[2]);
    var date = new Date(y, m, d);
    if (date.getFullYear() !== y || date.getMonth() !== m || date.getDate() !== d) return null;
    return date;
  }

  function weekdayFor(iso) {
    var date = parseISO(iso);
    if (!date) return null;
    return WEEKDAYS[date.getDay()];
  }

  function formatLong(iso) {
    var date = parseISO(iso);
    if (!date) return iso;
    return date.toLocaleDateString(undefined, {
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric"
    });
  }

  function blankEntry() {
    return {
      curl: {
        weekday: null,
        routineDay: null,
        hair: null,
        bonnet: null,
        bun: null,
        washDay: null,
        have: [],
        refresh: null,
        fillWith: [],
        combo: [],
        comboOther: "",
        soaking: null,
        application: [],
        diffuse: [],
        sealWith: [],
        result: "",
        liked: ""
      },
      heart: {
        feelings: ["", "", "", ""],
        moment: "",
        tomorrow: ["", "", ""],
        toldLove: ""
      },
      happiness: {
        affirmation: "",
        thankful: ["", "", ""],
        proud: "",
        more: "",
        less: ""
      }
    };
  }

  function pad(list, size) {
    var out = Array.isArray(list) ? list.slice(0, size) : [];
    while (out.length < size) out.push("");
    return out.map(function (item) {
      return item == null ? "" : String(item);
    });
  }

  function mergeEntry(saved) {
    var base = blankEntry();
    if (!saved || typeof saved !== "object") return base;
    ["curl", "heart", "happiness"].forEach(function (section) {
      if (saved[section] && typeof saved[section] === "object") {
        Object.assign(base[section], saved[section]);
      }
    });
    base.heart.feelings = pad(base.heart.feelings, 4);
    base.heart.tomorrow = pad(base.heart.tomorrow, 3);
    base.happiness.thankful = pad(base.happiness.thankful, 3);
    ["have", "fillWith", "combo", "application", "diffuse", "sealWith"].forEach(function (key) {
      if (!Array.isArray(base.curl[key])) base.curl[key] = [];
      base.curl[key] = base.curl[key].map(function (item) {
        /* cspell:ignore innerpeace airdry -- older entries stored those labels */
        if (item === "innerpeace") return "inner peace";
        if (item === "innerpeace + sweet spirit") return "inner peace + sweet spirit";
        if (item === "airdry") return "air-dry";
        return item;
      });
    });
    return base;
  }

  function loadStore() {
    if (!canStore) {
      if (!memoryStore) memoryStore = { version: 1, entries: {} };
      return memoryStore;
    }
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { version: 1, entries: {} };
      var data = JSON.parse(raw);
      if (!data || typeof data.entries !== "object" || !data.entries) {
        return { version: 1, entries: {} };
      }
      return { version: 1, entries: data.entries };
    } catch (err) {
      return { version: 1, entries: {} };
    }
  }

  function saveStore(store) {
    if (!canStore) {
      memoryStore = store;
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  }

  function getPath(obj, path) {
    return path.split(".").reduce(function (acc, key) {
      return acc == null ? acc : acc[key];
    }, obj);
  }

  function setPath(obj, path, value) {
    var parts = path.split(".");
    var cur = obj;
    for (var i = 0; i < parts.length - 1; i++) cur = cur[parts[i]];
    cur[parts[parts.length - 1]] = value;
  }

  function readEntry() {
    var entry = blankEntry();
    document.querySelectorAll("[data-bind]").forEach(function (el) {
      var path = el.dataset.bind;
      if (el.type === "radio") {
        if (el.checked) setPath(entry, path, el.value);
      } else if (el.type === "checkbox") {
        if (el.checked) getPath(entry, path).push(el.value);
      } else if (el.matches("input, textarea")) {
        setPath(entry, path, el.value);
      }
    });
    document.querySelectorAll(".yn").forEach(function (group) {
      var pressed = group.querySelector('[aria-pressed="true"]');
      setPath(entry, group.dataset.bind, pressed ? pressed.dataset.value : null);
    });
    return entry;
  }

  function applyEntry(entry) {
    hydrating = true;
    document.querySelectorAll(".yn").forEach(function (group) {
      var val = getPath(entry, group.dataset.bind);
      group.querySelectorAll("button").forEach(function (btn) {
        btn.setAttribute("aria-pressed", String(btn.dataset.value === val));
      });
    });
    document.querySelectorAll("[data-bind]").forEach(function (el) {
      var val = getPath(entry, el.dataset.bind);
      if (el.type === "radio") {
        el.checked = val != null && el.value === String(val);
      } else if (el.type === "checkbox") {
        el.checked = Array.isArray(val) && val.indexOf(el.value) !== -1;
      } else if (el.matches("input, textarea")) {
        el.value = val == null ? "" : String(val);
      }
    });
    hydrating = false;
  }

  /* The pre-checked weekday of a blank page is not an entry by itself. */
  function isMeaningful(entry, iso) {
    var copy = JSON.parse(JSON.stringify(entry));
    if (copy.curl.weekday === weekdayFor(iso)) copy.curl.weekday = null;
    return JSON.stringify(copy) !== JSON.stringify(blankEntry());
  }

  function setStatus(text) {
    if (saveState) saveState.textContent = text;
    var menuStatus = document.getElementById("menu-status");
    if (menuStatus) menuStatus.textContent = text;
  }

  function currentISO() {
    return dateInput && dateInput.value ? dateInput.value : todayISO();
  }

  function commit() {
    var iso = currentISO();
    var entry = readEntry();
    var store = loadStore();
    try {
      if (!isMeaningful(entry, iso)) {
        delete store.entries[iso];
        setStatus(canStore ? "Nothing saved for this day yet" : "This day is empty");
      } else {
        store.entries[iso] = {
          curl: entry.curl,
          heart: entry.heart,
          happiness: entry.happiness,
          updatedAt: new Date().toISOString()
        };
        setStatus(canStore ? "Saved on this device" : "Saved for this tab only");
      }
      saveStore(store);
      renderCalendar();
    } catch (err) {
      setStatus("Could not save. Export a backup if you can.");
    }
  }

  function scheduleSave() {
    if (hydrating) return;
    setStatus("Saving…");
    window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(commit, 350);
  }

  function loadDate(iso, opts) {
    opts = opts || {};
    if (!parseISO(iso)) iso = todayISO();
    dateInput.value = iso;
    var store = loadStore();
    var saved = store.entries[iso];
    var entry = mergeEntry(saved);
    if (!saved) entry.curl.weekday = weekdayFor(iso);
    applyEntry(entry);
    if (printDate) printDate.textContent = "Journal date: " + formatLong(iso);
    if (saved) setStatus(canStore ? "Saved on this device" : "Saved for this tab only");
    else setStatus("New day — changes save automatically");
    var date = parseISO(iso);
    if (!opts.keepMonth && date) {
      viewYear = date.getFullYear();
      viewMonth = date.getMonth();
    }
    renderCalendar();
    if (opts.scroll) {
      var curl = document.getElementById("curl");
      if (curl) curl.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function askConfirm(message, okLabel) {
    dialogMessage.textContent = message;
    dialogOk.textContent = okLabel;
    dialog.showModal();
    return new Promise(function (resolve) {
      function done() {
        dialog.removeEventListener("close", done);
        resolve(dialog.returnValue === "ok");
      }
      dialog.addEventListener("close", done);
    });
  }

  function renderCalendar() {
    var store = loadStore();
    var dates = Object.keys(store.entries).sort();
    if (historyCount) {
      var n = dates.length;
      historyCount.textContent = n === 0
        ? "No days written in this browser yet."
        : n === 1
          ? "1 day written in this browser."
          : n + " days written in this browser.";
    }
    var label = new Date(viewYear, viewMonth, 1).toLocaleDateString(undefined, {
      month: "long",
      year: "numeric"
    });
    calTitle.textContent = label;
    var selected = currentISO();
    var today = todayISO();
    var first = new Date(viewYear, viewMonth, 1);
    var startPad = (first.getDay() + 6) % 7; /* Monday-first, matching the journal */
    var daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    var html = "";
    ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].forEach(function (name) {
      html += '<div class="cal-dow">' + name + "</div>";
    });
    for (var i = 0; i < startPad; i++) html += '<div class="cal-pad"></div>';
    for (var day = 1; day <= daysInMonth; day++) {
      var iso = toISO(viewYear, viewMonth, day);
      var classes = "cal-day";
      if (store.entries[iso]) classes += " has-entry";
      if (iso === today) classes += " is-today";
      if (iso === selected) classes += " is-selected";
      var written = store.entries[iso] ? " has a journal entry" : " is empty";
      html += '<button type="button" class="' + classes + '" data-date="' + iso + '" aria-label="' +
        formatLong(iso) + written + '">' + day + "</button>";
    }
    calGrid.innerHTML = html;
  }

  function download(filename, text) {
    var blob = new Blob([text], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function normalizeImport(data) {
    var entries = null;
    if (data && data.entries && typeof data.entries === "object" && !Array.isArray(data.entries)) {
      entries = data.entries;
    } else if (data && typeof data === "object" && !Array.isArray(data)) {
      var keys = Object.keys(data);
      if (keys.length && keys.every(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k); })) {
        entries = data;
      }
    }
    if (!entries) throw new Error("This file is not a journal backup.");
    var clean = {};
    Object.keys(entries).forEach(function (key) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return;
      var value = entries[key];
      if (!value || typeof value !== "object") return;
      var merged = mergeEntry(value);
      clean[key] = {
        curl: merged.curl,
        heart: merged.heart,
        happiness: merged.happiness,
        updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : new Date().toISOString()
      };
    });
    return clean;
  }

  function bindEvents() {
    /* Phone-only menu. On a wide screen the panel is flattened into the bar. */
    var toolMenu = document.getElementById("tool-menu");
    var toolPanel = document.getElementById("tool-panel");
    var menuBtn = document.getElementById("btn-tools");
    var phoneQuery = window.matchMedia("(max-width: 719px)");

    function setMenu(open) {
      var show = open && phoneQuery.matches;
      menuBtn.setAttribute("aria-expanded", show ? "true" : "false");
      toolMenu.classList.toggle("is-open", show);
      if (show) toolPanel.removeAttribute("inert");
      else if (phoneQuery.matches) toolPanel.setAttribute("inert", "");
      else toolPanel.removeAttribute("inert");
    }

    function syncMenuMode() {
      setMenu(false);
    }

    menuBtn.addEventListener("click", function () {
      setMenu(menuBtn.getAttribute("aria-expanded") !== "true");
    });

    toolPanel.addEventListener("click", function (event) {
      if (event.target.closest("button")) setMenu(false);
    });

    document.addEventListener("click", function (event) {
      if (!toolMenu.contains(event.target)) setMenu(false);
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") setMenu(false);
    });

    if (phoneQuery.addEventListener) phoneQuery.addEventListener("change", syncMenuMode);
    syncMenuMode();

    form.addEventListener("submit", function (event) {
      event.preventDefault();
    });

    /* The date field switches days; it is not part of the day's answers. */
    function onFieldEdit(event) {
      if (event.target === dateInput) return;
      scheduleSave();
    }

    form.addEventListener("input", onFieldEdit);
    form.addEventListener("change", onFieldEdit);

    document.querySelectorAll(".yn").forEach(function (group) {
      group.addEventListener("click", function (event) {
        var btn = event.target.closest("button");
        if (!btn || !group.contains(btn)) return;
        var wasOn = btn.getAttribute("aria-pressed") === "true";
        group.querySelectorAll("button").forEach(function (other) {
          other.setAttribute("aria-pressed", "false");
        });
        /* Pressing the active pill again clears it, so a mistaken tap isn't stuck. */
        if (!wasOn) btn.setAttribute("aria-pressed", "true");
        scheduleSave();
      });
    });

    dateInput.addEventListener("change", function () {
      loadDate(dateInput.value || todayISO());
    });

    document.getElementById("btn-export").addEventListener("click", function () {
      /* Flush a pending edit so the file matches the page. */
      window.clearTimeout(saveTimer);
      commit();
      var store = loadStore();
      var payload = {
        journal: "The Hair, Heart, & Happiness Journal",
        author: "Casey Voss",
        version: 1,
        exportedAt: new Date().toISOString(),
        entries: store.entries
      };
      download("hair-heart-happiness-journal.json", JSON.stringify(payload, null, 2));
      setStatus("Backup downloaded");
    });

    document.getElementById("btn-import").addEventListener("click", function () {
      importInput.click();
    });

    importInput.addEventListener("change", function () {
      var file = importInput.files && importInput.files[0];
      importInput.value = "";
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        setStatus("That file is too large to import");
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        var incoming;
        try {
          incoming = normalizeImport(JSON.parse(String(reader.result || "")));
        } catch (err) {
          setStatus("Could not read that backup");
          return;
        }
        var incomingDates = Object.keys(incoming);
        if (!incomingDates.length) {
          setStatus("That backup has no days in it");
          return;
        }
        var store = loadStore();
        var overlaps = incomingDates.filter(function (iso) { return store.entries[iso]; }).length;
        var message = "Import " + incomingDates.length + " day" +
          (incomingDates.length === 1 ? "" : "s") + " onto this device?";
        if (overlaps) {
          message += " " + overlaps + " of them will replace days already saved here.";
        }
        askConfirm(message, "Import").then(function (ok) {
          if (!ok) return;
          incomingDates.forEach(function (iso) {
            store.entries[iso] = incoming[iso];
          });
          saveStore(store);
          loadDate(currentISO(), { keepMonth: true });
          setStatus("Imported " + incomingDates.length + " day" + (incomingDates.length === 1 ? "" : "s"));
        });
      };
      reader.readAsText(file);
    });

    document.getElementById("btn-clear").addEventListener("click", function () {
      var iso = currentISO();
      askConfirm(
        "Clear the journal entry for " + formatLong(iso) + "? This removes it from this browser.",
        "Clear entry"
      ).then(function (ok) {
        if (!ok) return;
        var store = loadStore();
        delete store.entries[iso];
        saveStore(store);
        loadDate(iso, { keepMonth: true });
        setStatus("Cleared " + formatLong(iso));
      });
    });

    document.getElementById("btn-history").addEventListener("click", function () {
      var history = document.getElementById("history");
      if (history) history.scrollIntoView({ behavior: "smooth", block: "start" });
    });

    document.getElementById("cal-prev").addEventListener("click", function () {
      viewMonth -= 1;
      if (viewMonth < 0) {
        viewMonth = 11;
        viewYear -= 1;
      }
      renderCalendar();
    });

    document.getElementById("cal-next").addEventListener("click", function () {
      viewMonth += 1;
      if (viewMonth > 11) {
        viewMonth = 0;
        viewYear += 1;
      }
      renderCalendar();
    });

    calGrid.addEventListener("click", function (event) {
      var btn = event.target.closest("[data-date]");
      if (!btn) return;
      loadDate(btn.dataset.date, { keepMonth: true, scroll: true });
    });
  }

  function watchSections() {
    var links = document.querySelectorAll(".nav a");
    var sections = [];
    links.forEach(function (link) {
      var id = (link.getAttribute("href") || "").slice(1);
      var section = document.getElementById(id);
      if (section) sections.push(section);
    });
    if (!("IntersectionObserver" in window)) return;
    var observer = new IntersectionObserver(function (entries) {
      var visible = entries
        .filter(function (entry) { return entry.isIntersecting; })
        .sort(function (a, b) { return b.intersectionRatio - a.intersectionRatio; })[0];
      if (!visible) return;
      var id = visible.target.id;
      links.forEach(function (link) {
        var on = link.getAttribute("href") === "#" + id;
        if (on) link.setAttribute("aria-current", "true");
        else link.removeAttribute("aria-current");
      });
    }, { rootMargin: "-30% 0px -55% 0px", threshold: [0.05, 0.2, 0.45] });
    sections.forEach(function (section) { observer.observe(section); });
  }

  var today = todayISO();
  var initial = parseISO(today);
  viewYear = initial.getFullYear();
  viewMonth = initial.getMonth();
  bindEvents();
  loadDate(today);
  watchSections();
})();
