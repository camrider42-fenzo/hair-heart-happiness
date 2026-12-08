/* ============================================================
   The Hair, Heart, & Happiness Journal — on-device entries
   cspell:ignore Voss voss Casey noopener noreferrer

   There are no accounts. Each calendar day is one record in
   localStorage under STORAGE_KEY. The day-of-week circles and
   the day 1–7 picker are fields inside that record (a wash week
   is not the same thing as the calendar date).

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
    if (!entries && !products && !combos) throw new Error("This file is not a journal backup.");
    var clean = {};
    Object.keys(entries || {}).forEach(function (key) {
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
    return { entries: clean, products: products, combos: combos };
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
      /* Adding a product is not an answer on the day. */
      if (event.target.closest && event.target.closest(".mine-add")) return;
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
        version: 2,
        exportedAt: new Date().toISOString(),
        entries: store.entries,
        products: store.products,
        combos: store.combos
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
        var incomingDates = Object.keys(incoming.entries);
        var productCount = incoming.products ? incoming.products.length : 0;
        var comboCount = incoming.combos ? incoming.combos.length : 0;
        if (!incomingDates.length && !productCount && !comboCount) {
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
        var message = "Import " + bits.join(", ") + " onto this device?";
        if (overlaps) {
          message += " " + overlaps + " of the days will replace days already saved here.";
        }
        askConfirm(message, "Import").then(function (ok) {
          if (!ok) return;
          incomingDates.forEach(function (iso) {
            store.entries[iso] = incoming.entries[iso];
          });
          if (incoming.products) mergeById(store.products, incoming.products);
          if (incoming.combos) mergeById(store.combos, incoming.combos);
          saveStore(store);
          loadDate(currentISO(), { keepMonth: true });
          setStatus("Imported " + bits.join(", "));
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
  bindCatalog();
  loadDate(today);
  watchSections();
})();
