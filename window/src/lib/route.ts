/** The control panel's address: a real path per page (/packs/github.com), ?tab= for tabs inside a page. */
export const segs = () => location.pathname.split("/").filter(Boolean).map(decodeURIComponent)
export const param = (k: string) => new URLSearchParams(location.search).get(k)
/** Go to a path (optionally with a query) and tell the pages. */
export const navigate = (to: string, replace = false) => {
  history[replace ? "replaceState" : "pushState"](null, "", to)
  window.dispatchEvent(new PopStateEvent("popstate"))
}
/** Change only ?tab= (and drop other params) without adding a Back step. */
export const setTabParam = (tab: string | null) => history.replaceState(null, "", tab ? `${location.pathname}?tab=${encodeURIComponent(tab)}` : location.pathname)
