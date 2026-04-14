// background.js (Manifest V2 event page)
// Adds persistent storage of the last captured mapping so the popup can survive tab switches.
// Uses activeTab only; injection requires a user gesture (popup button).

// Storage key for the last captured mapping
const STORAGE_KEY = "captured_mapping_v1";

// Inject content script into a tab (tries chrome.tabs.executeScript / browser.tabs.executeScript)
function injectContentScript(tabId) {
  return new Promise((resolve, reject) => {
    const file = "contentScript.js";
    try {
      if (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.executeScript) {
        chrome.tabs.executeScript(tabId, { file }, () => {
          const err = chrome.runtime.lastError;
          if (err) reject(err);
          else resolve(true);
        });
        return;
      }
      if (typeof browser !== "undefined" && browser.tabs && browser.tabs.executeScript) {
        browser.tabs.executeScript(tabId, { file }).then(() => resolve(true)).catch(reject);
        return;
      }
      reject(new Error("No executeScript API available"));
    } catch (e) {
      reject(e);
    }
  });
}

// Send a message to a tab
function sendMessageToTab(tabId, message) {
  return new Promise((resolve, reject) => {
    try {
      if (typeof chrome !== "undefined" && chrome.tabs && chrome.tabs.sendMessage) {
        chrome.tabs.sendMessage(tabId, message, (resp) => {
          const err = chrome.runtime.lastError;
          if (err) reject(err);
          else resolve(resp);
        });
        return;
      }
      if (typeof browser !== "undefined" && browser.tabs && browser.tabs.sendMessage) {
        browser.tabs.sendMessage(tabId, message).then(resolve).catch(reject);
        return;
      }
      reject(new Error("No sendMessage API available"));
    } catch (e) {
      reject(e);
    }
  });
}

// Save captured mapping to storage.local
function saveCapturedMapping(mapping) {
  const obj = {};
  obj[STORAGE_KEY] = mapping;
  return new Promise((resolve, reject) => {
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.set(obj, () => {
          const err = chrome.runtime.lastError;
          if (err) reject(err);
          else resolve();
        });
        return;
      }
      if (typeof browser !== "undefined" && browser.storage && browser.storage.local) {
        browser.storage.local.set(obj).then(resolve).catch(reject);
        return;
      }
      reject(new Error("No storage API"));
    } catch (e) {
      reject(e);
    }
  });
}

// Load captured mapping from storage.local
function loadCapturedMapping() {
  return new Promise((resolve, reject) => {
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.get([STORAGE_KEY], (res) => {
          const err = chrome.runtime.lastError;
          if (err) reject(err);
          else resolve(res[STORAGE_KEY] || null);
        });
        return;
      }
      if (typeof browser !== "undefined" && browser.storage && browser.storage.local) {
        browser.storage.local.get(STORAGE_KEY).then((res) => resolve(res[STORAGE_KEY] || null)).catch(reject);
        return;
      }
      reject(new Error("No storage API"));
    } catch (e) {
      reject(e);
    }
  });
}

// Remove saved mapping
function clearCapturedMapping() {
  return new Promise((resolve, reject) => {
    try {
      if (typeof chrome !== "undefined" && chrome.storage && chrome.storage.local) {
        chrome.storage.local.remove([STORAGE_KEY], () => {
          const err = chrome.runtime.lastError;
          if (err) reject(err);
          else resolve();
        });
        return;
      }
      if (typeof browser !== "undefined" && browser.storage && browser.storage.local) {
        browser.storage.local.remove(STORAGE_KEY).then(resolve).catch(reject);
        return;
      }
      reject(new Error("No storage API"));
    } catch (e) {
      reject(e);
    }
  });
}

// Get active tab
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

// Background message handler
if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    handleMessage(message, sender).then((r) => sendResponse(r)).catch((err) => sendResponse({ error: err && err.message ? err.message : String(err) }));
    return true;
  });
} else if (typeof browser !== "undefined" && browser.runtime && browser.runtime.onMessage) {
  browser.runtime.onMessage.addListener((message, sender) => {
    return handleMessage(message, sender);
  });
}

async function handleMessage(message, sender) {
  if (!message || !message.type) return { error: "invalid message" };

  // Capture: scan active tab and persist captured mapping
  if (message.type === "capture") {
    const tab = await getActiveTab();
    if (!tab || !tab.id) return { error: "no active tab" };
    try {
      await injectContentScript(tab.id).catch(() => {});
      const resp = await sendMessageToTab(tab.id, { type: "scan-and-read" });
      const fields = Array.isArray(resp) ? resp : [];
      // Build a compact mapping to persist: include metadata and current value
      const compact = fields.map(f => ({
        id: f.id,
        name: f.name,
        label: f.label,
        placeholder: f.placeholder,
        autocomplete: f.autocomplete,
        selector: f.selector,
        xpath: f.xpath,
        type: f.type,
        value: f.value
      }));
      // Save to storage so popup can be closed and reopened, or user can switch tabs
      await saveCapturedMapping({ capturedAt: Date.now(), sourceTabId: tab.id, fields: compact });
      return { tabId: tab.id, fields: compact };
    } catch (err) {
      return { error: err && err.message ? err.message : String(err) };
    }
  }

  // Load saved captured mapping
  if (message.type === "load-captured") {
    try {
      const saved = await loadCapturedMapping();
      return { saved };
    } catch (err) {
      return { error: err && err.message ? err.message : String(err) };
    }
  }

  // Clear saved captured mapping
  if (message.type === "clear-captured") {
    try {
      await clearCapturedMapping();
      return { ok: true };
    } catch (err) {
      return { error: err && err.message ? err.message : String(err) };
    }
  }

  // Apply: send canonical mapping values to a target tab to resolve and fill
  if (message.type === "apply") {
    const { tabId: targetTabId, mappingValues } = message;
    if (!targetTabId) return { error: "missing target tabId" };
    if (!Array.isArray(mappingValues)) return { error: "mappingValues must be an array" };
    try {
      await injectContentScript(targetTabId).catch(() => {});
      const resp = await sendMessageToTab(targetTabId, { type: "apply-mapping", mappingValues });
      return resp;
    } catch (err) {
      return { error: err && err.message ? err.message : String(err) };
    }
  }

  return { error: "unknown message type" };
}
