import {
  SLOT_LABELS,
  addToNextSlot,
  applyCatalogRefresh,
  attachedArtCount,
  buildShareLink,
  buildSmsUrl,
  catalogLabel,
  detectSmsPlatform,
  fetchFirestoreDocument,
  emptySlots,
  formatLongDate,
  formatMessage,
  isSunday,
  normalizePhone,
  readRecipient,
  removeSlot,
  moveSlot,
  imageExtension,
  randomStorageId,
  searchSongs,
  sendControls,
  setSlot,
  storageObjectName,
  sundayOnOrAfter,
  uploadSongPhoto,
  upcomingSunday,
} from "./picker.mjs";

const RECIPIENT_KEY = "pbc-song-picker-recipient";

const els = {
  linkBanner: document.querySelector("#link-banner"),
  date: document.querySelector("#service-date"),
  dateHint: document.querySelector("#date-hint"),
  useSunday: document.querySelector("#use-sunday"),
  search: document.querySelector("#search"),
  catalogNote: document.querySelector("#catalog-note"),
  resultCount: document.querySelector("#result-count"),
  results: document.querySelector("#results"),
  resultsEmpty: document.querySelector("#results-empty"),
  emptyText: document.querySelector("#empty-text"),
  emptyRequest: document.querySelector("#empty-request"),
  openRequest: document.querySelector("#open-request"),
  requestForm: document.querySelector("#request-form"),
  dropzone: document.querySelector("#dropzone"),
  pasteImage: document.querySelector("#paste-image"),
  artFile: document.querySelector("#art-file"),
  draftPreview: document.querySelector("#draft-preview"),
  draftHint: document.querySelector("#draft-hint"),
  reqTitle: document.querySelector("#req-title"),
  reqArtist: document.querySelector("#req-artist"),
  reqNote: document.querySelector("#req-note"),
  reqSlot: document.querySelector("#req-slot"),
  addRequestButton: document.querySelector("#add-request"),
  cancelRequest: document.querySelector("#cancel-request"),
  slotCount: document.querySelector("#slot-count"),
  slots: document.querySelector("#slots"),
  recipientPanel: document.querySelector("#recipient-panel"),
  recipientSummary: document.querySelector("#recipient-summary"),
  recipient: document.querySelector("#recipient"),
  copyLink: document.querySelector("#copy-link"),
  shareLinkFallback: document.querySelector("#share-link-fallback"),
  preview: document.querySelector("#preview"),
  sendHint: document.querySelector("#send-hint"),
  status: document.querySelector("#status"),
  shareBtn: document.querySelector("#share-btn"),
  smsLink: document.querySelector("#sms-link"),
  copyText: document.querySelector("#copy-text"),
  shareNote: document.querySelector("#share-note"),
  artActions: document.querySelector("#art-actions"),
};

const state = {
  songs: [],
  query: "",
  slots: emptySlots(),
  date: "",
  recipient: "",
  requestOpen: false,
  draftImage: null,
  canShareFiles: false,
  recipientEdited: false,
  catalogSource: "builtin",
};

const FIRESTORE_CATALOG_URL =
  "https://firestore.googleapis.com/v1/projects/plainview-baptist-church-bfe21/databases/(default)/documents/churchSongs/catalog?key=AIzaSyCwBzRF81XenglC8FGwux_m-z1vkqAeyN0";
const FIRESTORE_TIMEOUT_MS = 6000;

init();

function init() {
  state.date = upcomingSunday(new Date());
  els.date.value = state.date;
  state.canShareFiles = detectCanShareFiles();
  loadRecipient();
  bind();
  renderDateHint();
  renderSlots();
  renderPreview();
  updateActions();
  state.songs = readEmbeddedCatalog();
  state.catalogSource = "builtin";
  renderResults();
  refreshBuiltinFromJson();
  refreshFromFirestore();
}

function readEmbeddedCatalog() {
  try {
    const fallback = JSON.parse(document.querySelector("#songs-fallback").textContent);
    return normalizeCatalog(fallback);
  } catch {
    return [];
  }
}

async function refreshBuiltinFromJson() {
  try {
    const response = await fetch(new URL("../songs.json", import.meta.url));
    if (!response.ok) return;
    const songs = normalizeCatalog(await response.json());
    if (!songs.length || state.catalogSource === "live") return;
    state.songs = songs;
    state.catalogSource = "builtin";
    renderResults();
  } catch {
    /* The embedded list is already on screen. */
  }
}

async function refreshFromFirestore() {
  const incoming = await fetchFirestoreDocument(FIRESTORE_CATALOG_URL, { timeoutMs: FIRESTORE_TIMEOUT_MS });
  const next = applyCatalogRefresh({
    slots: state.slots,
    songs: state.songs,
    source: state.catalogSource,
    incoming,
  });
  if (next.songs === state.songs && next.source === state.catalogSource) return;
  state.slots = next.slots;
  state.songs = next.songs;
  state.catalogSource = next.source;
  renderResults();
}

function normalizeCatalog(data) {
  return data
    .filter((song) => song && song.title && song.artist && song.ccli)
    .map((song) => ({
      title: String(song.title),
      artist: String(song.artist),
      ccli: String(song.ccli),
      filename: String(song.filename ?? ""),
    }));
}

function bind() {
  els.date.addEventListener("change", () => {
    state.date = els.date.value;
    renderDateHint();
    renderPreview();
    updateActions();
  });

  els.useSunday.addEventListener("click", () => {
    state.date = sundayOnOrAfter(state.date);
    els.date.value = state.date;
    renderDateHint();
    renderPreview();
    updateActions();
  });

  els.search.addEventListener("input", () => {
    state.query = els.search.value;
    renderResults();
  });

  els.results.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-ccli]");
    if (!button) return;
    const song = state.songs.find((item) => item.ccli === button.dataset.ccli && item.title === button.dataset.title);
    if (song) addLibrarySong(song);
  });

  els.emptyRequest.addEventListener("click", () => openRequest({ prefill: true }));
  els.openRequest.addEventListener("click", () => openRequest({ prefill: false }));
  els.cancelRequest.addEventListener("click", closeRequest);
  els.requestForm.addEventListener("submit", (event) => {
    event.preventDefault();
    addRequest();
  });

  els.pasteImage.addEventListener("click", pasteFromClipboard);
  els.artFile.addEventListener("change", () => {
    const file = els.artFile.files?.[0];
    if (file) setDraftImage(file);
  });

  els.dropzone.addEventListener("dragenter", (event) => {
    event.preventDefault();
    els.dropzone.classList.add("is-drag");
  });
  els.dropzone.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  });
  els.dropzone.addEventListener("dragleave", (event) => {
    if (!els.dropzone.contains(event.relatedTarget)) els.dropzone.classList.remove("is-drag");
  });
  els.dropzone.addEventListener("drop", (event) => {
    event.preventDefault();
    els.dropzone.classList.remove("is-drag");
    const file = [...(event.dataTransfer?.files ?? [])].find(isImageFile);
    if (!file) {
      setStatus("Drop an image of the album art.");
      return;
    }
    setDraftImage(file);
  });

  document.addEventListener("paste", (event) => {
    const imageItem = [...(event.clipboardData?.items ?? [])].find((item) => item.type.startsWith("image/"));
    if (!imageItem) return;
    const file = imageItem.getAsFile();
    if (!file) return;
    event.preventDefault();
    if (!state.requestOpen) openRequest({ prefill: false });
    setDraftImage(file);
  });

  els.slots.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (!button) return;
    const index = Number(button.dataset.index);
    if (button.dataset.action === "remove") removeAt(index);
    if (button.dataset.action === "up") moveAt(index, -1);
    if (button.dataset.action === "down") moveAt(index, 1);
    if (button.dataset.action === "retry-upload") retryPhotoUpload(index);
  });

  els.slots.addEventListener("change", (event) => {
    const input = event.target.closest("input[data-action='upload']");
    const file = input?.files?.[0];
    if (!input || !file) return;
    placePhoto(Number(input.dataset.index), file);
  });

  els.slots.addEventListener("input", (event) => {
    const field = event.target.closest("[data-slot-field]");
    if (!field) return;
    const song = state.slots[Number(field.dataset.index)];
    if (song?.kind !== "request") return;
    song[field.dataset.slotField] = field.value;
    renderPreview();
    updateActions();
  });

  els.reqSlot.addEventListener("change", updateRequestButtonLabel);

  els.recipient.addEventListener("input", () => {
    state.recipientEdited = true;
    state.recipient = normalizePhone(els.recipient.value);
    saveRecipient(els.recipient.value.trim());
    renderRecipientSummary();
    updateActions();
  });

  els.recipient.addEventListener("blur", () => {
    const normalized = normalizePhone(els.recipient.value);
    state.recipient = normalized;
    if (normalized) els.recipient.value = normalized;
    saveRecipient(normalized);
    renderRecipientSummary();
    updateActions();
  });

  window.addEventListener("hashchange", () => {
    state.recipientEdited = false;
    applySharedRecipient({ announce: true });
  });

  window.addEventListener("pageshow", () => {
    if (!state.recipientEdited) applySharedRecipient();
    updateActions();
  });

  els.copyLink.addEventListener("click", copyShareLink);

  els.smsLink.addEventListener("click", (event) => {
    if (!currentMessage() || els.smsLink.getAttribute("aria-disabled") === "true") event.preventDefault();
  });

  els.shareBtn.addEventListener("click", shareSelection);
  els.copyText.addEventListener("click", copyMessage);
  els.artActions.addEventListener("click", (event) => {
    const button = event.target.closest("button[data-art-action]");
    if (!button) return;
    const index = Number(button.dataset.index);
    const song = state.slots[index];
    if (!song?.image) return;
    if (button.dataset.artAction === "copy") copyImage(song.image, index);
    if (button.dataset.artAction === "save") saveImage(song.image, index);
  });
}

function loadRecipient() {
  if (applySharedRecipient({ announce: true })) return;
  let stored = "";
  try {
    stored = localStorage.getItem(RECIPIENT_KEY) ?? "";
  } catch {
    stored = "";
  }
  applyRecipient(normalizePhone(stored), { open: false });
}

function applySharedRecipient({ announce = false } = {}) {
  const fromUrl = readRecipient({ search: window.location.search, hash: window.location.hash });
  if (!fromUrl) return false;
  applyRecipient(fromUrl, { open: false });
  const last4 = fromUrl.replace(/\D/g, "").slice(-4);
  els.linkBanner.hidden = false;
  els.linkBanner.textContent = `Texts from this page go to the number ending in ${last4}.`;
  if (announce) setStatus(`This link will text the number ending in ${last4}.`);
  return true;
}

function applyRecipient(phone, { open = true } = {}) {
  state.recipient = phone;
  els.recipient.value = phone;
  if (phone) saveRecipient(phone);
  renderRecipientSummary();
  if (open && phone) els.recipientPanel.open = true;
  updateActions();
}

function saveRecipient(value) {
  try {
    localStorage.setItem(RECIPIENT_KEY, value);
  } catch {
    /* Private mode can block storage. The field still works for this visit. */
  }
}

function renderRecipientSummary() {
  const digits = state.recipient.replace(/\D/g, "");
  els.recipientSummary.textContent = digits ? `Ending in ${digits.slice(-4)}` : "Choose in Messages";
}

function renderDateHint() {
  const long = formatLongDate(state.date);
  const sunday = isSunday(state.date);
  els.dateHint.textContent = long || "Choose a service date.";
  els.useSunday.hidden = sunday || !state.date;
  if (!sunday && state.date) {
    els.useSunday.textContent = `Use ${formatLongDate(sundayOnOrAfter(state.date))}`;
  }
}

function renderResults() {
  const query = state.query.trim();
  const matches = searchSongs(state.songs, query);
  els.catalogNote.textContent = catalogLabel(state.songs.length, state.catalogSource);
  els.catalogNote.classList.toggle("is-live", state.catalogSource === "live");
  if (!state.songs.length) els.resultCount.textContent = "";
  else if (query) els.resultCount.textContent = `${matches.length} match${matches.length === 1 ? "" : "es"}`;
  else els.resultCount.textContent = "Showing the full catalog. Tap a song to fill the next open slot.";

  els.results.replaceChildren();
  const full = nextOpenIndex() === -1;
  for (const song of matches) {
    const inSet = isInSet(song);
    const item = document.createElement("li");
    const button = document.createElement("button");
    button.type = "button";
    button.className = `result${inSet ? " is-in-set" : ""}`;
    button.dataset.ccli = song.ccli;
    button.dataset.title = song.title;
    button.setAttribute("aria-label", inSet ? `${song.title} is already in the set` : `Add ${song.title} by ${song.artist}`);

    const title = document.createElement("span");
    title.className = "title";
    title.textContent = song.title;
    const artist = document.createElement("span");
    artist.className = "artist";
    artist.textContent = song.artist;
    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = inSet ? "In set" : `CCLI ${song.ccli}`;

    button.append(title, artist, meta);
    if (full && !inSet) button.title = "All 4 songs are filled. Remove one to add another.";
    item.append(button);
    els.results.append(item);
  }

  const showEmpty = Boolean(query) && matches.length === 0;
  els.resultsEmpty.hidden = !showEmpty;
  els.results.hidden = matches.length === 0;
  els.emptyText.textContent = `No songs match “${query}”.`;
  els.openRequest.hidden = showEmpty || state.requestOpen;
}

function renderSlots(flashIndex = -1) {
  const filled = state.slots.filter(Boolean).length;
  els.slotCount.textContent = `${filled} of 4`;
  els.slots.replaceChildren();

  state.slots.forEach((song, index) => {
    const card = document.createElement("article");
    card.className = `slot${song ? "" : " is-empty"}${song?.kind === "request" ? " is-request" : ""}`;
    if (index === flashIndex) card.classList.add("flash");
    card.setAttribute("aria-label", SLOT_LABELS[index]);

    const top = document.createElement("div");
    top.className = "slot-top";

    const num = document.createElement("div");
    num.className = "slot-num";
    num.textContent = String(index + 1);

    const body = document.createElement("div");
    body.className = "slot-body";
    const heading = document.createElement("h3");
    heading.textContent = SLOT_LABELS[index];
    body.append(heading);

    let thumb = null;
    if (!song) {
      const open = document.createElement("p");
      open.className = "open-copy";
      open.textContent = "Search to add a song.";
      body.append(open);
    } else if (song.kind === "request") {
      if (song.image?.url) {
        thumb = document.createElement("img");
        thumb.className = "thumb";
        thumb.src = song.image.url;
        thumb.alt = song.title ? `Album art for ${song.title}` : `Album art for ${SLOT_LABELS[index]}`;
      }
      const title = document.createElement("p");
      title.className = "song-title serif";
      title.textContent = song.title || "New song request";
      const meta = document.createElement("p");
      meta.className = "song-meta";
      const bits = [song.artist, "Album art attached"].filter(Boolean);
      meta.textContent = bits.join(" · ");
      body.append(title, meta);
      if (song.note) {
        const note = document.createElement("p");
        note.className = "song-meta";
        note.textContent = song.note;
        body.append(note);
      }
    } else {
      const title = document.createElement("p");
      title.className = "song-title serif";
      title.textContent = song.title;
      const meta = document.createElement("p");
      meta.className = "song-meta";
      meta.textContent = `${song.artist} · CCLI ${song.ccli}`;
      body.append(title, meta);
    }

    top.append(num);
    if (thumb) top.append(thumb);
    top.append(body);
    card.append(top);

    if (song?.kind === "request" && song.image) {
      card.append(uploadBadge(index, song.image));
      card.append(slotDetailFields(index, song));
    }

    if (song) {
      const actions = document.createElement("div");
      actions.className = "slot-actions";
      actions.append(
        slotButton("up", index, "Up", index === 0),
        slotButton("down", index, "Down", index === state.slots.length - 1),
        slotButton("remove", index, "Remove", false),
      );
      card.append(actions);
    }

    const hasPhoto = song?.kind === "request" && song.image;
    card.append(photoUploadControl(index, hasPhoto ? "Replace photo" : "Upload photo"));

    els.slots.append(card);
  });
}

function slotDetailFields(index, song) {
  const fields = document.createElement("div");
  fields.className = "slot-fields";
  fields.append(
    slotTextField(index, "title", "Title", song.title || ""),
    slotTextField(index, "artist", "Artist", song.artist || ""),
    slotTextField(index, "note", "Note", song.note || ""),
  );
  return fields;
}

function slotTextField(index, key, label, value) {
  const wrap = document.createElement("label");
  wrap.className = "field";
  wrap.append(document.createTextNode(label));
  const input = document.createElement("input");
  input.type = "text";
  input.maxLength = key === "note" ? 280 : 120;
  input.autocomplete = "off";
  input.value = value;
  input.dataset.slotField = key;
  input.dataset.index = String(index);
  input.setAttribute("aria-label", `${label} for ${SLOT_LABELS[index]}`);
  wrap.append(input);
  return wrap;
}

function uploadBadge(index, image) {
  const badge = document.createElement("p");
  badge.className = "upload-badge";
  if (image.uploadStatus === "ready") {
    badge.classList.add("is-ready");
    badge.textContent = "Photo ready";
    return badge;
  }
  if (image.uploadStatus === "failed") {
    badge.classList.add("is-failed");
    badge.textContent = "Photo didn’t upload. ";
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "button button-secondary retry-upload";
    retry.dataset.action = "retry-upload";
    retry.dataset.index = String(index);
    retry.textContent = "Retry";
    badge.append(retry);
    return badge;
  }
  badge.textContent = "Uploading photo…";
  return badge;
}

function photoUploadControl(index, label) {
  const wrap = document.createElement("label");
  wrap.className = "button button-secondary file-button slot-upload";
  wrap.append(document.createTextNode(label));
  const input = document.createElement("input");
  input.type = "file";
  input.accept = "image/*";
  input.dataset.action = "upload";
  input.dataset.index = String(index);
  input.setAttribute("aria-label", `${label} for ${SLOT_LABELS[index]}`);
  wrap.append(input);
  return wrap;
}

function slotButton(action, index, label, disabled) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button button-secondary";
  button.dataset.action = action;
  button.dataset.index = String(index);
  button.textContent = label;
  button.disabled = disabled;
  const name = songName(state.slots[index]);
  const phrase = action === "remove"
    ? `Remove ${name} from ${SLOT_LABELS[index]}`
    : `Move ${name} ${action} from ${SLOT_LABELS[index]}`;
  button.setAttribute("aria-label", phrase);
  return button;
}

function renderPreview() {
  const message = currentMessage();
  if (!message) {
    els.preview.textContent = "The text will appear here as you add songs.";
    els.preview.classList.add("is-empty");
    return;
  }
  els.preview.textContent = message;
  els.preview.classList.remove("is-empty");
}

function photoCounts() {
  const photos = state.slots.filter((song) => song?.kind === "request" && song.image);
  return {
    artCount: photos.length,
    uploading: photos.filter((song) => song.image.uploadStatus !== "ready" && song.image.uploadStatus !== "failed").length,
    failed: photos.filter((song) => song.image.uploadStatus === "failed").length,
  };
}

function updateActions() {
  const message = currentMessage();
  const counts = photoCounts();
  const controls = sendControls({ ...counts, canShareFiles: state.canShareFiles });
  const artCount = counts.artCount;
  const platform = detectSmsPlatform({
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints || 0,
  });
  const last4 = state.recipient.replace(/\D/g, "").slice(-4);

  const canSend = Boolean(message) && controls.enabled;
  els.shareBtn.hidden = !controls.showShare;
  els.shareBtn.textContent = controls.primaryLabel;
  els.shareBtn.disabled = !canSend;

  els.smsLink.hidden = !controls.showSms;
  els.smsLink.href = buildSmsUrl({ phone: state.recipient, body: message, platform });
  els.smsLink.textContent = controls.primaryLabel;
  els.smsLink.classList.toggle("is-disabled", !canSend);
  els.smsLink.setAttribute("aria-disabled", canSend ? "false" : "true");

  els.copyText.hidden = !controls.showCopyText;
  els.copyText.disabled = !message;
  els.copyText.textContent = "Copy text";

  if (controls.mode === "uploading") {
    els.sendHint.textContent = "The text waits until each photo link is ready, so it all goes in one message.";
    els.shareNote.hidden = true;
  } else if (controls.mode === "share") {
    els.sendHint.textContent = "A photo didn’t upload. This opens one share sheet so the song list and the picture can still go together.";
    els.shareNote.hidden = true;
  } else if (artCount > 0 && controls.mode === "sms") {
    els.sendHint.textContent = last4
      ? `One pre-addressed text to the number ending in ${last4}, with the song list and photo links together.`
      : "One text with the song list and photo links together.";
    els.shareNote.hidden = true;
  } else if (controls.mode === "fallback") {
    els.sendHint.textContent = last4
      ? `Opens Messages to the number ending in ${last4}.`
      : "Opens Messages so you can choose who receives it.";
    els.shareNote.hidden = false;
    els.shareNote.textContent = "A photo didn’t upload, and this browser can’t attach pictures. Open Messages with the text, then copy or save each album art image.";
  } else {
    els.sendHint.textContent = last4
      ? `Opens Messages to the number ending in ${last4}.`
      : "Opens Messages so you can choose who receives it.";
    els.shareNote.hidden = true;
  }

  renderArtActions(controls.showArtHelpers);
}

function renderArtActions(show) {
  const rows = [];
  state.slots.forEach((song, index) => {
    if (song?.kind === "request" && song.image) rows.push({ song, index });
  });
  els.artActions.hidden = !show || rows.length === 0;
  els.artActions.replaceChildren();
  for (const { song, index } of rows) {
    const row = document.createElement("div");
    row.className = "art-row";
    if (song.image.url) {
      const img = document.createElement("img");
      img.src = song.image.url;
      img.alt = "";
      row.append(img);
    }
    const copy = document.createElement("div");
    const caption = document.createElement("p");
    caption.className = "art-caption";
    caption.textContent = `${SLOT_LABELS[index]} album art`;
    const buttons = document.createElement("div");
    buttons.className = "art-buttons";
    buttons.append(artButton("copy", index, "Copy image"), artButton("save", index, "Save image"));
    copy.append(caption, buttons);
    row.append(copy);
    els.artActions.append(row);
  }
}

function artButton(action, index, label) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button button-secondary";
  button.dataset.artAction = action;
  button.dataset.index = String(index);
  button.textContent = label;
  return button;
}

function addLibrarySong(song) {
  if (isInSet(song)) {
    setStatus(`${song.title} is already in the set.`);
    return;
  }
  const result = addToNextSlot(state.slots, {
    kind: "library",
    title: song.title,
    artist: song.artist,
    ccli: song.ccli,
    filename: song.filename,
  });
  if (!result.added) {
    setStatus("All 4 songs are filled. Remove one to add another.");
    return;
  }
  state.slots = result.slots;
  setStatus(`Added ${song.title} to ${SLOT_LABELS[result.index]}.`);
  afterSlotChange(result.index);
}

function addRequest() {
  if (!state.draftImage) {
    setStatus("Add a picture of the album art so Ronald can see the song.");
    return;
  }
  const song = {
    kind: "request",
    title: els.reqTitle.value.trim(),
    artist: els.reqArtist.value.trim(),
    note: els.reqNote.value.trim(),
    image: state.draftImage,
  };
  const target = els.reqSlot.value;
  if (target === "next") {
    const result = addToNextSlot(state.slots, song);
    if (!result.added) {
      setStatus("All 4 songs are filled. Remove one to add another.");
      return;
    }
    state.draftImage = null;
    state.slots = result.slots;
    finishRequest(result.index, song);
    return;
  }
  const index = Number(target);
  const existing = state.slots[index];
  if (existing?.image?.url) URL.revokeObjectURL(existing.image.url);
  const result = setSlot(state.slots, index, song);
  if (!result.placed) return;
  state.draftImage = null;
  state.slots = result.slots;
  finishRequest(index, song);
}

function finishRequest(index, song) {
  clearDraftFields();
  closeRequest();
  const name = song.title || "a song request";
  setStatus(`Added ${name} to ${SLOT_LABELS[index]}.`);
  markUploading(song.image);
  afterSlotChange(index);
  startPhotoUpload(index, song.image);
}

function updateRequestButtonLabel() {
  const target = els.reqSlot.value;
  els.addRequestButton.textContent = target === "next"
    ? "Add to next open slot"
    : `Add to ${SLOT_LABELS[Number(target)]}`;
}

function placePhoto(index, file) {
  if (!isImageFile(file)) {
    setStatus("Choose an image of the album art.");
    return;
  }
  const existing = state.slots[index];
  if (existing?.image?.url) URL.revokeObjectURL(existing.image.url);
  const replacing = existing?.kind === "request" && existing.image;
  const image = imageFromFile(file);
  markUploading(image);
  const song = {
    kind: "request",
    title: replacing ? existing.title : "",
    artist: replacing ? existing.artist : "",
    note: replacing ? existing.note : "",
    image,
  };
  const result = setSlot(state.slots, index, song);
  if (!result.placed) return;
  state.slots = result.slots;
  setStatus(`${replacing ? "Replaced the photo in" : "Added a photo to"} ${SLOT_LABELS[index]}.`);
  afterSlotChange(index);
  startPhotoUpload(index, image);
}

function markUploading(image) {
  if (!image) return;
  image.uploadStatus = "uploading";
  image.uploadId = randomStorageId();
  image.artUrl = "";
}

function retryPhotoUpload(index) {
  const image = state.slots[index]?.image;
  if (!image?.file) return;
  markUploading(image);
  afterSlotChange(index);
  startPhotoUpload(index, image);
}

async function startPhotoUpload(index, image) {
  const uploadId = image?.uploadId;
  if (!image?.file) return;
  try {
    const file = await fileForUpload(image.file);
    const uploaded = await uploadSongPhoto(file, { objectName: storageObjectName({ ext: imageExtension(file) }) });
    if (state.slots[index]?.image?.uploadId !== uploadId) return;
    image.artUrl = uploaded.artUrl;
    image.uploadStatus = "ready";
    image.objectName = uploaded.objectName;
  } catch {
    if (state.slots[index]?.image?.uploadId !== uploadId) return;
    image.uploadStatus = "failed";
    image.artUrl = "";
  }
  afterSlotChange(index);
}

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

async function fileForUpload(file) {
  if (file?.type?.startsWith("image/") && file.size > 0 && file.size <= MAX_UPLOAD_BYTES) return file;
  const blob = await compressImage(file, MAX_UPLOAD_BYTES);
  if (!blob || blob.size > MAX_UPLOAD_BYTES) throw new Error("too-large");
  return new File([blob], "album-art.jpg", { type: "image/jpeg" });
}

function compressImage(file, maxBytes) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      const maxEdge = 2000;
      if (width > maxEdge || height > maxEdge) {
        const scale = maxEdge / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
      }
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(width, 1);
      canvas.height = Math.max(height, 1);
      canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
      const tryQuality = (quality) => new Promise((done) => canvas.toBlob(done, "image/jpeg", quality));
      (async () => {
        let quality = 0.85;
        let blob = await tryQuality(quality);
        while (blob && blob.size > maxBytes && quality > 0.4) {
          quality -= 0.15;
          blob = await tryQuality(quality);
        }
        resolve(blob);
      })().catch(reject);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("decode"));
    };
    img.src = url;
  });
}

function imageFromFile(file) {
  return {
    file,
    url: URL.createObjectURL(file),
    type: file.type || "application/octet-stream",
    name: file.name || "album-art",
  };
}

function removeAt(index) {
  const song = state.slots[index];
  if (!song) return;
  if (song.image?.url) URL.revokeObjectURL(song.image.url);
  state.slots = removeSlot(state.slots, index);
  setStatus(`Removed ${songName(song)} from ${SLOT_LABELS[index]}.`);
  afterSlotChange(-1);
}

function moveAt(index, direction) {
  const moving = state.slots[index];
  const target = index + direction;
  if (!moving || target < 0 || target >= state.slots.length) return;
  state.slots = moveSlot(state.slots, index, direction);
  setStatus(`Moved ${songName(moving)} to ${SLOT_LABELS[target]}.`);
  afterSlotChange(target);
}

function afterSlotChange(flashIndex) {
  renderSlots(flashIndex);
  renderResults();
  renderPreview();
  updateActions();
  if (flashIndex >= 0) {
    els.slots.children[flashIndex]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }
}

function openRequest({ prefill }) {
  state.requestOpen = true;
  els.requestForm.hidden = false;
  els.openRequest.hidden = true;
  if (prefill) {
    const query = state.query.trim();
    if (query && !/^\d+$/.test(query) && !els.reqTitle.value.trim()) els.reqTitle.value = query;
  }
  els.requestForm.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

function closeRequest() {
  state.requestOpen = false;
  els.requestForm.hidden = true;
  renderResults();
}

function clearDraftFields() {
  els.reqTitle.value = "";
  els.reqArtist.value = "";
  els.reqNote.value = "";
  els.reqSlot.value = "next";
  updateRequestButtonLabel();
  els.artFile.value = "";
  els.draftPreview.hidden = true;
  els.draftPreview.removeAttribute("src");
  els.draftHint.hidden = true;
}

function setDraftImage(file) {
  if (!isImageFile(file)) {
    setStatus("Choose an image of the album art.");
    return;
  }
  if (state.draftImage?.url) URL.revokeObjectURL(state.draftImage.url);
  state.draftImage = imageFromFile(file);
  const { url } = state.draftImage;
  els.draftPreview.src = url;
  els.draftPreview.hidden = false;
  els.draftPreview.alt = "Album art preview";
  els.draftHint.hidden = true;
  els.draftPreview.onerror = () => {
    els.draftHint.hidden = false;
    els.draftHint.textContent = "This photo may not preview here, but it will still be attached.";
  };
  if (!state.requestOpen) openRequest({ prefill: false });
  setStatus("Album art added. You can name the song, or add it as it is.");
}

async function pasteFromClipboard() {
  if (!navigator.clipboard?.read) {
    setStatus("This browser can’t read clipboard images. Choose a photo, or copy an image and paste it.");
    return;
  }
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const type = item.types.find((entry) => entry.startsWith("image/"));
      if (!type) continue;
      const blob = await item.getType(type);
      const extension = type.split("/")[1]?.replace("jpeg", "jpg") || "png";
      setDraftImage(new File([blob], `album-art.${extension}`, { type }));
      return;
    }
    setStatus("No image was on the clipboard.");
  } catch {
    setStatus("Could not read the clipboard. Choose a photo, or paste an image with the keyboard.");
  }
}

function currentMessage() {
  return formatMessage({ isoDate: state.date, slots: state.slots });
}

async function copyMessage() {
  const message = currentMessage();
  if (!message) return;
  try {
    await navigator.clipboard.writeText(message);
    els.copyText.textContent = "Copied";
    setStatus("Copied the text. Paste it into Messages.");
    window.setTimeout(() => {
      els.copyText.textContent = "Copy text";
    }, 1600);
  } catch {
    setStatus("Could not copy the text. Select the message above and copy it.");
  }
}

async function shareSelection() {
  const message = currentMessage();
  const files = collectArtFiles();
  if (!message || !files.length) return;
  try {
    if (!navigator.canShare?.({ files })) {
      state.canShareFiles = false;
      updateActions();
      setStatus("This browser can’t attach images. Open Messages with the text, then copy or save each picture.");
      return;
    }
    await navigator.share({ files, text: message });
    setStatus("Shared. If Messages is open, the text and album art should be in the draft.");
  } catch (error) {
    if (error?.name === "AbortError") return;
    setStatus("Could not open the share sheet. Open Messages with the text, then copy or save each picture.");
  }
}

async function copyImage(image, index) {
  const blob = image.file;
  const type = blob.type && blob.type.startsWith("image/") ? blob.type : "image/png";
  try {
    if (navigator.clipboard?.write && typeof ClipboardItem !== "undefined") {
      const payload = blob.type === type ? blob : new Blob([blob], { type });
      await navigator.clipboard.write([new ClipboardItem({ [type]: payload })]);
      setStatus(`Copied album art for ${SLOT_LABELS[index]}. Paste it into Messages.`);
      return;
    }
  } catch {
    /* Fall through to a download when the clipboard refuses images. */
  }
  saveImage(image, index);
  setStatus(`Saved album art for ${SLOT_LABELS[index]} so you can attach it.`);
}

function saveImage(image, index) {
  const link = document.createElement("a");
  link.href = image.url;
  link.download = artFileName(index, image);
  document.body.append(link);
  link.click();
  link.remove();
  setStatus(`Saved album art for ${SLOT_LABELS[index]}.`);
}

function collectArtFiles() {
  const files = [];
  state.slots.forEach((song, index) => {
    if (song?.kind !== "request" || !song.image?.file) return;
    const source = song.image.file;
    const type = source.type || "image/jpeg";
    files.push(new File([source], artFileName(index, song.image), { type }));
  });
  return files;
}

function artFileName(index, image) {
  const fromType = String(image.type || image.file?.type || "").split("/")[1] || "";
  const fromName = String(image.name || "").split(".").pop() || "";
  const ext = (fromType || fromName || "jpg").replace("jpeg", "jpg").replace(/[^\w]+/g, "") || "jpg";
  return `song-${index + 1}-album-art.${ext}`;
}

function detectCanShareFiles() {
  if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return false;
  try {
    const bytes = Uint8Array.from(
      atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="),
      (char) => char.charCodeAt(0),
    );
    const file = new File([bytes], "probe.png", { type: "image/png" });
    if (navigator.canShare({ files: [file] })) return true;
  } catch {
    /* A tiny probe can fail on a phone that still shares real photos. */
  }
  const platform = detectSmsPlatform({
    userAgent: navigator.userAgent,
    platform: navigator.platform,
    maxTouchPoints: navigator.maxTouchPoints || 0,
  });
  if (platform === "ios") return true;
  return /Android/i.test(navigator.userAgent);
}

async function copyShareLink() {
  const phone = normalizePhone(els.recipient.value);
  if (!phone) {
    setStatus("Add a number first, then copy a link you can text.");
    els.recipient.focus();
    return;
  }
  const link = buildShareLink(window.location.href, phone);
  try {
    await navigator.clipboard.writeText(link);
    els.shareLinkFallback.hidden = true;
    els.copyLink.textContent = "Copied";
    setStatus("Copied the link. Text it to the person picking songs.");
    window.setTimeout(() => {
      els.copyLink.textContent = "Copy share link";
    }, 1600);
  } catch {
    els.shareLinkFallback.hidden = false;
    els.shareLinkFallback.value = link;
    els.shareLinkFallback.focus();
    els.shareLinkFallback.select();
    setStatus("Press and hold the link to copy it, then text it.");
  }
}

function isImageFile(file) {
  if (!file) return false;
  if (file.type.startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp|heic|heif|bmp)$/i.test(file.name || "");
}

function isInSet(song) {
  return state.slots.some((slot) => slot?.kind === "library" && slot.ccli === song.ccli && slot.title === song.title);
}

function nextOpenIndex() {
  return state.slots.findIndex((slot) => slot == null);
}

function songName(song) {
  if (!song) return "song";
  if (song.kind === "request") return song.title || "song request";
  return song.title;
}

function setStatus(message) {
  els.status.textContent = message;
}
