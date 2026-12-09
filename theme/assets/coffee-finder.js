// Generated from src/theme/coffee-finder.ts by pnpm run build:theme; edit the source.

// src/theme/recommend.ts
var TASTE_TO_ROAST = {
  mild: "light",
  balanced: "medium",
  intense: "dark"
};
var QUESTIONS = ["brew_method", "taste", "people"];
var BREW_METHODS = ["pour-over", "espresso", "french-press"];
var TASTES = ["mild", "balanced", "intense"];
var PEOPLE = [1, 2, 3];
function isBrewMethod(value) {
  return typeof value === "string" && BREW_METHODS.includes(value);
}
function isTaste(value) {
  return typeof value === "string" && TASTES.includes(value);
}
function isPeople(value) {
  return typeof value === "string" && PEOPLE.includes(Number(value));
}
function pickVariant(variants, people) {
  const available = variants.filter((v) => v.available);
  if (available.length === 0) return null;
  let best = available[0];
  for (const variant of available.slice(1)) {
    if (!best) {
      best = variant;
      continue;
    }
    const lighter = variant.grams < best.grams;
    const heavier = variant.grams > best.grams;
    if (people === 3 && heavier || people !== 3 && lighter) best = variant;
  }
  return best ?? null;
}
function score(product, answers) {
  let total = 0;
  if (product.brewMethod === answers.brewMethod) total += 2;
  if (product.roast === TASTE_TO_ROAST[answers.taste]) total += 1;
  return total;
}
function recommend(products, answers) {
  const available = products.filter((product) => product.variants.some((v) => v.available));
  const scored = available.map((product) => ({ product, points: score(product, answers) })).filter((entry) => entry.points > 0);
  scored.sort((a, b) => b.points - a.points);
  const bestScore = scored[0]?.points ?? 0;
  const chosen = bestScore === 3 ? scored.filter((entry) => entry.points === 3) : scored;
  const picks = [];
  for (const entry of chosen.slice(0, 2)) {
    const variant = pickVariant(entry.product.variants, answers.people);
    if (variant) picks.push({ product: entry.product, variant });
  }
  return picks;
}
function isPreferredSize(product, variant, people) {
  const grams = product.variants.map((v) => v.grams);
  return variant.grams === (people === 3 ? Math.max(...grams) : Math.min(...grams));
}
function favoritePicks(products, people) {
  const picks = [];
  for (const product of products) {
    const variant = pickVariant(product.variants, people);
    if (variant) picks.push({ product, variant });
    if (picks.length === 2) break;
  }
  return picks;
}
function readAnswers(entries) {
  let brewMethod = null;
  let taste = null;
  let people = null;
  for (const [key, value] of entries) {
    if (key === "brew_method" && isBrewMethod(value)) brewMethod = value;
    else if (key === "taste" && isTaste(value)) taste = value;
    else if (key === "people" && isPeople(value)) people = Number(value);
  }
  if (brewMethod === null || taste === null || people === null) return null;
  return { brewMethod, taste, people };
}
function missingAnswers(entries) {
  const answered = /* @__PURE__ */ new Set();
  for (const [key, value] of entries) {
    if (key === "brew_method" && isBrewMethod(value)) answered.add("brew_method");
    else if (key === "taste" && isTaste(value)) answered.add("taste");
    else if (key === "people" && isPeople(value)) answered.add("people");
  }
  return QUESTIONS.filter((question) => !answered.has(question));
}
function parseVariant(value) {
  if (typeof value !== "object" || value === null) return null;
  const v = value;
  if (typeof v.id !== "number") return null;
  return {
    id: v.id,
    title: typeof v.title === "string" ? v.title : "",
    grams: typeof v.grams === "number" ? v.grams : 0,
    available: v.available === true,
    price: typeof v.price === "string" ? v.price : ""
  };
}
function parseProduct(value) {
  if (typeof value !== "object" || value === null) return null;
  const v = value;
  if (typeof v.id !== "number" || typeof v.title !== "string") return null;
  if (!Array.isArray(v.variants)) return null;
  const variants = v.variants.map(parseVariant).filter((variant) => variant !== null);
  if (variants.length === 0) return null;
  return {
    id: v.id,
    title: v.title,
    url: typeof v.url === "string" ? v.url : "",
    image: parseImage(v.image),
    roast: typeof v.roast === "string" ? v.roast : null,
    brewMethod: typeof v.brewMethod === "string" ? v.brewMethod : null,
    tastingNotes: typeof v.tastingNotes === "string" ? v.tastingNotes : null,
    variants
  };
}
function parseImage(value) {
  if (typeof value !== "object" || value === null) return null;
  const { src, src2x, alt } = value;
  if (typeof src !== "string" || src === "") return null;
  return { src, src2x: typeof src2x === "string" && src2x !== "" ? src2x : null, alt: typeof alt === "string" ? alt : "" };
}
function parseProducts(data) {
  if (!Array.isArray(data)) return [];
  const products = [];
  for (const entry of data) {
    const product = parseProduct(entry);
    if (product) products.push(product);
  }
  return products;
}

// src/theme/cart-add.ts
async function addToCart(variantId, o) {
  const properties = o.properties ?? {};
  const entries = Object.entries(properties);
  const actions = window.Shopify?.actions;
  if (actions) {
    const line = {
      merchandiseId: variantId,
      quantity: 1,
      ...entries.length > 0 && { attributes: entries.map(([key, value]) => ({ key, value })) }
    };
    const send = (l) => actions.updateCart({ lines: [l] }, { event: { context: "standard-action" } });
    const bare = { merchandiseId: variantId, quantity: 1 };
    let result;
    try {
      result = await send(line);
    } catch (err) {
      if (!("attributes" in line)) throw err;
      result = { userErrors: [{ message: "attributes refused" }] };
    }
    if (result.userErrors && result.userErrors.length > 0 && "attributes" in line) {
      result = await send(bare);
    }
    if (result.userErrors && result.userErrors.length > 0) return { ok: false, warnings: [] };
    if (o.openCart) {
      try {
        await actions.openCart();
      } catch (err) {
        console.warn("cart-add: openCart failed after a successful add", err);
      }
    }
    return { ok: true, warnings: (result.warnings ?? []).map((warning) => warning.message) };
  }
  const response = await fetch(`${o.cartAddUrl}.js`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ items: [{ id: Number(variantId), quantity: 1, ...entries.length > 0 && { properties } }] })
  });
  if (!response.ok) return { ok: false, warnings: [] };
  if (o.openCart) window.location.assign(o.cartUrl);
  return { ok: true, warnings: [] };
}

// src/lib/finder-source.ts
var FINDER_PROPERTY = "_source";
var FINDER_VALUE = "coffee-finder";

// src/theme/coffee-finder.ts
var TAG_NAME = "coffee-finder";
var FINDER_PROPERTIES = { [FINDER_PROPERTY]: FINDER_VALUE };
function textOf(root, selector) {
  return root.querySelector(selector);
}
var CoffeeFinder = class extends HTMLElement {
  #warnedMissingContract = false;
  connectedCallback() {
    const form = textOf(this, "[data-finder-form]");
    if (form instanceof HTMLFormElement) {
      form.addEventListener("submit", (event) => {
        this.onSubmit(event, form);
      });
      form.addEventListener("change", () => {
        if (form.querySelector("[data-unanswered]")) this.flagMissing(form, missingAnswers(new FormData(form).entries()), { focus: false });
      });
    }
    this.addEventListener("click", (event) => {
      const button = event.target.closest("[data-card-add]");
      if (button) void this.onAdd(button);
    });
  }
  readProducts() {
    const script = textOf(this, "script[data-finder-products]");
    if (!script?.textContent) return [];
    try {
      return parseProducts(JSON.parse(script.textContent));
    } catch {
      return [];
    }
  }
  onSubmit(event, form) {
    event.preventDefault();
    const entries = [...new FormData(form).entries()];
    const missing = missingAnswers(entries);
    this.flagMissing(form, missing, { focus: true });
    if (missing.length > 0) return;
    const answers = readAnswers(entries);
    if (!answers) return;
    const products = this.readProducts();
    const matches = recommend(products, answers);
    this.renderResults(matches.length > 0 ? matches : favoritePicks(products, answers.people), { matched: matches.length > 0, people: answers.people });
  }
  /** The error text is a `role="alert"` region, so setting it announces the problem. */
  flagMissing(form, missing, o) {
    const error = textOf(this, "[data-finder-error]");
    if (error) error.textContent = missing.length > 0 ? error.dataset.message ?? "" : "";
    for (const input of form.querySelectorAll('input[type="radio"]')) {
      const unanswered = missing.includes(input.name);
      const fieldset = input.closest("fieldset");
      fieldset?.toggleAttribute("data-unanswered", unanswered);
      const line = fieldset?.querySelector("[data-question-error]");
      if (line) line.hidden = !unanswered;
      if (unanswered) {
        input.setAttribute("aria-invalid", "true");
        const ids = [line?.id, error?.id].filter((id) => Boolean(id));
        if (ids.length > 0) input.setAttribute("aria-describedby", ids.join(" "));
      } else {
        input.removeAttribute("aria-invalid");
        input.removeAttribute("aria-describedby");
      }
    }
    const [first] = missing;
    if (o.focus && first) form.querySelector(`input[name="${first}"]`)?.focus();
  }
  renderResults(picks, o) {
    const results = textOf(this, "[data-finder-results]");
    const empty = textOf(this, "[data-finder-empty]");
    const list = textOf(this, "[data-finder-list]");
    const heading = textOf(this, "[data-finder-heading]");
    const template = this.querySelector("template[data-finder-card]");
    if (!results || !empty || !list || !heading || !template) return;
    list.textContent = "";
    empty.hidden = o.matched;
    heading.textContent = (o.matched ? heading.dataset.matchHeading : heading.dataset.emptyHeading) ?? heading.textContent;
    const emptyText = textOf(this, "[data-finder-empty-text]");
    if (emptyText && !o.matched) {
      const wording = picks.length === 0 ? emptyText.dataset.textNone : picks.length === 1 ? emptyText.dataset.textOne : emptyText.dataset.textTwo;
      emptyText.textContent = wording ?? emptyText.textContent;
    }
    const messages = textOf(this, "[data-finder-messages]");
    const sizeReason = textOf(this, "[data-finder-size-reason]");
    if (sizeReason) {
      const fits = picks.length > 0 && picks.every((pick) => isPreferredSize(pick.product, pick.variant, o.people));
      sizeReason.textContent = fits ? (o.people === 3 ? messages?.dataset.sizeLarge : messages?.dataset.sizeSmall) ?? "" : "";
      sizeReason.hidden = !fits;
    }
    for (const pick of picks) {
      const card = this.renderCard(template, pick.product, pick.variant);
      if (card) list.append(card);
    }
    results.hidden = false;
    heading.focus();
  }
  renderCard(template, product, variant) {
    const fragment = template.content.cloneNode(true);
    const image = fragment.querySelector("[data-card-image]");
    if (image) {
      if (product.image) {
        image.src = product.image.src;
        if (product.image.src2x) {
          image.srcset = `${product.image.src} 400w, ${product.image.src2x} 800w`;
          image.sizes = "(min-width: 750px) 19rem, 6.5rem";
        }
        image.alt = product.image.alt;
      } else {
        image.hidden = true;
      }
    }
    const title = fragment.querySelector("[data-card-title]");
    if (title) title.textContent = product.title;
    const variantLabel = fragment.querySelector("[data-card-variant]");
    if (variantLabel) variantLabel.textContent = variant.title;
    const notes = fragment.querySelector("[data-card-notes]");
    if (notes) notes.textContent = product.tastingNotes ?? "";
    const price = fragment.querySelector("[data-card-price]");
    if (price) price.textContent = variant.price;
    const link = fragment.querySelector("[data-card-link]");
    if (link) link.href = product.url;
    const addButton = fragment.querySelector("[data-card-add]");
    if (addButton) {
      addButton.dataset.variantId = String(variant.id);
      const nameSlot = addButton.querySelector("[data-card-add-name]");
      if (nameSlot) nameSlot.textContent = `${product.title} ${variant.title}`;
    }
    return fragment;
  }
  setStatus(status, state, text) {
    status.dataset.state = state;
    status.textContent = text;
  }
  async onAdd(button) {
    if (button.getAttribute("aria-busy") === "true") return;
    const variantId = button.dataset.variantId;
    const status = button.closest(".coffee-finder__card")?.querySelector("[data-card-status]");
    const messages = textOf(this, "[data-finder-messages]");
    if (!variantId || !status || !messages) {
      if (!this.#warnedMissingContract) {
        console.warn("coffee-finder: missing variant id, [data-card-status], or [data-finder-messages]");
        this.#warnedMissingContract = true;
      }
      return;
    }
    const addedText = messages.dataset.added ?? "";
    const errorText = messages.dataset.error ?? "";
    button.setAttribute("aria-busy", "true");
    status.textContent = "";
    delete status.dataset.state;
    try {
      const result = await addToCart(variantId, {
        cartAddUrl: this.dataset.cartAddUrl ?? "/cart/add",
        cartUrl: this.dataset.cartUrl ?? "/cart",
        openCart: true,
        properties: FINDER_PROPERTIES
      });
      if (result.ok) this.setStatus(status, "success", this.successText(addedText, result.warnings));
      else this.setStatus(status, "error", errorText);
    } catch {
      this.setStatus(status, "error", errorText);
    } finally {
      button.removeAttribute("aria-busy");
    }
  }
  successText(addedText, warnings) {
    return warnings.length === 0 ? addedText : [addedText, ...warnings].join(" ");
  }
};
if (!customElements.get(TAG_NAME)) customElements.define(TAG_NAME, CoffeeFinder);
