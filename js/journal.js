/* ============================================================
   The Hair, Heart, & Happiness Journal — on-device entries
   cspell:ignore Voss voss Casey noopener noreferrer IndexedDB base64 EXIF

   There are no accounts. Each calendar day is one record in
   localStorage under STORAGE_KEY. The day-of-week circles and
   the day 1–7 picker are fields inside that record (a wash week
   is not the same thing as the calendar date).

   Photos are not in that record's JSON. The day stores stable ids
   (ph_…) and the JPEG bytes live in IndexedDB. A backup can carry
   the bytes as base64 when "Include photos" is checked.

   The same store holds this visitor's products and combos.
   A custom choice is saved as { id, name }. The id stays put
   when the product is renamed. If the product is later deleted,
   the tracker shows the name that was saved on the day.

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
  /* Photo ids for the day currently on screen. The bytes are in IndexedDB. */
  var openPhotos = [];
  var photoGeneration = 0;
  var liveUrls = [];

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
    base.photos = [];
    if (!saved || typeof saved !== "object") return base;
    ["curl", "heart", "happiness"].forEach(function (section) {
      if (saved[section] && typeof saved[section] === "object") {
        Object.assign(base[section], saved[section]);
      }
    });
    base.heart.feelings = pad(base.heart.feelings, 4);
    base.heart.tomorrow = pad(base.heart.tomorrow, 3);
    base.happiness.thankful = pad(base.happiness.thankful, 3);
    base.photos = cleanPhotoIds(saved.photos);
    ["have", "fillWith", "combo", "application", "diffuse", "sealWith"].forEach(function (key) {
      if (!Array.isArray(base.curl[key])) base.curl[key] = [];
      base.curl[key] = base.curl[key].map(normalizeChoice).filter(function (item) {
        return item != null && item !== "";
      });
    });
    return base;
  }

  function emptyStore() {
    return { version: 2, entries: {}, products: [], combos: [] };
  }

  function loadStore() {
    if (!canStore) {
      if (!memoryStore) memoryStore = emptyStore();
      return memoryStore;
    }
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return emptyStore();
      var data = JSON.parse(raw);
      if (!data || typeof data !== "object" || Array.isArray(data)) return emptyStore();
      var entries = data.entries && typeof data.entries === "object" && !Array.isArray(data.entries)
        ? data.entries
        : {};
      return {
        version: 2,
        entries: entries,
        products: Array.isArray(data.products) ? data.products.map(cleanProduct).filter(Boolean) : [],
        combos: Array.isArray(data.combos) ? data.combos.map(cleanCombo).filter(Boolean) : []
      };
    } catch (err) {
      return emptyStore();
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
        if (el.checked) getPath(entry, path).push(readChoice(el));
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
        el.checked = choiceSelected(val, el);
      } else if (el.matches("input, textarea")) {
        el.value = val == null ? "" : String(val);
      }
    });
    hydrating = false;
  }

  /* The pre-checked weekday of a blank page is not an entry by itself.
     A day that only has photos still counts. */
  function isMeaningful(entry, iso) {
    if (openPhotos.length) return true;
    var copy = JSON.parse(JSON.stringify(entry));
    if (copy.curl.weekday === weekdayFor(iso)) copy.curl.weekday = null;
    delete copy.photos;
    var blank = blankEntry();
    return JSON.stringify(copy) !== JSON.stringify(blank);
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
    var previous = cleanPhotoIds(store.entries[iso] && store.entries[iso].photos);
    try {
      var dropped = previous.slice();
      if (!isMeaningful(entry, iso)) {
        delete store.entries[iso];
        openPhotos = [];
        setStatus(canStore ? "Nothing saved for this day yet" : "This day is empty");
      } else {
        var record = {
          curl: entry.curl,
          heart: entry.heart,
          happiness: entry.happiness,
          updatedAt: new Date().toISOString()
        };
        if (openPhotos.length) record.photos = openPhotos.slice();
        store.entries[iso] = record;
        var keep = {};
        openPhotos.forEach(function (id) { keep[id] = true; });
        dropped = previous.filter(function (id) { return !keep[id]; });
        setStatus(canStore ? "Saved on this device" : "Saved for this tab only");
      }
      saveStore(store);
      renderCalendar();
      if (dropped.length || previous.join("|") !== openPhotos.join("|")) renderPhotos();
      if (dropped.length) forgetPhotos(dropped);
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
    openPhotos = entry.photos.slice();
    if (!saved) entry.curl.weekday = weekdayFor(iso);
    /* Rebuild custom rows before checking boxes, so a renamed or
       deleted product still has a control to mark. */
    renderShelf();
    renderTrackerChoices(entry);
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
    renderPhotos();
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
      var dayPhotos = store.entries[iso] && cleanPhotoIds(store.entries[iso].photos);
      if (store.entries[iso]) classes += " has-entry";
      if (dayPhotos && dayPhotos.length) classes += " has-photo";
      if (iso === today) classes += " is-today";
      if (iso === selected) classes += " is-selected";
      var written = store.entries[iso] ? " has a journal entry" : " is empty";
      if (dayPhotos && dayPhotos.length) written += ", with photos";
      html += '<button type="button" class="' + classes + '" data-date="' + iso + '" aria-label="' +
        formatLong(iso) + written + '">' + day + "</button>";
    }
    calGrid.innerHTML = html;
  }

  function downloadBlob(filename, blob) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 1500);
  }

  function download(filename, text, mime) {
    downloadBlob(filename, new Blob([text], { type: mime || "application/json" }));
  }

  function normalizeImport(data) {
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error("This file is not a journal backup.");
    }
    var entries = null;
    if (data.entries && typeof data.entries === "object" && !Array.isArray(data.entries)) {
      entries = data.entries;
    } else if (Object.keys(data).some(function (key) { return /^\d{4}-\d{2}-\d{2}$/.test(key); })) {
      entries = data;
    }
    /* null means this file has no catalog. An older backup is like that,
       and importing it must not wipe products already on this device. */
    var products = Array.isArray(data.products) ? data.products.map(cleanProduct).filter(Boolean) : null;
    var combos = Array.isArray(data.combos) ? data.combos.map(cleanCombo).filter(Boolean) : null;
    /* null means this backup has no photo bytes. An older file is like that. */
    var photos = null;
    if (data.photos && typeof data.photos === "object" && !Array.isArray(data.photos)) {
      photos = {};
      Object.keys(data.photos).forEach(function (id) {
        var rec = data.photos[id];
        if (!/^ph_[A-Za-z0-9]+$/.test(id) || !rec || typeof rec.data !== "string") return;
        if (rec.data.length > 12 * 1024 * 1024) return;
        photos[id] = {
          mime: rec.mime === "image/png" ? "image/png" : "image/jpeg",
          data: rec.data
        };
      });
    }
    if (!entries && !products && !combos && !photos) throw new Error("This file is not a journal backup.");
    var clean = {};
    Object.keys(entries || {}).forEach(function (key) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return;
      var value = entries[key];
      if (!value || typeof value !== "object") return;
      var merged = mergeEntry(value);
      var stored = {
        curl: merged.curl,
        heart: merged.heart,
        happiness: merged.happiness,
        updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : new Date().toISOString()
      };
      if (merged.photos.length) stored.photos = merged.photos;
      clean[key] = stored;
    });
    return { entries: clean, products: products, combos: combos, photos: photos };
  }

  /* ----------------------------------------------------------------
     The visitor's shelf. Casey's checkbox values stay plain strings
     so a backup from before this feature still checks the same boxes.
     Anything the visitor adds is { id, name }.
     ---------------------------------------------------------------- */

  var BUILTINS = [
    { id: "sweet-spirit-leave-in", name: "Sweet Spirit Leave In" },
    { id: "quiet-calm", name: "Quiet Calm" },
    { id: "serenity-smoothing-cream", name: "Serenity Smoothing Cream" },
    { id: "i-create-volume", name: "I Create Volume" },
    { id: "inner-peace", name: "Inner Peace" },
    { id: "sweet-spirit", name: "Sweet Spirit" },
    { id: "i-create-hold", name: "I Create Hold" },
    { id: "i-create-curl-memory", name: "I Create Curl Memory" },
    { id: "i-create-lift", name: "I Create Lift" },
    { id: "i-create-definition", name: "I Create Definition" },
    { id: "curl-memory", name: "Curl Memory" },
    { id: "i-create-shine", name: "I Create Shine" }
  ];

  var PRODUCT_TYPES = ["leave-in", "cream", "gel", "mousse", "shine", "other"];
  var TYPE_LABELS = {
    "leave-in": "Leave-in",
    cream: "Cream",
    gel: "Gel",
    mousse: "Mousse",
    shine: "Shine",
    other: "Other"
  };

  var editingProductId = null;

  function uid(prefix) {
    return prefix + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function cleanText(value, max) {
    return String(value == null ? "" : value).replace(/\s+/g, " ").trim().slice(0, max);
  }

  function cleanLink(value, strict) {
    var link = cleanText(value, 300);
    if (!link) return "";
    if (!/^https?:\/\//i.test(link)) return strict ? null : "";
    return link;
  }

  function cleanProduct(raw) {
    if (!raw || typeof raw !== "object") return null;
    var id = cleanText(raw.id, 40);
    var name = cleanText(raw.name, 80);
    if (!id || !name || !/^[A-Za-z0-9_-]+$/.test(id)) return null;
    return {
      id: id,
      name: name,
      type: PRODUCT_TYPES.indexOf(raw.type) >= 0 ? raw.type : "",
      note: cleanText(raw.note, 240),
      link: cleanLink(raw.link, false) || ""
    };
  }

  function cleanCombo(raw) {
    if (!raw || typeof raw !== "object") return null;
    var id = cleanText(raw.id, 40);
    var a = cleanText(raw.a, 40);
    var b = cleanText(raw.b, 40);
    if (!id || !a || !b) return null;
    if (!/^[A-Za-z0-9_-]+$/.test(id) || !/^[A-Za-z0-9_-]+$/.test(a) || !/^[A-Za-z0-9_-]+$/.test(b)) {
      return null;
    }
    return {
      id: id,
      a: a,
      b: b,
      aName: cleanText(raw.aName, 80),
      bName: cleanText(raw.bName, 80)
    };
  }

  function normalizeChoice(item) {
    /* cspell:ignore innerpeace airdry -- older entries stored those labels */
    if (typeof item === "string") {
      if (item === "innerpeace") return "inner peace";
      if (item === "innerpeace + sweet spirit") return "inner peace + sweet spirit";
      if (item === "airdry") return "air-dry";
      return item;
    }
    if (item && typeof item === "object" && typeof item.id === "string" && item.id) {
      return {
        id: item.id.slice(0, 40),
        name: typeof item.name === "string" ? item.name.slice(0, 120) : ""
      };
    }
    return null;
  }

  function readChoice(el) {
    if (el.dataset.ref) return { id: el.dataset.ref, name: el.dataset.savedName || "" };
    return el.value;
  }

  function choiceSelected(list, el) {
    if (!Array.isArray(list)) return false;
    return list.some(function (item) {
      if (item && typeof item === "object") return !!el.dataset.ref && item.id === el.dataset.ref;
      return item === el.value || (!!el.dataset.ref && item === el.dataset.ref);
    });
  }

  function mergeById(current, incoming) {
    incoming.forEach(function (item) {
      var index = -1;
      for (var i = 0; i < current.length; i++) {
        if (current[i].id === item.id) index = i;
      }
      if (index >= 0) current[index] = item;
      else current.push(item);
    });
  }

  function findCustom(store, id) {
    for (var i = 0; i < store.products.length; i++) {
      if (store.products[i].id === id) return store.products[i];
    }
    return null;
  }

  function findBuiltin(id) {
    for (var i = 0; i < BUILTINS.length; i++) {
      if (BUILTINS[i].id === id) return BUILTINS[i];
    }
    return null;
  }

  /* Live name when the product still exists, otherwise the snapshot. */
  function partName(store, id, saved) {
    var custom = findCustom(store, id);
    if (custom) return custom.name;
    var builtin = findBuiltin(id);
    if (builtin) return builtin.name;
    return saved || "Removed product";
  }

  function comboLabel(store, combo) {
    return partName(store, combo.a, combo.aName) + " + " + partName(store, combo.b, combo.bName);
  }

  function rememberName(store, id, name) {
    store.combos.forEach(function (combo) {
      if (combo.a === id) combo.aName = name;
      if (combo.b === id) combo.bName = name;
    });
    Object.keys(store.entries).forEach(function (iso) {
      var curl = store.entries[iso] && store.entries[iso].curl;
      if (!curl) return;
      ["fillWith", "sealWith"].forEach(function (key) {
        if (!Array.isArray(curl[key])) return;
        curl[key].forEach(function (item) {
          if (item && typeof item === "object" && item.id === id) item.name = name;
        });
      });
      if (!Array.isArray(curl.combo)) return;
      curl.combo.forEach(function (item) {
        if (!item || typeof item !== "object") return;
        var combo = null;
        for (var i = 0; i < store.combos.length; i++) {
          if (store.combos[i].id === item.id) combo = store.combos[i];
        }
        if (combo && (combo.a === id || combo.b === id)) item.name = comboLabel(store, combo);
      });
    });
  }

  function makeCheck(bind, ref, name, missing) {
    var label = document.createElement("label");
    label.className = "check mine" + (missing ? " is-missing" : "");
    var input = document.createElement("input");
    input.type = "checkbox";
    input.dataset.bind = bind;
    input.dataset.ref = ref;
    input.dataset.savedName = name;
    input.value = ref;
    var span = document.createElement("span");
    span.appendChild(document.createTextNode(name + " "));
    var tag = document.createElement("em");
    tag.className = "mine-tag";
    tag.textContent = missing ? "Removed" : "Mine";
    span.appendChild(tag);
    label.appendChild(input);
    label.appendChild(span);
    return label;
  }

  function orphans(list, known) {
    var seen = {};
    var out = [];
    (list || []).forEach(function (item) {
      if (!item || typeof item !== "object" || !item.id || known[item.id] || seen[item.id]) return;
      seen[item.id] = true;
      out.push(item);
    });
    return out;
  }

  function fillSlot(slotId, bind, products, entryList) {
    var slot = document.getElementById(slotId);
    if (!slot) return;
    slot.textContent = "";
    var known = {};
    products.forEach(function (product) {
      known[product.id] = true;
      slot.appendChild(makeCheck(bind, product.id, product.name, false));
    });
    orphans(entryList, known).forEach(function (item) {
      slot.appendChild(makeCheck(bind, item.id, item.name || "Removed product", true));
    });
  }

  function fillComboSelects(store) {
    ["combo-a", "combo-b", "combo-add-a", "combo-add-b"].forEach(function (id) {
      var select = document.getElementById(id);
      if (!select) return;
      var previous = select.value;
      select.textContent = "";
      function addGroup(label, items) {
        if (!items.length) return;
        var group = document.createElement("optgroup");
        group.label = label;
        items.forEach(function (item) {
          var opt = document.createElement("option");
          opt.value = item.id;
          opt.textContent = item.name;
          group.appendChild(opt);
        });
        select.appendChild(group);
      }
      addGroup("Casey's products", BUILTINS);
      addGroup("My products", store.products);
      var options = select.querySelectorAll("option");
      var kept = false;
      for (var i = 0; i < options.length; i++) {
        if (previous && options[i].value === previous) {
          select.value = previous;
          kept = true;
        }
      }
      /* Product B starts on a different item so the first combo is not A + A. */
      if (!kept && (id === "combo-b" || id === "combo-add-b") && options.length > 1) {
        select.value = options[1].value;
      }
    });
  }

  function renderTrackerChoices(entry) {
    var store = loadStore();
    var curl = entry && entry.curl ? entry.curl : {};
    fillSlot("fill-mine", "curl.fillWith", store.products, curl.fillWith);
    fillSlot("seal-mine", "curl.sealWith", store.products, curl.sealWith);
    var comboSlot = document.getElementById("combo-mine");
    if (comboSlot) {
      comboSlot.textContent = "";
      var known = {};
      store.combos.forEach(function (combo) {
        known[combo.id] = true;
        comboSlot.appendChild(makeCheck("curl.combo", combo.id, comboLabel(store, combo), false));
      });
      orphans(curl.combo, known).forEach(function (item) {
        comboSlot.appendChild(makeCheck("curl.combo", item.id, item.name || "Removed combo", true));
      });
    }
    fillComboSelects(store);
  }

  function setProductMessage(error, status) {
    var err = document.getElementById("product-error");
    var ok = document.getElementById("product-status");
    if (err) {
      err.hidden = !error;
      err.textContent = error || "";
    }
    if (ok) ok.textContent = status || "";
  }

  function cancelEdit() {
    editingProductId = null;
    var form = document.getElementById("product-form");
    if (form) form.reset();
    var save = document.getElementById("product-save");
    if (save) save.textContent = "Add product";
    var cancel = document.getElementById("product-cancel");
    if (cancel) cancel.hidden = true;
  }

  function startEdit(product) {
    editingProductId = product.id;
    document.getElementById("product-name").value = product.name;
    document.getElementById("product-type").value = product.type || "";
    document.getElementById("product-note").value = product.note || "";
    document.getElementById("product-link").value = product.link || "";
    document.getElementById("product-save").textContent = "Save changes";
    document.getElementById("product-cancel").hidden = false;
    setProductMessage("", "");
    var shelf = document.getElementById("my-products");
    if (shelf && shelf.scrollIntoView) shelf.scrollIntoView({ block: "nearest" });
    document.getElementById("product-name").focus();
  }

  function productCard(product) {
    var li = document.createElement("li");
    li.className = "mine-card";
    var title = document.createElement("h4");
    title.textContent = product.name;
    li.appendChild(title);
    if (product.type && TYPE_LABELS[product.type]) {
      var type = document.createElement("p");
      type.className = "mine-type";
      type.textContent = TYPE_LABELS[product.type];
      li.appendChild(type);
    }
    if (product.note) {
      var note = document.createElement("p");
      note.textContent = product.note;
      li.appendChild(note);
    }
    if (product.link) {
      var line = document.createElement("p");
      var link = document.createElement("a");
      link.href = product.link;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = product.link;
      line.appendChild(link);
      li.appendChild(line);
    }
    var actions = document.createElement("div");
    actions.className = "mine-card-actions no-print";
    var edit = document.createElement("button");
    edit.type = "button";
    edit.textContent = "Edit";
    edit.addEventListener("click", function () { startEdit(product); });
    var del = document.createElement("button");
    del.type = "button";
    del.className = "mine-delete";
    del.textContent = "Delete";
    del.addEventListener("click", function () { deleteProduct(product); });
    actions.appendChild(edit);
    actions.appendChild(del);
    li.appendChild(actions);
    return li;
  }

  function comboCard(store, combo) {
    var li = document.createElement("li");
    li.className = "mine-card";
    var title = document.createElement("h4");
    title.textContent = comboLabel(store, combo);
    li.appendChild(title);
    var tag = document.createElement("p");
    tag.className = "mine-type";
    tag.textContent = "Mine";
    li.appendChild(tag);
    var actions = document.createElement("div");
    actions.className = "mine-card-actions no-print";
    var del = document.createElement("button");
    del.type = "button";
    del.className = "mine-delete";
    del.textContent = "Delete";
    del.addEventListener("click", function () { deleteCombo(combo); });
    actions.appendChild(del);
    li.appendChild(actions);
    return li;
  }

  function renderShelf() {
    var store = loadStore();
    var list = document.getElementById("product-list");
    if (list) {
      list.textContent = "";
      if (!store.products.length) {
        var empty = document.createElement("li");
        empty.className = "mine-empty";
        empty.textContent = "No products of your own yet.";
        list.appendChild(empty);
      }
      store.products.forEach(function (product) {
        list.appendChild(productCard(product));
      });
    }
    var combos = document.getElementById("combo-list");
    if (combos) {
      combos.textContent = "";
      if (!store.combos.length) {
        var none = document.createElement("li");
        none.className = "mine-empty";
        none.textContent = "No combos of your own yet.";
        combos.appendChild(none);
      }
      store.combos.forEach(function (combo) {
        combos.appendChild(comboCard(store, combo));
      });
    }
    fillComboSelects(store);
  }

  function refreshAfterCatalog(entry) {
    if (!entry) entry = readEntry();
    renderShelf();
    renderTrackerChoices(entry);
    applyEntry(entry);
  }

  function readProductForm() {
    var name = cleanText(document.getElementById("product-name").value, 80);
    var type = document.getElementById("product-type").value;
    var note = cleanText(document.getElementById("product-note").value, 240);
    var link = cleanLink(document.getElementById("product-link").value, true);
    if (!name) return { error: "Give the product a name." };
    if (link === null) return { error: "Links need to start with http:// or https://." };
    if (PRODUCT_TYPES.indexOf(type) < 0) type = "";
    return { product: { name: name, type: type, note: note, link: link } };
  }

  function saveProductFromForm(event) {
    event.preventDefault();
    var read = readProductForm();
    if (read.error) {
      setProductMessage(read.error, "");
      return;
    }
    var store = loadStore();
    var draft = read.product;
    if (editingProductId) {
      var existing = findCustom(store, editingProductId);
      if (!existing) {
        cancelEdit();
        return;
      }
      existing.name = draft.name;
      existing.type = draft.type;
      existing.note = draft.note;
      existing.link = draft.link;
      rememberName(store, existing.id, existing.name);
      saveStore(store);
      cancelEdit();
      refreshAfterCatalog(null);
      setProductMessage("", "Saved " + draft.name);
      return;
    }
    draft.id = uid("p");
    store.products.push(draft);
    saveStore(store);
    document.getElementById("product-form").reset();
    refreshAfterCatalog(null);
    setProductMessage("", "Added " + draft.name);
  }

  function deleteProduct(product) {
    askConfirm(
      "Delete " + product.name + "? Days you already wrote still show this name.",
      "Delete"
    ).then(function (ok) {
      if (!ok) return;
      var entry = readEntry();
      var store = loadStore();
      store.products = store.products.filter(function (item) { return item.id !== product.id; });
      saveStore(store);
      if (editingProductId === product.id) cancelEdit();
      refreshAfterCatalog(entry);
      setProductMessage("", "Deleted " + product.name);
    });
  }

  function addCombo(aId, bId) {
    var store = loadStore();
    if (!aId || !bId) return { error: "Choose two products." };
    for (var i = 0; i < store.combos.length; i++) {
      if (store.combos[i].a === aId && store.combos[i].b === bId) {
        return { error: "That combo is already in your list." };
      }
    }
    var aName = partName(store, aId, "");
    var bName = partName(store, bId, "");
    if (!findBuiltin(aId) && !findCustom(store, aId)) return { error: "Choose two products that are still in your list." };
    if (!findBuiltin(bId) && !findCustom(store, bId)) return { error: "Choose two products that are still in your list." };
    var combo = { id: uid("c"), a: aId, b: bId, aName: aName, bName: bName };
    store.combos.push(combo);
    saveStore(store);
    return { combo: combo, store: store };
  }

  function deleteCombo(combo) {
    var label = comboLabel(loadStore(), combo);
    askConfirm("Delete the combo " + label + "? Days you already wrote still show it.", "Delete").then(function (ok) {
      if (!ok) return;
      var entry = readEntry();
      var store = loadStore();
      store.combos = store.combos.filter(function (item) { return item.id !== combo.id; });
      saveStore(store);
      refreshAfterCatalog(entry);
    });
  }

  function addInlineProduct(input, listKey) {
    var name = cleanText(input.value, 80);
    if (!name) {
      input.focus();
      return;
    }
    var entry = readEntry();
    var store = loadStore();
    var product = { id: uid("p"), name: name, type: "", note: "", link: "" };
    store.products.push(product);
    saveStore(store);
    if (!Array.isArray(entry.curl[listKey])) entry.curl[listKey] = [];
    entry.curl[listKey].push({ id: product.id, name: product.name });
    input.value = "";
    refreshAfterCatalog(entry);
    commit();
  }

  function bindCatalog() {
    var productForm = document.getElementById("product-form");
    if (productForm) productForm.addEventListener("submit", saveProductFromForm);
    var cancel = document.getElementById("product-cancel");
    if (cancel) cancel.addEventListener("click", function () {
      cancelEdit();
      setProductMessage("", "");
    });
    var comboForm = document.getElementById("combo-form");
    if (comboForm) {
      comboForm.addEventListener("submit", function (event) {
        event.preventDefault();
        var err = document.getElementById("combo-error");
        var result = addCombo(
          document.getElementById("combo-a").value,
          document.getElementById("combo-b").value
        );
        if (result.error) {
          if (err) {
            err.hidden = false;
            err.textContent = result.error;
          }
          return;
        }
        if (err) err.hidden = true;
        refreshAfterCatalog(null);
      });
    }
    function wireAdd(inputId, buttonId, listKey) {
      var input = document.getElementById(inputId);
      var button = document.getElementById(buttonId);
      if (!input || !button) return;
      button.addEventListener("click", function () { addInlineProduct(input, listKey); });
      input.addEventListener("keydown", function (event) {
        if (event.key !== "Enter") return;
        event.preventDefault();
        addInlineProduct(input, listKey);
      });
    }
    wireAdd("fill-add-name", "fill-add-btn", "fillWith");
    wireAdd("seal-add-name", "seal-add-btn", "sealWith");
    var comboBtn = document.getElementById("combo-add-btn");
    if (comboBtn) {
      comboBtn.addEventListener("click", function () {
        var result = addCombo(
          document.getElementById("combo-add-a").value,
          document.getElementById("combo-add-b").value
        );
        if (result.error) {
          setStatus(result.error);
          return;
        }
        var entry = readEntry();
        if (!Array.isArray(entry.curl.combo)) entry.curl.combo = [];
        entry.curl.combo.push({
          id: result.combo.id,
          name: comboLabel(result.store, result.combo)
        });
        refreshAfterCatalog(entry);
        commit();
      });
    }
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
      /* Adding a product, a photo, or the backup checkbox is not an answer. */
      if (event.target.closest && event.target.closest(".mine-add, .photo-block, .export-photos")) return;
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
      exportBackup();
    });

    document.getElementById("btn-import").addEventListener("click", function () {
      importInput.click();
    });

    importInput.addEventListener("change", function () {
      var file = importInput.files && importInput.files[0];
      importInput.value = "";
      if (!file) return;
      /* Photo backups are base64, so they are much larger than a text export. */
      if (file.size > 48 * 1024 * 1024) {
        setStatus("That backup is too large to import");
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
        var incomingDates = Object.keys(incoming.entries);
        var productCount = incoming.products ? incoming.products.length : 0;
        var comboCount = incoming.combos ? incoming.combos.length : 0;
        var photoCount = incoming.photos ? Object.keys(incoming.photos).length : 0;
        if (!incomingDates.length && !productCount && !comboCount && !photoCount) {
          setStatus("That backup has nothing to import");
          return;
        }
        var store = loadStore();
        var overlaps = incomingDates.filter(function (iso) { return store.entries[iso]; }).length;
        var bits = [];
        if (incomingDates.length) {
          bits.push(incomingDates.length + " day" + (incomingDates.length === 1 ? "" : "s"));
        }
        if (productCount) bits.push(productCount + " product" + (productCount === 1 ? "" : "s"));
        if (comboCount) bits.push(comboCount + " combo" + (comboCount === 1 ? "" : "s"));
        if (photoCount) bits.push(photoCount + " photo" + (photoCount === 1 ? "" : "s"));
        var message = "Import " + bits.join(", ") + " onto this device?";
        if (overlaps) {
          message += " " + overlaps + " of the days will replace days already saved here.";
        }
        askConfirm(message, "Import").then(function (ok) {
          if (!ok) return;
          storeImportedPhotos(incoming.photos).then(function (skipped) {
            incomingDates.forEach(function (iso) {
              store.entries[iso] = incoming.entries[iso];
            });
            if (incoming.products) mergeById(store.products, incoming.products);
            if (incoming.combos) mergeById(store.combos, incoming.combos);
            saveStore(store);
            return sweepOrphans().then(function () {
              loadDate(currentISO(), { keepMonth: true });
              var note = "Imported " + bits.join(", ");
              if (skipped) note += ". Some photos did not fit because the browser is out of space.";
              setStatus(note);
            });
          });
        });
      };
      reader.readAsText(file);
    });

    document.getElementById("btn-clear").addEventListener("click", function () {
      var iso = currentISO();
      var photoNote = openPhotos.length ? " Photos on this day are removed too." : "";
      askConfirm(
        "Clear the journal entry for " + formatLong(iso) + "? This removes it from this browser." + photoNote,
        "Clear entry"
      ).then(function (ok) {
        if (!ok) return;
        var store = loadStore();
        var gone = cleanPhotoIds(store.entries[iso] && store.entries[iso].photos);
        delete store.entries[iso];
        openPhotos = [];
        saveStore(store);
        forgetPhotos(gone);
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

  /* ----------------------------------------------------------------
     Photos. The day entry keeps ids. The JPEG bytes live in
     IndexedDB so a backup of the written journal stays small
     unless the visitor asks to include them.

     Each file is drawn through createImageBitmap so EXIF orientation
     is applied, then scaled so the long edge is at most 1280px and
     encoded as JPEG at quality 0.8.
     ---------------------------------------------------------------- */

  var DB_NAME = "casey-voss-hhh-journal";
  var DB_STORE = "photos";
  var dbPromise = null;

  var WEEKDAY_WORDS = {
    mon: "Monday",
    tues: "Tuesday",
    wed: "Wednesday",
    thurs: "Thursday",
    fri: "Friday",
    sat: "Saturday",
    sun: "Sunday"
  };

  var HAIR_WORDS = {
    "1": "Very sad",
    "2": "Sad",
    "3": "In between",
    "4": "Happy",
    "5": "Very happy"
  };

  var CHOICE_WORDS = {
    "sweet spirit leave in": "Sweet Spirit Leave In",
    "quiet calm": "Quiet Calm",
    "serenity smoothing cream": "Serenity Smoothing Cream",
    "i create volume": "I Create Volume",
    "inner peace": "Inner Peace",
    "i create hold": "I Create Hold",
    "i create curl memory": "I Create Curl Memory",
    "i create lift": "I Create Lift",
    "i create definition": "I Create Definition",
    "sweet spirit + volume": "Sweet Spirit + Volume",
    "lift + curl memory": "Lift + Curl Memory",
    "inner peace + sweet spirit": "Inner Peace + Sweet Spirit",
    "curl memory": "Curl Memory",
    other: "Other",
    frizz: "Frizz",
    definition: "Definition",
    volume: "Volume",
    "stringy curls": "Stringy curls",
    layer: "Layer",
    cocktail: "Cocktail",
    diffuse: "Diffuse",
    "air-dry": "Air-dry"
  };

  function cleanPhotoIds(list) {
    if (!Array.isArray(list)) return [];
    var seen = {};
    var out = [];
    list.forEach(function (id) {
      if (typeof id !== "string" || !/^ph_[A-Za-z0-9]+$/.test(id) || seen[id]) return;
      seen[id] = true;
      out.push(id);
    });
    return out;
  }

  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error("no-idb"));
        return;
      }
      var req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(DB_STORE)) db.createObjectStore(DB_STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () {
        dbPromise = null;
        reject(req.error);
      };
    });
    return dbPromise;
  }

  function idbPut(id, blob) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).put({ blob: blob, createdAt: new Date().toISOString() }, id);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error || new DOMException("Quota", "QuotaExceededError")); };
      });
    });
  }

  function idbGet(id) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, "readonly");
        var req = tx.objectStore(DB_STORE).get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    }).catch(function () { return null; });
  }

  function idbDelete(id) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, "readwrite");
        tx.objectStore(DB_STORE).delete(id);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
        tx.onabort = function () { reject(tx.error); };
      });
    });
  }

  function idbKeys() {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(DB_STORE, "readonly");
        var req = tx.objectStore(DB_STORE).getAllKeys();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function referencedPhotoIds(store) {
    var ids = {};
    Object.keys(store.entries).forEach(function (iso) {
      cleanPhotoIds(store.entries[iso] && store.entries[iso].photos).forEach(function (id) {
        ids[id] = true;
      });
    });
    return ids;
  }

  function forgetPhotos(ids) {
    var unique = cleanPhotoIds(ids);
    if (!unique.length) return Promise.resolve();
    return Promise.all(unique.map(function (id) {
      return idbDelete(id).catch(function () {});
    })).then(function () { return sweepOrphans(); });
  }

  /* Drop blobs no day still points at, including after a clear or import. */
  function sweepOrphans() {
    return idbKeys().then(function (keys) {
      var keep = referencedPhotoIds(loadStore());
      var gone = keys.filter(function (id) { return !keep[id]; });
      return Promise.all(gone.map(function (id) {
        return idbDelete(id).catch(function () {});
      }));
    }).catch(function () {});
  }

  function isQuotaError(err) {
    return !!(err && (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED"));
  }

  function photoErrorMessage(err) {
    if (isQuotaError(err)) {
      return "There's no room left in this browser for another photo. Delete a photo you no longer need, then try again.";
    }
    if (err && err.message === "no-idb") {
      return "This browser can't store photos. The rest of the journal still saves.";
    }
    return "That picture could not be read. Try a JPEG or PNG from your camera or gallery.";
  }

  function setPhotoError(text) {
    var el = document.getElementById("photo-error");
    if (!el) return;
    el.hidden = !text;
    el.textContent = text || "";
  }

  function preparePhoto(file) {
    var oriented = createImageBitmap(file, { imageOrientation: "from-image" });
    return Promise.resolve(oriented).catch(function () {
      return createImageBitmap(file);
    }).then(function (bitmap) {
      var maxEdge = 1280;
      var longEdge = Math.max(bitmap.width, bitmap.height);
      var scale = longEdge > maxEdge ? maxEdge / longEdge : 1;
      var w = Math.max(1, Math.round(bitmap.width * scale));
      var h = Math.max(1, Math.round(bitmap.height * scale));
      var canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      var ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(bitmap, 0, 0, w, h);
      if (bitmap.close) bitmap.close();
      return new Promise(function (resolve, reject) {
        canvas.toBlob(function (blob) {
          if (!blob) reject(new Error("encode"));
          else resolve(blob);
        }, "image/jpeg", 0.8);
      });
    });
  }

  function releaseUrls() {
    liveUrls.forEach(function (url) { URL.revokeObjectURL(url); });
    liveUrls = [];
  }

  function photoThumb(id, url, removable) {
    var wrap = document.createElement("div");
    wrap.className = "photo-frame";
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "photo-thumb" + (url ? "" : " is-missing");
    if (url) {
      btn.setAttribute("aria-label", "Open photo");
      var img = document.createElement("img");
      img.src = url;
      img.alt = "";
      btn.appendChild(img);
      btn.addEventListener("click", function () { openViewer(id, url); });
    } else {
      btn.textContent = "Missing";
      btn.disabled = true;
    }
    wrap.appendChild(btn);
    if (removable) {
      var del = document.createElement("button");
      del.type = "button";
      del.className = "photo-remove";
      del.setAttribute("aria-label", "Remove photo");
      del.textContent = "\u00d7";
      del.addEventListener("click", function () { removePhoto(id); });
      wrap.appendChild(del);
    }
    return wrap;
  }

  function renderPhotos() {
    var gen = ++photoGeneration;
    var ids = openPhotos.slice();
    var iso = currentISO();
    releaseUrls();
    var entryRow = document.getElementById("photo-row");
    var historyRow = document.getElementById("history-photos");
    if (entryRow) entryRow.textContent = "";
    if (historyRow) {
      historyRow.textContent = "";
      historyRow.hidden = ids.length === 0;
    }
    if (!ids.length) return;
    if (historyRow) {
      var caption = document.createElement("p");
      caption.className = "history-photo-caption";
      caption.textContent = "Photos for " + formatLong(iso);
      historyRow.appendChild(caption);
    }
    Promise.all(ids.map(function (id) { return idbGet(id); })).then(function (records) {
      if (gen !== photoGeneration) return;
      records.forEach(function (record, index) {
        var url = "";
        if (record && record.blob) {
          url = URL.createObjectURL(record.blob);
          liveUrls.push(url);
        }
        var photoId = ids[index];
        if (entryRow) entryRow.appendChild(photoThumb(photoId, url, true));
        if (historyRow) historyRow.appendChild(photoThumb(photoId, url, false));
      });
    });
  }

  function openViewer(id, url) {
    var viewer = document.getElementById("photo-viewer");
    var img = document.getElementById("photo-viewer-img");
    if (!viewer || !img || !url) return;
    viewer.dataset.photoId = id;
    img.src = url;
    img.alt = "Photo from " + formatLong(currentISO());
    viewer.showModal();
  }

  function removePhoto(id) {
    var viewer = document.getElementById("photo-viewer");
    if (viewer && viewer.open) viewer.close();
    askConfirm("Remove this photo from " + formatLong(currentISO()) + "?", "Remove photo").then(function (ok) {
      if (!ok) return;
      openPhotos = openPhotos.filter(function (item) { return item !== id; });
      window.clearTimeout(saveTimer);
      commit();
    });
  }

  function addPhotoFiles(fileList) {
    var files = Array.prototype.slice.call(fileList || []);
    if (!files.length) return;
    setPhotoError("");
    var added = 0;
    var chain = Promise.resolve();
    files.forEach(function (file) {
      chain = chain.then(function () {
        return preparePhoto(file).then(function (blob) {
          var id = uid("ph");
          return idbPut(id, blob).then(function () {
            openPhotos.push(id);
            added += 1;
          });
        });
      });
    });
    chain.then(function () {
      window.clearTimeout(saveTimer);
      commit();
      if (added) setStatus(added === 1 ? "Photo saved on this device" : added + " photos saved on this device");
    }).catch(function (err) {
      if (added) {
        window.clearTimeout(saveTimer);
        commit();
      } else {
        renderPhotos();
      }
      setPhotoError(photoErrorMessage(err));
    });
  }

  function blobToBase64(blob) {
    return blob.arrayBuffer().then(function (buf) {
      var bytes = new Uint8Array(buf);
      var bin = "";
      var chunk = 0x8000;
      for (var i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      return btoa(bin);
    });
  }

  function base64ToBlob(data, mime) {
    var bin = atob(data);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Blob([bytes], { type: mime || "image/jpeg" });
  }

  function exportBackup() {
    var store = loadStore();
    var include = document.getElementById("export-photos");
    var withPhotos = !include || include.checked;
    var payload = {
      journal: "The Hair, Heart, & Happiness Journal",
      author: "Casey Voss",
      version: withPhotos ? 3 : 2,
      exportedAt: new Date().toISOString(),
      entries: store.entries,
      products: store.products,
      combos: store.combos
    };
    if (!withPhotos) {
      download("hair-heart-happiness-journal.json", JSON.stringify(payload, null, 2));
      setStatus("Backup downloaded");
      return;
    }
    var ids = Object.keys(referencedPhotoIds(store));
    Promise.all(ids.map(function (id) {
      return idbGet(id).then(function (record) {
        if (!record || !record.blob) return null;
        return blobToBase64(record.blob).then(function (data) {
          return { id: id, mime: record.blob.type || "image/jpeg", data: data };
        });
      });
    })).then(function (rows) {
      var photos = {};
      var missing = 0;
      rows.forEach(function (row) {
        if (!row) {
          missing += 1;
          return;
        }
        photos[row.id] = { mime: row.mime, data: row.data };
      });
      payload.photos = photos;
      download("hair-heart-happiness-journal.json", JSON.stringify(payload));
      setStatus(missing
        ? "Backup downloaded. A photo was missing and was left out."
        : "Backup downloaded");
    }).catch(function () {
      setStatus("Could not read the photos for that backup");
    });
  }

  function storeImportedPhotos(map) {
    var ids = map ? Object.keys(map) : [];
    var skipped = 0;
    var chain = Promise.resolve();
    ids.forEach(function (id) {
      chain = chain.then(function () {
        try {
          var blob = base64ToBlob(map[id].data, map[id].mime);
          return idbPut(id, blob).catch(function () { skipped += 1; });
        } catch (err) {
          skipped += 1;
        }
      });
    });
    return chain.then(function () { return skipped; });
  }

  function bindPhotos() {
    var input = document.getElementById("photo-input");
    if (input) {
      input.addEventListener("change", function () {
        var files = input.files;
        addPhotoFiles(files);
        input.value = "";
      });
    }
    var remove = document.getElementById("photo-viewer-delete");
    if (remove) {
      remove.addEventListener("click", function () {
        var viewer = document.getElementById("photo-viewer");
        var id = viewer && viewer.dataset.photoId;
        if (id) removePhoto(id);
      });
    }
  }

  /* ----------------------------------------------------------------
     Export for AI. One Markdown document: a short brief, a summary,
     then each day in plain words. A compact JSON block at the end
     is there for a machine. The zip is STORE (no compression) so
     it can be written with no library.
     ---------------------------------------------------------------- */

  function shiftISO(iso, days) {
    var date = parseISO(iso);
    if (!date) return iso;
    date.setDate(date.getDate() + days);
    return toISO(date.getFullYear(), date.getMonth(), date.getDate());
  }

  function aiRange() {
    var picked = document.querySelector('input[name="ai-range"]:checked');
    var mode = picked ? picked.value : "all";
    var today = todayISO();
    if (mode === "30") return { from: shiftISO(today, -29), to: today };
    if (mode === "90") return { from: shiftISO(today, -89), to: today };
    if (mode === "custom") {
      var from = document.getElementById("ai-from").value;
      var to = document.getElementById("ai-to").value;
      if (!parseISO(from) || !parseISO(to)) return { error: "Choose a start and end date." };
      if (from > to) {
        var swap = from;
        from = to;
        to = swap;
      }
      return { from: from, to: to };
    }
    return { from: "0000-01-01", to: "9999-12-31" };
  }

  function describeChoice(store, item) {
    if (typeof item === "string") return CHOICE_WORDS[item] || item;
    if (!item || typeof item !== "object" || !item.id) return "";
    var custom = findCustom(store, item.id);
    if (custom) return custom.name + " (custom)";
    var builtin = findBuiltin(item.id);
    if (builtin) return builtin.name;
    var combo = null;
    for (var i = 0; i < store.combos.length; i++) {
      if (store.combos[i].id === item.id) combo = store.combos[i];
    }
    if (combo) return comboLabel(store, combo) + " (custom)";
    var saved = item.name || "Removed";
    if (/^p_/.test(item.id) || /^c_/.test(item.id)) return saved + " (custom)";
    return saved;
  }

  function ynWord(value) {
    if (value === "yes") return "Yes";
    if (value === "no") return "No";
    return "";
  }

  function listWords(store, list) {
    if (!Array.isArray(list)) return "";
    return list.map(function (item) { return describeChoice(store, item); }).filter(Boolean).join(", ");
  }

  function addLine(lines, label, value) {
    if (value == null) return;
    var text = String(value).trim();
    if (!text) return;
    if (text.indexOf("\n") >= 0) {
      lines.push("- " + label + ":");
      lines.push("");
      lines.push(text);
      lines.push("");
      return;
    }
    lines.push("- " + label + ": " + text);
  }

  function daySection(store, iso, photoNames) {
    var entry = mergeEntry(store.entries[iso]);
    var lines = ["## " + iso + " — " + formatLong(iso), ""];
    var hair = [];
    var c = entry.curl;
    addLine(hair, "Weekday", WEEKDAY_WORDS[c.weekday] || "");
    addLine(hair, "Day of the routine", c.routineDay ? String(c.routineDay) : "");
    addLine(hair, "How my hair felt", HAIR_WORDS[String(c.hair)] || "");
    addLine(hair, "Slept in my bonnet", ynWord(c.bonnet));
    addLine(hair, "Slept in a bun", ynWord(c.bun));
    addLine(hair, "Wash day", ynWord(c.washDay));
    addLine(hair, "What I filled with", listWords(store, c.fillWith));
    addLine(hair, "What I sealed with", listWords(store, c.sealWith));
    addLine(hair, "Combo", listWords(store, c.combo));
    addLine(hair, "Other combo", c.comboOther);
    addLine(hair, "Hair was soaking wet", ynWord(c.soaking));
    addLine(hair, "Layer or cocktail", listWords(store, c.application));
    addLine(hair, "Do I have", listWords(store, c.have));
    addLine(hair, "Needed a refresh", ynWord(c.refresh));
    addLine(hair, "Diffuse or air-dry", listWords(store, c.diffuse));
    addLine(hair, "Result", c.result);
    addLine(hair, "What I liked", c.liked);
    if (hair.length) {
      lines.push("### Hair");
      lines.push("");
      lines = lines.concat(hair);
      lines.push("");
    }
    var heart = [];
    var feelings = (entry.heart.feelings || []).map(function (item) { return String(item || "").trim(); }).filter(Boolean);
    addLine(heart, "Today I'm feeling", feelings.join(", "));
    addLine(heart, "Favorite moment", entry.heart.moment);
    var tomorrow = (entry.heart.tomorrow || []).map(function (item) { return String(item || "").trim(); }).filter(Boolean);
    if (tomorrow.length) addLine(heart, "Tomorrow I look forward to", tomorrow.join("; "));
    addLine(heart, "Told someone I love them", entry.heart.toldLove);
    if (heart.length) {
      lines.push("### Heart");
      lines.push("");
      lines = lines.concat(heart);
      lines.push("");
    }
    var happy = [];
    addLine(happy, "Affirmation or scripture", entry.happiness.affirmation);
    var thankful = (entry.happiness.thankful || []).map(function (item) { return String(item || "").trim(); }).filter(Boolean);
    if (thankful.length) addLine(happy, "Thankful for", thankful.join("; "));
    addLine(happy, "Proud of", entry.happiness.proud);
    addLine(happy, "More of this", entry.happiness.more);
    addLine(happy, "Less of this", entry.happiness.less);
    if (happy.length) {
      lines.push("### Happiness");
      lines.push("");
      lines = lines.concat(happy);
      lines.push("");
    }
    if (photoNames.length) {
      lines.push("### Photos");
      lines.push("");
      photoNames.forEach(function (name) { lines.push("- " + name); });
      lines.push("");
    }
    return lines.join("\n");
  }

  function tallyChoice(store, map, item) {
    var name = describeChoice(store, item);
    if (!name) return;
    map[name] = (map[name] || 0) + 1;
  }

  function buildAiMarkdown(store, days, namesByIso) {
    var usage = {};
    days.forEach(function (iso) {
      var curl = store.entries[iso] && store.entries[iso].curl;
      if (!curl) return;
      ["fillWith", "sealWith", "combo"].forEach(function (key) {
        if (!Array.isArray(curl[key])) return;
        curl[key].forEach(function (item) { tallyChoice(store, usage, item); });
      });
    });
    var from = days.length ? days[0] : "";
    var to = days.length ? days[days.length - 1] : "";
    var lines = [];
    lines.push("# The Hair, Heart, & Happiness Journal");
    lines.push("");
    lines.push("This is a private curl journal kept by one person on their own device. Each day records how they cared for their hair — products, combinations, techniques, whether it was a wash day, and how the hair felt — plus a few notes about heart and happiness.");
    lines.push("");
    lines.push("Please look for patterns between the products, combos, and techniques and the written results. Note how often wash day happens, and what tends to show up on the days that felt good.");
    lines.push("");
    lines.push("## Summary");
    lines.push("");
    if (!days.length) {
      lines.push("- Date range: none");
      lines.push("- Entries: 0");
    } else {
      lines.push("- Date range: " + from + " to " + to);
      lines.push("- Entries: " + days.length);
    }
    var names = Object.keys(usage).sort(function (a, b) {
      return usage[b] - usage[a] || a.localeCompare(b);
    });
    if (!names.length) {
      lines.push("- Product and combo use: none recorded");
    } else {
      lines.push("- Product and combo use:");
      names.forEach(function (name) {
        lines.push("  - " + name + ": " + usage[name]);
      });
    }
    lines.push("");
    days.forEach(function (iso) {
      lines.push(daySection(store, iso, namesByIso[iso] || []));
    });
    var rawEntries = {};
    days.forEach(function (iso) {
      var copy = JSON.parse(JSON.stringify(store.entries[iso]));
      copy.photoFiles = namesByIso[iso] || [];
      rawEntries[iso] = copy;
    });
    var raw = {
      journal: "The Hair, Heart, & Happiness Journal",
      from: from || null,
      to: to || null,
      entries: rawEntries,
      products: store.products,
      combos: store.combos
    };
    var body = lines.join("\n");
    /* A note that already contains a fence must not close the raw block early. */
    var fence = body.indexOf("```") >= 0 ? "````" : "```";
    lines.push("## Raw data");
    lines.push("");
    lines.push(fence + "json");
    lines.push(JSON.stringify(raw));
    lines.push(fence);
    lines.push("");
    return lines.join("\n");
  }

  function photoPlan(store, days) {
    var namesByIso = {};
    var files = [];
    days.forEach(function (iso) {
      var ids = cleanPhotoIds(store.entries[iso] && store.entries[iso].photos);
      namesByIso[iso] = ids.map(function (id, index) {
        return "photos/" + iso + "-" + (index + 1) + ".jpg";
      });
      ids.forEach(function (id, index) {
        files.push({ id: id, name: namesByIso[iso][index] });
      });
    });
    return { namesByIso: namesByIso, files: files };
  }

  function buildAiPackage() {
    window.clearTimeout(saveTimer);
    commit();
    var range = aiRange();
    if (range.error) return Promise.reject(new Error(range.error));
    var store = loadStore();
    var days = Object.keys(store.entries).filter(function (iso) {
      return iso >= range.from && iso <= range.to;
    }).sort();
    var plan = photoPlan(store, days);
    var markdown = buildAiMarkdown(store, days, plan.namesByIso);
    var stamp = todayISO();
    return Promise.all(plan.files.map(function (file) {
      return idbGet(file.id).then(function (record) {
        if (!record || !record.blob) return null;
        return record.blob.arrayBuffer().then(function (buf) {
          return { name: file.name, bytes: new Uint8Array(buf) };
        });
      });
    })).then(function (photos) {
      var mdBytes = new TextEncoder().encode(markdown);
      var zipFiles = [{ name: "hair-heart-happiness-journal.md", bytes: mdBytes }];
      photos.forEach(function (photo) {
        if (photo) zipFiles.push(photo);
      });
      return {
        markdown: markdown,
        mdName: "hair-heart-happiness-" + stamp + ".md",
        zipName: "hair-heart-happiness-" + stamp + ".zip",
        zipFiles: zipFiles,
        count: days.length
      };
    });
  }

  function concatBytes(parts) {
    var total = 0;
    parts.forEach(function (part) { total += part.length; });
    var out = new Uint8Array(total);
    var offset = 0;
    parts.forEach(function (part) {
      out.set(part, offset);
      offset += part.length;
    });
    return out;
  }

  function u16le(n) {
    return new Uint8Array([n & 255, (n >> 8) & 255]);
  }

  function u32le(n) {
    return new Uint8Array([n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255]);
  }

  function crc32(data) {
    if (!crc32.table) {
      var table = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        table[n] = c >>> 0;
      }
      crc32.table = table;
    }
    var crc = 0xffffffff;
    for (var i = 0; i < data.length; i++) {
      crc = crc32.table[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  /* ZIP STORE: method 0, so the bytes are copied in unchanged. */
  function buildZip(files) {
    var locals = [];
    var centrals = [];
    var offset = 0;
    files.forEach(function (file) {
      var name = new TextEncoder().encode(file.name);
      var crc = crc32(file.bytes);
      var local = concatBytes([
        u32le(0x04034b50),
        u16le(20),
        u16le(0),
        u16le(0),
        u16le(0),
        u16le(0),
        u32le(crc),
        u32le(file.bytes.length),
        u32le(file.bytes.length),
        u16le(name.length),
        u16le(0),
        name,
        file.bytes
      ]);
      var central = concatBytes([
        u32le(0x02014b50),
        u16le(20),
        u16le(20),
        u16le(0),
        u16le(0),
        u16le(0),
        u16le(0),
        u32le(crc),
        u32le(file.bytes.length),
        u32le(file.bytes.length),
        u16le(name.length),
        u16le(0),
        u16le(0),
        u16le(0),
        u16le(0),
        u32le(0),
        u32le(offset),
        name
      ]);
      offset += local.length;
      locals.push(local);
      centrals.push(central);
    });
    var centralBytes = concatBytes(centrals);
    /* End of the central directory. The zip ends with this record. */
    var endRecord = concatBytes([
      u32le(0x06054b50),
      u16le(0),
      u16le(0),
      u16le(files.length),
      u16le(files.length),
      u32le(centralBytes.length),
      u32le(offset),
      u16le(0)
    ]);
    return new Blob([concatBytes(locals.concat([centralBytes, endRecord]))], { type: "application/zip" });
  }

  function setAiStatus(text) {
    var el = document.getElementById("ai-status");
    if (el) el.textContent = text || "";
  }

  function sharePackage(pack) {
    var zipBlob = buildZip(pack.zipFiles);
    var zipFile = new File([zipBlob], pack.zipName, { type: "application/zip" });
    if (navigator.canShare && navigator.canShare({ files: [zipFile] })) {
      return navigator.share({ files: [zipFile], title: "Journal for AI" });
    }
    var mdFile = new File([pack.markdown], pack.mdName, { type: "text/markdown" });
    if (navigator.canShare && navigator.canShare({ files: [mdFile] })) {
      return navigator.share({ files: [mdFile], title: "Journal for AI" });
    }
    return navigator.share({ title: "Journal for AI", text: pack.markdown });
  }

  function bindAi() {
    var opener = document.getElementById("btn-ai");
    var aiDialog = document.getElementById("ai-dialog");
    if (!opener || !aiDialog) return;
    var share = document.getElementById("ai-share");
    if (share && navigator.share) share.hidden = false;

    opener.addEventListener("click", function () {
      setAiStatus("");
      aiDialog.showModal();
    });
    document.getElementById("ai-close").addEventListener("click", function () {
      aiDialog.close();
    });

    function run(action) {
      setAiStatus("Preparing…");
      buildAiPackage().then(function (pack) {
        if (action === "copy") {
          if (!navigator.clipboard || !navigator.clipboard.writeText) {
            setAiStatus("This browser blocked the clipboard. Download the Markdown file instead.");
            return;
          }
          /* A click can land while the window is in the background. */
          if (document.hasFocus && !document.hasFocus()) window.focus();
          return navigator.clipboard.writeText(pack.markdown).then(function () {
            setAiStatus(pack.count ? "Copied " + pack.count + " days" : "Copied. That range has no days.");
          }).catch(function () {
            setAiStatus("This browser blocked the clipboard. Download the Markdown file instead.");
          });
        }
        if (action === "md") {
          download(pack.mdName, pack.markdown, "text/markdown");
          setAiStatus(pack.count ? "Downloaded " + pack.count + " days" : "Downloaded. That range has no days.");
          return;
        }
        if (action === "zip") {
          downloadBlob(pack.zipName, buildZip(pack.zipFiles));
          setAiStatus("Downloaded a zip with the notes" + (pack.zipFiles.length > 1 ? " and photos" : ""));
          return;
        }
        if (action === "share") {
          return sharePackage(pack).then(function () {
            setAiStatus("Shared");
          });
        }
      }).catch(function (err) {
        if (err && err.name === "AbortError") {
          setAiStatus("");
          return;
        }
        setAiStatus(err && err.message ? err.message : "Could not prepare that export");
      });
    }

    document.getElementById("ai-copy").addEventListener("click", function () { run("copy"); });
    document.getElementById("ai-download").addEventListener("click", function () { run("md"); });
    document.getElementById("ai-zip").addEventListener("click", function () { run("zip"); });
    if (share) share.addEventListener("click", function () { run("share"); });
  }

  var today = todayISO();
  var initial = parseISO(today);
  viewYear = initial.getFullYear();
  viewMonth = initial.getMonth();
  bindEvents();
  bindCatalog();
  bindPhotos();
  bindAi();
  loadDate(today);
  watchSections();
})();
