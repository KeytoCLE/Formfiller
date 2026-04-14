// contentScript.js
// Scans visible form controls and reads values; applies canonical mapping values to best-matching fields.

(function () {
  function isVisible(el) {
    if (!el || !(el instanceof Element)) return false;
    const style = window.getComputedStyle(el);
    if (!style) return false;
    if (style.visibility === "hidden" || style.display === "none" || parseFloat(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) return false;
    return true;
  }

  function getLabelText(el) {
    if (!el) return "";
    const id = el.id;
    if (id) {
      try {
        const lab = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        if (lab) return lab.innerText.trim();
      } catch (e) {}
    }
    const parentLabel = el.closest("label");
    if (parentLabel) return parentLabel.innerText.trim();
    if (el.getAttribute && el.getAttribute("aria-label")) return el.getAttribute("aria-label").trim();
    const labelledBy = el.getAttribute && el.getAttribute("aria-labelledby");
    if (labelledBy) {
      const node = document.getElementById(labelledBy);
      if (node) return node.innerText.trim();
    }
    return "";
  }

  function cssSelector(el) {
    if (!(el instanceof Element)) return "";
    const parts = [];
    while (el && el.nodeType === 1 && el.tagName.toLowerCase() !== "html") {
      let part = el.tagName.toLowerCase();
      if (el.id) {
        part += `#${CSS.escape(el.id)}`;
        parts.unshift(part);
        break;
      } else {
        if (el.className && typeof el.className === "string") {
          const cls = el.className.trim().split(/\s+/).filter(Boolean)[0];
          if (cls) part += `.${CSS.escape(cls)}`;
        }
        const parent = el.parentNode;
        if (parent) {
          const children = Array.from(parent.children).filter((c) => c.tagName === el.tagName);
          if (children.length > 1) {
            const idx = Array.prototype.indexOf.call(parent.children, el) + 1;
            part += `:nth-child(${idx})`;
          }
        }
      }
      parts.unshift(part);
      el = el.parentElement;
    }
    return parts.join(" > ");
  }

  function xpathForElement(el) {
    if (!el) return "";
    if (el.id) return `//*[@id="${el.id}"]`;
    const parts = [];
    while (el && el.nodeType === 1) {
      let index = 1;
      let sibling = el.previousSibling;
      while (sibling) {
        if (sibling.nodeType === 1 && sibling.nodeName === el.nodeName) index++;
        sibling = sibling.previousSibling;
      }
      const tag = el.nodeName.toLowerCase();
      parts.unshift(`${tag}[${index}]`);
      el = el.parentNode;
    }
    return "/" + parts.join("/");
  }

  function extractField(el) {
    const tag = el.tagName.toLowerCase();
    const type = (el.getAttribute && el.getAttribute("type")) || tag;
    const id = el.id || "";
    const name = el.name || "";
    const placeholder = el.placeholder || "";
    const label = getLabelText(el) || "";
    const autocomplete = el.autocomplete || "";
    const selector = cssSelector(el);
    const xpath = xpathForElement(el);
    let value = "";
    try {
      if (tag === "select") value = el.value;
      else if (type === "checkbox" || type === "radio") value = el.checked;
      else value = el.value || "";
    } catch (e) {
      value = "";
    }
    return { tag, type, id, name, label, placeholder, autocomplete, selector, xpath, visible: isVisible(el), value };
  }

  function scanAndRead() {
    const controls = Array.from(document.querySelectorAll("input, textarea, select"));
    const visible = controls.filter(isVisible);
    return visible.map(extractField);
  }

  // Matching heuristics (same as background/popup heuristics)
  const KEY_SYNONYMS = {
    first_name: ["first", "given", "given-name"],
    last_name: ["last", "surname", "family", "family-name"],
    email: ["email", "e-mail", "mail"],
    phone: ["phone", "tel", "mobile", "cell"],
    address: ["address", "addr", "street", "street-address"],
    city: ["city", "town", "locality", "address-level2"],
    state: ["state", "province", "region", "address-level1"],
    zip: ["zip", "postal", "postcode", "postal-code"],
    company: ["company", "organization", "org"]
  };

  function scoreElementForKey(el, key) {
    const text = [
      el.id,
      el.name,
      el.placeholder,
      el.getAttribute && el.getAttribute("autocomplete"),
      getLabelText(el)
    ].filter(Boolean).join(" ").toLowerCase();

    let score = 0;
    const synonyms = KEY_SYNONYMS[key] || [];
    for (const s of synonyms) {
      if (text.includes(s)) score += 10;
    }

    const ac = (el.getAttribute && el.getAttribute("autocomplete") || "").toLowerCase();
    if (ac) {
      if (ac.includes("given-name") && key === "first_name") score += 50;
      if (ac.includes("family-name") && key === "last_name") score += 50;
      if (ac.includes("email") && key === "email") score += 50;
      if (ac.includes("tel") && key === "phone") score += 50;
      if (ac.includes("street-address") && key === "address") score += 50;
      if (ac.includes("address-level2") && key === "city") score += 50;
      if (ac.includes("address-level1") && key === "state") score += 50;
      if (ac.includes("postal-code") && key === "zip") score += 50;
      if (ac.includes("organization") && key === "company") score += 50;
    }

    const type = (el.getAttribute && el.getAttribute("type")) || el.tagName.toLowerCase();
    if (key === "email" && type === "email") score += 8;
    if (key === "phone" && (type === "tel" || type === "phone")) score += 8;

    if (isVisible(el)) score += 1;

    return score;
  }

  function resolveElementForKey(key) {
    const candidates = Array.from(document.querySelectorAll("input, textarea, select")).filter(isVisible);
    let best = null;
    let bestScore = -Infinity;
    for (const el of candidates) {
      const s = scoreElementForKey(el, key);
      if (s > bestScore) {
        bestScore = s;
        best = el;
      }
    }
    if (bestScore > 0) return best;
    return null;
  }

  function dispatchEvents(el) {
    if (!el) return;
    try {
      const inputEvent = new Event("input", { bubbles: true, cancelable: true });
      const changeEvent = new Event("change", { bubbles: true, cancelable: true });
      el.dispatchEvent(inputEvent);
      el.dispatchEvent(changeEvent);
    } catch (e) {}
  }

  async function applyMapping(mappingValues) {
    const results = [];
    for (const m of mappingValues) {
      const key = m.key;
      const value = m.value;
      const el = resolveElementForKey(key);
      if (!el) {
        results.push({ key, ok: false, reason: "not found" });
        continue;
      }
      try {
        const tag = el.tagName.toLowerCase();
        const type = (el.getAttribute && el.getAttribute("type")) || tag;
        if (tag === "select") {
          let set = false;
          try {
            el.value = value;
            set = true;
          } catch (e) { set = false; }
          if (!set) {
            const opts = Array.from(el.options || []);
            const opt = opts.find(o => (o.value && o.value === value) || (o.text && o.text.trim() === value));
            if (opt) el.value = opt.value;
          }
        } else if (type === "checkbox") {
          el.checked = !!value;
        } else if (type === "radio") {
          const name = el.name;
          if (name) {
            const radios = Array.from(document.querySelectorAll(`input[type="radio"][name="${CSS.escape(name)}"]`));
            const match = radios.find(r => r.value === value || r.id === value || getLabelText(r).toLowerCase() === String(value).toLowerCase());
            if (match) match.checked = true;
            else el.checked = !!value;
          } else {
            el.checked = !!value;
          }
        } else {
          el.focus();
          el.value = value;
        }
        dispatchEvents(el);
        results.push({ key, ok: true, selector: cssSelector(el), xpath: xpathForElement(el) });
      } catch (err) {
        results.push({ key, ok: false, reason: err && err.message ? err.message : String(err) });
      }
    }
    return results;
  }

  // Message listener
  function onMessage(message, sender, sendResponse) {
    if (!message || !message.type) return;
    if (message.type === "scan-and-read") {
      const fields = scanAndRead();
      sendResponse(fields);
      return true;
    }
    if (message.type === "apply-mapping") {
      applyMapping(message.mappingValues || []).then((res) => sendResponse(res)).catch((err) => sendResponse({ error: err && err.message ? err.message : String(err) }));
      return true;
    }
  }

  if (typeof chrome !== "undefined" && chrome.runtime && chrome.runtime.onMessage) {
    chrome.runtime.onMessage.addListener(onMessage);
  } else if (typeof browser !== "undefined" && browser.runtime && browser.runtime.onMessage) {
    browser.runtime.onMessage.addListener(onMessage);
  }
})();
