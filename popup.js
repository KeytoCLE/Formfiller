// popup.js — simplified: native browser tooltip via title attribute on the info element

const CANONICAL = [
  { key: "first_name", label: "First name" },
  { key: "last_name", label: "Last name" },
  { key: "email", label: "Email" },
  { key: "phone", label: "Phone" },
  { key: "address", label: "Address" },
  { key: "city", label: "City" },
  { key: "state", label: "State" },
  { key: "zip", label: "Zip / Postal" },
  { key: "company", label: "Company" }
];

const captureBtn = document.getElementById("captureBtn");
const applyBtn = document.getElementById("applyBtn");
const loadBtn = document.getElementById("loadBtn");
const clearBtn = document.getElementById("clearBtn");
const fieldsContainer = document.getElementById("fieldsContainer");
const statusEl = document.getElementById("status");

let capturedFields = []; // persisted structure: { id,name,label,placeholder,autocomplete,selector,xpath,type,value, suggestedKey, chosenKey, manualValue, lastApplyResult }

function setStatus(msg, isError) {
  statusEl.textContent = msg || "";
  statusEl.className = isError ? "status error" : "status";
}

function sendToBackground(message) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.sendMessage) {
        chrome.runtime.sendMessage(message, (resp) => {
          const err = chrome.runtime.lastError;
          if (err) reject(err);
          else resolve(resp);
        });
        return;
      }
      if (typeof browser !== "undefined" && browser.runtime && browser.runtime.sendMessage) {
        browser.runtime.sendMessage(message).then(resolve).catch(reject);
        return;
      }
      reject(new Error("No runtime API"));
    } catch (e) {
      reject(e);
    }
  });
}

function getActiveTab() {
  return new Promise((resolve, reject) => {
    try {
      if (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.query) {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
          const err = chrome.runtime.lastError;
          if (err) reject(err);
          else resolve(tabs[0]);
        });
        return;
      }
      if (typeof browser !== "undefined" && browser.tabs && browser.tabs.query) {
        browser.tabs.query({ active: true, currentWindow: true }).then((tabs) => resolve(tabs[0])).catch(reject);
        return;
      }
      reject(new Error("No tabs API"));
    } catch (e) {
      reject(e);
    }
  });
}

// Propose canonical key for a captured field (simple heuristic)
function proposeKeyForField(f) {
  const text = [f.id, f.name, f.label, f.placeholder, f.autocomplete].filter(Boolean).join(" ").toLowerCase();
  if (!text) return null;
  if (text.includes("first") || text.includes("given")) return "first_name";
  if (text.includes("last") || text.includes("surname") || text.includes("family")) return "last_name";
  if (text.includes("email")) return "email";
  if (text.includes("phone") || text.includes("tel") || text.includes("mobile") || text.includes("cell")) return "phone";
  if (text.includes("address") || text.includes("street") || text.includes("addr")) return "address";
  if (text.includes("city") || text.includes("town")) return "city";
  if (text.includes("state") || text.includes("province") || text.includes("region")) return "state";
  if (text.includes("zip") || text.includes("postal") || text.includes("postcode")) return "zip";
  if (text.includes("company") || text.includes("organization") || text.includes("org")) return "company";
  return null;
}

// Compute a confidence score (0-100) for a captured field mapping suggestion
function computeConfidence(f) {
  let score = 0;
  if (f.suggestedKey) score += 40;
  const ac = (f.autocomplete || "").toLowerCase();
  if (ac) {
    if (ac.includes("given-name") || ac.includes("family-name") || ac.includes("email") || ac.includes("tel") || ac.includes("street-address") || ac.includes("postal-code") || ac.includes("address-level1") || ac.includes("address-level2") || ac.includes("organization")) {
      score += 35;
    } else {
      score += 10;
    }
  }
  if (f.id) score += 8;
  if (f.name) score += 8;
  if (f.label) score += 6;
  if (f.placeholder) score += 4;
  const t = (f.type || "").toLowerCase();
  if (t === "email") score += 8;
  if (t === "tel" || t === "phone") score += 6;
  if (score > 100) score = 100;
  if (score < 0) score = 0;
  return Math.round(score);
}

function confidenceClass(score) {
  if (score >= 75) return "conf-high";
  if (score >= 40) return "conf-med";
  return "conf-low";
}

function renderFields() {
  fieldsContainer.innerHTML = "";
  if (!capturedFields || capturedFields.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 5;
    td.innerHTML = "<div class='small'>No captured fields. Click Capture From Source on the page with your source form, or Load Saved Capture.</div>";
    tr.appendChild(td);
    fieldsContainer.appendChild(tr);
    return;
  }

  capturedFields.forEach((f, idx) => {
    const tr = document.createElement("tr");

    // Field title cell (includes native tooltip via title attribute)
    const tdTitle = document.createElement("td");
    tdTitle.className = "col-title";
    const titleWrap = document.createElement("div");
    titleWrap.className = "title-cell";

    const titleDiv = document.createElement("div");
    titleDiv.className = "field-title";
    titleDiv.textContent = f.label || f.name || f.id || f.selector || "(unnamed)";

    // Tooltip text for ID/Name/Type (native tooltip)
    const idText = f.id || "—";
    const nameText = f.name || "—";
    const typeText = f.type || "—";
    const tooltipText = `ID: ${idText}\nName: ${nameText}\nType: ${typeText}`;

    // Create info element with native title attribute (browser tooltip)
    const info = document.createElement("span");
    info.className = "info";
    info.setAttribute("title", tooltipText);
    info.setAttribute("aria-label", tooltipText);
    info.setAttribute("role", "img");
    info.tabIndex = -1;
    info.textContent = "i";

    titleWrap.appendChild(titleDiv);
    titleWrap.appendChild(info);

    const metaDiv = document.createElement("div");
    metaDiv.className = "meta-small";
    if (f.placeholder) metaDiv.textContent = f.placeholder;
    else metaDiv.textContent = "";

    tdTitle.appendChild(titleWrap);
    if (metaDiv.textContent) tdTitle.appendChild(metaDiv);

    // Canonical mapping select cell
    const tdMap = document.createElement("td");
    tdMap.className = "col-map";
    const select = document.createElement("select");
    select.dataset.index = idx;
    const noneOpt = document.createElement("option");
    noneOpt.value = "";
    noneOpt.textContent = "— none —";
    select.appendChild(noneOpt);
    CANONICAL.forEach(c => {
      const opt = document.createElement("option");
      opt.value = c.key;
      opt.textContent = c.label;
      select.appendChild(opt);
    });
    select.value = f.chosenKey || f.suggestedKey || "";
    select.addEventListener("change", (e) => {
      const i = parseInt(e.target.dataset.index, 10);
      capturedFields[i].chosenKey = e.target.value || null;
      capturedFields[i].lastApplyResult = undefined;
      renderFields();
    });
    tdMap.appendChild(select);

    // Value cell
    const tdValue = document.createElement("td");
    tdValue.className = "col-value";
    const valueInput = document.createElement("input");
    valueInput.className = "valueInput";
    valueInput.dataset.index = idx;
    valueInput.value = f.manualValue !== undefined ? f.manualValue : (f.value !== undefined ? f.value : "");
    valueInput.addEventListener("input", (e) => {
      const i = parseInt(e.target.dataset.index, 10);
      capturedFields[i].manualValue = e.target.value;
      capturedFields[i].lastApplyResult = undefined;
    });
    tdValue.appendChild(valueInput);

    // Confidence cell (second-last)
    const tdConf = document.createElement("td");
    tdConf.className = "col-conf";
    const confScore = computeConfidence(f);
    const confWrap = document.createElement("div");
    confWrap.className = "confidence";
    const dot = document.createElement("span");
    dot.className = `conf-dot ${confidenceClass(confScore)}`;
    const pct = document.createElement("span");
    pct.className = "confidence-percent";
    pct.textContent = `${confScore}%`;
    confWrap.appendChild(dot);
    confWrap.appendChild(pct);
    tdConf.appendChild(confWrap);

    // Result cell — show badge for Filled / Failed / Skipped (no selector line)
    const tdResult = document.createElement("td");
    tdResult.className = "col-result";
    if (f.lastApplyResult) {
      const r = f.lastApplyResult;
      if (r.skipped) {
        const badge = document.createElement("div");
        badge.className = "result-badge result-skipped";
        badge.textContent = "Skipped";
        tdResult.appendChild(badge);
        if (r.reason) {
          const reason = document.createElement("div");
          reason.className = "reason";
          reason.textContent = r.reason;
          tdResult.appendChild(reason);
        }
      } else {
        const badge = document.createElement("div");
        badge.className = "result-badge " + (r.ok ? "result-ok" : "result-fail");
        badge.textContent = r.ok ? "Filled" : `Failed`;
        tdResult.appendChild(badge);
        if (!r.ok && r.reason) {
          const reason = document.createElement("div");
          reason.className = "reason";
          reason.textContent = r.reason;
          tdResult.appendChild(reason);
        }
      }
    } else {
      tdResult.innerHTML = "<span class='small'>—</span>";
    }

    // Append cells in the order: Title, Map, Value, Confidence, Result
    tr.appendChild(tdTitle);
    tr.appendChild(tdMap);
    tr.appendChild(tdValue);
    tr.appendChild(tdConf);
    tr.appendChild(tdResult);

    fieldsContainer.appendChild(tr);
  });
}

// Capture from source tab and persist
captureBtn.addEventListener("click", async () => {
  setStatus("Capturing from active tab…");
  try {
    const resp = await sendToBackground({ type: "capture" });
    if (resp && resp.error) {
      setStatus("Capture failed: " + resp.error, true);
      return;
    }
    const fields = (resp.fields || []).map(f => {
      const suggestedKey = proposeKeyForField(f);
      return {
        ...f,
        suggestedKey,
        chosenKey: suggestedKey || null,
        manualValue: f.value
      };
    });
    capturedFields = fields;
    renderFields();
    setStatus("Captured " + capturedFields.length + " fields and saved.");
  } catch (err) {
    setStatus("Capture error: " + (err && err.message ? err.message : String(err)), true);
  }
});

// Load saved captured mapping from storage
loadBtn.addEventListener("click", async () => {
  setStatus("Loading saved capture…");
  try {
    const resp = await sendToBackground({ type: "load-captured" });
    if (resp && resp.error) {
      setStatus("Load failed: " + resp.error, true);
      return;
    }
    const saved = resp.saved;
    if (!saved || !Array.isArray(saved.fields) || saved.fields.length === 0) {
      capturedFields = [];
      renderFields();
      setStatus("No saved capture found.");
      return;
    }
    capturedFields = saved.fields.map(f => {
      const suggestedKey = proposeKeyForField(f);
      return {
        ...f,
        suggestedKey,
        chosenKey: suggestedKey || null,
        manualValue: f.value
      };
    });
    renderFields();
    setStatus("Loaded saved capture from " + new Date(saved.capturedAt).toLocaleString());
  } catch (err) {
    setStatus("Load error: " + (err && err.message ? err.message : String(err)), true);
  }
});

// Clear saved capture
clearBtn.addEventListener("click", async () => {
  setStatus("Clearing saved capture…");
  try {
    const resp = await sendToBackground({ type: "clear-captured" });
    if (resp && resp.error) {
      setStatus("Clear failed: " + resp.error, true);
      return;
    }
    capturedFields = [];
    renderFields();
    setStatus("Saved capture cleared.");
  } catch (err) {
    setStatus("Clear error: " + (err && err.message ? err.message : String(err)), true);
  }
});

// Apply to target tab
applyBtn.addEventListener("click", async () => {
  setStatus("Applying to active tab (target)…");
  try {
    const tab = await getActiveTab();
    if (!tab || !tab.id) {
      setStatus("No active tab", true);
      return;
    }

    const mappingValuesToSend = [];
    const mappingValuesAll = []; // keep order for status mapping
    const keyToFieldIndexes = {};
    let skippedCount = 0;

    // Build mappingValues but skip empty values (mark skipped)
    for (let i = 0; i < capturedFields.length; i++) {
      const f = capturedFields[i];
      const key = f.chosenKey;
      if (!key) continue;
      const value = (f.manualValue !== undefined ? f.manualValue : (f.value !== undefined ? f.value : ""));
      mappingValuesAll.push({ key, value, index: i });

      // Clear previous apply result for fresh run
      capturedFields[i].lastApplyResult = undefined;

      if (value === "" || value === null || value === undefined) {
        // Mark as skipped and do not include in the send list
        capturedFields[i].lastApplyResult = { skipped: true, reason: "empty value" };
        skippedCount++;
        continue;
      }

      // include in send list
      mappingValuesToSend.push({ key, value });

      if (!keyToFieldIndexes[key]) keyToFieldIndexes[key] = [];
      keyToFieldIndexes[key].push(i);
    }

    if (mappingValuesToSend.length === 0) {
      // Nothing to send; render skipped/cleared rows and show status
      renderFields();
      const totalSelected = mappingValuesAll.length;
      setStatus(`Apply finished. 0/${totalSelected} fields filled. ${skippedCount} skipped.`);
      return;
    }

    const resp = await sendToBackground({ type: "apply", tabId: tab.id, mappingValues: mappingValuesToSend });
    if (resp && resp.error) {
      setStatus("Apply failed: " + resp.error, true);
      return;
    }

    if (Array.isArray(resp)) {
      // resp corresponds to mappingValuesToSend order
      let okCount = 0;
      for (let i = 0; i < resp.length; i++) {
        const r = resp[i];
        const key = mappingValuesToSend[i].key;
        const fieldIndexes = keyToFieldIndexes[key] || [];
        fieldIndexes.forEach(fi => {
          capturedFields[fi].lastApplyResult = {
            ok: !!r.ok,
            reason: r.ok ? null : (r.reason || "not found")
            // selector/xpath intentionally omitted from UI display
          };
        });
        if (r.ok) okCount++;
      }
      renderFields();
      const totalSelected = mappingValuesAll.length;
      setStatus(`Apply finished. ${okCount}/${totalSelected} fields filled. ${skippedCount} skipped.`);
    } else {
      renderFields();
      setStatus("Apply finished.");
    }
  } catch (err) {
    setStatus("Apply error: " + (err && err.message ? err.message : String(err)), true);
  }
});

// Initialize: try to load saved capture automatically
(async function init() {
  setStatus("Ready. Capture from your source form or Load Saved Capture.");
  try {
    const resp = await sendToBackground({ type: "load-captured" });
    if (resp && !resp.error && resp.saved && Array.isArray(resp.saved.fields)) {
      capturedFields = resp.saved.fields.map(f => {
        const suggestedKey = proposeKeyForField(f);
        return {
          ...f,
          suggestedKey,
          chosenKey: suggestedKey || null,
          manualValue: f.value
        };
      });
      renderFields();
      setStatus("Loaded saved capture from " + new Date(resp.saved.capturedAt).toLocaleString());
    }
  } catch (e) {
    // ignore init load errors; user can still capture manually
  }
})();
