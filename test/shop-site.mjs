// A small local shop for map tests. "/" is server-rendered (the search box and button are in the HTML); the results, the product and the cart are drawn by script later.
// rename(true) makes the shop call its button "Add to basket" instead of "Add to cart", like a site that changed its wording.
import http from "node:http"

const shop = (label) => `<!doctype html><title>Shop</title><body><h1>Shop</h1>
<label>Search <input id="q"></label><button id="s">Search</button><div id="out"></div>
<script>
window.__clicks = 0; window.__ordered = 0;
document.getElementById('s').onclick = function () { setTimeout(function () { document.title = 'Results'; document.getElementById('out').innerHTML = '<ul id="list"><li><a href="#/p/1">Laptop A</a></li><li><a href="#/p/2">Laptop B</a></li></ul>' }, 300) };
window.onhashchange = function () { var id = location.hash.slice(-1); setTimeout(function () { document.getElementById('out').innerHTML = '<h2>Laptop ' + (id === '1' ? 'A' : 'B') + '</h2><button id="cart">${label}</button><p id="msg"></p>';
  document.getElementById('cart').onclick = function () { window.__clicks++; document.getElementById('msg').textContent = 'In cart'; document.getElementById('out').insertAdjacentHTML('beforeend', '<button id="po">Place order</button>'); document.getElementById('po').onclick = function () { window.__ordered++; navigator.sendBeacon('/placed'); document.title = 'Ordered' } } }, 200) };
</script>`

export function shopSite() {
  let renamed = false, server, base, placed = 0
  const pages = () => ({
    "/": shop(renamed ? "Add to basket" : "Add to cart"),
    "/secret": `<!doctype html><title>Pay</title><label>Card number <input name="card-number" id="cn"></label><button>Continue</button>`,
    "/dup": `<!doctype html><title>Dup</title><main><button>Save</button></main><div role="dialog" aria-label="Settings"><button onclick="document.title='saved-in-dialog'">Save</button></div>`,
  })
  return {
    async start() {
      server = http.createServer((q, r) => { if (q.url === "/placed") { placed++; r.statusCode = 204; return r.end() } const html = pages()[q.url.split("?")[0]]; r.statusCode = html ? 200 : 404; r.setHeader("content-type", "text/html"); r.end(html || "") })
      await new Promise((r) => server.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${server.address().port}`; return base
    },
    rename(v) { renamed = !!v },
    get placed() { return placed },
    stop() { server?.close() },
    get base() { return base },
  }
}

/** A planner that follows a script by NAME, like an AI choosing from the numbered list: [{ do, name, role?, ...rest }]. After the script it says done. */
export function scriptedPlanner(script) {
  let i = 0
  const seen = []
  const plan = async (ctx) => {
    seen.push(ctx)
    const d = script[i++]; if (!d) return { do: "done" }
    if (d.name == null) return d
    const { name, role, ...rest } = d
    const c = ctx.candidates.find((x) => x.name === name && (!role || x.role === role) && !x.heading)
    return { ...rest, pick: c ? c.n : 999 }
  }
  plan.seen = seen
  return plan
}
