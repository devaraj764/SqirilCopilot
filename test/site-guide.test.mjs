import test from "node:test"
import assert from "node:assert/strict"
import { parseGuide, validateGuide, rankOperations, bestFit, operationText, contextText, indexText, template, FITS, GUIDE_MAX } from "../packages/core/lib/sites/site-guide.js"

const SHOP = `# Example Shop

A store for laptops and phones. People browse, compare and order.

## Rules
- Always: check the cart total before paying.
- Never: use a saved card the user did not name.
- Ask first: before placing an order.
- Prices are in euros.

## Pages
### Search results
- **URL:** /search?q=*
- **Has:** a list of products, filters on the left
- **Elements:**
  - Search box: textbox "Search" (id \`q\`)
  - Product card: \`[data-testid=card]\`

## Operations
### Search for a product
- **Use when:** the user wants to find or compare laptops or phones
- **Inputs:** \`query\` (required) — what to search for, e.g. a model; \`max_price\` (optional)
- **Start:** /
- **Steps:**
  1. Type {query} into the Search box and press Enter.
  2. If {max_price} is given, set "Max price" to it.
  3. Read the first results.
- **Done when:** the page lists products for {query}.
- **Ask first:** nothing
- **If it goes wrong:**
  - No results: try fewer words, once.
  - A sign-in page appears: stop and ask the user to sign in.

### Buy the cheapest laptop
- **Use when:** the user wants to order the cheapest laptop
- **Inputs:** query
- **Steps:**
  1. Search for {query} sorted by price, lowest first.
  2. Open the first result and click "Add to cart".
  3. Click "Place order".
- **Done when:** an order number is shown.
- **Ask first:** the total and the delivery address, before "Place order".

## Pitfalls
- The results redraw after typing.

## Shipping
Free over 50 euros.
`

test("a guide is read into its parts", () => {
  const g = parseGuide(SHOP)
  assert.equal(g.title, "Example Shop")
  assert.match(g.about, /laptops and phones/)
  assert.deepEqual(g.rules.map((r) => r.kind), ["always", "never", "ask first", "rule"])
  assert.equal(g.rules[3].text, "Prices are in euros.")
  assert.equal(g.pages.length, 1)
  assert.equal(g.pages[0].url, "/search?q=*")
  assert.deepEqual(g.pages[0].elements.map((e) => e.name), ["Search box", "Product card"])
  assert.match(g.pages[0].elements[0].how, /textbox "Search"/)
  assert.equal(g.operations.length, 2)
  const op = g.operations[0]
  assert.equal(op.id, "search-for-a-product")
  assert.equal(op.useWhen, "the user wants to find or compare laptops or phones")
  assert.deepEqual(op.inputs.map((i) => [i.name, i.required]), [["query", true], ["max_price", false]])
  assert.equal(op.inputs[0].note, "what to search for, e.g. a model", "a comma inside a note does not split the input")
  assert.equal(op.start, "/")
  assert.equal(op.steps.length, 3)
  assert.deepEqual(op.askFirst, [], '"Ask first: nothing" means nothing')
  assert.equal(op.ifWrong.length, 2)
  assert.deepEqual(g.operations[1].askFirst, ["the total and the delivery address, before \"Place order\"."])
  assert.deepEqual(g.pitfalls, ["The results redraw after typing."])
  assert.equal(g.other[0].title, "Shipping", "an unknown section is kept as it is")
})

test("a good guide has no errors, and the warnings are the ones that matter", () => {
  const r = validateGuide(SHOP, { host: "example-shop.com" })
  assert.equal(r.ok, true, r.errors.join("\n"))
  assert.deepEqual(r.warnings, [], r.warnings.join("\n"))
  assert.deepEqual(r.summary, { operations: 2, pages: 1, rules: 4, pitfalls: 1, chars: SHOP.length })
})

test("the starting template is a valid guide with nothing to warn about", () => {
  const r = validateGuide(template("shop.example.com", "Example Shop"), { host: "shop.example.com" })
  assert.equal(r.ok, true, r.errors.join("\n"))
  assert.deepEqual(r.warnings, [], r.warnings.join("\n"))
  assert.equal(r.guide.operations.length, 1)
})

test("what is wrong with a guide is named, with a code and the operation", () => {
  const bad = `## Operations
### Send the report
- **Use when:** the user wants the weekly report mailed
- **Inputs:** to
- **Steps:**
  1. Type {recipient} into "To".
  2. Click "Send".

### Send the report
- **Steps:** none yet

### Empty one
- **Use when:** nothing
- **Starts:** https://other.example/x
`
  const r = validateGuide(bad, { host: "shop.example.com" })
  const all = [...r.errors, ...r.warnings].join("\n")
  assert.equal(r.ok, false)
  assert.match(r.errors.join("\n"), /\[SG01\].*Send the report.*same name/)
  assert.match(r.errors.join("\n"), /\[SG02\].*Empty one.*no steps/)
  assert.match(all, /\[SG12\].*\{recipient\}/, "a placeholder that is not an input")
  assert.match(all, /\[SG13\].*"to"/, "an input no step uses")
  assert.match(all, /\[SG15\].*Send the report.*Ask first/, "sending with no confirmation")
  assert.match(all, /\[SG11\]/, "no way to tell it worked")
  assert.match(all, /\[SG19\].*"starts"/, "a field it does not read")
})

test("a start address on another site, too many steps, a password step, and a long guide are warned about", () => {
  const steps = Array.from({ length: 13 }, (_, i) => `  ${i + 1}. Click "Next ${i}".`).join("\n")
  const md = `## Operations\n### Walk through\n- **Use when:** walking\n- **Start:** https://elsewhere.example/\n- **Steps:**\n${steps}\n  14. Type the password into "Password".\n- **Done when:** done\n- **Ask first:** nothing\n`
  const r = validateGuide(md, { host: "shop.example.com" })
  const w = r.warnings.join("\n")
  assert.match(w, /\[SG16\].*elsewhere\.example/)
  assert.match(w, /\[SG14\].*14 steps/)
  assert.match(w, /\[SG17\].*password/)
  assert.match(validateGuide("x".repeat(GUIDE_MAX + 10)).warnings.join("\n"), /\[SG20\]/)
})

test("a free-form guide still works: it has no operations and is still kept as text", () => {
  const g = parseGuide("The checkout is slow.\n\nUse the keyboard.\n\n## Quirks\nThe menu hides on small screens.")
  assert.equal(g.operations.length, 0)
  assert.match(g.about, /checkout is slow/)
  assert.equal(g.other[0].title, "Quirks")
  assert.equal(validateGuide("The checkout is slow.").ok, true)
  assert.equal(parseGuide("").operations.length, 0)
  assert.doesNotThrow(() => parseGuide(null))
})

test("the operation that fits what the user asked comes first, and nothing fits an unrelated request", () => {
  const g = parseGuide(SHOP)
  const a = rankOperations(g, "can you find and compare some phones for me")
  assert.equal(a[0].op.id, "search-for-a-product")
  const b = rankOperations(g, "order the cheapest laptop for me")
  assert.equal(b[0].op.id, "buy-the-cheapest-laptop")
  assert.ok(b[0].score >= FITS, `score ${b[0].score}`)
  assert.deepEqual(rankOperations(g, "what's the weather in Paris"), [])
  assert.deepEqual(rankOperations(g, ""), [])
  assert.equal(rankOperations(g, "show me the cheapest laptops")[0].op.id, "buy-the-cheapest-laptop", "plurals and -est endings still meet")
})

test("only a clear fit is put in front of the Copilot; a close call or no fit leaves it to choose from the list", () => {
  const g = parseGuide(SHOP)
  assert.equal(bestFit(g, "order the cheapest laptop for me")?.id, "buy-the-cheapest-laptop")
  assert.equal(bestFit(g, "what's the weather in Paris"), null)
  assert.equal(bestFit(g, ""), null)
  assert.equal(bestFit(parseGuide("no operations here"), "order the cheapest laptop"), null)
  const twins = parseGuide("## Operations\n### Check the order status\n- **Use when:** the user wants the order status\n- **Steps:**\n  1. Open Orders.\n### Check the order history\n- **Use when:** the user wants the order history\n- **Steps:**\n  1. Open Orders.\n")
  assert.equal(bestFit(twins, "check the order"), null, "two that fit equally well are not guessed between")
})

test("what the Copilot reads: the index, an operation in full, and the context around it", () => {
  const g = parseGuide(SHOP)
  assert.match(indexText(g), /^- Search for a product: the user wants to find or compare laptops or phones \(inputs: query, max_price\)\n- Buy the cheapest laptop/)
  const t = operationText(g.operations[0])
  assert.match(t, /Operation: Search for a product/)
  assert.match(t, /Inputs: \{query\} — what to search for, e\.g\. a model; \{max_price\} \(optional\)\./)
  assert.match(t, /Steps:\n1\. Type \{query\} into the Search box and press Enter\.\n2\./)
  assert.match(t, /Done when: the page lists products/)
  assert.match(t, /Ask the user first: nothing in this operation, apart from the usual confirmation/)
  assert.match(t, /If it goes wrong:\n- No results: try fewer words, once\./)
  assert.match(operationText(g.operations[1]), /Ask the user first: the total and the delivery address/)
  const c = contextText(g)
  assert.match(c, /Rules:\n- Always: check the cart total/)
  assert.match(c, /- Never: use a saved card/)
  assert.match(c, /Pages:\n- Search results \(\/search\?q=\*\): a list of products/)
  assert.ok(contextText(g, 120).length <= 120)
})
