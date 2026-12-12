/* Runs in <head>, before anything is drawn: the theme, the language and the site menu's layout classes (see css/site.css),
   so the first paint already has the right colours and the sidebar in its place. js/site-nav.js wires the menu up later
   and changes nothing on screen. Keep the rules here in step with js/i18n.js (language) and js/site-nav.js (menu). */
(function () {
  var d = document.documentElement, c = d.classList;
  function ls(k){ try { return localStorage.getItem(k); } catch (e) { return null; } }
  var t = ls("hinge-theme"); if (t) d.setAttribute("data-theme", t);
  var l = null; try { l = new URLSearchParams(location.search).get("lang"); } catch (e) {}
  if (l !== "en" && l !== "tr") l = ls("ha-lang");
  // pages with js/i18n.js (data-i18n) follow the browser's language, the others their own lang attribute (as js/site-nav.js)
  if (l !== "en" && l !== "tr") l = d.hasAttribute("data-i18n") ? (/^tr\b/i.test(navigator.language || "") ? "tr" : "en") : (/^tr/i.test(d.lang || "") ? "tr" : "en");
  d.setAttribute("data-lang", l);
  c.add(d.hasAttribute("data-site-host") ? "sitenav-host" : "sitenav-page");
  var emb = false; try { emb = !!(window.frameElement && window.frameElement.id === "site-frame"); } catch (e) {}
  if (emb){
    c.add("sitenav-embedded");
    try { if (parent.document.documentElement.classList.contains("site-docked")) c.add("sitenav-flush"); } catch (e) {}
    return;
  }
  if (window.matchMedia && matchMedia("(min-width:1100px)").matches){
    c.add("site-wide");
    if (ls("ha-nav-open") !== "0"){ c.add("site-menu"); c.add("site-docked"); }
  }
})();
