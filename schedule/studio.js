const Studio = (() => {
  const E = escapeHtml,
    money = (n) =>
      "R" + Number(n).toLocaleString("en-ZA", { maximumFractionDigits: 2 });
  const today = () => new Date(Date.now() + 7200000).toISOString().slice(0, 10);
  const clock = () =>
    new Date(Date.now() + 7200000).toISOString().slice(11, 16);
  function shift(day, n) {
    const d = parseISODate(day);
    d.setDate(d.getDate() + n);
    return isoDate(d);
  }
  const stamp = (a) => a.day + "T" + a.start_time.slice(0, 5);
  const bookings = () => appointments.filter((a) => a.kind === "booking");
  const active = (a) => ["confirmed", "completed"].includes(a.status);
  const labels = {
    confirmed: "Confirmed",
    pending: "Pending",
    completed: "Completed",
    cancelled: "Cancelled",
    block: "Blocked",
    moved: "Rescheduled",
  };
  let records = new Map(),
    alerts = [],
    mode = "month",
    screen = "home",
    ready = false;
  const get = (key) => records.get(key) || {};
  const contact = (a) => "client-" + clientKey(a);
  function clear() {
    records.clear();
    alerts = [];
    ready = false;
    resetForm();
    document.querySelectorAll("dialog.studio").forEach((d) => d.close());
    $("studioHome").replaceChildren();
    $("inbox").replaceChildren();
  }
  async function load(gen) {
    const next = new Map();
    try {
      for (let i = 0; ; i += 500) {
        const { data, error } = await db
          .from("ash_studio")
          .select("key,value").or("key.eq.alerts,key.like.client-*,key.like.move-*")
          .order("key")
          .range(i, i + 499);
        if (error) throw error;
        data.forEach((r) => next.set(r.key, r.value));
        if (data.length < 500) break;
      }
      const { data, error } = await db
        .from("ash_alerts")
        .select("*").in("category",["visit","daily","fans","spin"])
        .order("created_at", { ascending: false })
        .limit(60);
      if (error) throw error;
      if (gen !== appointmentsLoadGeneration) return;
      records = next;
      alerts = data;
      ready = true;
    } catch {
      if (gen === appointmentsLoadGeneration) {
        ready = false;
        message(
          "Client flags unavailable. Reconnect before making changes.",
          true,
        );
      }
    }
  }
  async function save(key, value) {
    if (!ready) throw Error("Reconnect to load private records.");
    const table = db.from("ash_studio");
    const { error } = await (value
      ? table.upsert({ key, value })
      : table.delete().eq("key", key));
    if (error) throw Error("Save failed. Check your connection and try again.");
    if (value) records.set(key, value);
    else records.delete(key);
  }
  function btn(text, fn) {
    const b = actionButton(text, fn);
    b.classList.add("studioBtn");
    return b;
  }
  function row(...items) {
    const div = document.createElement("div");
    div.className = "tools";
    div.append(...items);
    return div;
  }
  function box(html) {
    const el = document.createElement("div");
    el.className = "studioBox";
    el.innerHTML = html;
    return el;
  }
  function modal(title, html, submit, label = "Save") {
    const d = document.createElement("dialog");
    d.className = "studio";
    document.body.append(d);
    d.innerHTML =
      "<form><h3>" +
      E(title) +
      "</h3>" +
      html +
      '<p role="alert"></p><div class="tools"><button type="button">Close</button>' +
      (submit ? '<button class="admin-primary">' + label + "</button>" : "") +
      "</div></form>";
    d.querySelector("button[type=button]").onclick = () => d.close();
    d.onclose = () => d.remove();
    d.firstChild.onsubmit = async (e) => {
      e.preventDefault();
      if (!submit) return;
      const b = e.submitter;
      if (b) b.disabled = true;
      d.querySelector("button[type=button]").disabled = true;
      d.oncancel = (event) => event.preventDefault();
      try {
        await submit(Object.fromEntries(new FormData(d.firstChild)));
        d.close();
        renderBookingsPanels();
        renderDayAppointments();
      } catch (err) {
        d.querySelector("[role=alert]").textContent = err.message;
        if (b) b.disabled = false;
        d.querySelector("button[type=button]").disabled = false;
        d.oncancel = null;
      }
    };
    d.showModal();
    return d;
  }
  function price(service) {
    return [...String(service).matchAll(/\bR\s*([0-9]+(?:\.\d+)?)/gi)].reduce(
      (v, m) => v + Number(m[1]),
      0,
    );
  }
  function status(a) {
    if (
      a.kind === "booking" &&
      ["pending", "confirmed"].includes(a.status) &&
      get("move-" + a.id).to === stamp(a)
    )
      return "moved";
    return a.kind === "manual_block" ? "block" : a.status;
  }
  function whatsapp(a, choice = 0) {
    const n = whatsappNumber(a.client_phone);
    if (!n) {
      alert("This client needs a valid WhatsApp number.");
      return;
    }
    const intro = "Hi " + (a.client_name || "there") + ", ",
      when = prettyDate(a.day) + " at " + a.start_time.slice(0, 5),
      what = (a.service || "your appointment") + " on " + when;
    const drafts = [
      ["Confirm", "your booking for " + what + " is confirmed."],
      ["Reminder", "a friendly reminder about " + what + "."],
      [
        "Location",
        "your booking for " +
          what +
          " is in Parkmore, Sandton. https://maps.google.com/?q=Parkmore,Sandton",
      ],
      [
        "Reschedule",
        "could we reschedule " +
          what +
          "? Please let me know what time suits you.",
      ],
      [
        "Cancel",
        "I’m sorry, I need to cancel " + what + ". Shall we find a new time?",
      ],
      [
        "Thank you",
        "thank you for visiting Massage by Ashleigh for " +
          what +
          ". I hope to see you again.",
      ],
      [
        "Running late",
        "I’m running a little late for " +
          what +
          ". Thank you for your patience.",
      ],
    ];
    const d = modal(
      "WhatsApp draft",
      "<label>Message<select>" +
        drafts
          .map(([t], i) => '<option value="' + i + '">' + t + "</option>")
          .join("") +
        '</select></label><textarea rows="6"></textarea><a class="admin-primary" target="_blank" rel="noopener noreferrer">Open WhatsApp</a><small>Sending a message leaves the schedule unchanged.</small>',
    );
    const select = d.querySelector("select"),
      area = d.querySelector("textarea");
    select.value = choice;
    area.oninput = () =>
      (d.querySelector("a").href =
        "https://wa.me/" + n + "?text=" + encodeURIComponent(area.value));
    select.onchange = () => {
      area.value = intro + drafts[select.value][1] + "\nAshleigh";
      area.oninput();
    };
    select.onchange();
  }
  function openEditor(a, moving) {
    const initial = a.start_time.slice(0, 5),
      end = a.end_time.slice(0, 5);
    const duration =
      Number(a.duration_minutes) || timeToMinutes(end) - timeToMinutes(initial);
    const old = {
      day: a.day,
      start: initial,
      duration,
      buffer: Number(a.buffer_minutes || 0),
    };
    const canMove = ["confirmed", "pending"].includes(a.status);
    const field = (title, key, value, limit, type = "text") =>
      "<label>" +
      title +
      '<input autocomplete="off" type="' +
      type +
      '" name="' +
      key +
      '" maxlength="' +
      limit +
      '" value="' +
      E(value || "") +
      '"></label>';
    const details =
      field("Client", "client_name", a.client_name, 120) +
      field("WhatsApp number", "client_phone", a.client_phone, 60, "tel") +
      field("Service", "service", a.service, 200) +
      '<label>Private notes<textarea name="client_notes" maxlength="2000">' +
      E(a.client_notes || "") +
      "</textarea></label>";
    const timing =
      '<label>Appointment date<input type="date" required name="day" value="' +
      E(a.day) +
      '"></label><div class="editPair"><label>Duration (min)<select name="duration">' +
      [...new Set([...(/^Sensual Massage with FH/i.test(a.service) ? [60] : [30, 60]), duration])]
        .map(
          (n) =>
            "<option " +
            (n === duration ? "selected" : "") +
            ">" +
            n +
            "</option>",
        )
        .join("") +
      '</select></label><label>Buffer (min)<select name="buffer">' +
      [...new Set([0, 15, 30, 45, 60, old.buffer])]
        .map(
          (n) =>
            "<option " +
            (n === old.buffer ? "selected" : "") +
            ">" +
            n +
            "</option>",
        )
        .join("") +
      '</select></label></div><label>Available start<select name="start" required></select></label><output></output>';
    const d = modal(
      moving ? "Reschedule booking" : "Edit booking",
      "<p>" +
        E(a.client_name || "Appointment") +
        " · " +
        E(prettyDate(a.day)) +
        " · " +
        initial +
        "–" +
        end +
        "</p>" +
        (moving ? timing : details) +
        "<small>" +
        (moving
          ? "Only this visit will change. The client will not be messaged automatically."
          : "Phone numbers link client history.") +
        "</small>",
      async (f) => {
        let patch = {};
        if (moving) {
          if (!canMove || !available().includes(f.start))
            throw Error("Choose an available start time.");
          if (blocked(a))
            return Promise.reject(
              Error("Check the client flag before moving this booking."),
            );
          const mins = timeToMinutes(f.start) + Number(f.duration);
          patch = {
            day: f.day,
            start_time: f.start,
            end_time: minutesToTime(mins),
            duration_minutes: +f.duration,
            buffer_minutes: +f.buffer,
            blocked_until_time: minutesToTime(mins + Number(f.buffer)),
          };
          if (
            f.day === old.day &&
            f.start === initial &&
            +f.duration === duration &&
            +f.buffer === old.buffer
          )
            throw Error("Choose a new date, time, duration or buffer.");
        } else {
          for (const k of [
            "client_name",
            "client_phone",
            "service",
            "client_notes",
          ])
            patch[k] = f[k].trim();
          if (!patch.service) throw Error("Enter a service name.");
          if (
            patch.client_phone !== a.client_phone &&
            patch.client_phone &&
            !whatsappNumber(patch.client_phone)
          )
            throw Error("Check the phone number.");
          if (
            canMove &&
            patch.client_phone !== a.client_phone &&
            blocked({ ...a, ...patch })
          )
            throw Error("Choose an unblocked client.");
        }
        let query = db
          .from("appointments")
          .update(patch)
          .eq("id", a.id)
          .eq("status", a.status);
        if (a.updated_at) query = query.eq("updated_at", a.updated_at);
        const { data, error } = await query.select("id").maybeSingle();
        if (error || !data)
          throw Error(
            error?.code === "23P01"
              ? "That time is taken. Choose another time."
              : "Could not save. Refresh the schedule and check for changes.",
          );
        const changed = { ...a, ...patch };
        appointments = appointments.map((x) => (x.id === a.id ? changed : x));
        let result = moving ? "Appointment updated." : "Booking details saved.";
        if (moving) {
          try {
            await save("move-" + a.id, { from: stamp(a), to: stamp(changed) });
          } catch {
            result += " Could not save the rescheduled label.";
          }
        }
        try {
          await Promise.all([
            loadPublicData(),
            loadAppointments(),
            loadHistory(),
          ]);
          if (moving && screen === "day") {
            adminSelectedDate = patch.day;
            adminViewDate = startOfMonth(parseISODate(patch.day));
            await loadAdminDraft();
            renderAdmin();
          }
          if (screen === "clients") selectedClient = clientKey(changed);
        } catch {
          result += " Refresh to see all changes.";
        }
        message(result);
        toast(result);
      },
      moving ? "Save new time" : "Save changes",
    );
    if (!moving) return;
    const form = d.firstChild,
      fields = form.elements;
    function available() {
      const key = fields.day.value,
        len = Number(fields.duration.value),
        buffer = Number(fields.buffer.value);
      if (!key || key < today() || getDayData(key).wholeDay) return [];
      return allSlotsForDay(key).filter((t) => {
        if (key === today() && t < clock()) return false;
        const start = timeToMinutes(t),
          finish = start + len,
          until = finish + buffer;
        if (finish > getDayCloseMinutes(key) || until > 1439) return false;
        const overlaps = (s, e) =>
          start < timeToMinutes(e) && until > timeToMinutes(s);
        return (
          !(getDayData(key).blockedSlots || []).some(
            (v) => timeToMinutes(v) >= start && timeToMinutes(v) < until,
          ) &&
          !getBlocks(key).some(
            (b) => b.id !== a.id && overlaps(b.startTime, b.endTime),
          ) &&
          !appointments.some(
            (b) =>
              b.id !== a.id &&
              b.day === key &&
              active(b) &&
              overlaps(b.start_time, b.blocked_until_time || b.end_time),
          )
        );
      });
    }
    function update() {
      const previous = fields.start.value || initial,
        slots = available();
      fields.start.replaceChildren(
        new Option(
          slots.length ? "Select a start" : "No openings on this date",
          "",
        ),
        ...slots.map((v) => new Option(v, v)),
      );
      fields.start.value = slots.includes(previous) ? previous : "";
      d.querySelector(".admin-primary").disabled = !slots.length;
      d.querySelector("output").textContent = fields.start.value
        ? "Ends at " +
          minutesToTime(
            timeToMinutes(fields.start.value) + Number(fields.duration.value),
          )
        : "Choose a date and time.";
    }
    fields.day.min = today();
    form.onchange = update;
    update();
  }
  function toast(text) {
    const el = document.createElement("div");
    el.className = "ashNotice";
    el.setAttribute("role", "status");
    el.textContent = text;
    document.querySelector(".ashNotice")?.remove();
    document.body.append(el);
    setTimeout(() => el.remove(), 4300);
  }
  function blockFromHome() {
    const d = modal(
      "Block time",
      '<label>Date<input type="date" name="day" required min="' +
        today() +
        '" value="' +
        today() +
        '"></label><label>Length<select name="blockMinutes"><option value="15">15 minutes</option><option value="30">30 minutes</option><option value="60">60 minutes</option><option value="0">Rest of day</option></select></label><label>Start<select required name="start"></select></label><output></output>',
      async (f) => {
        if (!slots().includes(f.start))
          throw Error("Choose an available start.");
        const start = timeToMinutes(f.start),
          finish = +f.blockMinutes
            ? start + Number(f.blockMinutes)
            : getDayCloseMinutes(f.day);
        const { error } = await db
          .from("appointments")
          .insert({
            day: f.day,
            start_time: f.start,
            end_time: minutesToTime(finish),
            blocked_until_time: minutesToTime(finish),
            duration_minutes: finish - start,
            buffer_minutes: 0,
            kind: "manual_block",
            status: "confirmed",
            service: "Manual block",
            client_name: "",
            client_phone: "",
            client_type: "",
            client_notes: "",
            public_note: "",
            source: "admin",
          });
        if (error)
          throw Error("That time could not be blocked. Refresh and try again.");
        toast(
          "Blocked " +
            prettyDate(f.day) +
            " · " +
            f.start +
            "–" +
            minutesToTime(finish),
        );
        await Promise.all([loadPublicData(), loadAppointments()]);
      },
      "Block time",
    );
    const fields = d.firstChild.elements;
    function slots() {
      const key = fields.day.value;
      if (!key || key < today()) return [];
      const length = +fields.blockMinutes.value,
        close = getDayCloseMinutes(key);
      return allSlotsForDay(key).filter((t) => {
        const start = timeToMinutes(t),
          end = length ? start + length : close;
        return (
          (key !== today() || t >= clock()) &&
          end > start &&
          end <= close &&
          !manualBookingConflicts(key, t, minutesToTime(end))
        );
      });
    }
    function update() {
      const ts = slots(),
        prev = fields.start.value;
      fields.start.replaceChildren(...ts.map((t) => new Option(t, t)));
      if (ts.includes(prev)) fields.start.value = prev;
      d.querySelector(".admin-primary").disabled = !ts.length;
      d.querySelector("output").textContent = ts.length
        ? "Ends at " +
          minutesToTime(
            +fields.blockMinutes.value
              ? timeToMinutes(fields.start.value) + Number(fields.blockMinutes.value)
              : getDayCloseMinutes(fields.day.value),
          )
        : "No openings. Try another date or a shorter block.";
    }
    d.firstChild.onchange = update;
    update();
  }

  function decorate(card, a) {
    card.dataset.state = status(a);
    if (a.kind !== "booking") return;
    const flag = get(contact(a)).flag;
    const info = document.createElement("small");
    info.className = "bill";
    info.textContent = ready
      ? [
          flag || "",
          status(a) === "moved" ? "Rescheduled" : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "Client flags unavailable";
    card.firstElementChild.append(info);
    card.append(
      row(
        btn("WhatsApp", () => whatsapp(a)),
        btn("Rebook", () => rebook(a)),
        btn("Edit", () => openEditor(a, false)),
        ...(["pending", "confirmed"].includes(a.status)
          ? [btn("Reschedule", () => openEditor(a, true))]
          : []),
      ),
    );
  }
  function profile(list, rows) {
    const done = rows.filter((a) => a.status === "completed"),
      last = done[0] || rows[0],
      k = contact(last),
      p = get(k);
    const counts = new Map();
    for (const a of done) {
      const service = a.service.split(" · ")[0];
      counts.set(service, (counts.get(service) || 0) + 1);
    }
    const most = [...counts].sort((a, b) => b[1] - a[1])[0];
    const el = box(
      "<strong>" +
        done.length +
        " visits</strong><p>Last visit · " +
        (done.length ? prettyDate(last.day) : "None completed") +
        "</p><p>" +
        E(p.flag || "") +
        " " +
        E(p.preference || last.service || "") +
        " · " +
        (p.duration || last.duration_minutes) +
        " min</p><p>" +
        E(p.notes || "") +
        "</p>",
    );
    if (most) {
      const desc = document.createElement("p");
      desc.textContent = "Most booked · " + most[0] + " (" + most[1] + ")";
      el.append(desc);
    }
    el.append(
      row(
        btn("Rebook last", () => rebook(last)),
        btn("Preferences & flags", () =>
          modal(
            "Private client profile",
            '<label>Flag<select name="flag">' +
              ["", "Favourite", "No-show", "Blocked"]
                .map(
                  (v) =>
                    '<option value="' +
                    v +
                    '" ' +
                    (p.flag === v ? "selected" : "") +
                    ">" +
                    (v || "None") +
                    "</option>",
                )
                .join("") +
              '</select></label><label>Preferred service<input name="preference" maxlength="170" value="' +
              E(p.preference || last.service || "") +
              '"></label><label>Minutes<select name="duration">' +
              [30, 60]
                .map(
                  (n) =>
                    "<option " +
                    (n == Number(p.duration || last.duration_minutes)
                      ? "selected"
                      : "") +
                    ">" +
                    n +
                    "</option>",
                )
                .join("") +
              '</select></label><label>Private notes<textarea maxlength="2000" name="notes">' +
              E(p.notes || "") +
              "</textarea></label>",
            (f) => save(k, f),
          ),
        ),
      ),
    );
    list.append(el);
  }
  function blocked(a) {
    if (
      appointmentsLoadState !== "ready" ||
      !ready ||
      get(contact(a)).flag === "Blocked"
    ) {
      alert(
        ready && appointmentsLoadState === "ready"
          ? "This client is blocked. Change the flag in Clients first."
          : "Client flags unavailable. Reconnect and try again.",
      );
      return true;
    }
    return false;
  }
  const menu = [
    ["Sensual Massage", 30, 1000],
    ["Sensual Massage", 60, 1300],
    ["Sensual Massage with FH", 60, 1400],
    ["FH", 30, 1200],
    ["FH", 60, 1500],
  ];
  const treatment = (i) =>
    menu[i][0] + " · " + menu[i][1] + " mins · R" + menu[i][2];
  function setupMenu() {
    const recent = bookings().slice(-100);
    const freq = (i) =>
      recent.filter(
        (a) =>
          a.service?.startsWith(menu[i][0] + " ·") &&
          a.duration_minutes === menu[i][1],
      ).length;
    const current = $("menu").value;
    $("menu").innerHTML =
      '<option value="">Custom service</option>' +
      menu
        .map((_, i) => i)
        .sort((a, b) => freq(b) - freq(a))
        .map((i) => '<option value="' + i + '">' + treatment(i) + "</option>")
        .join("");
    $("menu").value = current;
  }
  function dates(day) {
    if (!day) return [];
    const f = $("frequency").value,
      count = f ? Math.min(52, Number($("visits").value)) : 1;
    return Array.from({ length: count }, (_, i) => {
      if (f !== "month") return shift(day, i * Number(f));
      const d = parseISODate(day),
        n = d.getDate();
      d.setDate(1);
      d.setMonth(d.getMonth() + i + 1, 0);
      d.setDate(Math.min(n, d.getDate()));
      return isoDate(d);
    });
  }
  function preview() {
    const start = $("bookingStart").value,
      duration = +$("bookingDuration").value,
      priceNow = price($("bookingService").value);
    $("cost").textContent = [
      $("bookingDate").value ? prettyDate($("bookingDate").value) : "Choose a date",
      start ? start + " – " + minutesToTime(timeToMinutes(start) + duration) : "Choose a start time",
      start && +$("bookingBuffer").value ? "Reserved until " + minutesToTime(timeToMinutes(start) + duration + Number($("bookingBuffer").value)) : "",
      priceNow ? money(priceNow) : "",
      $("frequency").value ? $("visits").value + " visits" : "",
    ]
      .filter(Boolean)
      .join("  ·  ");
    $("series").textContent = $("frequency").value
      ? dates($("bookingDate").value).join("  ·  ")
      : "";
  }
  function applyMenu() {
    const i = $("menu").value,
      item = menu[i];
    $("bookingDuration").querySelector('[value="30"]').disabled = item?.[0] === "Sensual Massage with FH";
    $("extras").hidden = !item;
    $("coveredLabel").hidden = item?.[0] !== "Sensual Massage";
    if (!item) $("gfe").checked = false;
    if (item?.[0] !== "Sensual Massage") $("covered").checked = false;
    $("customService").hidden = !!item;
    $("bookingService").readOnly = !!item;
    if (item) {
      $("bookingDuration").value = item[1];
      $("bookingService").value =
        treatment(i) +
        ($("gfe").checked ? " + GFE R300" : "") +
        ($("covered").checked ? " + Covered R100" : "");
    }
    renderManualBookingOptions();
    preview();
  }
  function pick(service, duration) {
    if (![30, 60].includes(Number(duration)) ||
        (Number(duration) !== 60 && /^Sensual Massage with FH/i.test(service))) {
      $("menu").value = $("bookingService").value = $("bookingStart").value = "";
      $("bookingDuration").value = "";
      applyMenu();
      $("matchInfo").textContent = "Previous duration unavailable. Choose a new treatment and duration.";
      return;
    }
    const i = menu.findIndex(
      ([name, mins]) =>
        duration == mins &&
        (service === name || service.startsWith(name + " ·")),
    );
    $("menu").value = i < 0 ? "" : String(i);
    $("bookingService").value = service;
    $("bookingDuration").value = duration;
    $("gfe").checked = service.includes("+ GFE");
    $("covered").checked = service.includes("+ Covered");
    applyMenu();
  }
  function match(a) {
    const p = get(contact(a));
    $("matchInfo").textContent =
      (p.flag ? p.flag + " · " : "") +
      "Usual treatment · " +
      (p.preference || a.service || "Appointment");
    if (!$("bookingService").value)
      pick(p.preference || a.service || "", p.duration || a.duration_minutes);
  }
  function rebook(a) {
    if (blocked(a)) return;
    resetForm();
    $("bookingNotes").value = "";
    $("bookingStart").value = "";
    nameField.value = a.client_name || "";
    filledPhone = phoneField.value = a.client_phone || "";
    $("bookingBuffer").value = String(a.buffer_minutes || 0);
    if (adminSelectedDate < today()) adminSelectedDate = today();
    adminViewDate = startOfMonth(parseISODate(adminSelectedDate));
    loadAdminDraft();
    renderAdmin();
    activateAdminTab("manual-booking");
    pick(a.service || "", a.duration_minutes || 30);
    match(a);
    manualBookingMessage(
      "Choose a date and start time to confirm the new visit.",
    );
  }
  function resetForm() {
    $("bookingExtra").open = false;
    $("visits").min = 1;
    $("frequency").value = "";
    $("visits").value = 1;
    $("visits").disabled = true;
    $("matchInfo").textContent = "";
    $("menu").value = "";
    $("bookingService").value = "";
    $("gfe").checked = $("covered").checked = false;
    applyMenu();
  }
  function batch(a) {
    if (a.service.length > 200) {
      manualBookingMessage("Shorten the service name.", true);
      return null;
    }
    if (blocked(a)) return null;
    const days = dates(a.day);
    if (!days.length) return null;
    const bad = days.find(
      (d) =>
        !manualBookingStarts(d, a.duration_minutes, a.buffer_minutes).includes(
          a.start_time,
        ),
    );
    if (bad) {
      manualBookingMessage(
        "Unavailable on " +
          prettyDate(bad) +
          ". No visits saved. Change the time or repeat count.",
        true,
      );
      return null;
    }
    if (
      days.length > 1 &&
      !confirm(
        "Reserve all " +
          days.length +
          " visits at " +
          a.start_time +
          " through " +
          days.at(-1) +
          "?",
      )
    )
      return null;
    return days.map((day) => ({ ...a, day }));
  }
  $("frequency").onchange = () => {
    $("visits").disabled = !$("frequency").value;
    $("visits").min = $("frequency").value ? 2 : 1;
    $("visits").value = $("frequency").value ? 4 : 1;
    preview();
  };
  $("menu").onchange = () => {
    if (!$("menu").value) $("bookingService").value = "";
    applyMenu();
  };
  $("gfe").onchange = $("covered").onchange = applyMenu;
  $("bookingDuration").addEventListener("change", () => {
    const m = menu[$("menu").value];
    if (!m) return;
    const i = menu.findIndex(
      (x) => x[0] === m[0] && x[1] == $("bookingDuration").value,
    );
    $("menu").value = i < 0 ? "" : String(i);
    if (i < 0) $("bookingService").value = "";
    applyMenu();
  });
  $("bookingStart").addEventListener("optionsupdated", preview);
  $("manualBookingForm").addEventListener("input", preview);
  $("manualBookingForm").addEventListener("change", preview);
  nameField.addEventListener("input", () => {
    $("matchInfo").textContent = "";
  });
  function go(day, tab = "day", start = "") {
    adminSelectedDate = day;
    adminViewDate = startOfMonth(parseISODate(day));
    loadAdminDraft();
    renderAdmin();
    activateAdminTab(tab);
    if (start) {
      $("bookingDuration").value = 30;
      $("bookingBuffer").value = 0;
      $("bookingDuration").dispatchEvent(new Event("change"));
      renderManualBookingOptions();
      $("bookingStart").value = start;
      preview();
    }
  }
  function home() {
    const day = today(),
      now = day + "T" + clock(),
      rows = bookings(),
      list = rows.filter((a) => a.day === day && active(a)),
      pending = rows.filter((a) => a.status === "pending");
    const next = rows
      .filter((a) => a.status === "confirmed" && stamp(a) >= now)
      .sort((a, b) => stamp(a).localeCompare(stamp(b)))[0];
    const mins = next
      ? Math.round(
          (Date.parse(stamp(next) + "Z") - Date.parse(now + "Z")) / 60000,
        )
      : 0;
    const head = box(
      "<small>" +
        E(prettyDate(day)) +
        "</small><h3>" +
        (next
          ? E(next.client_name || "Next appointment") +
            " · " +
            next.start_time.slice(0, 5)
          : "No upcoming bookings") +
        "</h3><p>" +
        (next
          ? E(next.service) +
            " · " +
            (mins < 1440
              ? "In " + Math.floor(mins / 60) + "h " + (mins % 60) + "m"
              : prettyDate(next.day))
          : "Add a booking or check your calendar.") +
        "</p>",
    );
    head.classList.add("forest");
    if (next)
      head.append(
        row(
          btn("Running late", () => whatsapp(next, 6)),
          btn("View day", () => go(next.day)),
        ),
      );
    const host = $("studioHome");
    host.replaceChildren(head);
    if (appointmentsLoadState !== "ready") {
      host.replaceChildren(
        box(
          "<strong>Schedule unavailable. Reopen the dashboard to retry.</strong>",
        ),
      );
      return;
    }
    if (!ready)
      host.prepend(
        box(
          "<strong>Client flags unavailable. Reconnect to try again.</strong>",
        ),
      );
    const stats = row(
      btn(list.length + " today", () => go(day)),
      btn(pending.length + " pending", () => {
        $("bookingStatusFilter").value = "pending";
        $("bookingSearch").value = "";
        activateAdminTab("bookings");
      }),
      btn("Booking totals", () => activateAdminTab("totals")),
    );
    stats.classList.add("metrics");
    host.append(
      row(
        btn("+ Add booking", () => go(today(), "manual-booking")),
        btn("Block time", blockFromHome),
      ),
      stats,
    );
    const free = manualBookingStarts(day, 30, 0).filter((t) => t > clock());
    const panel = box("<strong>Available today · 30 min</strong>");
    if (free.length)
      panel.append(
        row(...free.map((t) => btn(t, () => go(day, "manual-booking", t)))),
      );
    else panel.append(document.createTextNode(" · No openings"));
    const openings = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = "Free times today · 30 min (" + free.length + ")";
    openings.className = "openings";
    if (free.length) openings.append(summary, panel.lastElementChild);
    host.append(
      ...(free.length ? [openings] : [panel]),
      row(
        btn("All bookings", () => {
          $("bookingSearch").value = "";
          $("bookingStatusFilter").value = "all";
          activateAdminTab("bookings");
        }),
      ),
    );
    if (pending.length) {
      host.append(
        box("<strong>Requests to review</strong>"),
        ...pending.slice(0, 3).map((a) => appointmentCard(a)),
      );
    }
    host.append(
      box("<strong>Today’s schedule</strong>"),
      ...appointments
        .filter((a) => a.day === day && active(a))
        .map((a) => appointmentCard(a)),
    );
  }
  function calendar() {
    const day = adminSelectedDate;
    if (!day) return;
    $("monthPane").hidden = mode !== "month";
    $("agenda").replaceChildren();
    qsa("#views button").forEach((b) =>
      b.classList.toggle("chosen", b.dataset.mode === mode),
    );
    for (const el of qsa("#adminCalendarGrid [data-date]")) {
      el.querySelector(".dots")?.remove();
      const dots = document.createElement("span");
      dots.className = "dots";
      const statuses = new Set(
        appointments.filter((a) => a.day === el.dataset.date).map(status),
      );
      if (
        getDayData(el.dataset.date).wholeDay ||
        getDayData(el.dataset.date).blockedSlots?.length
      )
        statuses.add("block");
      for (const s of statuses) {
        const dot = document.createElement("i");
        dot.dataset.state = s;
        dot.title = labels[s];
        dots.append(dot);
      }
      el.append(dots);
    }
    if (mode !== "month") {
      const n = mode === "week" ? 7 : 1,
        start =
          n === 7 ? shift(day, -((parseISODate(day).getDay() + 6) % 7)) : day;
      $("agenda").append(
        row(
          btn("‹", () => go(shift(day, -n))),
          btn("Today", () => go(today())),
          btn("›", () => go(shift(day, n))),
        ),
      );
      for (let i = 0; i < n; i++) {
        const d = shift(start, i),
          b = btn(prettyDate(d), () => go(d));
        b.classList.toggle("chosen", day === d);
        $("agenda").append(b);
        for (const a of appointments.filter((a) => a.day === d)) {
          const item = btn(
            a.start_time.slice(0, 5) +
              " · " +
              (a.client_name || a.service) +
              " · " +
              labels[status(a)],
            () => {
              go(d);
              $("dayAppointments").scrollIntoView({ block: "center" });
            },
          );
          item.dataset.state = status(a);
          $("agenda").append(item);
        }
      }
    }
    const rows = appointments.filter(
      (a) => a.day === day && a.status === "cancelled",
    );
    $("quick").replaceChildren(
      row(
        ...[15, 30, 60, 0].map((n) =>
          btn(n ? n + " min" : "Rest of day", () => quickBlock(n)),
        ),
      ),
    );
    $("quick").prepend("Quick block from ");
    const sel = $("manualBlockStart").cloneNode(true);
    sel.id = "quickFrom";
    const t = Array.from(sel.options).find(
      (o) => o.value && (day !== today() || o.value >= clock()),
    );
    sel.value = t?.value || "";
    $("quick").insertBefore(sel, $("quick").children[0]);
    if (rows.length) {
      const details = document.createElement("details");
      details.innerHTML = "<summary>Cancelled (" + rows.length + ")</summary>";
      details.append(...rows.map((a) => appointmentCard(a)));
      $("quick").append(details);
    }
  }
  function quickBlock(n) {
    const t = $("quickFrom").value;
    if (!t) return alert("Choose an available start.");
    const end = n
      ? timeToMinutes(t) + n
      : getDayCloseMinutes(adminSelectedDate);
    if (
      end > getDayCloseMinutes(adminSelectedDate) ||
      end <= timeToMinutes(t) ||
      manualBookingConflicts(adminSelectedDate, t, minutesToTime(end))
    )
      return alert(
        "This range is unavailable. Choose a shorter block or another start.",
      );
    if (
      !confirm(
        "Block " +
          t +
          " – " +
          minutesToTime(end) +
          " on " +
          prettyDate(adminSelectedDate) +
          "?",
      )
    )
      return;
    $("manualBlockStart").value = t;
    $("manualBlockEnd").value = minutesToTime(end);
    $("manualBlockNote").value = "";
    $("addManualBlockBtn").click();
  }
  $("legend").innerHTML = Object.entries(labels)
    .map(([s, l]) => '<span><i data-state="' + s + '"></i>' + l + "</span>")
    .join("");
  qsa("#views button").forEach(
    (b) =>
      (b.onclick = () => {
        mode = b.dataset.mode;
        calendar();
      }),
  );
  window.StudioAlerts=async()=>{
    const gen=appointmentsLoadGeneration;
    const {data,error}=await db.from('ash_alerts').select('event,category,body,created_at').in('category',['visit','daily','fans','spin']).order('created_at',{ascending:false}).limit(60);
    if(!error&&gen===appointmentsLoadGeneration&&!$('adminModal').classList.contains('hidden')){alerts=data;inbox();}
  };
  function inbox() {
    const items = alerts
      .map((a) => [a.created_at, a.body])
      .concat(
        bookings()
          .filter((a) => a.source === "website" && a.created_at)
          .map((a) => [
            a.created_at,
            "Website request · " +
              a.day +
              " " +
              a.start_time.slice(0, 5) +
              " · " +
              a.status,
          ]),
      );
    const list = box("<strong>Notification centre</strong>");
    for (const [date, text] of items
      .sort((a, b) => Date.parse(b[0]) - Date.parse(a[0]))
      .slice(0, 40)) {
      const p = document.createElement("p");
      p.textContent =
        new Date(date).toLocaleString("en-ZA", {
          timeZone: "Africa/Johannesburg",
          dateStyle: "short",
          timeStyle: "short",
        }) +
        " · " +
        text;
      list.append(p);
    }
    $("inbox").replaceChildren(list);
  }
  function preferences() {
    const el = $("alertPrefs"),
      prefs = get("alerts");
    el.innerHTML =
      '<h3>Schedule reminders</h3><p>South African time · All registered push devices</p><label>Before a confirmed appointment<select id="lead"><option value="0">Off</option><option value="30">30 minutes</option><option value="60">60 minutes</option></select></label><label><input id="daily" type="checkbox"> 07:00 daily summary</label><small>Custom sounds play while the app is open. Your phone controls background sounds.</small>';
    $("lead").value = prefs.lead || "0";
    $("daily").checked = !!prefs.daily;
    for (const [k, label] of Object.entries({
      visit: "Appointment",
      daily: "Summary",
    })) {
      const s = document.createElement("select");
      s.id = k + "Sound";
      for (const t of ["bubbles", "bells", "crystal", "marimba", "trumpet"])
        s.add(new Option(t, t));
      s.value =
        prefs[k + "Sound"] ||
        { daily: "bells", visit: "marimba" }[k];
      s.onchange = () =>
        new Audio("tones/" + s.value + ".wav").play().catch(() => {});
      el.append(label + " tone", s);
    }
    el.append(
      btn("Save reminders", async () => {
        try {
          const v = {
            lead: $("lead").value,
            daily: $("daily").checked,
          };
          for (const k of ["visitSound", "dailySound"])
            v[k] = $(k).value;
          await save("alerts", v);
          alert(
            "Saved. Enable Background Push on each phone to receive reminders.",
          );
        } catch (e) {
          alert(e.message);
        }
      }),
    );
    inbox();
  }
  navigator.serviceWorker?.addEventListener("message", async (e) => {
    if (
      e.data?.type !== "ASH_ALERT" ||
      $("adminModal").classList.contains("hidden")
    )
      return;
    const tone = get("alerts")[e.data.category + "Sound"];
    if (
      bookingAlertSoundEnabled &&
      validBookingAlertTone(tone) &&
      document.visibilityState === "visible"
    )
      new Audio("tones/" + tone + ".wav").play().catch(() => {});
    await load(appointmentsLoadGeneration);
    inbox();
  });
  function undo(label) {
    return new Promise((resolve) => {
      const d = modal(
        "Delete " + label + "?",
        "<p>Deletion will finish in <b>8</b> seconds.</p>",
      );
      const b = d.querySelector("button");
      b.textContent = "Undo deletion";
      let n = 8,
        remove = false;
      const timer = setInterval(() => {
        n--;
        d.querySelector("b").textContent = n;
        if (!n) {
          remove = true;
          d.close();
        }
      }, 1000);
      d.onclose = () => {
        clearInterval(timer);
        d.remove();
        resolve(remove);
      };
    });
  }
  function tab(name) {
    screen = name;
    if (name === "manual-booking") {
      setupMenu();
      preview();
    }
    if (name === "notifications") {preferences();window.StudioAlerts();}
    if (name === "home") home();
    if (name === "day" || name === "manual-booking") calendar();
  }
  function refresh() {
    if (screen === "home") home();
    if (screen === "notifications") inbox();
    if (adminDraft) calendar();
    preview();
  }
  $("privacy").onclick = () => {
    dismissBookingAlert();
    const d = modal(
      "Privacy mode",
      "<p>Your schedule and client details are hidden.</p>",
    );
    d.classList.add("shield");
    d.querySelector("button").textContent = "Show schedule";
  };
  setInterval(() => {
    if (
      screen === "home" &&
      !$("adminModal").classList.contains("hidden") &&
      !document.querySelector("dialog[open]")
    )
      home();
  }, 30000);
  setupMenu();
  $("extras").hidden = true;
  return {
    load,
    clear,
    tab,
    refresh,
    calendar,
    decorate,
    profile,
    batch,
    match,
    resetForm,
    undo,
    blocked,
  };
})();
init();
